"""Measure text on the native schematic PDF, without reconstructing the SVG.

LCEDA Pro 4.1.126 exports horizontal text runs with stable colours for
designators, values and nets. Check the actual printed content and boxes.
A different exporter or a new theme requires review, not silent exclusion.
"""
import argparse
from collections import Counter
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile
import json
import fitz

EPSILON_PT = 0.20
REF, VALUE, NET = 0x000080, 0x0000ff, 0x12549d


def analyse(page, board):
    spans = []
    for block in page.get_text('dict')['blocks']:
        for line in block.get('lines', []):
            assert line['dir'] == (1,0)
            for s in line['spans']:
                txt = s['text'].strip()
                if not txt:
                    continue
                assert '\ufffd' not in txt and all(ord(x) >= 32 for x in txt)
                assert s['size'] >= 5
                spans.append(s)
    spans.sort(key=lambda s:s['bbox'][1])
    for i, s in enumerate(spans):
        x,y,w,h = s['bbox']
        assert 0 <= x < w <= page.rect.width and 0 <= y < h <= page.rect.height, ('clipped',s['text'])
        for j in range(i+1,len(spans)):
            b = spans[j]
            u,v,q,r = b['bbox']
            if v >= h:
                break
            dx,dy = min(w,q)-max(x,u), min(h,r)-max(y,v)
            assert min(dx,dy) <= EPSILON_PT, ('text collision',s['text'],b['text'],dx,dy,x,y)

    def labels(color):
        return Counter(s['text'].strip() for s in spans if s['color']==color)

    parts = board['components']
    refs, values = labels(REF), labels(VALUE)
    assert refs == Counter(c['ref'] for c in parts)
    assert values == Counter(c['value'] for c in parts)
    nets = {pad['net'] for c in parts for pad in c['pads'] if pad.get('net')}
    actual = labels(NET)
    assert nets == set(actual), (nets-set(actual), set(actual)-nets)
    return dict(parts=len(parts), nets=len(nets), labels=sum(actual.values()), runs=len(spans),
                minTextPt=round(min(s['size'] for s in spans),3), collisions=0)


def verify(folder):
    project, = [f for f in folder.glob('WishPCB-v*-????????????.zip') if '-link-' not in f.name]
    with ZipFile(project) as archive:
        d = json.loads(archive.read('design.json'))
        report = json.loads(archive.read('native-check.json'))
        raw = archive.read('native/schematic.pdf')
        assert raw == (folder/'native/schematic.pdf').read_bytes()
        digest = sha256(raw).hexdigest()
        assert report['id'] == d['id']
        assert digest == report['manufacturing']['hashes']['schematic.pdf']
        with fitz.open(stream=raw,filetype='pdf') as doc:
            assert len(doc)==1
            return dict(case=folder.name.split('-')[0],pdfSha256=digest,**analyse(doc[0],d['board']))


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('library',type=Path)
    args=parser.parse_args()
    projects=sorted((args.library/'projects').iterdir())
    assert len(projects)==len(json.loads((args.library/'records.json').read_text('utf-8')))>0
    for sub in projects:
        try:
            print(json.dumps(verify(sub)),flush=True)
        except Exception as ex:
            raise RuntimeError(sub.name) from ex
