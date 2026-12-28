"""核对通信板离线交付目录。只读原包，不解压、不刷写、不访问硬件。

python -B test/hub-desk.py DIR [DIR ...] --channel msedge --screenshots OUT
"""
from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path, PurePosixPath
from urllib.parse import unquote, urlsplit
from zipfile import ZipFile
import json
import re

from playwright.sync_api import sync_playwright, expect


SUMS = 'SHA256SUMS.txt'
VIEWS = ('iso', 'top', 'bare', 'back')


def digest(data):
    return sha256(data).hexdigest()


def relative(name):
    # Keep both Windows path interpretation and ZIP's POSIX paths local.
    path = PurePosixPath(name)
    assert name and path.parts and not path.is_absolute() and '..' not in path.parts, name
    assert path.as_posix() == name and not re.search(r'[\\:\x00-\x1f]', name), name
    return name


def checksums(root):
    listed = {}
    for line in (root / SUMS).read_text(encoding='utf-8-sig').splitlines():
        found = re.fullmatch(r'([0-9a-fA-F]{64})  (.+)', line)
        assert found, f'{SUMS} 格式错误 {line!r}'
        name = relative(found[2])
        assert name != SUMS and name not in listed, name
        path = (root / name).resolve(strict=True)
        assert root in path.parents and path.is_file(), name
        listed[name] = found[1].lower()
        assert digest(path.read_bytes()) == listed[name], f'交付文件校验失败 {name}'
    # Local notes, shortcuts and screenshots alongside index.html are optional.
    required = {'index.html'} | {p.relative_to(root).as_posix()
                                for p in (root / 'project').rglob('*') if p.is_file()}
    assert required <= listed.keys(), f'清单漏项 {sorted(required - listed.keys())}'
    assert len({k.casefold() for k in listed}) == len(listed), '清单有重名项'
    return listed


def archive(path):
    with ZipFile(path) as z:
        items = [i for i in z.infolist() if not i.is_dir()]
        names = {relative(i.filename).casefold() for i in items}
        assert len(names) == len(items), f'压缩包有重名项 {path.name}'
        # Reading every entry to EOF also checks its CRC.
        return {i.filename: z.read(i) for i in items}


def embedded(data, variable):
    marker = '\nconst ' + variable + '='
    text = data.decode('utf-8-sig')
    assert text.count(marker) == 1, variable
    return json.JSONDecoder().raw_decode(text.split(marker, 1)[1])[0]


def board_data(files):
    for name in ('WishPCB/WishPCB.eprj3', 'WishPCB/sch/Schematic1/P1.esch2', 'WishPCB/pcb/PCB1.epcb2',
                 'native/gerber.zip', 'native/test.ipc', 'native/bom.tsv', 'native/pick.tsv',
                 'native/schematic.pdf', 'native/pcb.png'):
        assert files.get(name), f'缺少工程或原生文件 {name}'
    design = json.loads(files['design.json'])
    version, spec = design['id'], design['spec']
    assert re.fullmatch(r'v\d+-[0-9a-f]{12}', version), version
    proof = json.loads(files['native-check.json'])
    assert proof['id'] == version and proof['ok'] and proof['manufacturing']['ok']
    assert proof['ercCount'] == proof['drcCount'] == 0 and proof['netsMatch'] and proof['geometryMatch']
    assert proof['hash'] == files['sha256.txt'].decode().strip() == digest(files['design.json'])
    profile = embedded(files['firmware/link.html'], 'design')
    # Older hardware snapshots can have a separately released firmware fix.
    # Verify both versions, keeping the original design hash authoritative.
    expected = dict(design['files'])
    if 'firmware-release.json' in files:
        release = json.loads(files['firmware-release.json'])
        assert release['id'] == version and release['profile'] == profile['key']
        assert release['designSha256'] == proof['hash']
        for change in release['changes']:
            name, original = change['path'], change['original']
            assert name.startswith('firmware/') and original == 'snapshot/' + name + '.txt'
            assert digest(files[original]) == change['before'] == expected[name], name
            expected[name] = change['after']
    for name, checksum in expected.items():
        assert digest(files[name]) == checksum, name
    for name, expected in proof['manufacturing']['hashes'].items():
        assert digest(files['native/' + name]) == expected, name

    bench = embedded(files['bench.html'], 'model')
    assert bench['id'] == version and profile['mcu'] == spec['mcu']
    assert profile['key'] == bench['profile']['key']
    assert f'#define MATCH_CODE "{profile["key"]}"' in files['firmware/board.h'].decode()
    assert bool(profile.get('external5V')) == bool(spec['hub'].get('external5V'))
    ports = profile['ports']
    placed = {e['i']: e for e in spec['hub']['io']}
    cards = {e['i']: e for e in bench['profile']['ports']}
    parts = {e['ref']: e for e in design['board']['components']}
    assert len(placed) == len(ports) == len(cards) > 0
    assert sorted(e['i'] for e in ports) == list(range(len(ports)))
    for p in ports:
        i = p['i']
        code, jack = f'P{i+1}', f'J{i+11}'
        assert cards[i]['jack'] == jack
        assert all(p[k] == v for k, v in placed[i].items()), code
        assert all(cards[i][k] == v for k, v in p.items()), code
        assert [q['net'] for q in parts[jack]['pads']] == [
            signal if signal == 'GND' else code + '_' + signal for signal in p['wires']], jack
    return version, profile


