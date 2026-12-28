"""Check RS-485 turnaround in the exact packaged BIN using synthetic UART flags.

Count instructions between the GPIO BSRR store which asserts DE and the
CR1 store enabling TXE interrupts. This is a software-path regression guard,
not a cycle-accurate timing measurement of an MCU or external transceiver.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import runpy
from zipfile import ZipFile
from unicorn import UC_HOOK_CODE

sim = runpy.run_path(str(Path(__file__).with_name("hub-mcu.py")))
Hub, UART, FLASH, addr, pin, packet = (sim[n] for n in ("Hub", "UART", "FLASH", "addr", "pin", "packet"))
# Longer tPZH/tPZL limit of both /RE test states (TI THVD14xx, THVD24xx).
ON_US = {"THVD1410DR": 11, "THVD1450DR": 10, "THVD2410DR": 4, "THVD2450DR": 4}
TXE, TC, RXNE = 128, 64, 32


class Turn(Hub):
    def __init__(self, data, profile):
        self.target = None
        super().__init__(data, profile)
        self.half = [e for e in self.ser if e["type"] == "485"]
        self.high = set()
        self.end = FLASH + len(data) - 1
        self.txe, self.insn = None, 0
        key = profile["key"].encode()
        assert self.send(packet(1))[0] == (0x81, 0, key)
        self.state()
        self.run(28)
        if profile["keyPin"]:
            self.press(True)
            self.press(False)
        assert self.send(packet(3, data=key))[-1][2][0] & 1
        self.run(11)
        for e in self.half:
            i = e["i"] + 1
            assert self.send(packet(5, i, b"x")) == [(0x83, i, b"\2")]
            assert not self.observed.get(addr(e))
        self.run(1)
        self.modes(True)
        self.check_drivers()

    def check_drivers(self):
        assert {addr(e) for e in self.half if self.gpio[pin(e["en"])]} == self.high

    def on_code(self, _u, _address, _size, _arg):
        if self.asserted is not None and self.txe is None:
            self.insn += 1

    def on_write(self, u, event, a, size, v, arg):
        super().on_write(u, event, a, size, v, arg)
        if self.target is None:
            return
        if a == self.bsrr and (v & self.mask or v & (self.mask << 16)):
            assert self.asserted is None and v == self.mask
            self.asserted = True
        if a == self.target + self.ctrl - UART and v & TXE:
            assert self.asserted and self.txe is None
            self.txe = self.insn - 1  # exclude both register stores
        assert a != self.target + self.tx - UART, "data written before the first TX interrupt"

    def begin(self, e, raw):
        index = pin(e["en"])
        self.bsrr = self.pa + (index // 16) * 1024 + (24 if self.f0 else 16)
        self.mask = 1 << (index % 16)
        a = self.target = addr(e)
        self.txe = self.asserted = None
        self.insn = 0
        self.observed.pop(a, None)
        self.set(a+self.status-UART, 0)
        assert not self.get(a+self.ctrl-UART) & (TXE|TC)
        hook = self.u.hook_add(UC_HOOK_CODE, self.on_code, begin=FLASH, end=self.end)
        self.u.ctl_flush_tb()
        try:
            assert not self.send(packet(5, e["i"]+1, raw))
        finally:
            self.u.hook_del(hook)
            self.u.ctl_flush_tb()
            self.target = None
        self.high.add(a)
        self.check_drivers()
        assert self.get(a+self.ctrl-UART) & (TXE|TC) == TXE
        assert self.txe is not None and self.txe >= ON_US[e["part"]] * (self.cpu // 1000000), \
            (e["part"], self.txe, self.cpu)
        return self.txe

    def step(self, e, flags):
        # Several F0 UARTs may share a vector. Make only this port ready.
        status = addr(e) + self.status - UART
        self.set(status, flags)
        self.irq(self.irq_for(e))
        self.set(status, 0)
        self.check_drivers()

    def burst(self, n):
        lead, payloads = {}, {}
        for e in self.half:
            a = addr(e)
            raw = bytes((e["i"] * 67 + j * 29) & 255 for j in range(n))
            lead[a] = self.begin(e, raw)
            payloads[a] = raw
        for e in self.half:
            self.step(e, 0)
            assert not self.observed.get(addr(e))
        for i in range(n):
            for e in self.half:
                a = addr(e)
                self.step(e, TXE)
                assert self.observed[a] == payloads[a][:i+1]
                assert self.get(a+self.ctrl-UART) & (TXE|TC) == (TC if i==n-1 else TXE)
        # A data register becoming empty does not mean the last stop bit
        # has left the shift register. Keep DE high until TC is signalled.
        self.run(1)
        assert not self.messages()
        for e in reversed(self.half):
            a = addr(e)
            self.step(e, TXE)
            assert self.observed[a] == payloads[a]
            self.high.remove(a)
            self.step(e, TC|TXE)
            assert not self.get(a+self.ctrl-UART) & (TXE|TC)
        self.run(1, 18000)
        events = self.messages()
        assert len(events) == len(self.half)
        assert {(t, i, b[6:]) for t,i,b in events} == \
               {(0x91, e["i"]+1, payloads[addr(e)]) for e in self.half}
        # Exercise the first inbound byte on each port after releasing DE.
        for e in self.half:
            self.set(addr(e)+self.rx-UART, 0xa0 + e["i"])
            self.step(e, RXNE)
        self.run(5, 13000)
        events = self.messages()
        assert len(events) == len(self.half)
        assert {(t, i, b[6:]) for t,i,b in events} == \
               {(0x90, e["i"]+1, bytes((0xa0+e["i"],))) for e in self.half}
        return lead


def verify(path, row):
    with ZipFile(path) as z:
        meta = json.loads(z.read("manifest.json"))
        raw = z.read(meta["file"])
    p = meta["hub"]
    assert meta["fileSha256"] == sha256(raw).hexdigest() == row["firmware"]["fileSha256"]
    assert meta["gerberSha256"] == row["native"]["gerberSha256"]
    assert p["key"] == row["firmware"]["profile"] and p["mcu"] == row["mcu"]
    assert [e["part"] for e in p["ports"]] == [e[4] for e in row["ports"]]
    ports = []
    if any(e["type"] == "485" for e in p["ports"]):
        bench = Turn(raw, p)
        single, full = bench.burst(1), bench.burst(32)
        for e in bench.half:
            ports.append(dict(port=e["i"]+1, part=e["part"], en=e["en"], clockMHz=bench.cpu//1000000,
                              single=single[addr(e)], full=full[addr(e)], enableUs=ON_US[e["part"]]))
    return dict(case=path.parent.name.split("-")[0], profile=p["key"], fileSha256=meta["fileSha256"],
                lengths=[1,32], ports=ports)


if __name__ == "__main__":
    assert __debug__, "use assertions"
    parser = argparse.ArgumentParser()
    parser.add_argument("library", type=Path)
    args = parser.parse_args()
    rows = json.loads((args.library/"records.json").read_text("utf-8"))
    by_key = {f'c{r["key"]:03d}' if isinstance(r["key"], int) else r["key"]:r for r in rows}
    assert len(by_key) == len(rows) > 0
    for path in sorted((args.library/"projects").glob("*/*-link-*.zip")):
        k = path.parent.name.split("-")[0]
        try:
            print(json.dumps(verify(path,by_key.pop(k))), flush=True)
        except Exception as exc:
            raise RuntimeError(k) from exc
    assert not by_key
