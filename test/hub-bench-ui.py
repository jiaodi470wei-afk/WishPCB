"""Browser smoke test of bench.html from the primary communication board."""
import argparse
import csv
from pathlib import Path
from playwright.sync_api import sync_playwright

parser=argparse.ArgumentParser()
parser.add_argument('page',type=Path)
parser.add_argument('--channel',default=None)
parser.add_argument('--screenshots',type=Path)
args=parser.parse_args()
with sync_playwright() as pw:
    b=pw.chromium.launch(channel=args.channel,headless=True)
    p=b.new_page(viewport={'width':1440,'height':975},accept_downloads=True)
    p.set_default_timeout(6000)
    errors=[]
    p.on('pageerror',lambda ex:errors.append(str(ex)))
    p.goto(args.page.resolve(strict=True).as_uri())

    def screen(name):
        if args.screenshots:
            args.screenshots.mkdir(exist_ok=True,parents=True)
            p.screenshot(path=args.screenshots/('bench-'+name+'.png'))

    assert not errors,errors
    assert p.locator('#cards .port').count()==4
    assert [s.split(' ')[0] for s in p.locator('#strip button').all_inner_texts()]==['P4','P2','P3','P1']
    screen('wiring')
    p.click('[data-page="traffic"]')
    assert '92160' in p.inner_text('#up')
    assert '92,160' in p.inner_text('#fullCap') and p.locator('#fullTable tr').count()==5
    assert '80%' in p.inner_text('#fullNotice') and '心跳' in p.inner_text('#fullWhy')
    p.fill('#b0','12')
    assert '核对' in p.inner_text('#result') and p.inner_text('#up')=='—'
    p.fill('#b0','8')
    p.fill('#r0','5000')
    p.select_option('#canFormat','ext')
    assert '100%' in p.inner_text('#result') and 'P1 CAN' in p.inner_text('#result')
    screen('traffic')
    p.click('#reset')
    assert '最高' in p.inner_text('#result')
    p.click('[data-page="bringup"]')
    assert '7 项未填' in p.inner_text('#heat')
    for k,v in {'declared':100,'startup':52,'active':80,'vin':5,'vout':3.3,'load':75,'ta':25}.items():
        p.fill('#'+k,str(v))
    assert '48.5' in p.inner_text('#heat')
    p.fill('#active','122')
    assert '超过 USB 配置声明' in p.inner_text('#heat')
    p.locator('#tasks input').first.check()
    with p.expect_download() as result:p.click('#download')
    with Path(result.value.path()).open(encoding='utf-8-sig') as stream:
        rows=list(csv.reader(stream))
        assert sum('人工勾选合格' in row for row in rows)==1
        assert any('待测' in row for row in rows)
    for width in [390,768,1200]:
        p.set_viewport_size({'width':width,'height':881})
        for part in ['wiring','traffic','bringup']:
            p.click('[data-page="'+part+'"]')
            assert p.evaluate('document.documentElement.scrollWidth')<=width,(part,width)
    assert not errors,errors
    print('ports, traffic, limits, readings, records and responsive layouts OK')
    b.close()