def firmware_data(files, image, version, profile):
    meta = json.loads(image['manifest.json'])
    assert (meta['project'], meta['mcu'], meta['port']) == (version, profile['mcu'], 'SWD')
    assert meta['hub'] == profile, '固件和通信板端口配置不一致'
    if profile.get('external5V'):
        notes = image['README.md'].decode()
        assert 'J4' in notes and 'J1 只供通信侧' in notes and '极性' in notes and '正极不可并接' in notes
    assert meta['file'] == f'{version}-{profile["mcu"]}-app.bin'
    binary = image[meta['file']]
    assert digest(binary) == meta['fileSha256'] == meta['imageSha256']
    assert profile['key'].encode('ascii') in binary, '固件缺少本板匹配码'
    for key, name in [('gerber', 'native/gerber.zip'), ('pinout', 'pinout.csv'),
                      ('channelMap', 'channel-map.csv'), ('viewer', 'firmware/link.html')]:
        assert meta[key+'Sha256'] == digest(files[name]), name
    for name in ('pinout.csv', 'mcu-pins.csv', 'channel-map.csv', 'transceiver-options.csv',
                 'firmware/link.html', 'firmware/BUILD.md'):
        assert image[PurePosixPath(name).name] == files[name], name
    sources = sorted([name[9:], digest(body)] for name, body in files.items() if name.startswith('firmware/'))
    assert meta['sourceSha256'] == digest(json.dumps(sources, separators=(',', ':')).encode()), '固件源码不匹配'


def wiring_map(page, files, profile):
    model = embedded(page, 'model')
    assert model == embedded(files['fit-3d.html'], 'model'), '交付页 3D 与原包不符'
    parts = {c['ref']: c for c in json.loads(files['design.json'])['board']['components']}
    result = {}
    for p in sorted(profile['ports'], key=lambda e: e['slot']):
        code, jack = f'P{p["i"]+1}', f'J{p["i"]+11}'
        # Contact order on the board can be the reverse of pin numbering.
        labels = {'A': 'A+', 'B': 'B−', 'Y': 'Y+', 'Z': 'Z−'} if p['type'] in ('422', '485') else {}
        pins = []
        for pad in sorted(parts[jack]['pads'], key=lambda q: q['x']):
            signal = p['wires'][int(pad['number'])-1]
            name = f'{jack}.{pad["number"]}'
            pins.append([name, labels.get(signal, signal), name+' · '+pad['net']])
        result[code] = (' · '.join((code, jack, p['name'], p['speed'])), pins)
    return result


def delivery(root):
    listed = checksums(root)
    packs = sorted((root / 'project').glob('WishPCB-*.zip'))
    boards = [p for p in packs if '-link-' not in p.name]
    images = [p for p in packs if '-link-' in p.name]
    assert len(boards) == 1 and len(images) <= 1, '工程包或固件包数量不正确'
    files = archive(boards[0])
    for name, payload in files.items():
        assert listed.get('project/' + name) == digest(payload), f'展开文件与原包不同 {name}'
    version, profile = board_data(files)
    for pack in packs:
        tag = listed['project/' + pack.name][:12]
        extra = '-' + profile['mcu'] + '-link' if pack in images else ''
        assert pack.name == f'WishPCB-{version}{extra}-{tag}.zip', pack.name
    if images:
        firmware_data(files, archive(images[0]), version, profile)
    # A portable copy may be placed alongside the unpacked files. It cannot
    # list its own hash in the inner manifest.
    copies = list(root.glob('WishPCB-*-desk-*.zip'))
    assert len(copies) <= 1, '存在多个交付包'
    if copies:
        path = copies[0]
        assert path.name == f'WishPCB-{version}-desk-{digest(path.read_bytes())[:12]}.zip'
        packed = archive(path)
        assert packed.keys() == listed.keys() | {SUMS}, '交付包文件列表不一致'
        assert packed[SUMS] == (root / SUMS).read_bytes()
        for name, expected in listed.items():
            assert digest(packed[name]) == expected, f'交付包内容不符 {name}'
    wiring = wiring_map((root / 'index.html').read_bytes(), files, profile)
    return version, dict(profile, wiring=wiring), listed, {'project/' + p.name for p in packs}


