"""断开时的未确认发送。离线 Edge 运行原包网页，Unicorn 执行原包 ARM BIN。

python -X utf8 -B test/hub-disconnect.py LIBRARY --keys station solo --channel msedge

所有回复都来自固件。夹具仅注入外设事件或丢弃指定字节，不使用物理串口。
网页时钟与单片机计数器独立推进，测试不代表实际 USB 时延。
"""
import argparse
from base64 import b64encode
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import runpy
import sys

sys.dont_write_bytecode = True
revoke = runpy.run_path(str(Path(__file__).with_name('hub-revoke.py')))
loop, frames = revoke['loop'], revoke['frames']
Wire, project, SAMPLE = (loop[k] for k in ('Wire', 'project', 'TX_SAMPLE'))
BX, pin, addr = (loop['sim'][k] for k in ('BX', 'pin', 'addr'))
CASES = ('immediate', 'unplug', 'eof', 'silent', 'noReply', 'keyOnly', 'statusOnly',
         'success', 'lateTx', 'multi')

# Unlike a one-shot fixture, every request gets fresh streams, while the same
# page and emulated board survive the unplug. A real reader sees EOF or error.
SERIAL = """
(() => {
  let tail, count=0
  Object.defineProperty(navigator,'serial',{value:{requestPort:async()=>{
    let sink,broken=false
    const feed=bytes=>{
      if(broken)return
      for(let i=0;i<bytes.length;i+=3)sink.enqueue(Uint8Array.from(bytes.slice(i,i+3)))
    }
    const readable=new ReadableStream({start(c){sink=c}})
    const writable=new WritableStream({async write(data){
      if(broken)throw new DOMException('cable unplugged','NetworkError')
      feed(await window.wire(Array.from(data)))
    }})
    const get=writable.getWriter.bind(writable)
    writable.getWriter=()=>{
      const writer=get(),write=writer.write.bind(writer)
      writer.write=data=>{
        const p=write(data)
        tail=p.catch(()=>{}) // only drain the probe. The app sees the rejection.
        return p
      }
      return writer
    }
    window.pressOnBoard=async()=>feed(await window.permitKey())
    window.unplug=error=>{
      broken=true
      if(error)sink.error(new DOMException('cable unplugged','NetworkError'))
      else sink.close()
    }
    return {readable,writable,open:async conf=>{
      if(conf.baudRate!==921600||conf.dataBits!==8||conf.stopBits!==1||conf.parity!=='none')
        throw Error('unexpected link settings')
      count++
    },close:async()=>{broken=true;count--}}
  }}})
  window.openPorts=()=>count
  window.drainWire=async()=>{
    for(let i=0;i<25;i++){
      const done=tail
      await done
      await new Promise(resolve=>{
        const ch=new MessageChannel()
        ch.port1.onmessage=()=>{ch.port1.close();ch.port2.close();resolve()}
        ch.port2.postMessage(1)
      })
      if(done===tail)return
    }
    throw Error('virtual port did not drain')
  }
})()
"""


class Cable(Wire):
    def __init__(self, image, profile, case, port):
        super().__init__(image, profile)
        self.case, self.number = case, port['i']+1
        self.targets = [p['i']+1 for p in profile['ports']] if case == 'multi' else [self.number]
        self.events = []
        self.pairs = 0
        self.closing = False
        self.delayed = b''

    def complete(self, number):
        assert number in self.targets
        e = self.p['ports'][number-1]
        if self.case in ('success', 'silent', 'lateTx'):
            reply = super().complete(number)
            assert any(kind == 0x91 and raw[3] == number and body.endswith(SAMPLE)
                       for kind, body, raw in frames(reply))
            if self.case == 'lateTx':
                self.delayed = reply
            return reply if self.case == 'success' else b''
        if e['type'] == 'can':
            assert self.get(BX + 0x180) == (0xabcde << 3) | 5
            assert self.get(BX + 0x184) == len(SAMPLE)
            assert self.u.mem_read(BX + 0x188, len(SAMPLE)) == SAMPLE
            assert not self.tsr & 1  # no RQCP, so cancellation cannot prove failure
        else:
            if e.get('en'):
                assert self.gpio[pin(e['en'])] == 1
            self.irq(self.irq_for(e))
            assert self.observed[addr(e)] == SAMPLE[:1]  # interrupted UART burst
        return b''

    def exchange(self, stream):
        try:
            code = stream[2]
            if self.closing and self.case == 'noReply' and code in (4, 1):
                self.writes.append(code)  # cut both directions before the BIN
                return []
            reply = super().exchange(stream)
            if code == 4 and self.delayed:
                # The genuine TX completion arrives while the host is
                # revoking, before its unlinked-status handshake.
                reply = list(self.delayed) + reply
                self.delayed = b''
            items = list(frames(reply))
            for kind, body, packet in items:
                if kind == 0x83:
                    self.events.append((code, packet[3], body[0]))
            if self.closing and code == 1:
                self.pairs += 1
                assert [r[0] for r in items] == [0x81, 0x82]
                assert items[0][1] == self.p['key'].encode() and not items[1][1][0] & 15
                if self.pairs == 1 and self.case == 'keyOnly':
                    return list(items[0][2])
                if self.pairs == 1 and self.case == 'statusOnly':
                    return list(items[1][2])
            return reply
        except Exception as exc:
            self.errors.append(repr(exc))
            raise

    def expire(self):
        self.run(self.p['idleMs'] + 1, 20000)
        reports = [body for kind, body, _ in frames(self.messages()) if kind == 0x82]
        assert reports and not reports[-1][0] & 15, '停止心跳后未撤销'

    def quiet(self):
        self.silent()
        self.modes(False)


