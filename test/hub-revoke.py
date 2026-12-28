"""Drop host revoke requests while an actual ZIP's UI drives its emulated ARM BIN.

Use the hub-loop fake only. No physical serial access, native EDA or network.
Browser and MCU time are deliberately independent, not cycle-accurate.
"""
import argparse
import json
import math
import os
import runpy
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
loop = runpy.run_path(str(Path(__file__).with_name("hub-loop.py")))
Wire, FAKE, project = (loop[k] for k in ("Wire", "FAKE", "project"))
BX, pin, packet = (loop["sim"][k] for k in ("BX", "pin", "packet"))
CASES = ("first04", "firstPair", "statusOnly", "keyOnly", "badKey", "allLost", "hidden")

# Observe the virtual writer without touching the ZIP or its timer logic.
# MessageChannel drains the fake's split chunks even while the clock is paused.
PROBE = """
;(() => {
  let tail,hidden=false
  Object.defineProperty(document,'hidden',{get:()=>hidden})
  Object.defineProperty(document,'visibilityState',{get:()=>hidden?'hidden':'visible'})
  window.hideBench=value=>{
    hidden=value
    document.dispatchEvent(new Event('visibilitychange'))
  }
  const request=navigator.serial.requestPort
  navigator.serial.requestPort=async()=>{
    const device=await request()
    const get=device.writable.getWriter.bind(device.writable)
    device.writable.getWriter=()=>{
      const writer=get(),write=writer.write.bind(writer)
      writer.write=data=>(tail=write(data))
      return writer
    }
    return device
  }
  window.drainWire=async()=>{
    for(let i=0;i<25;i++){
      const done=tail
      await done
      await new Promise(resolve=>{
        const c=new MessageChannel()
        c.port1.onmessage=()=>{c.port1.close();c.port2.close();resolve()}
        c.port2.postMessage(1)
      })
      if(done===tail)return
    }
    throw Error('串口写入持续未结束')
  }
})()
"""


def frames(raw):
    raw = bytes(raw)
    while raw:
        code, port, size = raw[2:5]
        data = raw[5:5+size]
        assert raw[:7+size] == packet(code, port, data)
        yield code, data, raw[:7+size]
        raw = raw[7+size:]


class LossyWire(Wire):
    def __init__(self, image, profile):
        super().__init__(image, profile)
        self.case = None
        self.attempts = []
        self.cache = {}
        self.confirmed = False
        self.renewed = False

    def permit(self):
        reply = super().permit()
        for kind, body, raw in frames(reply):
            if kind == 0x82:
                self.cache[body[0] & 15] = raw
        return reply

    def complete(self, number):
        if self.case != "uncertain":
            return super().complete(number)
        assert self.can and number == self.can["i"] + 1
        assert self.get(BX + 0x180) == (0xabcde << 3) | 5
        self.run(100, 12000)
        assert not self.messages()
        self.run(10, 12000)
        reply = self.messages()
        msgs = list(frames(reply))
        assert msgs[0][:2] == (0x83, b"\x07") and msgs[-1][0] == 0x82 and msgs[-1][1][0] == 8
        self.quiet()
        return reply

    def exchange(self, stream):
        code = stream[2]
        if self.case:
            self.attempts.append(code)
            if code in (2, 3, 5) and not self.confirmed:
                self.renewed = True
            if code in (4, 1):
                first = self.attempts.count(code) == 1
                if self.case == "first04" and first and code == 4:
                    return []
                if self.case == "allLost" or self.case == "firstPair" and first:
                    # Replay genuine old status frames, including an unlinked,
                    # already quiet report. None followed a new key response.
                    return list(self.cache[0] + self.cache[8] + self.cache[13])
        reply = super().exchange(stream)
        items = list(frames(reply))
        if not self.case:
            for kind, body, raw in items:
                if kind == 0x82:
                    self.cache[body[0] & 15] = raw
                    if code == 2:
                        self.last_beat = int.from_bytes(body[2:6], "little")
        elif code == 1:
            assert [t[0] for t in items] == [0x81, 0x82]
            assert items[0][1].decode("ascii") == self.p["key"]
            assert not items[1][1][0] & 15
            if self.attempts.count(1) == 1:
                if self.case == "statusOnly":
                    return list(items[1][2])
                if self.case == "keyOnly":
                    # Drop the valid status. Replay the old linked status
                    # and inject CRC-correct malformed flags one at a time.
                    # A check of the linked flag alone must not pass.
                    invalid = b"".join(packet(0x82, data=bytes([flag]) + items[1][1][1:])
                                       for flag in (1, 2, 4))
                    return list(items[0][2] + self.cache[8] + self.cache[13] + invalid)
                if self.case == "badKey":
                    wrong = ("0" if self.p["key"][0] != "0" else "1") + self.p["key"][1:]
                    return list(packet(0x81, data=wrong.encode("ascii")) + items[1][2])
            self.confirmed = True
        return reply

    def active(self):
        self.modes(True)
        if self.can:
            assert not self.get(BX+0x1c) & (1 << 31)
        for p in self.p["ports"]:
            if "en" in p:
                assert self.gpio[pin(p["en"])] == int(p["type"] not in ("can", "485"))

    def quiet(self):
        self.silent()
        self.modes(False)

    def check_expiry(self):
        # No packets reached the BIN after the final heartbeat. Check both
        # sides of the firmware's deadline, independently of the web page.
        elapsed = self.get(self.ticks) - self.last_beat
        left = self.p["idleMs"] - elapsed
        assert left > 1
        self.run(left-1, 12000)
        self.active()
        self.run(1, 12000)
        self.quiet()
        reports = list(frames(self.messages()))
        assert reports and reports[-1][0] == 0x82 and not reports[-1][1][0] & 15