def links(page, listed, packs):
    # Examine raw attributes. A resolved file: URL alone cannot distinguish a
    # portable relative link from a machine-specific absolute path.
    refs = page.evaluate("""() => Array.from(document.querySelectorAll('[href],[src],[poster],object[data]'),
      el => ({tag:el.tagName.toLowerCase(),url:el.getAttribute('href') ?? el.getAttribute('src')
        ?? el.getAttribute('poster') ?? el.getAttribute('data')}))""")
    ids = page.locator('[id]').evaluate_all('nodes=>nodes.map(n=>n.id)')
    assert len(ids) == len(set(ids)), '重复的页面锚点'
    targets = set()
    for item in refs:
        url = item['url']
        if item['tag'] not in ('a', 'area') and url.startswith('data:'):
            continue
        value = urlsplit(url)
        assert not (value.scheme or value.netloc or value.query) and url.strip() == url, url
        if url.startswith('#'):
            assert unquote(value.fragment) in ids, url
            continue
        path = relative(unquote(value.path, errors='strict').removeprefix('./'))
        assert path == SUMS or ((path.startswith('project/') or path == 'schematic-A4.pdf') and path in listed), url
        if item['tag'] in ('a', 'area'):
            targets.add(path)
    required = packs | {SUMS, 'project/native/gerber.zip', 'project/native/schematic.pdf'}
    if 'schematic-A4.pdf' in listed:
        required.add('schematic-A4.pdf')
    assert required <= targets, f'缺少下载链接 {sorted(required - targets)}'
    return len(targets)


def layout(page, width):
    issues = page.evaluate("""width => {
      const errors=[], doc=document.documentElement
      if (Math.abs(innerWidth-width)>1 || doc.scrollWidth>innerWidth+1) errors.push([width,innerWidth,doc.scrollWidth])
      const buttons=[]
      for (const e of document.querySelectorAll('h1, #stage, #wiring, #version, [data-view], [data-port], a[href]')) {
        const b=e.getBoundingClientRect()
        if (!b.width || !b.height || getComputedStyle(e).visibility==='hidden') continue
        const name=e.id || e.getAttribute('href') || e.textContent.trim().slice(0,28)
        if (b.left < -1 || b.right > innerWidth+1) errors.push([name,b.left,b.right])
        if (e.matches('[data-view],[data-port]')) {
          if (e.clientWidth && e.scrollWidth>e.clientWidth+1) errors.push([name,'clipped'])
          for (const [other,q] of buttons)
            if (Math.min(q.right,b.right)-Math.max(q.left,b.left)>1 &&
                Math.min(q.bottom,b.bottom)-Math.max(q.top,b.top)>1) errors.push([name,other,'overlap'])
          buttons.push([name,b])
        }
      }
      return errors
    }""", width)
    assert not issues, f'页面溢出、遮挡或裁切 {issues}'


def check_wiring(page, code, expected):
    heading, contacts = expected
    expect(page.locator('#wiring h3')).to_have_text(heading)
    actual = page.locator('#wiring .pin').evaluate_all("""pins => pins.map(p =>
        [p.querySelector('small').textContent, p.querySelector('b').textContent, p.title])""")
    assert actual == contacts, (code, actual, contacts)
    selected = page.locator('[data-port][aria-pressed=true]')
    expect(selected).to_have_count(1)
    expect(selected).to_have_attribute('data-port', code)


