"""Run an actual hub BIN with synthetic peripherals. Requires unicorn 2.1.
The test injects interrupts from the image's vector table. It does not model
analog behaviour, cycle-accurate latency or the external transceivers.
"""
import binascii
import hashlib
import json
import struct
import sys
import zipfile
from pathlib import Path
from unicorn import UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE
from unicorn.arm_const import UC_ARM_REG_PC, UC_ARM_REG_LR
from bench_mcu import Bench, FLASH, SYST, UART, RCC

BX = 0x40006400
NVIC = 0xe000e100


def packet(kind, port=0, data=b""):
    message = bytes((kind, port, len(data))) + data
    return b"\xa5Z" + message + struct.pack("<H", binascii.crc_hqx(message, 65535))


def pin(s):
    return 16*(ord(s[1])-65)+int(s[2:])


def addr(p):
    return 0x40004400 + (p["controller"]-2)*1024


class Hub(Bench):
    def __init__(self, image, p):
        super().__init__(image, {**p, "channels":len(p["ports"])})
        self.ctrl = UART + (0 if self.f0 else 12)
        self.key = self.pa + 0x400 + (16 if self.f0 else 8)
        self.commands = bytearray()
        self.gpio, self.observed, self.irqs = {}, {}, set()
        self.ser = [e for e in p["ports"] if e["type"] != "can"]
        self.can = next((e for e in p["ports"] if e["type"] == "can"), None)
        self.set(self.key, 65535)
        self.tsr = 1 << 26
        self.u.hook_add(UC_HOOK_MEM_READ, self.can_read, begin=BX+4, end=BX+11)
        self.u.hook_add(UC_HOOK_MEM_WRITE, self.on_write, begin=BX, end=BX+0x1ff)
        self.u.hook_add(UC_HOOK_MEM_WRITE, self.on_write, begin=self.pa, end=self.pa+2047)
        self.u.hook_add(UC_HOOK_MEM_WRITE, self.on_write, begin=0x40004400, end=0x40004fff)
        self.u.hook_add(UC_HOOK_MEM_WRITE, self.on_write, begin=NVIC, end=NVIC+7)
        self.u.emu_start(self.entry, 0, count=42000)
        self.host = 27 if self.f0 else 37
        assert self.host in self.irqs, (p["mcu"], self.irqs)
        assert self.get(SYST) == 7 and self.get(SYST+4) == self.cpu//1000-1
        assert self.uart[UART+(12 if self.f0 else 8)] == round(self.cpu/921600)
        assert self.get(RCC+24) & (1 << 14)
        for e in self.ser:
            a = addr(e)
            assert self.get(RCC+28) & (1 << (e["controller"]+15))
            assert self.get(a+(12 if self.f0 else 8)) == e["timing"]["div"]
            assert self.get(a+(4 if self.f0 else 16)) == (0x2000 if e["format"]=="8N2" else 0)
            assert self.get(a+self.ctrl-UART) & 0x1600 == {"8O1":0x1600,"8E1":0x1400}.get(e["format"],0)
            self.set(a+self.status-UART, 0xc0)
        if self.can:
            assert self.get(RCC+28) & (1<<25)
            assert self.get(BX+0x1c) == self.can["timing"]["btr"] | (1<<31)
            assert self.get(BX+0x21c) == 1 and self.get(BX+0x14) == 2
            assert self.get(BX+0x240)==0 and self.get(BX+0x244)==0
        self.silent()

    def can_read(self, u, event, a, size, val, arg):
        self.set(a, self.tsr if a == BX+8 else self.get(BX) & 1)

    def on_write(self, u, event, a, size, v, arg):
        if a == BX+8:
            if v & 1:
                self.tsr &= ~15
            if v & 128:
                self.tsr = 1 << 26
        elif a == BX+0x180 and v & 1:
            self.tsr = 0
        elif NVIC <= a <= NVIC+4:
            self.irqs.add((a-NVIC)*8+v.bit_length()-1)
        elif a == self.tx:
            self.response.append(v & 255)
        elif a >= self.pa and a < self.pa+2048:
            if (a-self.pa)%1024 == (24 if self.f0 else 16):
                n = v.bit_length()-1
                self.gpio[16*((a-self.pa)//1024)+n%16] = int(n<16)
        elif any(a == addr(e)+self.tx-UART for e in self.ser):
            self.observed.setdefault(a-(self.tx-UART),bytearray()).append(v & 255)

    def run(self, ms=0, cycles=3800):
        self.set(self.ticks, self.get(self.ticks)+ms)
        self.u.emu_start(self.u.reg_read(UC_ARM_REG_PC)|1, 0, count=cycles)

    def irq(self, n):
        assert n in self.irqs, (n, self.irqs)
        saved = self.u.context_save()
        self.u.reg_write(UC_ARM_REG_LR, FLASH+0x101)
        self.u.emu_start(self.get(FLASH+(16+n)*4), FLASH+0x100, count=1600)
        assert self.u.reg_read(UC_ARM_REG_PC)==FLASH+0x100
        self.u.context_restore(saved)

    def irq_for(self, e):
        return min(26+e["controller"],29) if self.f0 else 36+e["controller"]

    def silent(self):
        for p in self.p["ports"]:
            if "en" in p:
                assert self.gpio[pin(p["en"])] == int(p["type"]=="can")
        if self.can:
            assert self.get(BX+0x1c) & (1<<31)

    def messages(self):
        for _ in range(2500):
            if not self.uart[self.ctrl] & 128:
                break
            self.irq(self.host)
        out = []
        while self.response:
            t, i, n = self.response[2:5]
            b = bytes(self.response[5:5+n])
            assert self.response[:7+n] == packet(t,i,b)
            out.append((t,i,b))
            del self.response[:7+n]
        return out

    def send(self, raw):
        self.commands.extend(raw)
        for _ in raw:
            self.irq(self.host)
        self.run(0, 26000+len(raw)*800)
        return self.messages()

    def modes(self, active):
        """Check the GPIO registers, with a pin map independent of the C tables."""
        def mode(name, direction, af=0):
            n = pin(name)
            a, p = self.pa + 1024*(n//16), n%16
            def field(address, width, index):
                return (self.get(address) >> (width * index)) & ((1 << width)-1)
            if self.f0:
                assert field(a, 2, p) == {"rx": 2, "tx": 2, "out": 1, "in": 0}[direction], name
                code = field(a + 32 + 4*(p//8), 4, p%8)
                assert code == af, (name, code, af)
            else:
                code = field(a + 4*(p//8), 4, p%8)
                assert code == {"rx": 8, "tx": 9, "out": 1, "in": 8}[direction], (name, code)
        mode("PA9", "tx", 1)
        mode("PA10", "rx", 1)
        if self.p["keyPin"]:
            mode(self.p["keyPin"], "in")
        if self.p["run"]:
            mode(self.p["run"], "out")
        for e in self.p["ports"]:
            tx, rx, af = {2: ("PA2", "PA3", 1), 3: ("PB10", "PB11", 4),
                          4: ("PA0", "PA1", 4), "can": ("PA12", "PA11", 4)}[e["controller"]]
            assert (tx, rx) == (e["tx"], e["rx"])
            mode(rx, "rx", af)
            if active or e["type"] == "can":
                mode(tx, "tx", af)
            else:
                mode(tx, "out")
                assert self.gpio[pin(tx)] == 1
            for k in ("en", "led"):
                if k in e:
                    mode(e[k], "out")

    def state(self):
        status = self.send(packet(2, data=self.p["key"].encode()))
        assert status[-1][:2] == (0x82, 0)
        return struct.unpack("<BBIIIII", status[-1][2])

    def press(self, down, delay=26):
        self.set(self.key, 0 if down else 65535)
        self.run()
        self.run(delay)
        return self.messages()

    def faults(self):
        """Exercise fault paths on a separate boot, including tick wraparound."""
        key = self.p["key"].encode()
        arm = packet(3, data=key)
        self.modes(False)
        if self.p["keyPin"]:
            self.set(self.key, 0)
        self.send(packet(1))
        self.run(30)
        assert self.state()[0] == 8
        if self.p["keyPin"]:
            # Held on connection and 20 ms bounces cannot grant consent.
            self.press(False)
            self.press(True, 20)
            self.press(False)
            assert self.send(arm)[0] == (0x83, 0, b"\2")
            self.press(True)
            self.press(False)
            assert self.state()[0] == 10
            # Even a live host cannot extend the 5 s physical permit.
            for _ in range(12):
                self.run(400)
                assert self.state()[0] == 10
            self.run(250)
            assert self.state()[0] == 8
            assert self.send(arm)[0] == (0x83, 0, b"\2")
            self.press(True)
            self.press(False)
        assert self.send(arm)[-1][2][0] == 9
        self.modes(True)
        self.run(11)
        assert self.send(packet(5, 1, b"x")) == [(0x83, 1, b"\2")]
        self.run(1)
        assert self.state()[0] == 13
        assert self.send(packet(5, 0, b"x")) == [(0x83, 0, b"\3")]
        assert self.send(packet(5, 5, b"x")) == [(0x83, 0, b"\3")]
        for p in self.ser:
            i = p["i"]+1
            assert self.send(packet(5, i, bytes(33))) == [(0x83, i, b"\3")]
            assert not self.send(packet(5, i, b"test"))
            assert self.send(packet(5, i, b"busy")) == [(0x83, i, b"\4")]
        if self.can:
            i = self.can["i"]+1
            assert not self.send(packet(5, i, struct.pack("<IB", 0x100, 0)))
            assert self.send(packet(5, i, struct.pack("<IB", 0x100, 0))) == [(0x83, i, b"\4")]
            self.set(BX+0x18, 4)  # Bus-off during a pending transfer.
            self.run(1, 12000)
            events = self.messages()
            assert (0x83, i, b"\7") in events and (0x83, i, b"\6") in events
            assert events[-1][2][:2] == b"\x18\x04", events  # revoked, BOFF still asserted
            assert not self.get(BX) & (1 << 6)  # no silent auto-rearm via ABOM
            self.silent()
            self.set(BX+0x18, 0)
            self.run(1)
            cleared = self.messages()
            assert len(cleared) == 1 and cleared[0][:2] == (0x82, 0)
            assert cleared[0][2][0] == 8 and self.get(BX+0x14) == 2
        else:
            assert self.send(packet(4))[-1][2][0] == 8
        self.silent()
        self.modes(False)
        assert self.state()[-1] == len(self.p["ports"])
        for e in self.ser:
            self.irq(self.irq_for(e))
        assert not self.observed
        # A partially received frame must time out. Overflow 256-byte command
        # storage with inert bytes, recover, and observe an exact count.
        assert not self.send(b"\xa5\x5a\x05\x01\x20")
        self.run(31)
        prior = self.state()[4]
        assert not self.send(bytes(260))
        assert self.state()[4] == prior+4
        if self.ser:
            e = self.ser[0]
            a, n = addr(e), self.p["rxSize"]
            self.set(a+self.status-UART, 0xe8)
            self.irq(self.irq_for(e))  # Hardware overrun
            self.set(a+self.status-UART, 0xe0)
            for i in range(n+5):
                self.set(a+self.rx-UART, i&255)
                self.irq(self.irq_for(e))
            self.set(a+self.status-UART, 0xc0)
            self.run(4, 160000+n*240)
            frames = self.messages()
            assert all(f[:2] == (0x90, e["i"]+1) for f in frames)
            payload = b"".join(f[2][6:] for f in frames)
            assert payload and payload == bytes(i&255 for i in range(len(payload)))
            _, _, _, errors, _, drops, _ = self.state()
            assert errors == 6 and len(payload) + drops*32 == n, (n, len(payload), drops, errors)
        if self.can:
            # Deliver 33 standard frames to a 32-frame receive buffer.
            before = self.state()[3]
            for i in range(33):
                self.set(BX+0x1b0, i<<21)
                self.set(BX+0x1b4, 0)
                self.set(BX+12, 1)
                self.irq(30 if self.f0 else 20)
            self.run(3, 175000)
            frames = self.messages()
            assert [struct.unpack_from("<I", b, 6)[0] for t, _, b in frames if t==0x90] == list(range(32))
            assert self.state()[3] == before+1
        self.set(self.ticks, 0xffffffef)
        self.run()
        self.messages()
        assert self.state()[0] == 8
        self.run(self.p["idleMs"]-1)
        assert not self.messages()
        self.run(1, 11000)
        assert self.messages()[-1][2][0] == 0
        self.silent()

    def exercise(self):
        key = self.p["key"].encode()
        assert self.send(packet(1))[0] == (0x81,0,key)
        assert self.send(packet(2,data=b"0"*12))[0] == (0x83,0,b"\1")
        self.send(packet(2,data=key))
        arm = packet(3,data=key)
        if self.p["keyPin"]:
            assert self.send(arm)[0] == (0x83,0,b"\2")
        assert self.send(packet(5,1,b"x"))[0] == (0x83,1,b"\2")
        self.silent()
        # Feed RX bytes on every port before allowing any transmit.
        raw = b"\0\xa5\x5a\xff\x7e\x81"
        for e in self.ser:
            a = addr(e)
            for c in raw:
                self.set(a+self.rx-UART,c)
                self.set(a+self.status-UART,0xe0)
                self.irq(self.irq_for(e))
                self.set(a+self.status-UART,0xc0)
        if self.can:
            self.set(BX+0x1b0, (0x1abcdef1<<3)|4)
            self.set(BX+0x1b4, len(raw))
            self.u.mem_write(BX+0x1b8,raw)
            self.set(BX+12,1)
            self.irq(30 if self.f0 else 20)
        self.run(4,11000)
        events = self.messages()
        assert len(events)==len(self.p["ports"]), events
        for kind,i,b in events:
            assert kind == 0x90 and b[6:].endswith(raw)
            if self.p["ports"][i-1]["type"]=="can":
                assert b[6:11]==struct.pack("<IB",0x9abcdef1,len(raw))
        self.run(28)
        if self.p["keyPin"]:
            self.set(self.key,0)
            self.run()
            self.run(27)
            self.set(self.key,65535)
            self.run()
            self.run(27)
            assert self.messages()[-1][2][0]&2
        assert self.send(arm)[-1][2][0]&1
        self.run(20)
        for e in self.ser:
            if "en" in e:
                assert self.gpio[pin(e["en"])]==int(e["type"]!="485")
        if self.can:
            assert not self.get(BX+0x1c)&(1<<31)
            if self.can.get("en"):
                assert self.gpio[pin(self.can["en"])]==0
        # Truncated/invalid checksum must not start any transmission.
        x = packet(5,1,raw)
        assert not self.send(x[:-1]+bytes([x[-1]^0xff]))
        for e in self.ser:
            a, i = addr(e), e["i"]+1
            assert not self.send(packet(5,i,raw))
            if e["type"]=="485":
                assert self.gpio[pin(e["en"])]==1
            for _ in raw:
                self.irq(self.irq_for(e))
            if e["type"]=="485":
                assert self.gpio[pin(e["en"])]==1
            assert self.observed[a] == raw
            self.irq(self.irq_for(e))
            if e["type"]=="485":
                assert self.gpio[pin(e["en"])]==0
            self.run()
            out = self.messages()
            assert out[0][:2]==(0x91,i) and out[0][2][6:]==raw
        if self.can:
            i = self.can["i"]+1
            for ident in (0x123,0x9abcdef1):
                payload = struct.pack("<IB",ident,len(raw))+raw
                assert not self.send(packet(5,i,payload))
                expected = (ident & 0x1fffffff)<<3|5 if ident>>31 else ident<<21|1
                assert self.get(BX+0x180)==expected
                assert self.u.mem_read(BX+0x188, len(raw))==raw
                self.tsr = (1 << 26) | 3
                self.run()
                out = self.messages()
                assert out[0][:2]==(0x91,i) and out[0][2][6:]==payload
            assert self.send(packet(5,i,struct.pack("<IB",0x800,0))) == [(0x83,i,b"\3")]
            assert not self.send(packet(5,i,payload))
            self.tsr = (1 << 26) | 9
            self.run()
            assert self.messages() == [(0x83,i,b"\5")]
        state = self.send(packet(2,data=key))[-1][2]
        assert state[0]&5 == 5 and struct.unpack_from("<I",state,10)[0]>=1
        self.run(self.p["idleMs"]-1)
        assert not self.messages()
        self.run(1,8000)
        assert not self.messages()[-1][2][0]&1
        self.silent()
        assert self.send(packet(5,1,b"x"))[0] == (0x83,1,b"\2")
        print(self.p["mcu"], self.p["key"], len(events), "ports OK")


def library(path):
    """Check the same firmware bytes a user would download for each board."""
    rows = json.loads((path/"records.json").read_text(encoding="utf-8"))
    table = {r["key"] if isinstance(r["key"], str) else "c%03d" % r["key"]: r for r in rows}
    assert len(table) == len(rows) > 0
    hashes = {}
    for line in (path/"SHA256SUMS.txt").read_text(encoding="utf-8").splitlines():
        sha, rel = line.split("  ", 1)
        assert rel not in hashes
        hashes[rel] = sha
    for item in sorted((path/"projects").glob("*/*-link-*.zip")):
        key = item.parent.name.split("-", 1)[0]
        assert key in table, item
        info = table.pop(key)
        assert hashlib.sha256(item.read_bytes()).hexdigest() == hashes[item.relative_to(path).as_posix()]
        with zipfile.ZipFile(item) as z:
            m = json.loads(z.read("manifest.json"))
            assert m["hub"]["key"] == info["firmware"]["profile"]
            assert m["fileSha256"] == info["firmware"]["fileSha256"]
            assert m["gerberSha256"] == info["native"]["gerberSha256"]
            assert m["mcu"] == info["mcu"]
        main(item)
    assert not table, "missing images: " + repr(list(table))
    print(len(rows), "verified configurations")


def main(path):
    if path.is_dir() and (path/"records.json").is_file():
        return library(path)
    if path.is_dir():
        data = (path/"app.bin").read_bytes()
        p = json.loads((path/"profile.json").read_text(encoding="utf-8"))
    else:
        with zipfile.ZipFile(path) as z:
            m = json.loads(z.read("manifest.json"))
            data = z.read(m["file"])
            assert hashlib.sha256(data).hexdigest()==m["fileSha256"]
            p = m["hub"]
    Hub(data,p).faults()
    Hub(data,p).exercise()


if __name__ == "__main__":
    assert __debug__ and sys.argv[1:], "pass a library directory or one or more hub image ZIPs"
    for name in sys.argv[1:]:
        main(Path(name))