def scenario(browser, client, profile, image, case):
    wire = LossyWire(image, profile)
    idle = profile["idleMs"]
    pulse = min(400, idle // 4)
    page = browser.new_page(offline=True, accept_downloads=False)
    page.set_default_timeout(6000)
    page.on("pageerror", lambda e: wire.errors.append(str(e)))
    page.expose_function("wire", wire.exchange)
    page.expose_function("permitKey", wire.permit)
    page.add_init_script(FAKE + PROBE)
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    page.clock.install(time=start)
    page.clock.pause_at(start + timedelta(minutes=1))

    def action(js):
        page.evaluate(js)
        page.evaluate("drainWire()")
        assert not wire.errors, wire.errors

    def step(ms=pulse):
        page.clock.run_for(ms)
        action("void 0")

    def ui():
        return page.evaluate("""() => {
          const el=id=>document.getElementById(id)
          return {state:el('state').textContent,lock:el('lock').textContent,
            tx:!el('submit').disabled,allow:!el('allow').disabled,closed:!el('demo').disabled}
        }""")

    def pending():
        state = ui()
        assert not state["tx"] and not state["allow"] and not state["closed"], state
        assert state["state"] == "撤销中", state
        before = wire.attempts[:]
        action("document.getElementById('allow').click();document.getElementById('submit').click()")
        assert wire.attempts == before

    try:
        page.goto(client.as_uri())
        action("document.getElementById('connect').click()")
        assert ui()["state"] == "已连接" and not ui()["tx"], ui()
        if profile["keyPin"]:
            action("receiveOnBench('permitKey')")
            assert 10 in wire.cache
        assert ui()["allow"], ui()
        action("document.getElementById('allow').click()")
        step()
        assert ui()["tx"] and 3 in wire.writes and {0, 8, 13} <= wire.cache.keys(), ui()
        wire.active()
        page.evaluate("""sample=>{
          document.getElementById('data').value=sample
          document.getElementById('format').value='ext'
          document.getElementById('canid').value='ABCDE'
        }""",loop["TX_SAMPLE"].hex(" "))
        wire.case = case
        if case == "uncertain":
            # The MCU issues 83/07 then a normal status frame. Keep the
            # outcome visible until the user checks the receiving device.
            page.evaluate("n=>{document.getElementById('target').value=String(n)}", wire.can["i"] + 1)
            action("document.getElementById('submit').click()")
            assert wire.attempts == [5], wire.attempts
            assert page.locator("#uncertain").is_visible()
            assert "可能已发出" in page.inner_text("#pendingNote")
            if profile["keyPin"]:
                action("receiveOnBench('permitKey')")
            step()
            action("document.getElementById('allow').click();document.getElementById('submit').click()")
            assert not ui()["tx"] and not ui()["allow"] and page.locator("#uncertain").is_visible()
            assert not page.locator("#rows tr").count() or "TX" not in page.inner_text("#rows")
            action("document.getElementById('acknowledge').click()")
            assert not ui()["tx"] and ui()["allow"] and not page.locator("#uncertain").is_visible()
            assert wire.attempts.count(5) == 1 and 3 not in wire.attempts
            wire.quiet()
            return {"fault":case, "commands":wire.attempts[:], "outcome":"unknown", "pins":"quiet"}
        blocked = page.evaluate("""hidden=>{
          if(hidden)hideBench(true)
          else document.getElementById('stop').click()
          return ['submit','allow'].every(id=>document.getElementById(id).disabled)
        }""", case == "hidden")
        assert blocked, "未等待设备回复就应先锁住发送和许可"
        action("void 0")
        if case == "allLost":
            pulses = 0
            while not ui()["closed"] and pulses < math.ceil(idle / pulse)+2:
                pending()
                assert wire.attempts == [4, 1] * (pulses+1), wire.attempts[:]
                step()
                pulses += 1
            assert idle <= pulses*pulse <= idle+pulse and ui()["closed"], ui()
            assert not wire.confirmed and not wire.renewed
            assert wire.attempts in ([4, 1]*pulses, [4, 1]*pulses+[4])
            assert not ui()["allow"] and not ui()["tx"]
            wire.check_expiry()
            before = wire.attempts[:]
            step()
            assert wire.attempts == before
        elif case == "badKey":
            assert wire.attempts[:2] == [4, 1] and 2 not in wire.attempts
            assert ui()["closed"] and not wire.confirmed and not wire.renewed
            assert "不匹配" in page.inner_text("#notice")
            wire.quiet()
        else:
            if case in ("firstPair", "keyOnly", "statusOnly"):
                pending()
                assert wire.attempts == [4, 1]
                if case == "firstPair":
                    wire.active()
                else:
                    wire.quiet()
                step()
                assert wire.attempts[:4] == [4, 1, 4, 1], wire.attempts[:]
            if case == "hidden":
                wire.quiet()
                assert not ui()["tx"] and not ui()["allow"]
                step(idle+pulse)
                assert wire.attempts == [4, 1], wire.attempts[:]
                assert not ui()["closed"]
                action("hideBench(false)")
            if 2 not in wire.attempts:
                step()
            if case == "first04" and wire.attempts[:2] == [4, 2]:
                wire.active()
                raise AssertionError("首个 04 丢失后仍发送 02，固件使能尚未撤销")
            assert wire.attempts[:2] == [4, 1] and wire.attempts[-1] == 2, wire.attempts[:]
            assert wire.confirmed and not wire.renewed
            state = ui()
            assert state["state"] == "已连接" and state["lock"] == "只听" and not state["tx"], state
            if profile["keyPin"]:
                assert not state["allow"]
            wire.quiet()
        assert not wire.errors and not ({3, 5} & set(wire.attempts)), wire.errors
        return {"fault":case, "commands":wire.attempts[:], "confirmed":wire.confirmed,
                "watchdogMs":idle if case=="allLost" else None, "pins":"quiet"}
    except Exception:
        print(json.dumps({"failed":case,"commands":wire.attempts,"ui":ui(),"errors":wire.errors},ensure_ascii=False))
        raise
    finally:
        # Complete the simulated disconnect before pagehide can queue a
        # final write to an already-closed Playwright callback channel.
        if not page.is_closed() and not ui()["closed"]:
            action("document.getElementById('connect').click()")
        page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--keys", nargs="+", default=["ends"])
    parser.add_argument("--channel", default=None)
    args = parser.parse_args()
    keys = {k for name in args.keys for k in name.split(",")}
    projects = sorted((args.folder / "projects").glob("*/*-link-*.zip"))
    selected = [(p.parent.name.split("-")[0], p) for p in projects if p.parent.name.split("-")[0] in keys]
    if not __debug__ or {key for key, _ in selected} != keys:
        parser.error("请启用断言并核对工程库中的 --keys 工程名。")
    scratch = Path(__file__).resolve().parents[1] / ".scratch" / "hub" / "revoke36"
    scratch.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as tmp:
        for variable in ("TEMP", "TMP", "TMPDIR"):
            os.environ[variable] = tmp
        tempfile.tempdir = tmp
        with loop["sync_playwright"]() as pw:
            browser = pw.chromium.launch(channel=args.channel, headless=True)
            try:
                for key, path in selected:
                    profile, image, html = project(path)
                    client = Path(tmp) / (key+".html")
                    client.write_bytes(html)
                    cases = CASES + (("uncertain",) if any(e["type"] == "can" for e in profile["ports"]) else ())
                    runs = [scenario(browser, client, profile, image, case) for case in cases]
                    print(json.dumps({"case":key,"profile":profile["key"],"source":"virtual-peripherals","runs":runs}))
            finally:
                browser.close()


if __name__ == "__main__":
    main()