def examine(browser, root, data, mobile, output, index):
    version, profile, listed, packs = data
    width, height = (390, 844) if mobile else (1440, 960)
    context = browser.new_context(viewport=dict(width=width, height=height), is_mobile=mobile,
                                  has_touch=mobile, offline=True, service_workers='block')
    errors = []

    def allow_local(route):
        url = route.request.url
        if url.startswith(('data:', 'blob:')) or unquote(url).casefold().startswith(unquote(root.as_uri()).casefold() + '/'):
            route.continue_()
        else:
            errors.append(url)
            route.abort()

    context.route('**/*', allow_local)
    context.add_init_script("""for (const k of ['serial','usb','hid','bluetooth'])
      Object.defineProperty(navigator,k,{value:undefined})""")
    page = context.new_page()
    page.set_default_timeout(10000)
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    page.on('requestfailed', lambda req: errors.append((req.url, req.failure)))
    loc = page.locator
    try:
        page.goto((root / 'index.html').as_uri())
        expect(loc('#version')).to_have_text(version)
        expect(loc('#checks')).to_contain_text(profile['key'])
        expect(loc('.deck')).to_contain_text(profile['mcu'])
        for name in ('#version', '#stage', '#wiring'):
            expect(loc(name)).to_be_visible()
        layout(page, width)
        nlinks = links(page, listed, packs)
        codes = loc('[data-port]').evaluate_all('nodes=>nodes.map(n=>n.dataset.port)')
        assert codes == list(profile['wiring']), codes
        check_wiring(page, codes[0], profile['wiring'][codes[0]])
        for code in reversed(codes):
            loc(f'[data-port="{code}"]').click()
            check_wiring(page, code, profile['wiring'][code])
            layout(page, width)

        fallback = loc('#stage #fallback')
        if fallback.is_visible():
            assert fallback.evaluate('e=>e.complete && e.naturalWidth>0 && e.naturalHeight>0')
            expect(fallback).to_have_attribute('src', 'project/native/pcb.png')
            expect(loc('#cad')).to_be_hidden()
            expect(loc('.toolset')).to_be_hidden()
            render = 'fallback'
        else:
            canvas = loc('#stage #cad')
            expect(canvas).to_be_visible()
            assert canvas.evaluate("e=>e.tagName==='CANVAS' && e.width>0 && e.height>0")
            views = loc('[data-view]').evaluate_all('nodes=>nodes.map(n=>n.dataset.view)')
            assert sorted(views) == sorted(VIEWS), views
            frames = set()
            for view in ('top', 'bare', 'back', 'iso'):
                control = loc(f'[data-view="{view}"]')
                control.click()
                expect(control).to_have_attribute('aria-pressed', 'true')
                expect(loc('[data-view][aria-pressed=true]')).to_have_count(1)
                page.evaluate('() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))')
                frames.add(digest(canvas.screenshot(animations='disabled')))
            assert len(frames) == len(VIEWS), f'画布仅显示 {len(frames)} 种视图'
            if not mobile:
                canvas.press('ArrowLeft')
                expect(loc('[data-view][aria-pressed=true]')).to_have_count(0)
                canvas.press('Home')
                expect(loc('[data-view=iso]')).to_have_attribute('aria-pressed', 'true')
            render = 'canvas'
        assert links(page, listed, packs) == nlinks
        loc('#checks details summary').click()
        expect(loc('#checks details .body')).to_be_visible()
        layout(page, width)
        loc('#checks details summary').click()
        device = 'mobile' if mobile else 'desktop'
        if output:
            output.mkdir(parents=True, exist_ok=True)
            page.evaluate('window.scrollTo(0,0)')
            page.screenshot(path=output/f'{index:02}-{version}-{device}.png', full_page=True, animations='disabled')
        assert not errors, errors
        return dict(screen=device, renderer=render, links=nlinks)
    finally:
        context.close()


def run(args):
    roots = [p.resolve(strict=True) for p in args.folders]
    jobs = [(root, delivery(root)) for root in roots]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel, headless=True,
                                     args=['--disable-webgl'] if args.fallback else [])
        try:
            for index, (root, data) in enumerate(jobs, 1):
                screens = [examine(browser, root, data, mobile, args.screenshots, index) for mobile in (False, True)]
                if args.fallback:
                    assert all(row['renderer'] == 'fallback' for row in screens)
                print(json.dumps(dict(id=data[0], files=len(data[2]), firmware=len(data[3])==2,
                                      ports=len(data[1]['ports']), checks=screens), ensure_ascii=False), flush=True)
        finally:
            browser.close()


if __name__ == '__main__':
    parser = ArgumentParser(description='离线检查一个或多个愿板通信板交付目录')
    parser.add_argument('folders', type=Path, nargs='+')
    parser.add_argument('--channel', default='msedge')
    parser.add_argument('--fallback', action='store_true', help='禁用 WebGL，必须切换到嘉立创原生 PCB 图片')
    parser.add_argument('--screenshots', type=Path)
    run(parser.parse_args())
