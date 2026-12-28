"""Reopen the assembly envelope in an independent CAD kernel (cadquery-ocp).
Verify the actual topology, orientation, bores and dimensions, not just text.
"""
from collections import Counter
from hashlib import sha256
from math import pi, isclose, hypot
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import argparse
import json
from OCP.STEPControl import STEPControl_Reader
from OCP.IFSelect import IFSelect_RetDone
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepGProp import BRepGProp
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.Bnd import Bnd_Box
from OCP.GProp import GProp_GProps
from OCP.TopAbs import TopAbs_SOLID, TopAbs_FACE
from OCP.TopExp import TopExp_Explorer
from OCP.GeomAbs import GeomAbs_Cylinder


def objects(parent, kind):
    it = TopExp_Explorer(parent, kind)
    while it.More():
        yield it.Current()
        it.Next()


def bounds(o):
    box = Bnd_Box()
    BRepBndLib.AddOptimal_s(o, box, False, False)
    return tuple(round(x, 5) for x in box.Get())


def volume(o):
    props = GProp_GProps()
    BRepGProp.VolumeProperties_s(o, props)
    return props.Mass()


def verify(path, model):
    from OCP.TopoDS import TopoDS
    reader = STEPControl_Reader()
    if reader.ReadFile(str(path)) != IFSelect_RetDone or reader.TransferRoots() != 1:
        raise ValueError('STEP read failed')
    shape = reader.OneShape()
    assert BRepCheck_Analyzer(shape).IsValid(), path
    solids = list(objects(shape, TopAbs_SOLID))
    assert len(solids) == len(model['parts']) + 1
    w, h, r, t = [model[k] for k in ('w', 'h', 'r', 'thickness')]
    board, = [s for s in solids if bounds(s)[2] < 0]
    assert bounds(board) == (0, 0, -t, w, h, 0)
    holes = model['holes'] + model['bores']
    expect = Counter()
    for p in holes:
        expect[round(p['x'], 5), round(p['y'], 5), round(p['d']/2, 5)] += 2
    if r:
        for x in [r, w-r]:
            for y in [r, h-r]:
                expect[x, y, r] += 1
    actual = Counter()
    for face in objects(board, TopAbs_FACE):
        surf = BRepAdaptor_Surface(TopoDS.Face_s(face))
        if surf.GetType() == GeomAbs_Cylinder:
            cylinder = surf.Cylinder()
            center = cylinder.Location()
            assert isclose(abs(cylinder.Axis().Direction().Z()), 1, abs_tol=1e-7)
            actual[round(center.X(), 5), round(center.Y(), 5), round(cylinder.Radius(), 5)] += 1
    assert actual == expect, ((actual-expect), (expect-actual))
    v = (w*h - (4-pi)*r*r - pi/4*sum(p['d']**2 for p in holes))*t
    assert isclose(volume(board), v, abs_tol=1e-6)
    by_box = {bounds(o): volume(o) for o in solids if not o.IsSame(board)}
    assert len(by_box) == len(model['parts'])
    for p in model['parts']:
        a, b, c, d = p['box']
        top = p['top']
        box = tuple(round(n, 5) for n in (a, b, 0, c, d, top))
        assert isclose(by_box.pop(box), (c-a)*(d-b)*top, abs_tol=1e-6), p['ref']
    assert not by_box
    return dict(solids=len(solids), holes=len(holes), volumeMm3=round(v, 5),
                stepSha256=sha256(path.read_bytes()).hexdigest())


