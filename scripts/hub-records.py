"""Cross-check a generated engineering library with independent transcripts.

Read only raw JSON or JSON-lines produced by the commands in engineering-20.
A combination number alone is not an identity. Use the gerber, IPC, outline,
firmware and local version identifiers to keep each run bound to its files.
"""
import argparse
import json
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile


def require(ok, what):
    if not ok:
        raise ValueError(what)


def transcript(file):
    return [json.loads(line) for line in file.read_text('utf-8-sig').splitlines() if line.strip()]


def keyed(items, key='case'):
    result = {}
    for record in items:
        require(record[key] not in result, 'repeated ' + str(record[key]))
        result[record[key]] = record
    return result


def digest(data):
    return sha256(data).hexdigest()


def one(folder, pattern):
    paths = list(folder.glob(pattern))
    require(len(paths) == 1, str(folder) + ' ' + pattern)
    return paths[0]


def check_sources(z,d,k):
    original = {}
    if 'firmware-release.json' in z.namelist():
        r = json.loads(z.read('firmware-release.json'))
        require(r['id'] == d['id'] and r['schema'] == 1, k)
        require(r['designSha256'] == digest(z.read('design.json')), k)
        allowed = {'firmware/'+n for n in ['link.html','main.c','can.h','BUILD.md']}
        for c in r['changes']:
            name = c['path']
            require(name in allowed and name not in original, k)
            require(c['original'] == 'snapshot/'+name+'.txt', k)
            require(c['before'] == d['files'][name] != c['after'] == digest(z.read(name)), k)
            original[name] = c['original']
        require(set(original) == allowed, k)
    require(digest(z.read('design.json')) == z.read('sha256.txt').decode().strip(), k)
    for name,sha in d['files'].items():
        require(digest(z.read(original.get(name,name))) == sha, f'{k} {name} source hash')
    if 'power.html' in z.namelist():
        require(b'function stopAttempt' in z.read('firmware/link.html'), k)
        require(b'can_ack(' in z.read('firmware/can.h'), k)
    return original


