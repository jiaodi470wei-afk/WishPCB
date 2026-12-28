"""Exercise the real offline copper pages, with no hardware or EDA edits."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from zipfile import ZipFile
import argparse
import csv
import hashlib
import io
import json

parser = argparse.ArgumentParser()
parser.add_argument('folder', type=Path)
parser.add_argument('--screenshots', type=Path)
parser.add_argument('--channel')
args = parser.parse_args()
root = args.folder.resolve()
records = json.loads((root / 'records.json').read_text('utf8'))
if args.screenshots:
    args.screenshots.mkdir(exist_ok=True, parents=True)


def csv_check(page, model):
    with page.expect_download() as download:
        page.click('#export')
    text = Path(download.value.path()).read_text('utf-8-sig')
    rows = list(csv.reader(io.StringIO(text)))[1:]
    assert len(rows) == len(model['pads'])
    pins = {pin['ref']: pin for pin in model['pads']}
    for row in rows:
        pin = pins[row[1]]
        assert row[0] == model['id'] and row[-1] == ''
        assert list(map(float, row[5:10])) == pin['at'] + [pin['drill'], pin['w'], pin['h']]
        assert row[4] == pin['net'] or pin['net'].startswith('NC@') and row[4].startswith('未连接')


def details(p, r, file):
    errs = []
    p.on('pageerror', lambda err: errs.append(str(err)))
    p.set_default_timeout(7000)
    p.goto(file.as_uri())
    model = p.evaluate("({id:data.id, pads:data.pads, layers:data.layers.map(l=>l.ext), gerber:data.gerber})")
    assert model['gerber'] == r['native']['gerberSha256']
    keys = model['layers']
    assert keys == (['GTL','G1','G2','GBL'] if r['layers'] == 4 else ['GTL','GBL'])
    assert p.locator('#list button').count() == r['pins'] + r['routing']['vias']
    assert p.locator('#nets option').count() == r['nets'] + r['nc'] + 1

    def screen(label):
        if args.screenshots:
            p.screenshot(path=args.screenshots/('foil-' + r['key'] + '-' + label + '.png'), full_page=True)

    def select(ref):
        p.fill('#search', ref)
        hit = p.locator('#list button').filter(has_text=ref).first
        assert hit.locator('b').inner_text() == ref
        hit.click()

    for i, ext in enumerate(keys):
        p.click('button[data-layer="' + str(i + 1) + '"]')
        assert p.inner_text('#file').endswith('元件面朝上') and '.' + ext + ' ' in p.inner_text('#file').replace('　',' ')
        assert p.locator('#drawing path[fill-rule],#drawing g[fill-rule]').count() == (1 if i and (i < len(keys)-1 or len(keys)==2) else 0)
        assert p.locator('#drawing circle[data-p]').count() == r['native']['plated'] * 2
        assert p.locator('#drawing rect[data-p]').count() == (0 if i else r['assembly']['pins'] - r['native']['plated'] + r['routing']['vias'])
    p.click('[data-select="GND"]')
    assert p.get_attribute('[data-layer="2"]', 'aria-pressed') == 'true'
    assert '热焊线' in p.inner_text('#layerNote')
    screen('return')
    p.click('#mirror')
    assert '底面朝上' in p.inner_text('#file')
    p.click('#in')
    assert '1.5' in p.inner_text('#scale')
    p.click('#fit')
    p.click('#mirror')
    p.click('[data-select="3V3"]')
    assert p.get_attribute('[data-layer="' + str(3 if len(keys)==4 else 1) + '"]', 'aria-pressed') == 'true'
    p.click('#all')
    p.click('[data-select="USB_N"]')
    assert p.input_value('#nets') == 'USB_N'
    assert p.locator('#list button').count() == sum(pad['net']=='USB_N' for pad in model['pads'])
    p.click('button[data-layer="1"]')
    p.click('#all')
    screen('tracks')
    # A pointer on the actual copper must select the correct pin.
    i = next(n for n, pin in enumerate(model['pads']) if pin['ref']=='J1.2')
    p.locator('#drawing circle[data-p="'+str(i)+'"]').last.click()
    assert 'J1.2' in p.inner_text('#a')
    select('U9.2')
    expect(p.locator('#expect')).to_contain_text('预期导通')
    assert p.locator('#drawing .ring').count() == 2
    p.click('#a')
    assert '3.0' in p.inner_text('#scale')
    screen('probe')
    select('J1.3')
    select('J1.2')
    expect(p.locator('#expect')).to_contain_text('预期绝缘')
    p.click('#clear')
    assert p.is_disabled('#a') and p.is_disabled('#b')
    p.fill('#search', '不存在')
    assert p.locator('#list button').count()==0 and p.locator('#list p').count()==1
    p.click('#all')
    for width in [320,390,600,768,820,1024,1440]:
        p.set_viewport_size({'width':width, 'height':920})
        assert p.evaluate('document.documentElement.scrollWidth') == width, width
        if width == 390:
            screen('phone')
    csv_check(p,model)
    assert not errs, errs


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=args.channel, headless=True)
    for row in records:
        key = row['key']
        code = key if isinstance(key,str) else f'c{key:03d}'
        folder = next((root/'projects').glob(code+'-*'))
        page_file = folder/'copper.html'
        version = next(f for f in folder.glob('WishPCB-v*.zip') if '-link-' not in f.name)
        with ZipFile(version) as z:
            assert z.read('copper.html') == page_file.read_bytes()
            assert hashlib.sha256(z.read('native/gerber.zip')).hexdigest() == row['native']['gerberSha256']
        if key in ['compact','mini']:
            page = browser.new_page(viewport={'width':1490,'height':955}, accept_downloads=True)
            details(page,row,page_file)
            print(key,'OK')
            page.close()
    browser.close()
    print(len(records), 'copper pages in checked packages')
