"""Independent CAM continuity test for completed LCEDA bench boards.

Generate the graph from flattened artwork + plated holes before consulting net
names. An IPC terminal can only label a connected region, never join two.
See test/hub_cam.py for the supported output dialect. Requires Shapely 2.x.
"""
import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import ZipFile

from shapely import STRtree, Point, box, prepare, union_all, get_parts
from hub_cam import BoardError, disk, holes, plot, require


@dataclass(frozen=True)
class Pad:
    ref: str
    net: str
    pos: tuple
    w: float
    h: float
    drill: float = 0

    def test_shape(self):
        if self.drill:
            require(self.w > self.drill, "annulus missing " + self.ref)
            return disk(self.pos, (self.w + self.drill) / 2).exterior
        # Compare an inset rectangular test surface, not just its centre.
        x, y = self.pos
        a, b = self.w / 2 - .002, self.h / 2 - .002
        require(a > 0 and b > 0, "empty pad")
        return box(x - a, y - b, x + a, y + b)


def networks(data):
    rows, mounts = [], {}
    via = 0
    require("P  VER   IPC-D-356A" in data and "P  UNITS  CUST 1" in data, "unexpected IPC format")
    for line in data.splitlines():
        if line.startswith('327'):
            m = re.fullmatch(r'327(\S+)\s+(\S+)\s*-(\d+)\s+PA01X\s*(\d+)Y\s*(\d+)X(\d+)Y(\d+)R000 S2\s*', line)
            require(m, "unsupported SMD format")
            net, ref, pin, x, y, w, h = m.groups()
            drill = '0'
        elif line.startswith('317'):
            m = re.fullmatch(r'317(\S+)\s+(\S+)\s*-(\d*)\s+D(\d+)PA00X\s*(\d+)Y\s*(\d+)X(\d+)Y\s+S[03]\s*', line)
            require(m, "unsupported PTH format")
            net, ref, pin, drill, x, y, w = m.groups()
            if ref == "VIA":
                require(not pin and net != 'N/C', 'unnamed via')
                via += 1
                pin = str(via)
            h = w
        elif line.startswith('367'):
            m = re.fullmatch(r'367N/C\s+-\s+D(\d+)UA00X\s*(\d+)Y\s*(\d+)X(\d+)Y\s+S0\s*', line)
            require(m and m[1] == m[4], "unexpected non-plated hole")
            mounts[(int(m[2]) / 1000, int(m[3]) / 1000)] = int(m[1]) / 1000
            continue
        else:
            require(line.startswith(('C ', 'P ', '078', '089', '378', '389', '999')) or not line.strip(),
                    "unknown IPC record " + line[:8])
            continue
        tag = ref + '_' + pin
        if net == 'N/C':
            net = 'NC@' + tag
        rows.append(Pad(tag, net, (int(x) / 1000, int(y) / 1000), int(w) / 1000, int(h) / 1000,
                        int(drill) / 1000))
    require(rows and len(mounts) == 4 and len(set(p.ref for p in rows)) == len(rows), "missing or duplicate pads")
    return rows, mounts


def flying(raw, pads):
    data = json.loads(raw)
    require(data['lengthUnit'] == "mil", "probe units")
    pins = {p.ref: p for p in pads if not p.ref.startswith('VIA_')}
    components = {p.split('_')[0] for p in pins}
    require({r[1] for r in data['components']['rows']} == components, "missing probe components")
    counts, nc = Counter(), set()
    for row in data['pins']['rows']:
        _, name, x, y, side, kind, net, _, shape, a, b, d, length, angle = row
        require(name in pins, "stray probe point " + name)
        pad = pins[name]
        require(side == 'T' and angle == 0 and length == d and
                (kind, shape) == (('DIP', 'C') if pad.drill else ('SMD', 'R')), "probe kind " + name)
        xywhd = (*pad.pos, pad.w, pad.h, pad.drill)
        require(all(abs(value * .0254 - target) <= .001 for value, target in zip((x, y, a, b, d), xywhd)),
                "probe geometry " + name)
        if pad.net.startswith('NC@'):
            require(re.fullmatch(r"NET_\d+", net) and net not in nc, "shared NC in probe file")
            nc.add(net)
        else:
            require(pad.net == net, "probe net " + name)
        counts[name] += 1
    # This writer emits a through-hole pad twice with matching coordinates.
    require(counts == {key: (2 if p.drill else 1) for key, p in pins.items()}, "probe count")
    return len(pins)