def artifacts(folder, row, cam, fit, solid, sheet, turn):
    k = row['key']
    f, n = row['firmware'], row['native']
    project = one(folder, 'WishPCB-v?-????????????-????????????.zip')
    binary = one(folder, 'WishPCB-v*-link-*.zip')
    for path in [project, binary]:
        require(digest(path.read_bytes())[:12] == path.stem.split('-')[-1], 'package mismatch')
    with ZipFile(project) as z, ZipFile(binary) as firmware:
        m = json.loads(firmware.read('manifest.json'))
        d = json.loads(z.read('design.json'))
        proof = json.loads(z.read('native-check.json'))
        check_sources(z,d,k)
        if 'power.html' in z.namelist():
            require(z.read('power.html') == (folder / 'power.html').read_bytes(), k)
            require(digest(z.read('firmware/link.html')) == m['viewerSha256'], k)
        require(proof['id'] == d['id'] == m['project'], k)
        require(proof['ok'] and proof['manufacturing']['ok'] and n['erc'] == n['drc'] == 0, k)
        require(d['spec']['mcu'] == row['mcu'] == m['mcu'], k)
        require(d['parsed']['source'] == row['source'], k)
        require(m['hub']['key'] == f['profile'], k)
        require(digest(firmware.read(m['file'])) == f['fileSha256'] == m['fileSha256'], k)
        require(m['gerberSha256'] == n['gerberSha256'], k)
        require(turn['fileSha256'] == f['fileSha256'] and turn['profile'] == f['profile'], k)
        require(turn['lengths'] == [1,32], k)
        half = [(i+1, e['part'], e['en']) for i, e in enumerate(d['spec']['hub']['io']) if e['type']=='485']
        require(half == [(v['port'],v['part'],v['en']) for v in turn['ports']], k)
        require(half == [(i+1, e['part'], e['en']) for i, e in enumerate(m['hub']['ports']) if e['type']=='485'], k)
        for event in turn['ports']:
            require(event['clockMHz'] == d['spec']['requested']['clockMHz'], k)
            require(event['enableUs'] > 0, k)
            require(min(event['single'], event['full']) >= event['enableUs']*event['clockMHz'], k)
        for key, name in [('gerberSha256', 'gerber.zip'), ('ipcSha256', 'test.ipc')]:
            require(n[key] == cam[key] == digest(z.read('native/' + name)) == proof['manufacturing']['hashes'][name], k)
        require(fit['outlineSha256'] == digest(z.read('mechanical/outline-mount.dxf')), k)
        pdf = z.read('native/schematic.pdf')
        require(pdf == (folder / 'native/schematic.pdf').read_bytes(), k)
        require(sheet['pdfSha256'] == digest(pdf) == proof['manufacturing']['hashes']['schematic.pdf'], k)
        require(sheet['parts'] == row['parts'] and sheet['nets'] == row['nets'], k)
        require(sheet['labels'] >= row['nets'] and sheet['runs'] >= 2*row['parts'] + sheet['labels'], k)
        require(sheet['minTextPt'] >= 5 and sheet['collisions'] == 0, k)
        if 'tool' in row:
            fit3 = z.read('fit-3d.html')
            require(fit3 == (folder/'fit-3d.html').read_bytes(), k)
            layout = json.loads(fit3.decode('utf-8').split('\nconst model=',1)[1].split('\n',1)[0])
            tests = layout['accessTests']
            require(len(tests) == row['tool']['count'], k)
            require(all(t['spare'] >= 0 and t['radius'] == 2 and t['slope'] == .5 for t in tests), k)
            require(min(t['spare'] for t in tests) == row['tool']['spare'], k)
            require(len(row['connectors']) == len(row['ports']), k)
            for info in row['connectors']:
                jack = next(c for c in d['board']['components'] if c['ref'] == info['ref'])
                require(jack['source']['mpn'] == info['mpn'] and len(jack['pads']) == info['pins'], k)
                access = [(str(t['pin']), t['net']) for t in tests if t['ref'] == info['ref']]
                want = [(str(p['number']), p['net']) for p in jack['pads']] if info['pitch']==3.5 else []
                require(access == want and all(p['drill'] == info['drill'] for p in jack['pads']), k)
        step = z.read('mechanical/board-fit.step')
        require(step == (folder/'mechanical/board-fit.step').read_bytes(), k)
        require(solid['stepSha256'] == digest(step), k)
        require(solid['solids'] == row['parts'] + 1, k)
        require(solid['holes'] == fit['npth'] + fit['pth'] and solid['volumeMm3'] > 0, k)
        require(z.read('firmware/link.html') == firmware.read('link.html'), k)
        require(z.read('channel-map.csv') == firmware.read('channel-map.csv'), k)
        page = z.read('copper.html')
        require(page == (folder / 'copper.html').read_bytes(), k)
        block = page.decode('utf-8').split('\nconst data=', 1)[1].split('\n', 1)[0]
        model = json.loads(block)
        circuit = model['circuits']
        truth = row['connectionTest']
        require(model['id'] == d['id'] and circuit['profile'] == f['profile'], k)
        require(truth['bomSha256'] == circuit['bom'] == digest(z.read('native/bom.tsv')), k)
        require(truth['headerSha256'] == circuit['source'] == digest(z.read('firmware/board.h')), k)
        require({n: truth[n] for n in circuit['stats']} == circuit['stats'], k)
        require(all(truth[n] == row[n] for n in ('pins', 'parts', 'nets', 'nc')), k)
        points = {p['ref']:p for p in model['pads'] if not p.get('via')}
        require(len(points) == truth['pins'] and truth['ports'] == len(row['ports']), k)
        pairs = [q for g in circuit['groups'] for q in g['probes']]
        require(sum(q['joined'] for q in pairs) == truth['joined'] > 0, k)
        require(len(pairs) - truth['joined'] == truth['separate'] > 0, k)
        for q in pairs:
            a, b = points[q['a']], points[q['b']]
            require(a != b and (a['net'] == b['net']) == q['joined'], k)
        return d


