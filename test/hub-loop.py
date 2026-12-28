"""Browser-to-ARM firmware loop, with virtual peripherals and no real serial port.

The browser runs the actual ZIP's link.html. The Python bridge only moves
bytes through the BIN's USART1 interrupts. It does not create status,
reply or log packets. Synthetic events enter through the other peripherals.
Requires Playwright, Unicorn 2.1 and the ZIPs of the chosen projects.
"""
import argparse
import csv
import hashlib
import io
import json
import runpy
import tempfile
import zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright

sim = runpy.run_path(str(Path(__file__).with_name("hub-mcu.py")))
Hub, UART, BX, addr, pin = (sim[n] for n in ("Hub", "UART", "BX", "addr", "pin"))
RX_SAMPLE = bytes.fromhex("00 A5 5A 7E FF")
TX_SAMPLE = bytes.fromhex("A5 5A FF 00 11")

class Wire(Hub):
    """Emulate GPIO edges, external RX and TX completion, not a second protocol."""
    def __init__(self, data, profile):
        super().__init__(data, profile)
        self.writes = []
        self.transmitted = []
        self.silent()
        self.errors = []

    def messages(self):
        for _ in range(2500):
            if not self.uart[self.ctrl] & 128:
                break
            self.irq(self.host)
        else:
            raise RuntimeError("host TX did not drain")
        raw = bytes(self.response)
        self.response.clear()
        return raw

    def receive(self):
        # One extended CAN frame and a burst on every physical UART.
        self.run(35)
        for e in self.ser:
            a = addr(e)
            for ch in RX_SAMPLE:
                self.set(a+self.rx-UART, ch)
                self.set(a+self.status-UART, 0xe0)
                self.irq(self.irq_for(e))
                self.set(a+self.status-UART, 0xc0)
        if self.can:
            self.set(BX+0x1b0, (0x1abcdef1<<3)|4)
            self.set(BX+0x1b4, len(RX_SAMPLE))
            self.u.mem_write(BX+0x1b8, RX_SAMPLE)
            self.set(BX+12, 1)
            self.irq(30 if self.f0 else 20)
        self.run(4, 20000)
        self.silent()
        return list(self.messages())

    def permit(self):
        return list(self.press(True)+self.press(False))

    def complete(self, number):
        e=self.p["ports"][number-1]
        if e["type"]=="can":
            # Check an extended outbound frame in the actual CAN mailbox.
            assert self.get(BX+0x180) == (0xabcde<<3)|5
            assert self.get(BX+0x184) == len(TX_SAMPLE)
            assert self.u.mem_read(BX+0x188,len(TX_SAMPLE))==TX_SAMPLE
            self.tsr = (1<<26)|3
        else:
            if e.get("en"):
                assert self.gpio[pin(e["en"])]==1
            for _ in TX_SAMPLE:
                self.irq(self.irq_for(e))
            assert self.observed[addr(e)]==TX_SAMPLE
            self.irq(self.irq_for(e))
            if e.get("en"):
                assert self.gpio[pin(e["en"])]==int(e["type"]!="485")
        self.run(3,12000)
        self.transmitted.append(number)
        return self.messages()

    def exchange(self, stream):
        try:
            raw=bytes(stream)
            self.writes.append(raw[2])
            reply=self.send(raw)
            if raw[2]==5:
                reply+=self.complete(raw[3])
            self.run(18)
            return list(reply+self.messages())
        except Exception as ex:
            self.errors.append(repr(ex))
            raise

    def timeout(self):
        self.run(self.p["idleMs"]+1,12000)
        self.silent()
        return list(self.messages())


# A local test port, with arbitrary stream boundaries crossing both headers
# and payloads. No request can reach the computer's hardware serial API.
FAKE = """
(() => {
  let readable
  const feed=bytes=>{
    if(!bytes.length)return
    for(let i=0;i<bytes.length;i+=3)readable.enqueue(new Uint8Array(bytes.slice(i,i+3)))
  }
  window.receiveOnBench=async fn=>feed(await window[fn]())
  const virtual={
    readable:new ReadableStream({start(stream){readable=stream}}),
    writable:new WritableStream({async write(data){feed(await window.wire(Array.from(data)))}}),
    open:async e=>{
      if(e.baudRate!==921600||e.dataBits!==8||e.stopBits!==1||e.parity!=='none')throw Error('host setup')
    },
    close:async()=>{}
  }
  Object.defineProperty(navigator,'serial',{value:{requestPort:async()=>virtual}})
})()
"""

