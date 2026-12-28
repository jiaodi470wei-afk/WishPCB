"""Exercise the bundled HTML offline, including the WebGL and 2D paths.
Use only the local engineering library. No hardware or network access.
"""
from hashlib import sha256
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import argparse
import csv
import io
import json


def examine(page, folder, key, screenshots, fallback=False):
    sub, = (folder/'projects').glob(key+'-*')
    path = sub/'fit-3d.html'
    raw = path.read_text(encoding='utf-8')
    model = json.loads(raw.split('\nconst model=',1)[1].split('\n',1)[0])
    body = (sub/'mechanical/board-fit.step').read_bytes()
    assert model['stepSha256'] == sha256(body).hexdigest()
    page.goto(path.resolve().as_uri())
    locator = page.locator
    expect(locator('#state')).to_contain_text('装配示意')
    if fallback:
        expect(locator('#state')).to_contain_text('二维兼容视图')
        expect(locator('[data-view=side]')).to_be_disabled()
    else:
        expect(locator('#state')).not_to_contain_text('二维兼容视图')
    expect(locator('#version')).to_have_text(model['id'])
    expect(locator('#hash')).to_have_text(model['stepSha256'])
    expect(locator('#pick option')).to_have_count(1+len(model['parts']))
    expect(locator('#holes button')).to_have_count(4)
    expect(locator('#ports button')).to_have_count(len(model['endpoints'])+int('xh' in model))
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    def snap(label):
        if screenshots:
            screenshots.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=screenshots/(key+'-'+label+'.png'))

    def range_key(name, keystroke):
        locator('#'+name).press(keystroke)

    def download(name, ext):
        with page.expect_download() as r:
            page.click('#'+name)
        data = r.value
        assert data.suggested_filename == model['id']+'-fit.'+ext
        return data.path().read_bytes()

    snap('2d' if fallback else 'assembly')
    images = set()
    for field, text in [('assembly','装配示意'),('bare','焊盘与走线'),('space','尺寸包络')]:
        page.click('[data-mode='+field+']')
        expect(locator('#state')).to_contain_text(text)
        expect(locator('[data-mode='+field+']')).to_have_attribute('aria-pressed','true')
        images.add(sha256(locator('#cad' if not fallback else '#labels').screenshot()).hexdigest())
    assert len(images) >= (2 if fallback else 3)
    page.click('[data-mode=assembly]')
    for view in (['top','bottom'] if fallback else ['side','top','bottom']):
        page.click('[data-view='+view+']')
        expect(locator('#state')).to_contain_text({'top':'元件面','bottom':'底面','side':'板侧'}[view])
        expect(locator('[data-view='+view+']')).to_have_attribute('aria-pressed','true')
    page.click('#plus')
    expect(locator('#scaleText')).to_have_text('130%')
    page.click('#home')
    expect(locator('#scaleText')).to_have_text('100%')
    if not fallback:
        locator('#cad').press('ArrowLeft')
        expect(locator('[data-view=iso]')).to_have_attribute('aria-pressed','false')
        locator('#cad').press('Home')
        expect(locator('[data-view=iso]')).to_have_attribute('aria-pressed','true')
    for p in model['endpoints']:
        page.click('[data-ref='+p['ref']+']')
        expect(locator('#pick')).to_have_value(p['ref'])
        if p['peer']:
            expect(locator('#part')).to_contain_text(p['peer'])
        expect(locator('#pins tr')).to_have_count(1+len(next(c for c in model['parts'] if c['ref']==p['ref'])['pins']))
    if 'xh' in model:
        page.click('[data-ref=J4]')
        expect(locator('#pick')).to_have_value('J4')
        expect(locator('#part')).to_contain_text('塑壳中心')
        expect(locator('#part')).to_contain_text('右侧 1 脚')
        expect(locator('#part')).to_contain_text('9.8 / 19.8 mm')
        expect(locator('#pins tr')).to_have_count(3)
        if fallback:
            expect(locator('#harness')).to_have_count(0)
        else:
            page.click('#harness')
            expect(locator('#harness')).to_have_attribute('aria-pressed','true')
            snap('xh')
            page.click('#harness')
            expect(locator('#harness')).to_have_attribute('aria-pressed','false')
        for ref,mark in [('D5','阴极条纹朝右'),('U8','1 脚在右上')]:
            page.select_option('#pick',ref)
            expect(locator('#part')).to_contain_text('含引脚包络')
            expect(locator('#part')).to_contain_text(mark)
    if model.get('accessTests'):
        assert len(model['accessTests']) == sum(len(o['pins']) for o in model['parts'] if o['kind']=='terminal')
        for n, t in enumerate(model['accessTests']):
            page.select_option('#pick',t['ref'])
            expect(locator('#part')).to_contain_text('下板边')
            locator('#toolPin').select_option(str(n))
            expect(locator('#part')).to_contain_text(t['nearest'])
            expect(locator('#part')).to_contain_text('径向余量下界')
            expect(locator('#part')).to_contain_text(str(t['spare']).removesuffix('.0')+' mm')
            assert t['spare']>=0
            if not fallback and t['ref']=='J12' and t['pin']=='2':
                snap('driver')
    page.select_option('#pick', 'U1')
    expect(locator('#part')).to_contain_text('预留高度')
    expect(locator('#pins tr')).to_have_count(49)
    page.select_option('#pick', 'J1')
    expect(locator('#part')).to_contain_text('10.9 mm')
    page.click('[data-hole=H2]')
    expect(locator('#holeDetails')).to_contain_text('H2')
    expect(locator('#pick')).to_have_value('')
    range_key('diameter', 'End')
    range_key('margin', 'End')
    expect(locator('#limits')).to_contain_text('超出支承范围')
    assert locator('#holes .fail').count()>=1
    range_key('margin','Home')
    range_key('diameter','Home')
    expect(locator('#limits')).to_contain_text('四角均有支承')
    expect(locator('#holes .fail')).to_have_count(0)
    if model.get('support'):
        page.click('#restore')
        expect(locator('#diameter')).to_have_value(str(model['support']['diameter']))
        expect(locator('#margin')).to_have_value(str(model['support']['margin']))
        expect(locator('#limits')).to_contain_text('四角均有支承')
        if key=='mount':
            expect(locator('#holeDetails')).to_contain_text('J1.5')
            expect(locator('#limits')).to_contain_text('7.08 mm')
            expect(locator('[data-hole=H2] span')).to_have_text('+0.04')
    else:
        expect(locator('#restore')).to_be_hidden()
    range_key('collar', 'Home')
    expect(locator('#plug')).to_contain_text('剩余')
    range_key('collar', 'End')
    if min(h['limit'] for h in model['headers'])<6:
        expect(locator('#plug')).to_contain_text('超出')
    assert download('step','step') == body
    rows = list(csv.reader(io.StringIO(download('save','csv').decode('utf-8-sig'))))
    assert rows[0][1]==model['id']
    if 'xh' in model:
        xh = model['xh']
        lane, = [r for r in rows if len(r)==10 and r[:2]==['J4','9.8']]
        assert list(map(float,lane[2:5])) == [xh['straight'],xh['top'],xh['margin']]
        assert lane[5]==xh['nearest'] and list(map(float,lane[6:])) == [xh['spare'],xh['edge'],*xh['center']]
    for line,h in zip(rows[2:6],model['holes']):
        assert line[0]==h['ref']
        assert list(map(float,line[1:4]))==[h['x'],h['y'],h['d']]
        assert abs(h['radius']-float(line[4])/2-float(line[5])-float(line[-1]))<=.00051
    assert [e[0] for e in rows[-len(model['parts']):]]==[p['ref'] for p in model['parts']]
    print(json.dumps(dict(case=key, fallback=fallback, components=len(model['parts']),ports=len(model['endpoints']),
                          step=len(body), rows=len(rows))),flush=True)


def run(args):
    errors=[]
    with sync_playwright() as pw:
        for fallback in [False, True]:
            browser=pw.chromium.launch(channel=args.channel,headless=True,
                args=['--disable-webgl'] if fallback else [])
            page=browser.new_page(viewport=dict(width=390,height=868) if fallback else dict(width=1400,height=940),
                                  accept_downloads=True)
            page.on('pageerror',lambda exc:errors.append(str(exc)))
            page.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
            page.on('request',lambda r:errors.append(r.url) if r.url.startswith(('https:','http:')) else None)
            page.context.set_offline(True)
            page.set_default_timeout(14000)
            try:
                for k in args.keys if not fallback else args.keys[:1]:
                    examine(page,args.folder,k,args.screenshots,fallback)
                    assert not errors,errors
            finally:
                if errors:
                    print(errors)
                browser.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('folder',type=Path)
    parser.add_argument('--keys',nargs='+',default=['mount','mini','guard'])
    parser.add_argument('--channel',default=None)
    parser.add_argument('--screenshots',type=Path)
    run(parser.parse_args())