def merged(args):
    records = json.loads((args.library / 'records.json').read_text('utf-8'))
    configs = keyed(records, 'key')
    repeat = keyed([v for file in args.replay for v in transcript(file)], 'key')
    loop, fit = transcript(args.loop), transcript(args.mechanical)
    control, meta = loop.pop(), fit.pop()
    loops, locations, copper = keyed(loop), keyed(fit), keyed(transcript(args.copper))
    turns = keyed(transcript(args.turn))
    require(turns.keys() == locations.keys(), 'turnaround cases differ')
    pages = keyed(transcript(args.page))
    require(pages.keys() == locations.keys(), 'schematic pages differ')
    solids = keyed(transcript(args.step))
    require(solids.keys() == locations.keys(), 'STEP cases differ')
    require(control == {'mismatchBlocked': True}, 'no evidence of blocking a mismatched device')
    require(len(records) == len(loops) == len(copper) == len(locations) == meta['verified'], 'unequal totals')
    for label in ['npth', 'pth', 'locations']:
        require(sum(item[label] for item in fit) == meta[label], 'mechanical sum ' + label)
    keep = [k for k in configs if (type(k) is int) == args.matrix]
    require(len(keep) == (575 if args.matrix else 39), 'incomplete series')
    require(set(keep) <= repeat.keys(), 'missing replays')
    rows = []
    for k in keep:
        row = configs[k]
        name = f'c{k:03d}' if args.matrix else k
        wire, geometry, cam = loops[name], locations[name], copper[name]
        folder = one(args.library / 'projects', name + '-*')
        d = artifacts(folder, row, cam, geometry, solids[name], pages[name], turns[name])
        require(row['size'] == geometry['size'], name)
        require(row['pins'] == cam['pins'] == row['native']['ipcPins'] and
                row['nets'] == cam['nets'] and row['nc'] == cam['nc'], name)
        require(row['routing']['vias'] == cam['vias'] == row['native']['ipcVias'], name)
        require(cam['npth'] == geometry['npth'] == 4, name)
        require(cam['pth'] == geometry['pth'] + cam['vias'] == row['native']['plated'], name)
        require(wire['profile'] == row['firmware']['profile'] and wire['source'] == 'virtual-peripherals', name)
        require(wire['rx'] == wire['tx'] == len(row['ports']) == wire['ports'] and
                wire['csvRows'] == 2 * wire['rx'] and wire['expiryMs'] == d['spec']['hub']['idleMs'], name)
        require(all(repeat[k][field] == row[field] for field in ('parts','mcu','layers')), name)
        require(repeat[k]['files'] == 4 and repeat[k]['mm'] == row['routing']['mm'], name)
        extra = {} if args.matrix else {'revision': d['revision'], 'request': d['prompt'], 'parsed': d['parsed']}
        rows.append({'key': k, **extra, **row, 'repeat':repeat[k], 'loop':wire, 'mechanical':geometry, 'solid':solids[name], 'page':pages[name], 'turn':turns[name]['ports'],
                     'copper':{n: item for n, item in cam.items() if n not in ('gerberSha256','ipcSha256')}})
    return {'configurations':rows, 'control':control}


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('library', type=Path)
    for arg in ['loop','mechanical','copper','step','page','turn']:
        ap.add_argument('--' + arg, required=True, type=Path)
    ap.add_argument('--replay', required=True, nargs='+', type=Path)
    ap.add_argument('--matrix', action='store_true')
    ap.add_argument('--compare', type=Path)
    args = ap.parse_args()
    evidence = merged(args)
    if args.compare:
        require(json.loads(args.compare.read_text('utf-8-sig')) == evidence, 'records differ')
        print('verified', len(evidence['configurations']))
    else:
        print(json.dumps(evidence, ensure_ascii=False, indent=2))