def scenario(browser, client, profile, image, port, case):
    wire = Cable(image, profile, case, port)
    number = wire.number
    idle = profile['idleMs']
    pulse = min(400, idle // 4)
    page = browser.new_page(offline=True, accept_downloads=False)
    page.set_default_timeout(6000)
    page.on('pageerror', lambda exc: wire.errors.append(str(exc)))
    page.on('request', lambda r: wire.errors.append(r.url) if r.url.startswith(('http:', 'https:')) else None)
    page.expose_function('wire', wire.exchange)
    page.expose_function('permitKey', wire.permit)
    page.add_init_script(SERIAL)
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    page.clock.install(time=start)
    page.clock.pause_at(start + timedelta(minutes=1))

    def ui():
        return page.evaluate("""() => {
          const el=id=>document.getElementById(id)
          return {connected:el('state').textContent==='已连接',closed:!el('demo').disabled,
            state:el('state').textContent,allow:!el('allow').disabled,tx:!el('submit').disabled,
            note:el('pendingNote').textContent,warn:!el('uncertain').hidden,ports:openPorts(),
            ack:!el('acknowledge').disabled,
            data:el('data').value,id:el('canid').value,rows:el('rows').innerText}
        }""")

    def action(js='void 0'):
        page.evaluate(js)
        page.evaluate('drainWire()')
        assert not wire.errors, wire.errors

    def click(*ids):
        # Issue both clicks in the same call stack. In particular the first
        # disconnect must not wait for the in-flight 05 promise to settle.
        action(';'.join(f"document.getElementById('{i}').click()" for i in ids))

    def step(ms=pulse):
        page.clock.run_for(ms)
        action()

    def warning():
        state = ui()
        assert state['warn'] and page.locator('#uncertain').is_visible(), state
        assert sorted(int(v) for v in re.findall(r'P(\d+)', state['note'])) == sorted(wire.targets), state
        assert page.locator('#pendingNote').is_visible(), state
        assert not state['allow'] and not state['tx'] and not state['data'] and not state['id'], state
        assert 'TX' not in state['rows'], state

    def reconnect():
        before = len(wire.writes)
        wire.closing = False
        click('connect')
        assert ui()['connected'] and ui()['ports'] == 1, ui()
        if profile['keyPin']:
            action('pressOnBoard()')
        step()
        warning()
        click('allow', 'submit')
        warning()
        assert not set(wire.writes[before:]) & {3, 5}, wire.writes[before:]
        click('acknowledge')
        state = ui()
        assert not state['warn'] and state['allow'] and not state['tx'], state
        assert not state['data'] and not state['id'] and wire.writes.count(5) == len(wire.targets), state
        click('connect')
        assert ui()['closed'] and not ui()['ports'], ui()
        wire.quiet()

    def fill(target):
        page.evaluate("""([n,text])=>{
          const el=id=>document.getElementById(id)
          el('target').value=String(n)
          el('target').dispatchEvent(new Event('change'))
          el('format').value='ext'
          el('canid').value='ABCDE'
          el('data').value=text
        }""", [target, SAMPLE.hex(' ')])

    try:
        page.goto(client)
        assert page.evaluate("typeof window.drainWire==='function' && openPorts()===0"), '虚拟串口未安装'
        click('connect')
        assert ui()['connected'] and not ui()['tx'] and ui()['ports'] == 1, ui()
        if profile['keyPin']:
            action('pressOnBoard()')
        assert ui()['allow'], ui()
        click('allow')
        step()
        assert ui()['tx'] and wire.writes.count(3) == 1, ui()
        if case == 'multi':
            for other in wire.targets:
                if other == number:
                    continue
                fill(other)
                assert ui()['tx'], ui()
                before = len(wire.writes)
                click('submit', 'submit')
                assert not ui()['tx'] and wire.writes[before:] == [5], wire.writes[before:]
        fill(number)
        cut = len(wire.writes)
        wire.closing = True
        if case == 'success':
            click('submit')
            step(180)
            assert 'TX' in ui()['rows'] and wire.transmitted == [number], ui()
            click('connect')
        elif case in ('unplug', 'eof'):
            click('submit')
            action('unplug(true)' if case == 'unplug' else 'unplug(false)')
            assert ui()['closed'] and wire.writes[cut:] == [5], (ui(), wire.writes[cut:])
            wire.expire()
        elif case == 'silent':
            click('submit')
            click('stop')
            assert wire.transmitted == [number] and not wire.events
            assert ui()['connected'] and wire.writes[cut:cut+3] == [5, 4, 1], ui()
            warning()
            cut = len(wire.writes)
            click('connect')
        else:
            if case == 'keyOnly':
                click('submit', 'stop', 'connect')
            else:
                click('submit', 'connect')
            if case in ('immediate', 'multi') and port['type'] == 'can':
                assert wire.events == [(4, number, 7)], ('未捕获 ARM 真实 83/07', wire.events)
            if case in ('noReply', 'statusOnly', 'keyOnly'):
                assert wire.writes[cut:] == [5, 4, 1], wire.writes[cut:]
                if case != 'noReply' and port['type'] == 'can':
                    assert wire.events == [(4, number, 7)], wire.events
                    warning()
                    assert not ui()['ack'], '收到 83/07 且还未完成撤销确认时允许消除提示'
                    click('acknowledge')
                    warning()
                elapsed = 0
                while not ui()['closed'] and elapsed < idle+pulse:
                    assert not ui()['tx'] and not ui()['allow'] and ui()['ports'] == 1, ui()
                    click('allow', 'submit')
                    step()
                    elapsed += pulse
                if case == 'noReply':
                    assert idle <= elapsed <= idle+pulse and wire.pairs == 0, (elapsed, ui())
                    wire.expire()
                else:
                    assert wire.pairs >= 2 and 0 < elapsed < idle, (elapsed, ui())
        commands = wire.writes[cut:]
        if case not in ('unplug', 'eof'):
            pairs = commands if case == 'silent' else commands[1:]
            assert pairs[:2] == [4, 1] and pairs == ([4, 1]*len(pairs))[:len(pairs)], commands
        assert ui()['closed'] and not ui()['ports'], ui()
        assert wire.writes.count(5) == len(wire.targets) and wire.writes.count(3) == 1, wire.writes
        wire.quiet()
        step(pulse*2)
        assert commands == wire.writes[cut:], '断开后又发送了心跳或命令'
        if case in ('success', 'lateTx'):
            assert not ui()['warn'] and not page.locator('#uncertain').is_visible(), ui()
            assert not wire.delayed and wire.transmitted == [number] and 'TX' in ui()['rows'], ui()
        else:
            warning()
            reconnect()
        assert not wire.errors and wire.writes.count(5) == len(wire.targets) and wire.writes.count(3) == 1
        return dict(case=case, ports=wire.targets, mode=port['type'], commands=commands,
                    deviceErrors=wire.events, outcome='confirmed' if case in ('success', 'lateTx') else 'unknown')
    except Exception:
        print(json.dumps(dict(failed=case, port=number, commands=wire.writes, replies=wire.events,
                              ui=ui(), errors=wire.errors), ensure_ascii=False), flush=True)
        raise
    finally:
        page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--keys', nargs='+', default=['station', 'solo'])
    parser.add_argument('--cases', nargs='+', choices=CASES, default=CASES)
    parser.add_argument('--channel', default='msedge')
    args = parser.parse_args()
    if not __debug__:
        parser.error('请启用 Python 断言')
    with loop['sync_playwright']() as pw:
        browser = pw.chromium.launch(channel=args.channel, headless=True)
        try:
            for key in args.keys:
                path, = (args.folder/'projects').glob(key + '-*/*-link-*.zip')
                profile, image, html = project(path)
                port = next((p for p in profile['ports'] if p['type'] == 'can'), profile['ports'][0])
                local = path.parent/'firmware/link.html'
                if local.is_file():
                    assert local.read_bytes() == html
                    client = local.resolve().as_uri()
                else:
                    client = 'data:text/html;charset=utf-8;base64,' + b64encode(html).decode('ascii')
                runs = [scenario(browser, client, profile, image, port, case) for case in args.cases
                        if case != 'multi' or len(profile['ports']) > 1]
                print(json.dumps(dict(project=key, profile=profile['key'], source='virtual-peripherals', runs=runs)),
                      flush=True)
        finally:
            browser.close()


if __name__ == '__main__':
    main()
