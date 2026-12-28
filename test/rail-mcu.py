"""Bit-level peripheral fixtures for an unmodified WishPCB rail firmware image.

Optional unicorn 2.1.4. Synthetic clocks and register contents test control
flow and pin assignments only, not timing margins, electrical or analog limits.
The RAM is discarded before recovery, with only the simulated F-RAM preserved.
"""
import argparse
import binascii
import hashlib
import json
import struct
import zipfile
from pathlib import Path

from unicorn import UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE
from unicorn.arm_const import UC_ARM_REG_PC
from bench_mcu import Bench, FLASH, SYST, UART, RCC


def pin(name):
    return (ord(name[1])-65)*16 + int(name[2:])


class Wire:
    """I2C slave: observe SDA/SCL output transitions, drive released SDA."""

    def __init__(self, cpu, bus):
        self.cpu = cpu
        self.index = bus["bus"]
        self.ck, self.da = map(pin, bus["pins"])
        self.devices = {c["address"]: c for c in cpu.p["io"] if c["bus"] == self.index}
        self.scl, self.sda = 1, 1
        self.active = False
        self.counters = {}
        self.shadow = {}
        self.address = self.pointer = self.word = 0
        self.bytes = []
        self.count = self.value = 0
        self.direction = False
        self.started = 0
        self.reading = None
        self.clock_pulses = 0

    def close(self):
        if not self.active:
            return
        if self.direction and self.reading is not None:
            assert self.finished, "read without a final NACK"
            if self.index != 2:
                assert self.nread == 2
        if self.bytes and not self.direction and not self.nack:
            a, *data = self.bytes
            self.address = a >> 1
            if self.index == 2:
                assert len(data) >= 2
                self.pointer = (data[0] << 8) + data[1]
                end = self.pointer + len(data) - 2
                assert end <= len(self.cpu.media)
                self.cpu.media[self.pointer:end] = bytes(data[2:])
                self.cpu.writes += end - self.pointer
            else:
                assert len(data) in (1, 3)
                self.pointer = data[0]
                if len(data) == 3:
                    assert self.pointer == 0
                    val = 256 * data[1] + data[2]
                    c = self.devices[self.address]
                    assert val in (c["config"], c["config"] & ~7)
                    self.shadow[self.address] = val
                    if val & 7:
                        assert val & 7 == 3
                        self.started += 1
                        self.cpu.order.append(c["i"])
        self.active = False

    def first(self, a):
        self.nack = a >> 1 not in ([0x50] if self.index == 2 else self.devices)
        if self.cpu.fail and self.index == 0:
            self.nack = True
        if a & 1 and not self.nack:
            assert a >> 1 == self.address
            self.direction = True
            if self.index == 2:
                self.reading = memoryview(self.cpu.media)[self.pointer:]
            else:
                c = self.devices[self.address]
                fine = c["type"] == "ina226"
                if self.pointer in (1, 2, 6):
                    assert self.cpu.order == list(range(self.cpu.channels))
                    v, i = self.cpu.inputs(c)
                    if self.pointer == 6:
                        assert fine
                        value = 8
                    elif self.pointer == 2:
                        value = v if fine else (v << 3) | 2
                    else:
                        value = i & 0xffff
                else:
                    if self.pointer:
                        assert fine
                    value = {0xfe: 0x5449, 0xff: 0x2261, 0: self.shadow.get(self.address)}[self.pointer]
                self.reading = value.to_bytes(2, "big")

    def update(self, signal, bit):
        if signal == self.da:
            if self.scl and self.sda != bit:
                self.close()
                if not bit:
                    self.active = True
                    self.bytes = []
                    self.direction = self.finished = self.nack = False
                    self.reading = None
                    self.nread = self.count = self.value = 0
            self.sda = bit
            return bit
        if self.scl == bit:
            return self.sda
        self.scl = bit
        if not bit or not self.active:
            return self.sda
        self.clock_pulses += 1
        if self.count < 8:
            self.value = 2*self.value + self.sda
            self.count += 1
            if self.direction and not self.finished:
                assert self.sda == 1
                return (self.reading[self.nread] >> (8 - self.count)) & 1
        else:
            self.count = 0
            if self.direction:
                self.finished = bool(self.sda)
                self.nread += 1
            else:
                assert self.sda
                self.bytes.append(self.value)
                if len(self.bytes) == 1:
                    self.first(self.value)
                self.value = 0
                return int(self.nack)
            self.value = 0
        return self.sda


