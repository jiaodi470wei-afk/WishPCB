"""Exercise bxCAN acknowledgement failures in the packaged ARM firmware.

python -B test/hub-can-fault.py LIBRARY [--keys ends quiet c001]

Unicorn runs the BIN's real foreground and IRQ handlers. We supply MSR.INAK,
UART data and virtual ticks. Poll counts are not hardware timing measurements.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import runpy
from zipfile import ZipFile

sim = runpy.run_path(str(Path(__file__).with_name("hub-mcu.py")))
Hub, BX, UART, addr, packet, pin = (sim[k] for k in ("Hub", "BX", "UART", "addr", "packet", "pin"))
MSR, BTR = BX + 4, BX + 0x1c
TICK_STEP = 128  # artificial, independent of CPU speed


class FaultHub(Hub):
    forced = None
    guard = False

    def check_outputs(self):
        for p in self.p["ports"]:
            if p.get("en"):
                assert self.gpio[pin(p["en"])] == int(p["type"] == "can"), p["en"]

    def on_write(self, u, event, a, size, v, arg):
        super().on_write(u, event, a, size, v, arg)
        if self.guard:
            assert not (a == BX + 0x180 and v & 1), "unexpected CAN transmit request"
            if self.pa <= a < self.pa + 2048:
                self.check_outputs()

    def can_read(self, u, event, a, size, val, arg):
        if a != MSR or self.forced is None:
            return super().can_read(u, event, a, size, val, arg)
        # On revoke, even an in-flight 485 transfer must have its driver off
        # before the first wait. The CAN S pin is active high for silence.
        if not self.guard:
            self.check_outputs()
            self.modes(False)
            self.guard = True
        self.set(MSR, self.forced)
        if self.forced != (self.get(BX) & 1):
            self.polls += 1
            limit = 2 * TICK_STEP if self.clocked else 8192
            assert self.polls <= limit, ("CAN acknowledgement deadline exceeded", self.polls, limit)
            if self.clocked and not self.polls % TICK_STEP:
                self.set(self.ticks, self.get(self.ticks) + 1)

    def receive_during_wait(self):
        expected = {}
        for e in self.ser:
            a, i = addr(e), e["i"] + 1
            expected[i] = bytes((0xa5, 0x5a, i, 0xff))
            for octet in expected[i]:
                self.set(a + self.rx - UART, octet)
                self.set(a + self.status - UART, 0xe0)
                self.irq(self.irq_for(e))
                self.set(a + self.status - UART, 0xc0)
        return expected

    def consent(self):
        if self.p.get("keyPin"):
            self.press(True)
            self.press(False)
            assert self.state()[0] & 7 == 2

    def block(self, code, inak, clocked):
        self.forced, self.clocked, self.polls = inak, clocked, 0
        self.guard = code == 3
        if code is None:  # Simulate expiry without a stop packet from the host.
            self.set(self.ticks, self.get(self.ticks) + self.p["idleMs"])
        else:
            raw = self.arm if code == 3 else packet(4)
            self.commands.extend(raw)
            for _ in raw:
                self.irq(self.host)
        for _ in range(64):
            self.run(0, 512)
            if self.polls:
                break
        assert self.polls and self.guard, "firmware did not enter the expected CAN transition"
        expected = self.receive_during_wait()
        self.run(0, 160000)
        assert self.polls == (2 * TICK_STEP if clocked else 8192)
        reply = self.messages()
        if code == 3:
            assert reply.pop(0) == (0x83, 0, b"\x06"), "expected CAN fault rejection"
        assert len(reply) == 1 and reply[0][:2] == (0x82, 0)
        assert reply[0][2][0] == (0x10 if code is None else 0x18), "expected CAN fault without consent"
        assert self.get(BX) & 1, "controller must stay in initialization request"
        self.check_outputs()
        self.modes(False)
        # No more RX interrupts. The foreground must drain every UART, even
        # though INAK is still forced and the hardware fault has not cleared.
        self.run(4, 20000)
        events = self.messages()
        assert len(events) == len(expected)
        assert {(t, i, b[6:]) for t, i, b in events} == {(0x90, i, v) for i, v in expected.items()}
        assert self.state()[0] == 0x18
        for p in self.p["ports"]:
            data = bytes(5) if p["type"] == "can" else b"x"
            i = p["i"] + 1
            assert self.send(packet(5, i, data)) == [(0x83, i, b"\x02")]
        self.forced = None
        assert self.state()[0] & 7 == 0
        if self.p.get("keyPin"):
            assert self.send(self.arm)[0] == (0x83, 0, b"\x02"), "stale consent accepted"
        self.check_outputs()
        self.modes(False)
        assert not self.observed
        return self.polls

    def activate(self):
        self.consent()
        self.guard = False
        assert self.send(self.arm)[-1][2][0] == 9
        self.run(12)
        assert self.state()[0] == 13
        self.modes(True)
        assert not self.get(BTR) & (1 << 31)
        for p in self.p["ports"]:
            if p.get("en"):
                assert self.gpio[pin(p["en"])] == int(p["type"] not in ("can", "485"))

    def exercise_fault(self):
        key = self.p["key"].encode()
        self.arm = packet(3, data=key)
        assert self.send(packet(1))[0] == (0x81, 0, key)
        self.run(30)
        assert self.state()[0] == 8
        self.consent()
        enter = self.block(3, 0, True)
        self.consent()
        leave = self.block(3, 1, False)
        revocations = {}
        for reason, code in (("revokePolls", 4), ("expiryPolls", None)):
            self.activate()
            for p in self.ser:
                if p["type"] == "485":
                    self.set(addr(p) + self.status - UART, 0)
                    assert not self.send(packet(5, p["i"] + 1, b"busy"))
                    assert self.gpio[pin(p["en"])] == 1
            revocations[reason] = self.block(code, 1, True)
        self.activate()
        assert self.send(packet(4))[-1][2][0] == 8
        self.silent()
        return dict(enterPolls=enter, frozenExitPolls=leave, **revocations,
                    virtualMs=2, idleMs=self.p["idleMs"], serialPorts=len(self.ser),
                    keyRequired=bool(self.p.get("keyPin")))


def verify(path, row):
    with ZipFile(path) as z:
        m = json.loads(z.read("manifest.json"))
        data = z.read(m["file"])
    profile = m["hub"]
    assert sha256(data).hexdigest() == m["fileSha256"]
    release = path.parent / "firmware-release.json"
    if release.is_file():
        meta = json.loads(release.read_text("utf-8"))
        assert (meta["id"], meta["profile"]) == (m["project"], profile["key"])
    if row:
        assert profile["mcu"] == row["mcu"] and profile["key"] == row["firmware"]["profile"]
        assert m["fileSha256"] == row["firmware"]["fileSha256"]
        assert m["gerberSha256"] == row["native"]["gerberSha256"]
    assert any(e["type"] == "can" for e in profile["ports"]), "requires a CAN project"
    result = FaultHub(data, profile).exercise_fault()
    return dict(profile=profile["key"], fileSha256=m["fileSha256"], **result)


def targets(folder, keys):
    if folder.is_file():
        assert not keys or len(keys) == 1
        yield keys[0] if keys else folder.stem, folder, None
        return
    pending = set(keys or [])
    records = folder / "records.json"
    if records.is_file():
        for row in json.loads(records.read_text("utf-8")):
            key = row["key"]
            name = f"c{key:03d}" if isinstance(key, int) else key
            if (keys and name not in pending) or not any(e[0] == "can" for e in row["ports"]):
                continue
            path, = (folder / "projects").glob(name + "-*/*-link-*.zip")
            pending.discard(name)
            yield name, path, row
    else:
        # Individual firmware releases before the library is sealed.
        subdirs = sorted((folder / "projects").iterdir()) if (folder / "projects").is_dir() else [folder]
        for sub in subdirs:
            name = sub.name.split("-")[0]
            if keys and name not in pending:
                continue
            path, = sub.glob("*-link-*.zip")
            with ZipFile(path) as z:
                profile = json.loads(z.read("manifest.json"))["hub"]
            if any(p["type"] == "can" for p in profile["ports"]):
                pending.discard(name)
                yield name, path, None
    assert not pending, ("unknown keys or no CAN", sorted(pending))


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("assertions required")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("library", nargs="?", type=Path)
    parser.add_argument("--folder", type=Path)
    parser.add_argument("--keys", nargs="+")
    args = parser.parse_args()
    if bool(args.folder) == bool(args.library):
        parser.error("specify a library or firmware ZIP once")
    count = 0
    for name, path, row in targets(args.library or args.folder, args.keys):
        try:
            print(json.dumps(dict(case=name, **verify(path, row))), flush=True)
        except Exception as exc:
            raise RuntimeError(name) from exc
        count += 1
    assert count, "no CAN projects"
