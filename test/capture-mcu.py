"""Exercise the actual zipped Cortex-M program, without a hardware programmer.

Optional dependency: unicorn 2.1.4. This is functional testing only. Timer
progress is injected at DMA cursor reads. It cannot prove silicon timing,
the pin configuration of an assembled unit, or the integrity of a signal.
"""
import argparse
import hashlib
import json
import struct
import zlib
import zipfile
from pathlib import Path

from unicorn import (Uc, UC_ARCH_ARM, UC_MODE_THUMB, UC_MODE_MCLASS,
                     UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE)
from unicorn.arm_const import (UC_ARM_REG_LR, UC_ARM_REG_SP, UC_CPU_ARM_CORTEX_M0,
                               UC_CPU_ARM_CORTEX_M3, UC_CPU_ARM_CORTEX_M4)

FLASH, RAM = 0x08000000, 0x20000000
RCC, DMA, TIM1, TIM3 = 0x40021000, 0x40020000, 0x40012C00, 0x40000400
UART, SYST = 0x40013800, 0xE000E010


def word(number):
    return struct.pack("<I", number & 0xffffffff)


class Machine:
    def __init__(self, payload, profile):
        self.p = p = profile
        self.channels = p["channels"]
        self.mask = (1 << self.channels) - 1
        self.f0 = p["mcu"] == "STM32F030C8T6"
        self.f3 = p["mcu"] == "STM32F303CCT6"
        assert self.f0 or self.f3 or p["mcu"] in ("STM32F103C8T6", "STM32F103CBT6")
        self.cpu = (48 if self.f0 else 72) * 1000000
        self.period = self.cpu // p["sampleHz"]
        self.ahb = self.f0 or self.f3
        self.pa = 0x48000000 if self.ahb else 0x40010800
        self.status = UART + (0x1C if self.ahb else 0)
        self.rx = UART + (0x24 if self.ahb else 4)
        self.tx = UART + (0x28 if self.ahb else 4)
        self.u = u = Uc(UC_ARCH_ARM, UC_MODE_THUMB | UC_MODE_MCLASS)
        u.ctl_set_cpu_model(UC_CPU_ARM_CORTEX_M0 if self.f0 else UC_CPU_ARM_CORTEX_M4 if self.f3 else UC_CPU_ARM_CORTEX_M3)
        u.mem_map(FLASH, 262144 if self.f3 else 131072 if "CBT" in p["mcu"] else 65536)
        ram = 40960 if self.f3 else 8192 if self.f0 else 20480
        u.mem_map(RAM, ram)
        u.mem_map(0x40000000, 0x13000)
        u.mem_map(0x40014000, 0xf000)
        self.uart = {}
        u.mmio_map(0x40013000, 4096, self.read_port, None, self.write_port, None)
        u.mem_map(0x48000000, 0x1000)
        u.mem_map(0xE000E000, 0x1000)
        u.mem_write(FLASH, payload)
        self.sp, self.entry = struct.unpack_from("<II", payload)
        assert self.sp == RAM + ram
        # Locate the tick counter by executing the supplied SysTick vector.
        # No ELF, debug symbols or fixed address for BSS is needed.
        systick = self.get(FLASH + 15 * 4)
        stores = []
        handle = u.hook_add(UC_HOOK_MEM_WRITE, lambda _u, _a, a, n, v, _: stores.append((a, n, v)),
                            begin=RAM, end=self.sp - 1)
        u.reg_write(UC_ARM_REG_SP, self.sp)
        u.reg_write(UC_ARM_REG_LR, FLASH + 0x101)
        u.emu_start(systick, FLASH + 0x100, count=100)
        u.hook_del(handle)
        assert len(stores) == 1 and stores[0][1:] == (4, 1)
        self.ticks = stores[0][0]
        self.set(self.ticks, 0)
        self.cycles = self.cursor = self.total = 0
        self.active = False
        self.response = bytearray()
        self.set(self.pa + 0x400 + (16 if self.ahb else 8), 1 << 13)
        self.set(RCC, 3)
        u.reg_write(UC_ARM_REG_SP, self.sp)
        u.hook_add(UC_HOOK_MEM_READ, self.on_read, begin=DMA, end=RCC + 7)
        u.hook_add(UC_HOOK_MEM_READ, self.on_read, begin=SYST + 8, end=SYST + 11)
        u.hook_add(UC_HOOK_MEM_WRITE, self.on_write, begin=TIM3, end=TIM3 + 3)

    def set(self, reg, val):
        self.u.mem_write(reg, word(val))

    def get(self, reg):
        return struct.unpack("<I", self.u.mem_read(reg, 4))[0]

    def validate_setup(self):
        p, read = self.p, self.get
        assert read(SYST) == 7 and read(SYST + 4) == self.cpu // 1000 - 1
        assert read(RCC + 0x14) & 1 and read(RCC + 0x1c) & 2
        assert read(RCC + 0x18) & (1 << 14)
        assert (read(RCC + 4) >> 8) & 7 == (0 if self.f0 else 4)
        assert read(RCC + 4) & 0x10003 == 0x10002
        assert (2 + (read(RCC + 4) >> 18 & 15)) * 8000000 == self.cpu
        assert read(UART + (12 if self.ahb else 8)) == int(self.cpu / p["baud"] + .5)
        assert read(UART + (0 if self.ahb else 12)) == (13 if self.ahb else 0x200c)
        if self.ahb:
            assert read(RCC + 4) & 0xc000 == 0
            assert read(RCC + 0x14) & 0x60000 == 0x60000
            assert read(self.pa) & 0xffff == 0xffff ^ ((1 << (self.channels * 2)) - 1)
            assert (read(self.pa + 0x24) >> 4) & 255 == (0x77 if self.f3 else 0x11)
        else:
            assert read(RCC + 0x18) & 12 == 12
            assert read(self.pa) == int("4" * self.channels, 16)
            assert (read(self.pa + 4) >> 4) & 255 == 0x4a
        if p["testHz"]:
            assert read(TIM1) & 1 and read(TIM1 + 0x44) & 0x8000
            assert read(TIM1 + 0x20) & 1 and (read(TIM1 + 0x18) & 0x70) == 0x60
            assert read(TIM1 + 0x34) * 2 == read(TIM1 + 0x2c) + 1
            assert (read(TIM1 + 0x2c) + 1) * (read(TIM1 + 0x28) + 1) * p["testHz"] == self.cpu
            if self.ahb:
                assert (read(self.pa + 0x24) & 15) == (6 if self.f3 else 2)
            else:
                assert (read(self.pa + 4) & 15) == 10
        else:
            assert not read(TIM1)
        assert read(TIM3 + 0x0c) == 1 << 8
        assert read(TIM3 + 0x28) == 0 and read(TIM3 + 0x2c) == self.period - 1
        assert read(DMA + 0x30) == 0x32a1
        assert read(DMA + 0x34) == p["ring"]
        assert read(DMA + 0x38) == self.pa + (0x10 if self.ahb else 8)
        self.base = read(DMA + 0x3c)
        assert RAM <= self.base < self.sp - p["ring"] - 1024 and self.base % 4 == 0

    def read_port(self, u, offset, size, _arg):
        addr = 0x40013000 + offset
        if addr == self.status:
            return 0xc0 | (0x20 if self.commands else 0)
        if addr == self.rx:
            return self.commands.pop(0)
        return self.uart.get(addr, 0)

    def write_port(self, u, offset, size, value, _arg):
        addr = 0x40013000 + offset
        if addr == self.tx:
            self.on_write(u, 0, addr, size, value, None)
        else:
            self.uart[addr] = value

    def on_write(self, u, _event, addr, size, val, _arg):
        assert size == 4
        if addr == TIM3:
            self.active = val == 1
            if self.active:
                self.validate_setup()
            return
        assert addr == self.tx
        self.response.append(val)
        if val == 10 and (len(self.response) >= len(self.expected)
                          or self.response.startswith(self.hello + b"ERR ")
                          or self.response.startswith(self.armed + b"ERR ")):
            u.emu_stop()

    def on_read(self, u, _event, addr, size, _val, _arg):
        assert size == 4
        if addr == RCC:
            flags = self.get(RCC)
            self.set(RCC, flags | ((flags & 0x01010000) << 1))
        elif addr == RCC + 4:
            cfgr = self.get(addr)
            self.set(addr, (cfgr & ~12) | ((cfgr & 3) << 2))
        elif addr == SYST + 8:
            tick = self.cpu // 1000
            self.set(addr, tick - 1 - self.cycles % tick)
        elif addr == DMA + 0x34 and self.active:
            count = self.p["ring"]
            n = 1 + self.total % 31
            if self.test == "stall":
                self.cycles += self.cpu // 1000
                n = 0
            if self.test == "overrun":
                self.cycles += count * self.period
            if self.test == "fault":
                self.set(DMA, 1 << 11)
            for _ in range(n):
                self.u.mem_write(self.base + self.cursor, self.signal[self.total:self.total + 1])
                self.cursor = (self.cursor + 1) % count
                self.total += 1
            self.cycles += n * self.period
            self.set(self.ticks, self.cycles // (self.cpu // 1000))
            self.set(addr, count - self.cursor)

    def run(self, test, replay=None):
        self.test = test
        p = self.p
        frame, pre, prefill = p["frame"], p["pre"], p["ring"] + 23
        bit = 1 << (self.channels - 1)
        goal = self.mask if test == "level" else bit
        level = 0 if test == "fall" else bit
        edge = 0 if test == "level" else bit
        # Keep the input initially at the trigger level. Require a full
        # release/return, including a turn of the circular buffer.
        if test in ("now", "replay", "cancel", "fault", "overrun", "stall"):
            goal = edge = level = prefill = 0
        if p["sampleHz"] * p["timeoutMs"] // 1000 <= prefill + 3:
            prefill = 3
        point = pre + prefill
        cmd = f"{goal:02X}{level:02X}{edge:02X}"
        samples = bytearray(((i * 37 + 11) & self.mask) for i in range(prefill + frame + 4096))
        if goal:
            samples[:point] = bytes([level ^ bit]) * point
            if edge:
                samples[:pre + 1] = bytes([level]) * (pre + 1)
            samples[point] = level
        if replay is not None:
            assert len(replay) == frame and max(replay) <= self.mask
            samples[:frame] = replay
        self.signal = bytes(samples)
        body = self.signal[prefill:prefill + frame]
        crc = zlib.crc32(body)
        self.commands = bytearray(f"?\nA{cmd}\n".encode())
        self.hello = f"WPLOGIC 1 {p['key']}\n".encode()
        self.armed = self.hello + f"ARMED {p['key']}\n".encode()
        if test == "cancel":
            self.commands += b"X\n"
        error = dict(cancel="CANCEL", stall="CLOCK", fault="DMA", overrun="OVERRUN").get(test)
        if error:
            self.expected = self.armed + f"ERR {error}\n".encode()
        else:
            header = f"DATA {p['key']} 00000001 {cmd} {frame:04X} {crc:08X}\n"
            self.expected = self.armed + header.encode() + body + b"\n"
        self.u.emu_start(self.entry, FLASH + 0x100, timeout=12000000, count=10000000)
        assert self.response == self.expected, (test, self.total, len(self.response), self.response[:106],
                                                 self.expected[:106])
        assert not self.active and not self.get(DMA + 0x30) & 1
        return self.response


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("firmware_zip")
    parser.add_argument("--stimulus", type=Path, help="one byte per simultaneous sample")
    parser.add_argument("--trace", type=Path, help="write the emulated response to a new file")
    args = parser.parse_args()
    if not __debug__:
        raise ValueError("Run without -O to check all assertions")
    with zipfile.ZipFile(args.firmware_zip) as z:
        m = json.loads(z.read("manifest.json"))
        image = z.read(m["file"])
        assert hashlib.sha256(image).hexdigest() == m["fileSha256"]
        p = m["capture"]
        assert p["mcu"] == m["mcu"] and p["frame"] == p["pre"] + p["post"] + 1
    passed = []
    for test in ("now", "rise", "fall", "level", "cancel", "overrun", "fault", "stall"):
        Machine(image, p).run(test)
        passed.append(test)
    if args.stimulus:
        raw = Machine(image, p).run("replay", args.stimulus.read_bytes())
        if args.trace:
            with args.trace.open("xb") as f:
                f.write(raw)
        passed.append("replay")
    print(json.dumps(dict(mcu=p["mcu"], key=p["key"], image=m["fileSha256"], tests=passed)))


if __name__ == "__main__":
    main()