class Instrument(Bench):
    def __init__(self, payload, profile, media):
        super().__init__(payload, profile)
        self.media = media
        self.buses = [Wire(self, bus) for bus in profile["buses"]]
        self.by_pin = {n: b for b in self.buses for n in (b.ck, b.da)}
        assert len(self.by_pin) == 2*len(self.buses)
        self.gpio = (1 << 32)-1
        self.idr = self.pa + (16 if self.ahb else 8)
        self.set(self.idr, 65535)
        self.set(self.idr+1024, 65535)
        for bank in range(2):
            reg = self.pa + 1024*bank + (24 if self.ahb else 16)
            self.u.hook_add(UC_HOOK_MEM_WRITE, self.output, begin=reg, end=reg+3)
        self.ready = False
        self.handle = self.u.hook_add(UC_HOOK_MEM_READ, self.boot, begin=self.ticks, end=self.ticks+3)
        self.order, self.lines, self.packets = [], [], []
        self.commands = bytearray(b"?")
        self.writes = self.frame = self.pause = self.elapsed = 0
        self.fail = self.finished = False
        self.msg = ""

    def boot(self, u, event, addr, size, val, _):
        # Time progress in the initial wait_ms; no physical oscillator model.
        self.advance(1000)
        if self.elapsed >= 12000:
            u.hook_del(self.handle)

    def advance(self, us):
        before = self.elapsed // 1000
        self.elapsed += us
        if self.elapsed//1000 != before:
            self.set(self.ticks, self.elapsed//1000)

    def on_read(self, u, event, addr, size, val, user):
        if addr == SYST+8:
            self.pause += 1
            # Resolve short bit delays. Skip ahead during conversion waits
            # and idle polling. The model deliberately omits CPU cycle costs.
            self.advance(100 if self.pause > 8 else (0 if self.pause % 2 else 3))
            self.cycles = self.elapsed * (self.cpu//1000000)
        super().on_read(u, event, addr, size, val, user)

    def output(self, u, event, addr, size, val, user):
        assert size == 4 and val and not (val & (val-1))
        self.pause = 0
        bank = (addr-self.pa)//1024
        n = (val.bit_length()-1) % 16 + 16*bank
        bit = int(val <= 65535)
        self.gpio = (self.gpio & ~(1 << n)) | (bit << n)
        b = self.by_pin.get(n)
        if b:
            state = b.update(n, bit)
            self.gpio = (self.gpio & ~(1 << b.da)) | (state << b.da)
            if b.da//16 != bank:
                shift = 16 * (b.da//16)
                self.set(self.idr+64*shift, (self.gpio >> shift) & 65535)
        self.set(self.idr+1024*bank, (self.gpio >> (16*bank)) & 65535)

    def validate(self):
        read = self.get
        assert read(SYST) == 7 and read(SYST+4) == self.cpu//1000-1
        assert read(RCC+0x18) & (1 << 14)
        assert (2+((read(RCC+4)>>18) & 15))*8000000 == self.cpu
        assert read(UART+(12 if self.ahb else 8)) == int(self.cpu/self.p["baud"]+.5)
        assert read(UART+(0 if self.ahb else 12)) == (13 if self.ahb else 0x200c)
        if self.ahb:
            assert (read(self.pa + 0x24)>>4)&255 == (0x77 if self.f3 else 0x11)
        else:
            assert (read(self.pa+4)>>4)&255 == 0x4a
        for n in self.by_pin:
            base = self.pa + 1024*(n//16)
            if self.ahb:
                assert (read(base) >> (2*(n % 16))) & 3 == 1
                assert (read(base+4) >> (n % 16)) & 1
            else:
                assert (read(base+4*((n%16)//8)) >> ((n%8)*4)) & 15 == 6

    def inputs(self, c):
        # Simultaneous fault on first and last rails after the pre-trigger
        # window has wrapped. Exercise negative differential codes as well.
        trip = self.frame == self.trip
        mV = 0 if trip and c["i"] == 0 else c["mV"]
        v = (mV*1000 + c["busUv"]-1) // c["busUv"]
        if trip and c["i"] == self.channels-1:
            i = (c["mA"]*c["mOhm"]*1000 + c["rawNv"]-1)//c["rawNv"]
        else:
            i = -1 if self.frame % 2 == 0 else 0
        return v, i


    def on_write(self, u, event, addr, size, val, user):
        assert addr == self.tx
        self.advance(87)
        self.response.append(val)
        if val != 10:
            self.msg += chr(val)
            return
        msg, self.msg = self.msg, ""
        self.lines.append(msg)
        p, key = self.p, self.p["key"]
        if len(self.lines) == 1:
            self.validate()
            assert msg == "WPRAIL 1 "+key, msg
            if self.recovery:
                self.commands.extend(b"D")
            elif p["record"]:
                self.commands.extend(b"D")
            else:
                self.fail = True
                self.commands.extend(b"L")
        elif msg == "ERR EMPTY" and not self.recovery:
            self.fail = True
            self.commands.extend(b"L")
        elif msg == "ERR CH01" and self.fail:
            self.fail = False
            self.commands.extend(b"A" if p["record"] else b"L")
        elif msg in ("ARMED "+key, "LIVE "+key):
            assert self.lines[-2] == "ERR CH01"
            assert msg.startswith("ARMED") == p["record"]
        elif msg.startswith("@"):
            raw = bytes.fromhex(msg[1:-4])
            assert binascii.crc_hqx(raw, 65535) == int(msg[-4:], 16)
            assert len(raw) == p["frameBytes"]
            if not self.recovery:
                assert self.order == list(range(self.channels))
                self.order = []
                _, seq, low, high = struct.unpack_from("<IHBB", raw)
                hit = self.frame == self.trip
                assert seq == self.frame and low == int(hit) and high == int(hit) << (self.channels-1)
                for i, c in enumerate(p["io"]):
                    vv, ii = self.inputs(c)
                    assert struct.unpack_from("<hH", raw, 8+4*i) == (ii, vv)
                for i, name in enumerate(p["ledPins"]):
                    flag = hit or p["record"] and self.frame > self.trip
                    assert bool(self.gpio & (1 << pin(name))) != (flag and i in (0, self.channels-1))
                if p["indicator"]:
                    assert not self.gpio & (1 << 30)
                if self.frame == self.trip+2 and not p["record"]:
                    self.commands.extend(b"X")
            self.packets.append(raw)
            self.frame += 1
        elif msg.startswith("REPLAY ") and self.recovery:
            assert msg.split()[1:4] == [key, "00000001", f"{p['frames']:04X}"]
        elif msg == "SAVING" and p["record"]:
            assert self.frame == self.trip+1+p["post"]
        elif msg.startswith("SAVED ") or msg in ("DONE", "STOP"):
            if p["record"]:
                assert msg == "DONE" if self.recovery else msg.startswith("SAVED ")
                packets = self.packets[-p["frames"]:]
                crc = binascii.crc32(b"".join(packets))
                header = self.lines[1] if self.recovery else msg
                assert header.split()[1:] == [key, "00000001", f"{p['frames']:04X}", f"{crc:08X}"]
                assert self.writes == (0 if self.recovery else p["frameBytes"]*p["frames"]+49)
            else:
                assert msg == "STOP" and not self.writes
            self.finished = True
            u.emu_stop()
        else:
            raise AssertionError((msg, self.frame, self.elapsed, self.order))

    def run(self, recovery=False):
        self.recovery = recovery
        self.trip = self.p["pre"]+3
        self.u.emu_start(self.entry, FLASH+0x100, timeout=300000000, count=2000000000)
        assert self.finished, (hex(self.u.reg_read(UC_ARM_REG_PC)), self.elapsed, self.frame,
                               self.lines[-2:], self.order, len(self.packets))
        return [w.clock_pulses for w in self.buses]


def exercise(image, p, trace=None):
    media = bytearray([255])*p["memoryBytes"]
    first = Instrument(image, p, media)
    clocks = first.run()
    response = first.lines
    tests = ["boot", "gpio", "nack", "scan", "uart", "thresholds", "indicators"]
    if p["record"]:
        assert first.lines[1] == "ERR EMPTY"
        readback = Instrument(image, p, media)
        replay_clocks = readback.run(recovery=True)
        assert readback.packets == first.packets[-p["frames"]:]
        clocks = [a+b for a, b in zip(clocks, replay_clocks)]
        response += readback.lines
        tests.extend(["empty", "commit", "restart", "replay"])
    else:
        tests.append("stop")
    if trace:
        with trace.open("xb") as f:
            f.write(("\n".join(response)+"\n").encode("ascii"))
    return dict(mcu=p["mcu"], key=p["key"], image=hashlib.sha256(image).hexdigest(),
                clocks=clocks, tests=tests, scans=first.frame)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("firmware_zip")
    parser.add_argument("--trace", type=Path)
    args = parser.parse_args()
    if not __debug__:
        raise ValueError("Use Python without -O to check all assertions")
    with zipfile.ZipFile(args.firmware_zip) as z:
        m = json.loads(z.read("manifest.json"))
        app = z.read(m["file"])
        assert hashlib.sha256(app).hexdigest() == m["fileSha256"]
        assert m["meter"]["mcu"] == m["mcu"]
        print(json.dumps(exercise(app, m["meter"], args.trace)))
