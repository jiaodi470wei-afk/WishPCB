"""Cross-check the exported A4 book by following links in its final PDF."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
from zipfile import ZipFile
import fitz

book = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts' / 'hub-book.py'))


def destination(links, bounds):
    r = fitz.Rect(bounds[:4])
    center = (r.tl + r.br) / 2
    targets = [x['page'] for x in links if center in x['from']]
    assert len(targets) == 1, (bounds[:5], targets)
    return targets[0]


def inspect(payload, design, info):
    pins = {c['ref'] + '.' + str(p['number']): p.get('net') or ''
            for c in design['board']['components'] for p in c['pads']}
    refs, labels, printed, destinations = {}, [], {}, {}
    with fitz.open('pdf', payload) as doc:
        assert not doc.is_encrypted and len(doc) == info['pages']
        start = 1 + info['circuits']
        front = {v['page'] for v in doc[0].get_links()}
        assert front == set(range(1, start+1))
        for page in doc:
            links = page.get_links()
            assert all(q['kind'] == fitz.LINK_GOTO and q['page'] < len(doc) for q in links)
            assert '\ufffd' not in page.get_text()
            a, b = sorted((page.rect.width, page.rect.height))
            assert abs(a-595.28) < .1 and abs(b-841.89) < .1
            if 0 < page.number < start:
                for block in page.get_text('dict')['blocks']:
                    for line in block.get('lines', []):
                        for span in line['spans']:
                            value = span['text'].strip()
                            if value and span['color'] == 0x80:
                                assert value not in refs
                                refs[value] = page.number
                            if value and span['color'] == 0x12549d:
                                labels.append((value, destination(links, span['bbox'])))
            if page.number < start:
                continue
            current = None
            words = page.get_text('words')
            for w in sorted(words, key=lambda w: (round(w[1]/7), w[0])):
                word = w[4]
                if not 108 < (w[1]+w[3])/2 < 783:
                    continue
                if abs(w[0]-36) < .5:
                    current = '' if word == 'NC' else word
                    assert current not in destinations, current
                    destinations[current] = page.number
                if 177 <= w[0] < 500:
                    assert re.fullmatch(r'[A-Z]+\d+\.[A-Za-z0-9]+', word), word
                    assert word not in printed and current is not None
                    printed[word] = current
                    assert destination(links, w) == refs[word.partition('.')[0]], word
    assert set(refs) == {part['ref'] for part in design['board']['components']}
    assert printed == pins
    assert len(labels) == info['labels']
    assert set(name for name, _ in labels) == set(pins.values())-{''}
    assert all(destinations[name] == pg for name, pg in labels)
    return dict(parts=len(refs), labels=len(labels), pins=len(pins), pages=info['pages'], links=info['links'])


def reject(data, name):
    bad = {**data, name: data[name] + b' '}
    try:
        book['sources'](bad.__getitem__)
    except ValueError:
        return
    raise AssertionError('accepted a mismatch in '+name)


def run(path, keys):
    rows = json.loads((path/'records.json').read_bytes())
    pending = set(keys or [])
    count = Counter()
    for row in rows:
        key = row['key']
        name = 'c%03d' % key if isinstance(key, int) else key
        if keys and name not in pending:
            continue
        pending.discard(name)
        project, = (path/'projects').glob(name+'-*/WishPCB-v*-????????????-????????????.zip')
        with ZipFile(project) as zipfile:
            design = json.loads(zipfile.read('design.json'))
            assert sha256(zipfile.read('WishPCB/sch/Schematic1/P1.esch2')).hexdigest() == row['native']['schematicSha256']
            origin = sha256(zipfile.read('native/schematic.pdf')).hexdigest()
            if not count:
                data = {f:zipfile.read(f) for f in ['native-check.json','design.json', 'native/gerber.zip','WishPCB/sch/Schematic1/P1.esch2',
                                                     'native/test.ipc', 'native/schematic.pdf']}
                for f in ('design.json', 'WishPCB/sch/Schematic1/P1.esch2', 'native/gerber.zip', 'native/test.ipc', 'native/schematic.pdf'):
                    reject(data, f)
        try:
            payload, info = book['build'](project)
            assert info['source'] == origin
            assert info['sha256'] == sha256(payload).hexdigest()
            assert info['id'] == design['id'] and info['nets'] == row['nets'] and info['pads'] == row['pins']
            totals = inspect(payload, design, info)
        except Exception as exc:
            raise RuntimeError(name) from exc
        count.update(totals)
        count['cases'] += 1
        print(json.dumps({'case':name, **info}), flush=True)
        fitz.TOOLS.store_shrink(80)
    assert not pending and count['cases']
    print(json.dumps(dict(count)))


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('请启用断言')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('library', type=Path)
    parser.add_argument('--keys', nargs='+')
    args = parser.parse_args()
    run(args.library, args.keys)