def physical_layers(files):
    suffix = ['.GTL', '.G1', '.G2', '.GBL'] if '.G1' in files else ['.GTL', '.GBL']
    require(set(suffix) == {k for k in files if re.fullmatch(r'\.(GTL|GBL|G\d+)', k)}, "copper stack")
    plated = holes(files['plated'], True)
    plain = holes(files['plain'], False)
    require(not plain.keys() & plated.keys(), "plated and non-plated drill collision")
    drills = union_all([disk(pos, d) for pos, d in {**plain, **plated}.items()])
    layers = {}
    for key in suffix:
        etched = plot(files[key]).difference(drills)
        pieces = list(get_parts(etched))
        require(pieces and all(c.geom_type == 'Polygon' and c.area > 1e-9 for c in pieces), "invalid copper " + key)
        layers[key] = pieces
    return layers, plated, plain


def connect(layers, plated, pads):
    parts, owners, neighbors = [], [], []
    parent = []
    groups = defaultdict(set)
    # One disjoint-set node per polygon, not one per track or net name.
    def find(n):
        while parent[n] != n:
            parent[n] = parent[parent[n]]
            n = parent[n]
        return n
    def bridge(a, b):
        parent[find(b)] = find(a)
    offset = 0
    for layer, pieces in layers.items():
        tree = STRtree(pieces)
        prepare(pieces)
        parts.extend(pieces)
        parent.extend(range(offset, offset + len(pieces)))
        # Only plated barrels can join the layers. Their existence is derived
        # from the drill file. Net names and via ownership are not used here.
        for xy, diameter in plated.items():
            ring = disk(xy, diameter + .08).exterior
            hit = [int(i) + offset for i in tree.query(ring) if pieces[i].covers(ring)]
            require(len(hit) == 1, f"barrel missing or broken {layer} {xy}")
            groups[xy].add(hit[0])
        # Save likely closest pairs. Ignore pairs of islands that subsequently
        # turn out to be connected through a different layer.
        x, y = tree.query(pieces, predicate='dwithin', distance=.5)
        neighbors.extend((int(i) + offset, int(j) + offset, layer) for i, j in zip(x, y) if i < j)
        if layer == '.GTL':
            for p in pads:
                region = p.test_shape()
                hit = [int(i) for i in tree.query(region) if pieces[i].covers(region)]
                require(len(hit) == 1, "pad missing or split " + p.ref)
                owners.append((p, hit[0]))
        offset += len(pieces)
    for xy, g in groups.items():
        require(len(g) == len(layers), f"not through {xy}")
        for k in g:
            bridge(min(g), k)
    nets, reverse = {}, {}
    for p, i in owners:
        k = find(i)
        require(k not in nets or nets[k] == p.net, f"short {nets.get(k)} to {p.net} at {p.ref}")
        require(p.net not in reverse or reverse[p.net] == k, f"open {p.net} at {p.ref}")
        nets[k] = p.net
        reverse[p.net] = k
    for k in set(map(find, range(len(parts)))) - nets.keys():
        raise BoardError(f"unassigned copper island near {parts[k].bounds}")
    minimum = {}
    for i, j, layer in neighbors:
        a, b = find(i), find(j)
        if a == b:
            continue
        d = parts[i].distance(parts[j])
        require(d > .001, f"touch {nets[a]} {nets[b]}")
        if layer not in minimum or minimum[layer][0] > d:
            minimum[layer] = (d, *sorted((nets[a], nets[b])))
    require(minimum, 'no adjacent conductors')
    return {'nets': sum(not n.startswith('NC@') for n in reverse), 'nc': sum(n.startswith('NC@') for n in reverse),
            'layers': {k: len(v) for k, v in layers.items()},
            'minGapMm': round(min(v[0] for v in minimum.values()), 4),
            'closest': {k: [round(d, 4), a, b] for k, (d, a, b) in minimum.items()}}


def read_cam(data):
    with ZipFile(BytesIO(data)) as package:
        names = package.namelist()
        require(len(names) == len(set(names)), 'duplicate artwork')
        require(sum(e.file_size for e in package.infolist()) < 128_000_000, 'unexpected plot size')
        def read(tail):
            items = [name for name in names if name.endswith(tail)]
            require(len(items) == 1, 'ambiguous CAM file ' + tail)
            return package.read(items[0]).decode('utf-8-sig')
        layers = [Path(n).suffix for n in names if re.search(r'\.(GTL|GBL|G\d+)$', n)]
        return {**{suffix: read(suffix) for suffix in layers},
                'plated': read('_PTH_Through.DRL'), 'plain': read('_NPTH_Through.DRL'),
                'probe': read('FlyingProbeTesting.json')}


def check(files, netlist):
    layers, plated, plain = physical_layers(files)
    pads, mounts = networks(netlist)
    require({p.pos: p.drill for p in pads if p.drill} == plated and mounts == plain, "IPC drill disagreement")
    pins = flying(files['probe'], pads)
    result = connect(layers, plated, pads)
    return {'pins': pins, 'vias': len(pads) - pins, 'pth': len(plated), 'npth': len(plain), **result}