def against_layout(model, design, step):
    """Rebuild coordinates independently from the saved placement and drills.
    The CAD file deliberately omits via cuts and copper. Via land diameters
    still bound the footprint of insulating hardware in the clearance report.
    """
    assert model['stepSha256'] == sha256(step).hexdigest()
    b, s = design['board'], design['spec']
    w, h, r = b['widthMm'], b['heightMm'], b['cornerRadiusMm']
    assert (w, h, r) == (model['w'], model['h'], model['r'])
    assert (s['widthMm'], s['heightMm'], s['cornerRadiusMm']) == (w, h, r)
    assert model['thickness'] == (b.get('stackup') or {}).get('nominalMm', 1.6)
    assert model['id'] == design['id'] and model['mcu'] == s['mcu']
    assert model['layers'] == s['layerCount']
    assert not model['contacts']
    assert len(model['parts']) == len(b['components'])
    assert model['traces'] == [{k:a[k] for k in ['layer','points','width','net']} for a in b['traces']]

    def loc(p):
        return (round(p['x'], 6), round(h-p['y'], 6))

    def rect_gap(x, y, box):
        a, b, c, d = box
        return hypot(x-min(max(x,a),c), y-min(max(y,b),d))

    parts = {p['ref']:p for p in model['parts']}
    split = bool(s['hub'].get('external5V'))
    assert ('xh' in model) == split
    if split:
        j = parts['J4']
        assert (j['kind'], j['part'], j['top']) == ('xh', 'B2B-XH-A(LF)(SN)', 7)
        assert [parts[k]['kind'] for k in ['D5','U8']] == ['sma','dcu']
        assert [p['net'] for p in j['pins']] == ['EXT5V','GND']
        assert [p['d'] for p in j['pins']] == [1,1]
        assert [p['x'] for p in j['pins']] == [j['x']+1.25,j['x']-1.25]
        assert [p['y'] for p in j['pins']] == [j['y']]*2
        lane = model['xh']
        assert lane['center'] == [j['x'], round(j['y']+.525,6)]
        assert lane['clear'] and min(lane['edge'],lane['spare']) >= 0
        assert (lane['margin'],lane['mated'],lane['straight'],lane['top']) == (1,9.8,10,19.8)
        assert lane['box'] == [round(v+delta,5) for v,delta in zip(j['box'],(-1,-1,1,1))]
        for header in model['headers']:
            x0,y0,x1,y1 = parts[header['ref']]['box']
            left,bottom,right,top = lane['box']
            assert header['limit'] <= max(left-x1,bottom-y1,x0-right,y0-top)+1e-6
    bores, lands, boxes = [], [], {}
    for c in b['components']:
        ref, body = c['ref'], c['body']
        p = parts.pop(ref)
        assert (p['x'], p['y']) == loc(c)
        a, d = loc(body)
        boxes[ref] = [a, round(d-body['height'], 6), round(a+body['width'], 6), d]
        if split and ref in ('U8','D5'):
            assert p['bodyBox'] == boxes[ref]
            dx,dy,top = (1.05,1.6,.9) if ref == 'U8' else (2.795,1.46,2.3)
            x,y = loc(c)
            boxes[ref] = [round(k,6) for k in (x-dx,y-dy,x+dx,y+dy)]
            assert p['top'] == top and not p['allocated']
            assert p['pins'][0]['x'] > x
            if ref == 'U8':
                assert p['pins'][0]['y'] > y
        assert p['box'] == boxes[ref], ref
        assert p['part'] == c['source']['mpn']
        assert len(p['pins']) == len(c['pads'])
        for pin, pad in zip(p['pins'], c['pads']):
            x, y = loc(pad)
            drill, number = pad.get('drill', 0), str(pad['number'])
            alias = ref+'.'+number
            if drill:
                bores.append((alias,x,y,drill))
            dx, dy = pad.get('width',pad.get('diameter')), pad.get('height',pad.get('diameter'))
            circular = bool(pad.get('diameter') and number != '1')
            assert (pin['n'],pin['net'],pin['x'],pin['y'],pin['w'],pin['h'],pin['d'],pin['round']) == (
                number,pad.get('net') or '',x,y,dx,dy,drill,circular), alias
            lands.append((x,y,dx,dy,circular))
    assert not parts
    assert Counter(bores) == Counter((p['ref'],p['x'],p['y'],p['d']) for p in model['bores'])
    vias = [(*loc(v), v['diameter'], v['drill']) for v in b['vias']]
    assert vias == [(v['x'], v['y'], v['d'], v['drill']) for v in model['vias']]
    holes = {p['ref']:p for p in model['holes']}
    assert len(holes) == len(b['holes']) == 4
    for t in b['holes']:
        p = holes.pop(t['id'])
        x, y = loc(t)
        assert (p['x'],p['y'],p['d']) == (x,y,t['drill'])
        # Distance field of the outline as an inset rectangle dilated by r.
        dx, dy = abs(x-w/2) - w/2+r, abs(y-h/2) - h/2+r
        edge = r - hypot(max(dx,0),max(dy,0)) - min(max(dx,dy),0)
        body = min(rect_gap(x,y,box) for box in boxes.values())
        pad = min(hypot(x-a,y-b)-u/2 if circle else rect_gap(x,y,[a-u/2,b-v/2,a+u/2,b+v/2])
                  for a,b,u,v,circle in lands)
        via = min((hypot(x-a,y-b)-d/2 for a,b,d,_ in vias), default=float('inf'))
        if vias:
            assert isclose(via,p['via']['gap'],abs_tol=5.01e-7)
        for actual, saved in [(edge,p['edge']), (body,p['obstacle']['gap']), (pad,p['pad']['gap']),
                              (min(edge,body,pad,via),p['radius'])]:
            assert isclose(actual,saved,abs_tol=5.01e-7), (t, actual, saved)
        if s['hub'].get('supportMm'):
            assert model['support'] == dict(diameter=s['hub']['supportMm'],margin=s['hub']['supportMarginMm'])
            assert min(edge,body,pad,via)+1e-7 >= s['hub']['supportMm']/2+s['hub']['supportMarginMm']
    assert not holes


def projects(folder, temp):
    if (folder/'records.json').is_file():
        for sub in sorted((folder/'projects').iterdir()):
            key = sub.name.split('-')[0]
            file, = sub.glob('WishPCB-v?-????????????-????????????.zip')
            with ZipFile(file) as z:
                design = json.loads(z.read('design.json'))
                payload = z.read('mechanical/board-fit.step')
                assert payload == (sub/'mechanical/board-fit.step').read_bytes()
                local = temp/'input.step'
                local.write_bytes(payload)
                page = z.read('fit-3d.html')
                assert page == (sub/'fit-3d.html').read_bytes()
                model = json.loads(page.decode().split('\nconst model=', 1)[1].split('\n', 1)[0])
                against_layout(model, design, payload)
                yield key, local, model
    else:
        for file in sorted(folder.glob('*.step')):
            yield file.stem, file, json.loads(file.with_suffix('.json').read_text('utf-8'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('library', type=Path)
    args = parser.parse_args()
    count = 0
    with TemporaryDirectory(dir='.') as temp:
        for key, path, model in projects(args.library, Path(temp)):
            print(json.dumps(dict(case=key, **verify(path, model))), flush=True)
            count += 1
    assert count > 0
    if (args.library/'records.json').is_file():
        assert count == len(json.loads((args.library/'records.json').read_text('utf-8')))
