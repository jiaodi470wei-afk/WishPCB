"""Low-level Cortex-M fixture shared by the bench firmware tests."""
import struct

from unicorn import (Uc, UC_ARCH_ARM, UC_MODE_THUMB, UC_MODE_MCLASS,
                     UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE)
from unicorn.arm_const import (UC_ARM_REG_LR, UC_ARM_REG_SP, UC_CPU_ARM_CORTEX_M0,
                               UC_CPU_ARM_CORTEX_M3, UC_CPU_ARM_CORTEX_M4)

FLASH, RAM = 0x08000000, 0x20000000
RCC = 0x40021000
UART, SYST = 0x40013800, 0xE000E010


def word(number):
    return struct.pack("<I", number & 0xffffffff)


class Bench:
    def __init__(self, payload, profile):
        self.p = p = profile
        self.channels = p["channels"]
        self.f0 = p["mcu"] in ("STM32F030C8T6", "STM32F072C8T6", "STM32F072CBT6")
        self.f3 = p["mcu"] == "STM32F303CCT6"
        assert self.f0 or self.f3 or p["mcu"] in ("STM32F103C8T6", "STM32F103CBT6")
        self.cpu = (48 if self.f0 else 72) * 1000000
        self.ahb = self.f0 or self.f3
        self.pa = 0x48000000 if self.ahb else 0x40010800
        self.status = UART + (0x1C if self.ahb else 0)
        self.rx = UART + (0x24 if self.ahb else 4)
        self.tx = UART + (0x28 if self.ahb else 4)
        self.u = u = Uc(UC_ARCH_ARM, UC_MODE_THUMB | UC_MODE_MCLASS)
        u.ctl_set_cpu_model(UC_CPU_ARM_CORTEX_M0 if self.f0 else UC_CPU_ARM_CORTEX_M4 if self.f3 else UC_CPU_ARM_CORTEX_M3)
        u.mem_map(FLASH, 262144 if self.f3 else 131072 if "CBT" in p["mcu"] else 65536)
        ram = 40960 if self.f3 else 16384 if p["mcu"].startswith("STM32F072") else 8192 if self.f0 else 20480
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
        self.cycles = 0
        self.response = bytearray()
        self.set(self.pa + 0x400 + (16 if self.ahb else 8), 1 << 13)
        self.set(RCC, 3)
        u.reg_write(UC_ARM_REG_SP, self.sp)
        u.hook_add(UC_HOOK_MEM_READ, self.on_read, begin=RCC, end=RCC + 7)
        u.hook_add(UC_HOOK_MEM_READ, self.on_read, begin=SYST + 8, end=SYST + 11)

    def set(self, reg, val):
        self.u.mem_write(reg, word(val))

    def get(self, reg):
        return struct.unpack("<I", self.u.mem_read(reg, 4))[0]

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
