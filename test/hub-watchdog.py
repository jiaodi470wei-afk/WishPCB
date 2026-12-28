"""在 Unicorn 上复验通信板实际 BIN 的 CSS、异常向量及 IWDG 服务路径。

python -X utf8 -B test/hub-watchdog.py FIRMWARE.zip
python -X utf8 -B test/hub-watchdog.py LIBRARY --keys station ends

只观察指令及寄存器访问。外部晶振失效、SysTick 和外设中断由夹具注入。
不模拟独立低速时钟、实际超时、复位脉冲或引脚电气状态。
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import runpy
from zipfile import ZipFile

from unicorn import UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE
from unicorn.arm_const import UC_ARM_REG_LR, UC_ARM_REG_PC

sim = runpy.run_path(str(Path(__file__).with_name('hub-mcu.py')))
Hub, Bench, FLASH, RCC, SYST = (sim[k] for k in ('Hub', 'Bench', 'FLASH', 'RCC', 'SYST'))
UART, BX, addr, packet = (sim[k] for k in ('UART', 'BX', 'addr', 'packet'))
KR, PR, RLR, SR = range(0x40003000, 0x40003010, 4)
AIRCR, RESET = 0xe000ed0c, 0x05fa0004
CSSON, HSERDY, HSEON = 1 << 19, 1 << 17, 1 << 16
REFRESH = 0xaaaa
CONFIG = [(KR, 0xcccc), (KR, 0x5555), (PR, 1), (RLR, 749)]


def monitor(dev):
    dev.watch, dev.resets, dev.clock = [], [], []

    def write(u, _kind, a, size, value, _user):
        assert size == 4
        if a == AIRCR:
            dev.resets.append(value)
        elif a == RCC:
            if value & CSSON:
                assert dev.get(RCC) & HSERDY and value & HSEON, '外部时钟未就绪就启动 CSS'
            dev.clock.append(value)
        else:
            assert dev.get(RCC) & CSSON, 'CSS 未启用就访问看门狗'
            dev.watch.append((a, value, u.reg_read(UC_ARM_REG_PC), dev.get(dev.ticks)))

    for start, end in [(KR, SR+3), (AIRCR, AIRCR+3), (RCC, RCC+3)]:
        dev.u.hook_add(UC_HOOK_MEM_WRITE, write, begin=start, end=end)


class WatchHub(Hub):
    def set(self, a, value):
        super().set(a, value)
        # Bench sets the RCC reset value before Hub executes Reset_Handler.
        # Attach here so the boot trace includes the very first KR write.
        if a == RCC and not hasattr(self, 'watch'):
            monitor(self)
            self.busy = [3, 1, 2, 0]
            self.u.hook_add(UC_HOOK_MEM_READ, self.status_read, begin=SR, end=SR+3)

    def status_read(self, _u, _kind, a, size, _value, _user):
        assert a == SR and size == 4
        self.set(SR, self.busy.pop(0) if self.busy else 0)

    @property
    def pc(self):
        return self.u.reg_read(UC_ARM_REG_PC)

    def systick(self, count):
        # Run the actual SysTick vector, leaving the foreground PC paused.
        before, writes, start = self.get(self.ticks), len(self.watch), self.pc
        for _ in range(count):
            saved = self.u.context_save()
            self.u.reg_write(UC_ARM_REG_LR, FLASH + 0x101)
            self.u.emu_start(self.get(FLASH + 15*4), FLASH + 0x100, count=100)
            assert self.pc == FLASH + 0x100
            self.u.context_restore(saved)
        assert self.get(self.ticks) == (before + count) & 0xffffffff and self.pc == start
        assert len(self.watch) == writes, 'SysTick 中断自行喂狗'

    def reach_refresh(self):
        # Stop immediately BEFORE the previously observed foreground store.
        # No ELF symbols, hardcoded RAM locations or compiler offsets needed.
        n = len(self.watch)
        # Reset the translated blocks so "until" also works for a stop
        # inside a basic block executed during the preceding pass.
        self.u.ctl_flush_tb()
        self.u.emu_start(self.pc | 1, self.feed_pc, count=30000)
        assert self.pc == self.feed_pc and len(self.watch) == n, (hex(self.pc), hex(self.feed_pc), self.watch[n:])

    def commit_refresh(self):
        n = len(self.watch)
        tick = self.get(self.ticks)
        self.run(cycles=1)
        assert self.watch[n:] == [(KR, REFRESH, self.feed_pc, tick)]

    def full_pass(self):
        # Align to the end of a pass, then let only IRQs run. Each physical
        # input has data waiting, including the last port of the main loop.
        self.systick(1)
        self.reach_refresh()
        self.commit_refresh()
        start, n = self.pc, len(self.watch)
        expected = {}
        for e in self.ser:
            base, i = addr(e), e['i']+1
            expected[i] = bytes([0x40+i])
            self.set(base + self.rx - UART, expected[i][0])
            self.set(base + self.status - UART, 0xe0)
            self.irq(self.irq_for(e))
            self.set(base + self.status - UART, 0xc0)
        if self.can:
            i = self.can['i']+1
            expected[i] = bytes([0x80+i])
            self.set(BX+0x1b0, 0x123 << 21)
            self.set(BX+0x1b4, 1)
            self.set(BX+0x1b8, expected[i][0])
            self.set(BX+12, 1)
            self.irq(30 if self.f0 else 20)
        self.systick(4)  # enough for UART aggregation, no foreground yet
        self.irq(self.host)
        irq_refreshes = len(self.watch) - n
        assert self.pc == start and not irq_refreshes, '只有中断运行时刷新了 IWDG'
        self.reach_refresh()
        # Drain host TX solely via interrupts. At this precise boundary the
        # foreground must already have processed every queued RX event.
        events = self.messages()
        assert len(events) == len(expected) and len(self.watch) == n, events
        assert {i for kind, i, _ in events if kind == 0x90} == set(expected), events
        for _, i, data in events:
            assert data[6:].endswith(expected[i]), (i, data)
        self.commit_refresh()
        self.run(cycles=17000)
        assert len(self.watch) == n+1, '同一毫秒重复刷新'
        return len(events), irq_refreshes

    def exception(self, vector):
        target = self.get(FLASH + 4*vector)
        assert target & 1 and FLASH < target < FLASH + self.image_len
        n = len(self.watch)
        self.resets.clear()
        self.set(AIRCR, 0)
        self.u.emu_start(target, 0, count=128)
        assert self.resets == [RESET] and self.get(AIRCR) == RESET, (vector, self.resets)
        assert len(self.watch) == n, '异常处理路径刷新了 IWDG'
        return hex(target)

    def exercise(self, image_len):
        self.image_len = image_len
        css = bool(self.get(RCC) & CSSON)
        assert self.clock and self.clock[-1] & CSSON and css, '缺少 RCC.CSSON'
        assert self.get(RCC) & HSERDY and self.get(RCC+4) & 12 == 8
        assert [(a, v) for a, v, _, _ in self.watch] == CONFIG + [(KR, REFRESH)], self.watch
        assert not self.busy and self.get(SR) == 0 and not self.resets
        pr, rlr = self.get(PR), self.get(RLR)
        assert (pr, rlr) == (1, 749)
        boot_writes = len(self.watch)
        self.set(SYST, 0)
        self.run(cycles=17000)
        assert self.send(packet(1))[0] == (0x81, 0, self.p['key'].encode())
        frozen = len(self.watch) - boot_writes
        assert not frozen and self.get(self.ticks) == 0, '停止 SysTick 后仍在喂狗'
        self.set(SYST, 7)
        self.systick(1)
        self.run(cycles=12000)
        assert len(self.watch) == boot_writes+1 and self.watch[-1][:2] == (KR, REFRESH)
        self.feed_pc = self.watch[-1][2]
        events, irq_refreshes = self.full_pass()
        self.set(self.ticks, 0xffffffff)
        self.run(cycles=12000)
        self.systick(1)
        self.run(cycles=12000)
        ticks = [tick for _, _, _, tick in self.watch[boot_writes:]]
        assert ticks == [1, 2, 6, 0xffffffff, 0], ticks
        assert all((a, v, pc) == (KR, REFRESH, self.feed_pc) for a, v, pc, _ in self.watch[boot_writes:])
        assert not self.resets
        # Model the CSS flag and dispatch NMI ourselves. Unicorn does not
        # simulate loss of the crystal, automatic NMI or physical reset.
        self.set(RCC+8, 1 << 7)
        nmi = self.exception(2)
        hard = self.exception(3)
        return dict(cssOn=css, nmi=nmi, hardFault=hard, aircr=f'0x{self.get(AIRCR):08X}', pr=pr, rlr=rlr,
                    lsiCycles=(rlr+1)*(4 << pr), frozenRefreshes=frozen, irqOnlyRefreshes=irq_refreshes,
                    servicedBeforeRefresh=events, foregroundTicks=ticks)


class FailedBoot(Bench):
    """Inject failure before any GPIO/UART initialization is allowed."""
    def on_read(self, u, event, a, size, value, arg):
        super().on_read(u, event, a, size, value, arg)
        if self.drop_css and a == RCC and self.get(RCC) & CSSON:
            self.set(RCC, self.get(RCC) & ~CSSON)

    def exercise(self, drop_css):
        self.drop_css = drop_css
        monitor(self)
        if not drop_css:
            self.set(SR, 3)  # PVU/RVU never clear. No per-poll Python hook.
        self.u.emu_start(self.entry, 0, count=42000 if drop_css else 20000000)
        assert self.clock[-1] & CSSON and self.resets == [RESET], self.resets
        assert self.get(SYST) == 0
        assert [(a, v) for a, v, _, _ in self.watch] == ([] if drop_css else CONFIG)


def verify(path, row):
    with ZipFile(path) as z:
        manifest = json.loads(z.read('manifest.json'))
        image = z.read(manifest['file'])
    p = manifest['hub']
    checksum = sha256(image).hexdigest()
    assert manifest['mcu'] == p['mcu'] and p['mcu'].startswith(('STM32F030','STM32F072','STM32F103'))
    assert checksum == manifest['fileSha256'] == manifest['imageSha256']
    assert p['key'].encode('ascii') in image
    if row:
        assert (row['mcu'], row['firmware']['profile']) == (p['mcu'], p['key'])
        assert row['firmware']['fileSha256'] == checksum
        assert row['native']['gerberSha256'] == manifest['gerberSha256']
    result = WatchHub(image, p).exercise(len(image))
    for drop_css in (True, False):
        FailedBoot(image, dict(p, channels=len(p['ports']))).exercise(drop_css)
    return dict(mcu=p['mcu'], profile=p['key'], fileSha256=checksum, emulator='Unicorn',
                cssReadbackReset=True, iwdgBusyReset=True, **result)


def targets(folder, keys):
    if folder.is_file():
        assert not keys or len(keys) == 1
        yield keys[0] if keys else folder.stem, folder, None
        return
    records = folder / 'records.json'
    if not records.is_file():
        assert not keys or len(keys) == 1
        sub = folder/'project' if (folder/'project').is_dir() else folder
        path, = sub.glob('*-link-*.zip')
        yield keys[0] if keys else folder.name, path, None
        return
    pending = set(keys or [])
    for row in json.loads(records.read_text('utf-8')):
        key = row['key']
        name = f'c{key:03d}' if isinstance(key, int) else key
        if keys and name not in pending:
            continue
        path, = (folder / 'projects').glob(name + '-*/*-link-*.zip')
        pending.discard(name)
        yield name, path, row
    assert not pending, ('未找到工程', sorted(pending))


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('请勿使用 python -O，验证需要启用断言。')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('library', nargs='?', type=Path)
    parser.add_argument('--folder', type=Path)
    parser.add_argument('--keys', nargs='+')
    args = parser.parse_args()
    if bool(args.library) == bool(args.folder):
        parser.error('请指定一个固件 ZIP、交付目录或工程库目录。')
    count = 0
    for name, path, row in targets(args.library or args.folder, args.keys):
        try:
            print(json.dumps(dict(case=name, **verify(path, row)), ensure_ascii=False), flush=True)
        except Exception as exc:
            raise RuntimeError(name) from exc
        count += 1
    assert count, '没有可复验的固件'
