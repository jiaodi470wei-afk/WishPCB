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
    requests = 0
    starts = 0
    aborts = 0
    crossing = None

    def check_outputs(self):
        for p in self.p["ports"]:
            if p.get("en"):
                assert self.gpio[pin(p["en"])] == int(p["type"] == "can"), p["en"]

    def on_write(self, u, event, a, size, v, arg):
        super().on_write(u, event, a, size, v, arg)
        if a == BX:
            assert not v & 64 and v & 16  # no automatic recovery or retransmission
            self.starts += int(bool(v & 1))
        if a == BX + 0x180 and v & 1:
            self.requests += 1
        if a == BX + 8 and v & 128:
            self.aborts += 1
        if self.guard:
            assert not (a == BX + 0x180 and v & 1), "unexpected CAN transmit request"
            if self.pa <= a < self.pa + 2048:
                self.check_outputs()

    def can_read(self, u, event, a, size, val, arg):
        if a == BX + 8 and self.crossing is not None:
            # Return the original in-flight status to this read. The mailbox
            # completes and SysTick advances before the next instruction.
            # The new result must be visible at the next TSR read.
            super().can_read(u, event, a, size, val, arg)
            self.tsr = self.crossing
            self.crossing = None
            self.set(self.ticks, (self.get(self.ticks) + 1) & 0xffffffff)
            return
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
            if self.background is not None:
                tick = self.get(self.ticks)
                assert tick not in self.background, "recovery may poll only once per tick"
                self.background.add(tick)
                return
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
        self.background = None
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
        if code == 3:
            assert self.get(BX) & 1, "failed active mode must not enable later"
        else:
            assert not self.get(BX) & 1 and self.get(BTR) & (1 << 31), "wait in silent mode"
        self.check_outputs()
        self.modes(False)
        # No more RX interrupts. The foreground must drain every UART, even
        # though INAK is still forced and the hardware fault has not cleared.
        self.background = set()
        self.run(4, 20000)
        assert len(self.background) == int(code != 3)
        events = self.messages()
        assert len(events) == len(expected)
        assert {(t, i, b[6:]) for t, i, b in events} == {(0x90, i, v) for i, v in expected.items()}
        assert self.state()[0] == 0x18
        for p in self.p["ports"]:
            data = bytes(5) if p["type"] == "can" else b"x"
            i = p["i"] + 1
            assert self.send(packet(5, i, data)) == [(0x83, i, b"\x02")]
        self.forced = None
        assert self.state()[0] == 0x18
        before = self.starts
        if code == 3:
            self.run(233)
            assert self.starts == before and self.state()[0] == 0x18  # no tight retries
            self.run(14)
            assert self.starts == before + 1, "retry silent mode without host command"
        else:
            self.run(1)
            assert self.starts == before, "synchronization must not restart"
        self.recovered()
        assert not self.observed
        return self.polls

    def recovered(self):
        updates = self.messages()
        assert len(updates) == 1 and updates[0][:2] == (0x82, 0) and updates[0][2][0] == 8, updates
        self.check_outputs()
        self.modes(False)
        self.silent()
        assert self.get(BX+0x14) == 2, "FIFO0 interrupt missing"
        if self.p.get("keyPin"):
            assert self.send(self.arm)[0] == (0x83, 0, b"\x02"), "stale consent accepted"
        self.set(BX + 0x1b0, 0x321 << 21)
        self.set(BX + 0x1b4, 1)
        self.set(BX + 0x1b8, 0x5a)
        self.set(BX + 12, 1)
        self.irq(30 if self.f0 else 20)
        self.run(0, 12000)
        rx = self.messages()
        assert len(rx) == 1 and rx[0][:2] == (0x90, self.can["i"] + 1)
        assert rx[0][2][6:] == b"\x21\x03\x00\x00\x01\x5a"
        self.set(BX + 12, 0)

    def bus_off(self):
        self.activate()
        i = self.can["i"] + 1
        count = self.requests
        assert not self.send(packet(5, i, bytes(5)))
        self.set(BX + 0x18, 4)
        self.run(1, 16000)
        events = self.messages()
        assert (0x83, i, b"\x07") in events and (0x83, i, b"\x06") in events
        assert events[-1][2][:2] == b"\x18\x04"
        self.guard = True
        starts = self.starts
        self.silent()
        self.modes(False)
        # BOFF stays high for more than two retry intervals. Do not re-enter
        # initialization or a busy bus may never reach 128 x 11 recessive bits.
        for _ in range(3):
            self.run(215)
            assert self.state()[0] == 0x18
            assert self.starts == starts and not self.get(BX) & 1
            assert self.send(self.arm)[0][0] == 0x83
            assert self.send(packet(5, i, bytes(5))) == [(0x83, i, b"\x02")]
        if self.p.get("keyPin"):
            self.press(True)
            assert self.state()[0] == 0x18
        self.set(BX + 0x18, 0)
        self.run(1)
        self.recovered()
        if self.p.get("keyPin"):
            assert self.state()[0] == 8
            self.press(False)
        assert self.starts == starts and self.requests == count + 1

    def tick_boundary(self):
        self.activate()
        i = self.can["i"] + 1
        data = b"\x36\x01\x00\x00\x01\x44"
        for abort_first in (True, False):
            for success in (True, False):
                count, aborts = self.requests, self.aborts
                before = self.state()[-1]
                assert not self.send(packet(5, i, data))
                if abort_first:
                    self.run(100, 12000)
                    assert self.aborts == aborts + 1
                    self.run(9, 12000)
                else:
                    self.run(99, 12000)
                assert not self.messages()
                self.crossing = (1 << 26) | (3 if success else 1)
                self.run(0, 16000)
                reply = self.messages()
                assert self.crossing is None, "firmware did not sample the mailbox"
                assert self.requests == count + 1 and self.aborts == aborts + int(abort_first)
                if success:
                    assert len(reply) == 1 and reply[0][:2] == (0x91, i) and reply[0][2][6:] == data, reply
                else:
                    assert reply == [(0x83, i, b"\x05")], reply
                now = self.state()
                assert now[0] == 13 and now[-1] == before + int(not success)
                self.modes(True)
        assert self.send(packet(4))[-1][2][0] == 8
        self.silent()

    def cancel_race(self):
        self.activate()
        i = self.can["i"] + 1
        data = b"\x31\x01\x00\x00\x01\xab"
        for outcome in ("success", "failure", "unknown"):
            count, aborts = self.requests, self.aborts
            before = self.state()[-1]
            assert not self.send(packet(5, i, data))
            self.run(99)
            assert self.aborts == aborts and not self.messages()
            self.run(1)
            assert self.aborts == aborts + 1 and not self.messages()
            self.run(9)
            assert not self.messages() and self.requests == count + 1
            if outcome != "unknown":
                self.tsr = (1 << 26) | (3 if outcome == "success" else 1)
            self.run(1, 16000)
            reply = self.messages()
            if outcome == "success":
                assert len(reply) == 1 and reply[0][:2] == (0x91, i) and reply[0][2][6:] == data
                assert self.state()[-1] == before
            elif outcome == "failure":
                assert reply == [(0x83, i, b"\x05")] and self.state()[-1] == before + 1
            else:
                assert reply[0] == (0x83, i, b"\x07") and reply[-1][2][0] == 8, reply
                assert self.state()[-1] == before + 1
                self.silent()
                self.modes(False)
            assert self.requests == count + 1, "must not retransmit"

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
        self.bus_off()
        self.tick_boundary()
        self.cancel_race()
        return dict(enterPolls=enter, frozenExitPolls=leave, listenRecovery=True,
                    busOffRecovery=True, cancelOutcomes=3, tickBoundaries=4, **revocations,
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
