"""Read back bench.html alongside the saved PCB and print a one-page pin card.

Check all projects off the board data. Exercise every pin and jumper in a
representative subset in Edge. --all also checks the rendered card for every
project. --pdf DIR saves the requested keys as printable A4 reference sheets.
"""
from argparse import ArgumentParser
from pathlib import Path
from zipfile import ZipFile
import json

import fitz
from playwright.sync_api import sync_playwright


def read(folder):
    html = (folder / 'bench.html').read_bytes()
    packages = list(folder.glob('WishPCB-v?-????????????-????????????.zip'))
    assert len(packages) == 1
    with ZipFile(packages[0]) as z:
        assert html == z.read('bench.html')
        design = json.loads(z.read('design.json'))
        assert '方焊盘' not in html.decode('utf-8')
    model = json.loads(html.decode('utf-8').split('\nconst model=',1)[1].split('\n',1)[0])
    b = design['board']
    view = model['map']
    assert model['id'] == design['id']
    assert [view[n] for n in ['w','h','r']] == [b[n] for n in ['widthMm','heightMm','cornerRadiusMm']]
    assert view['holes'] == [[o['x'],o['y'],o['drill']] for o in b['holes']]
    ports = model['profile']['ports']
    if any('txHiZ' in e for e in design['spec']['hub']['links']):
        for high, message in [(True,' 未许可时 TX 自动高阻'),(False,' 只靠拔掉 TX 跳帽')]:
            names = '、'.join('P'+str(e['i']+1) for e in ports if e['type']=='uart' and bool(e.get('txHiZ'))==high)
            if names:
                assert names+message in model['policy']
        assert model['policy'] in (folder/'firmware/link.html').read_text(encoding='utf8')
    lookup = {c['ref']:c for c in b['components']}
    assert len(view['parts']) == len(b['components']) == len(lookup)
    for c in view['parts']:
        q = lookup[c['ref']]
        assert c['box'] == [q['body'][n] for n in ('x','y','width','height')]
        assert c['pads'] == [[p['number'],p['x'],p['y'],p['net'],p.get('drill',0),
                             p.get('diameter',p.get('width')),p.get('diameter',p.get('height'))]
                             for p in q['pads']], c['ref']
    jacks = sorted([v['jack'] for v in ports],key=lambda k:lookup[k]['x'])
    assert jacks == [p['jack'] for p in sorted(ports,key=lambda p:p['slot'])]
    jump = [e['jumper'] for e in ports if e['jumper']]
    feed = ['J4'] if model['profile'].get('external5V') else []
    nets = {p['net'] for ref in jacks+jump+['J2','J3']+feed for p in lookup[ref]['pads']}
    assert view['paths'] == [[t['net'],t['layer'],t['width'],t['points']] for t in b['traces'] if t['net'] in nets]
    assert view['vias'] == [[p['net'],p['x'],p['y'],p['diameter'],p['drill']] for p in b['vias'] if p['net'] in nets]
    for e in ports:
        c = lookup[e['jack']]
        assert c['source']['mpn'] == e['mpn']
        if e.get('targetRef'):
            assert e['type']=='uart' and e['level']==3.3
            assert e['wires']==['TX','RX','REF','GND']
            assert '目标板参考' in e['voltage']
        if e['type'] in ('422','485','can'):
            n=e['i']+1
            load=e.get('terminationOhm',120 if e['term'] else 0)
            assert e['term']==bool(load)
            assert e['jumper']==('J2'+str(n) if load else '')
            if load:
                assert lookup['R4'+str(n)]['value']==str(load)+'R'
            else:
                assert 'J2'+str(n) not in lookup and 'R4'+str(n) not in lookup
        assert ('螺钉端子' in e['plug']) == c['source']['mpn'].startswith('JL102-')
        assert [p['net'] for p in c['pads']] == [
            n if n=='GND' else f"P{e['i']+1}_{n}" for n in e['wires']]
    return model, lookup, jacks, jump