def project(path):
    with zipfile.ZipFile(path) as z:
        m=json.loads(z.read("manifest.json"))
        data=z.read(m["file"])
        client=z.read("link.html")
        assert hashlib.sha256(data).hexdigest()==m["fileSha256"]
        assert hashlib.sha256(client).hexdigest()==m["viewerSha256"]
        return m["hub"],data,client

def scenario(browser, path, wrong=None):
    profile, image, html=project(path)
    if wrong:
        other, _, html=project(wrong)
        assert profile["key"]!=other["key"]
    wire=Wire(image,profile)
    page=browser.new_page(viewport={"width":1450,"height":960}, accept_downloads=True)
    page.on("pageerror", lambda ex:wire.errors.append(str(ex)))
    page.set_default_timeout(7000)
    page.expose_function("wire",wire.exchange)
    page.expose_function("inject",wire.receive)
    page.expose_function("permitKey",wire.permit)
    page.expose_function("expire",wire.timeout)
    page.add_init_script(FAKE)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            client=Path(tmp)/"link.html"
            client.write_bytes(html)
            page.goto(client.as_uri())
            page.click("#connect")
            if wrong:
                page.wait_for_function("document.querySelector('#notice').textContent.includes('不匹配')")
                assert page.is_disabled("#submit") and wire.writes==[1]
                wire.silent()
                return {"mismatchBlocked":True}
            page.wait_for_function("document.querySelector('#state').textContent==='已连接'")
            assert page.is_disabled("#submit")
            page.evaluate("receiveOnBench('inject')")
            count=len(profile["ports"])
            page.wait_for_function("n=>document.querySelectorAll('#rows tr').length===n",arg=count)
            if profile["keyPin"]:
                assert page.is_disabled("#allow")
                page.evaluate("receiveOnBench('permitKey')")
            page.wait_for_function("!document.querySelector('#allow').disabled")
            page.click("#allow")
            page.wait_for_function("!document.querySelector('#submit').disabled")
            for i,e in enumerate(profile["ports"],1):
                page.select_option("#target",str(i))
                if e["type"]=="can":
                    page.select_option("#format","ext")
                    page.fill("#canid","ABCDE")
                page.fill("#data",TX_SAMPLE.hex(" "))
                page.click("#submit")
                page.wait_for_function("n=>document.querySelectorAll('#rows tr').length===n",arg=count+i)
            assert wire.transmitted==list(range(1,count+1))
            with page.expect_download() as log:
                page.click("#save")
            # This CSV is transient simulated traffic and is never published
            # as a physical capture.
            raw=Path(log.value.path()).read_text(encoding="utf-8-sig")
            rows=list(csv.DictReader(io.StringIO(raw)))
            assert len(rows)==2*count
            for d,expected in [("RX", RX_SAMPLE),("TX", TX_SAMPLE)]:
                selected=[r for r in rows if r["direction"]==d]
                assert {r["port"] for r in selected}=={"P"+str(i+1) for i in range(count)}
                for r in selected:
                    assert r["profile"]==profile["key"] and bytes.fromhex(r["payload_hex"])==expected
                    if r["format"]=="EXT":
                        assert int(r["id_hex"],16)==(0xabcde if d=="TX" else 0x1abcdef1)
            assert sorted(int(r["sequence"]) for r in rows)==list(range(len(rows)))
            # Advance the emulated timer past the deadline with no further host
            # traffic, then let the UI observe the wire-level revocation.
            page.evaluate("receiveOnBench('expire')")
            page.wait_for_function("document.querySelector('#submit').disabled")
            assert page.is_disabled("#submit") and 3 in wire.writes
            wire.silent()
            page.click("#connect")
            page.wait_for_function("!document.getElementById('demo').disabled")
            assert not wire.errors,wire.errors
            return {"model":profile["mcu"],"profile":profile["key"],"ports":count,"csvRows":len(rows),
                    "rx":count,"tx":count,"expiryMs":profile["idleMs"],"source":"virtual-peripherals"}
    except Exception:
        print("failed",path.name,wire.writes[-10:],wire.errors,page.inner_text("#notice")[:240])
        raise
    finally:
        page.close()


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder",type=Path)
    parser.add_argument("--channel",default=None)
    parser.add_argument("--all",action="store_true",help="include matrix projects")
    args=parser.parse_args()
    targets=sorted((args.folder/"projects").glob("*/*-link-*.zip"))
    if not args.all:
        targets=[t for t in targets if not t.parent.name.startswith("c") or not t.parent.name[1].isdigit()]
    assert __debug__ and targets
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=args.channel,headless=True)
        for path in targets:
            print(json.dumps({"case":path.parent.name.split("-")[0],**scenario(browser,path)}))
        if len(targets)>=2:
            print(json.dumps(scenario(browser,targets[0],targets[-1])))
        browser.close()