def inspect(name, artwork, ipc):
    result = check(read_cam(artwork), ipc.decode("utf-8-sig"))
    return {'case': name, **result, 'gerberSha256': sha256(artwork).hexdigest(),
            'ipcSha256': sha256(ipc).hexdigest()}


def library(root, only):
    rows = json.loads((root / 'records.json').read_text(encoding='utf-8'))
    designs = {}
    for item in root.glob('projects/*/WishPCB-v*.zip'):
        key = item.parent.name.split('-')[0]
        if not only or key in only:
            with ZipFile(item) as pkg:
                if 'native/gerber.zip' not in pkg.namelist():
                    continue
            require(key not in designs, f"duplicate design {key}")
            designs[key] = item
    require(len(designs) == (len(only) if only else len(rows)), "incomplete library")
    for row in rows:
        k = row['key']
        name = k if isinstance(k, str) else f"c{k:03d}"
        if only and name not in only:
            continue
        with ZipFile(designs[name]) as pkg:
            result = inspect(name, pkg.read('native/gerber.zip'), pkg.read('native/test.ipc'))
        for key in ('gerberSha256', 'ipcSha256'):
            require(result[key] == row['native'][key], name + " file mismatch " + key)
        for key in ('nets', 'nc', 'pins'):
            require(result[key] == row[key], f"{name} mismatch {key} {result[key]} {row[key]}")
        require(result['vias'] == row['routing']['vias'] and len(result['layers']) == row['layers'],
                name + " layers or vias")
        yield result



def challenge(artwork, ipc):
    """Controlled faults on the compact example in memory. Never edit the files."""
    files = read_cam(artwork)
    check(files, ipc)
    pads = {p.ref: p for p in networks(ipc)[0]}
    def encoded(tag):
        x, y = pads[tag].pos
        return 'G01X%dY%dD0' % (round(x * 100000), round(y * 100000))
    start, stop = encoded('J1_2'), encoded('J1_3')
    top = files['.GTL']
    require(pads['J1_2'].net == 'USB_N' and pads['J1_3'].net == 'USB_P', 'wrong project')
    def extra(commands):
        return top.replace('M02*', 'G54D' + round_tool + '*\n' + commands + '\nM02*')
    round_tool = next(m[1] for m in re.finditer(r'%ADD(\d+)C,([0-9.]+)\*%', top) if float(m[2]) == .3)
    draw = re.search(re.escape(start + '2*') + r'\s+G01X\d+Y\d+D01\*\s+G01X\d+Y\d+D01\*', top)
    require(draw, "no USB trunk")
    cut = top[:draw.end() - 2] + '2' + top[draw.end() - 1:]
    via = encoded('VIA_1') + '3*'
    probes = json.loads(files['probe'])
    next(r for r in probes['pins']['rows'] if r[1] == 'J1_2')[6] = 'USB_P'
    damaged = [
        ('open USB_N', '.GTL', cut),
        ('short ', '.GTL', extra(start + '2*\n' + stop + '1*')),
        ('unassigned copper', '.GTL', extra('G01X800000Y3200000D03*')),
        ('barrel missing', '.GBL', files['.GBL'].replace(via, '', 1)),
        ('IPC drill disagreement', 'plated', re.sub(r'(?m)^X.*?Y[0-9.]+(?=\s|$)', '', files['plated'], count=1)),
        ('probe net', 'probe', json.dumps(probes)),
        ('unsupported primitive', '.GTL', top.replace('G75*', 'G75*\n%LPC*%'))
    ]
    for expected, layer, data in damaged:
        require(files[layer] != data, "no injected difference " + expected)
        try:
            check({**files, layer: data}, ipc)
        except BoardError as e:
            require(str(e).startswith(expected), f"expected {expected} got {e}")
            print(json.dumps({"detected": str(e)}), flush=True)
        else:
            raise BoardError("fault was missed " + expected)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Check production copper against IPC-D-356A and flying-probe records')
    parser.add_argument('folder', type=Path)
    parser.add_argument('--only', nargs='+')
    parser.add_argument('--challenge', action='store_true', help='Run in-memory fault tests on the compact case')
    args = parser.parse_args()
    folder = args.folder
    if args.challenge:
        with ZipFile(next(folder.glob('projects/compact-*/WishPCB-v1-????????????-????????????.zip'))) as pkg:
            challenge(pkg.read('native/gerber.zip'), pkg.read('native/test.ipc').decode("utf-8-sig"))
    elif (folder / 'gerber.zip').is_file():
        print(json.dumps(inspect(folder.name, (folder / 'gerber.zip').read_bytes(), (folder / 'test.ipc').read_bytes())))
    else:
        for record in library(folder, set(args.only or [])):
            print(json.dumps(record), flush=True)