def browser_check(page, folder, data, exercise, destination):
    model, parts, jacks, jump = data
    page.goto((folder/'bench.html').resolve(strict=True).as_uri()+'#pinout')
    page.wait_for_selector('#pc-art svg')
    loc = page.locator
    assert loc('#pinout').is_visible()
    if 'policy' in model:
        assert model['policy'] in loc('#pc-checks').inner_text()
    assert loc('#pc-code').inner_text().find(model['profile']['key']) >= 0
    assert loc('#pc-ports .pc-bank').count() == len(jacks)
    for k,e in enumerate(sorted(model['profile']['ports'],key=lambda e:e['slot'])):
        if e['term']:
            text=loc('#pc-ports .pc-bank').nth(k).locator('button.pc-jump b').inner_text()
            assert text==e['jumper']+' · '+str(e.get('terminationOhm',120))+' Ω',text
        elif e.get('terminationOhm')==0:
            assert '无板载端接' in loc('#pc-ports .pc-bank').nth(k).inner_text()
    buttons = loc('#pinout [data-pin]')
    keys = buttons.evaluate_all('buttons=>buttons.map(b=>b.dataset.pin)')
    feed = ['J4'] if model['profile'].get('external5V') else []
    if feed:
        assert [p['net'] for p in parts['J4']['pads']] == ['EXT5V','GND']
        assert parts['J4']['pads'][0]['x'] > parts['J4']['pads'][1]['x']
    expected = [k+'.'+str(p['number']) for k in ['J2']+feed+jacks for p in sorted(parts[k]['pads'],key=lambda q:q['x'])]
    assert keys == expected
    assert [p['net'] for p in parts['J2']['pads']] == ['3V3','SWDIO','SWCLK','GND','NRST']
    side = '右' if keys[0]=='J2.5' else '左'
    assert '1 脚在'+side in loc('#pc-j2 strong').inner_text()
    assert loc('#pinout [data-target]').count()==len(keys)
    assert loc('#pinout [data-jump]').count()==len(jump)
    if exercise:
        for key in keys:
            ref, n = key.split('.')
            pad = parts[ref]['pads'][int(n)-1]
            tile = loc(f'[data-pin="{key}"]')
            tile.click()
            assert tile.get_attribute('aria-pressed') == 'true'
            assert key in loc('#pc-info').inner_text() and pad['net'] in loc('#pc-info').inner_text()
            target = loc(f'[data-target="{key}"]')
            hole = target.locator('circle').nth(0)
            assert [float(hole.get_attribute(k)) for k in ('cx','cy')]==[pad['x'],pad['y']]
            assert hole.get_attribute('fill') == '#ff9d7a'
            assert target.locator('circle').count()==3
            if key == 'J13.3' and pad['net']=='P3_REF' and 'U23' in parts:
                assert all(k in loc('#pc-net').inner_text() for k in ['U13.6','U23.1','U23.5'])
        for ref in jump:
            loc(f'[data-jump="{ref}"]').click()
            assert ref in loc('#pc-info').inner_text()
            assert all(p['net'] in loc('#pc-info').inner_text() for p in parts[ref]['pads'])
        loc('#pc-reset').click()
        assert loc('#pinout [aria-pressed=true]').count()==0
        loc('[data-target="J2.1"] circle').nth(1).click()
        assert 'J2.1' in loc('#pc-info').inner_text()
        for width in [360,390,768,900,960,1350]:
            page.set_viewport_size({'width':width,'height':930})
            assert page.evaluate('document.documentElement.scrollWidth')<=width
            assert page.evaluate('Array.from(document.querySelectorAll("#pinout button")).every(b=>b.scrollWidth<=b.clientWidth+1)')
    pdf = page.pdf(prefer_css_page_size=True,print_background=True,display_header_footer=False)
    assert loc('#pinout [aria-pressed=true]').count()==0
    with fitz.open(stream=pdf,filetype='pdf') as doc:
        assert len(doc)==1, folder.name
        page0 = doc[0]
        assert abs(page0.rect.width-595)<2 and abs(page0.rect.height-842)<2
        raw = page0.get_text()
        assert '接线卡' in raw and model['id'] in raw and model['profile']['key'] in raw
        assert all(k in raw for k in keys)
        assert '点选脚号' not in raw
        assert all(0<=x0<x1<=page0.rect.width and 0<=y0<y1<=page0.rect.height for x0,y0,x1,y1,*_ in page0.get_text('words'))
    if destination:
        destination.mkdir(exist_ok=True,parents=True)
        output = destination / ('WishPCB-'+model['id']+'-pinout.pdf')
        with output.open('xb') as f:
            f.write(pdf)


def run(args):
    paths = {}
    total = 0
    for path in sorted((args.folder/'projects').iterdir()):
        k = path.name.split('-')[0]
        data = read(path)
        total += sum(len(data[1][j]['pads']) for j in data[2])
        if args.all or k in args.keys:
            paths[k] = path
    assert all(key in paths for key in args.keys)
    print('mapped',total,'signal pins')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel,headless=True)
        errors = []
        for i,(k,path) in enumerate(paths.items()):
            page = browser.new_page(viewport={'width':1350,'height':930},offline=True)
            page.on('pageerror',lambda x:errors.append(str(x)))
            page.set_default_timeout(6000)
            browser_check(page,path,read(path),k in args.keys,args.pdf if k in args.save else None)
            assert not errors, errors
            page.close()
            if i%25==0 or k in args.keys:
                print(i+1,k,'OK')
        browser.close()
    print('pin checks and single-page cards',len(paths))


if __name__ == '__main__':
    parser=ArgumentParser()
    parser.add_argument('folder',type=Path)
    parser.add_argument('--channel')
    parser.add_argument('--all',action='store_true')
    parser.add_argument('--keys',nargs='+',default=['main','wire','clamp','mini','guard','lab2','pair','both','ends','retune','refmanual','refgate'])
    parser.add_argument('--pdf',type=Path)
    parser.add_argument('--save',nargs='+',default=['wire','clamp'])
    run(parser.parse_args())
