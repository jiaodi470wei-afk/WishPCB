from pathlib import Path
from playwright.sync_api import sync_playwright
import csv,io
import argparse

parser=argparse.ArgumentParser(description='Run offline browser tests against the exported hub-cases.mjs primary console. No devices are opened.')
parser.add_argument('page',type=Path,help='path to firmware/link.html for the primary design')
parser.add_argument('--channel',default=None,help='optional Chromium channel such as msedge')
parser.add_argument('--screenshots',type=Path,help='optional output directory')
args=parser.parse_args()
page=args.page.resolve(strict=True)
if args.screenshots: args.screenshots.mkdir(parents=True,exist_ok=True)
with sync_playwright() as pw:
    b=pw.chromium.launch(channel=args.channel,headless=True)
    for wrong in [False,True]:
        p=b.new_page(viewport={'width':1440,'height':965},accept_downloads=True)
        p.set_default_timeout(9000)
        errors=[]
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.add_init_script("""
          const sent=window.sent=[]
          window.serialFake={
            readable:new ReadableStream({start(controller){window.input=controller}}),
            writable:new WritableStream({write(data){
              sent.push(Array.from(data))
              if(data[2]===1)feed(0x81,0,wrong?new TextEncoder().encode('999999999999'):key)
              if(data[2]===2)feed(0x82,0,[8|(window.armed?5:2),0,1,1,...new Array(18).fill(0)])
              if(data[2]===3)window.armed=true
              if(data[2]===4)window.armed=false
              if(data[2]===5)feed(0x91,data[3],[0,0,2,1,0,0,...data.slice(5,-2)])
            }}),
            open:async o=>{if(o.baudRate!==921600)throw Error('baud')},close:async()=>{}
          }
          Object.defineProperty(navigator,'serial',{value:{requestPort:async()=>serialFake}})
          window.feed=(c,i,data)=>{const f=packet(c,i,data);input.enqueue(f.slice(0,4));input.enqueue(f.slice(4))}
        """)
        p.goto(page.as_uri())
        p.evaluate('(v)=>window.wrong=v',wrong)
        assert not errors,errors
        if not wrong:
            p.click('#demo')
            assert p.locator('#rows tr').count()==96
            if args.screenshots: p.screenshot(path=args.screenshots/'app.png',full_page=True)
            p.set_viewport_size({'width':390,'height':858})
            assert p.evaluate('document.documentElement.scrollWidth')<=390
            if args.screenshots: p.screenshot(path=args.screenshots/'mobile.png',full_page=True)
            p.set_viewport_size({'width':1440,'height':965})
            p.locator('.endpoint').first.click()
            p.select_option('#dir','RX')
            p.fill('#query','AA 55')
            assert p.locator('#rows tr').count()>2
            with p.expect_download() as dl:p.click('#save')
            rows=list(csv.reader(io.StringIO(Path(dl.value.path()).read_text(encoding='utf-8-sig'))))
            assert len(rows)>2 and all(r[0]=='DEMO' and r[4]=='P1' and r[6]=='RX' and 'AA 55' in r[-1] for r in rows[1:])
            print('offline, filter, CSV, small screen OK',len(rows))
        p.click('#connect')
        if wrong:
            p.wait_for_function("document.getElementById('notice').textContent.includes('不匹配')")
            assert len(p.evaluate('sent'))==1 and p.is_disabled('#submit')
            print('profile mismatch blocked')
        else:
            p.wait_for_function("!document.getElementById('allow').disabled")
            assert p.is_disabled('#submit')
            p.click('#allow')
            p.wait_for_function("!document.getElementById('submit').disabled")
            p.fill('#data','AA 55 6F')
            p.fill('#canid','800')
            p.click('#submit')
            assert '7FF' in p.inner_text('#notice')
            p.fill('#canid','123')
            p.click('#submit')
            p.wait_for_function("document.querySelector('#rows tr')")
            assert 'AA 55 6F' in p.inner_text('#rows')
            p.select_option('#target','2')
            p.fill('#data','F0 0f')
            p.click('#submit')
            p.wait_for_function("document.querySelectorAll('#rows tr').length===2")
            p.click('#stop')
            assert p.is_disabled('#submit')
            p.click('#connect')
            p.wait_for_function("!document.getElementById('demo').disabled")
            print('handshake, heartbeat, arm, send, disarm, close OK')
        assert not errors,errors
        p.close()
    b.close()
