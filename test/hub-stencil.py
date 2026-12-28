"""Check native LCEDA bench-board apertures, drill registration and schematic pins.

Run python -X utf8 -B test/hub-stencil.py LIBRARY [--only station compact]
or give a single project ZIP. Only standard-library modules are needed.
All distances are in mm. Copper continuity is tested separately by hub-copper.py.
This test reads positive flashes from LCEDA Pro's metric 4.5 Gerbers. It checks
the exported openings, not a fabricator's subsequent stencil modifications.
"""
import argparse
from collections import defaultdict
from hashlib import sha256
from io import BytesIO
import json
from math import hypot
from pathlib import Path
import re
from zipfile import ZipFile


def check(ok, message):
    if not ok:
        raise ValueError(message)


def put(mapping, key, value):
    check(key not in mapping, f"duplicate record at {key}")
    mapping[key] = value


def same(label, actual, expected):
    if actual != expected:
        key = next(k for k in actual.keys() | expected.keys()
                   if k not in actual or k not in expected or actual[k] != expected[k])
        raise ValueError(f"{label} at {key}: got {actual.get(key, 'missing')}, "
                         f"expected {expected.get(key, 'missing')}")


# The macro's first argument is a diameter. The remaining four arguments
# describe two corners of the core rectangle, before the round expansion.
ROUND_RECT = (
    "%AMRoundRect*1,1,$1,$2,$3*1,1,$1,$4,$5*1,1,$1,0-$2,0-$3*1,1,$1,0-$4,0-$5*"
    "20,1,$1,$2,$3,$4,$5,0*20,1,$1,$4,$5,0-$2,0-$3,0*20,1,$1,0-$2,0-$3,0-$4,0-$5,0*"
    "20,1,$1,0-$4,0-$5,$2,$3,0*4,1,4,$2,$3,$4,$5,0-$2,0-$3,0-$4,0-$5,$2,$3,0*%"
)
TOOL = re.compile(r"%ADD(\d+)(C|R|RoundRect),([0-9.X-]+)\*%")
FLASH = re.compile(r"G01X(-?\d+)Y(-?\d+)D03\*")
STROKE = re.compile(r"G0[123]X-?\d+Y-?\d+(?:I-?\d+J-?\d+)?D0[12]\*")


def flashes(data, layer):
    """Represent each opening by (core width, core height, expansion radius)."""
    lines = [s.strip() for s in data.splitlines() if s.strip() and not s.startswith("G04 ")]
    check(lines[:2] == ["%FSLAX45Y45*%", "%MOMM*%"] and lines[-1:] == ["M02*"],
          f"format or units {layer}")
    openings, tools = {}, {}
    copper = layer in {".GTL", ".GBL", ".G1", ".G2"}
    tool = None
    rounded = False
    for line in lines[2:-1]:
        if line == "G75*":
            continue
        if line == ROUND_RECT and layer == ".GTS" and not rounded:
            rounded = True
        elif m := TOOL.fullmatch(line):
            n, kind, dimensions = m.groups()
            values = tuple(map(float, dimensions.split("X")))
            if kind == "C":
                diameter, = values
                aperture = (0, 0, diameter / 2)
            elif kind == "R":
                w, h = values
                aperture = (w, h, 0)
            else:
                diameter, x1, y1, x2, y2 = values
                check(rounded and x1 == -x2 and y1 == y2 and diameter > 0,
                      f"unsupported RoundRect {line}")
                aperture = (2*x2, 2*y2, diameter / 2)
            w, h, radius = aperture
            check(radius >= 0 and (w > 0 and h > 0 or w == h == 0 and radius > 0),
                  f"invalid aperture {line}")
            put(tools, n, aperture)
        elif m := re.fullmatch(r"G54D(\d+)\*", line):
            tool = tools[m[1]]
        elif m := FLASH.fullmatch(line):
            check(tool, f"no aperture {layer}")
            put(openings, (int(m[1])/100000, int(m[2])/100000), tool)
        elif copper and (line in {"G36*", "G37*"} or STROKE.fullmatch(line)):
            # hub-copper.py handles the actual trace and plane geometry.
            continue
        else:
            raise ValueError(f"unsupported {layer} operation {line[:65]}")
    return openings


def drills(data, plated):
    lines = [s.strip() for s in data.splitlines() if s.strip()]
    check(lines[0] == (";TYPE=PLATED" if plated else ";TYPE=NON_PLATED")
          and "METRIC,LZ,0000.00000" in lines and "G90" in lines and lines[-1] == "M30",
          "unsupported Excellon header or plating")
    tools, hits = {}, {}
    size = None
    for line in lines[:-1]:
        if line.startswith(";") or line in {"M48", "METRIC,LZ,0000.00000", "%", "G05", "G90"}:
            continue
        if m := re.fullmatch(r"T(\d+)C(\d+\.\d+)", line):
            put(tools, m[1], float(m[2]))
        elif m := re.fullmatch(r"T(\d+)", line):
            size = tools[m[1]]
        elif m := re.fullmatch(r"X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)", line):
            check(size and size > 0, "missing drill tool")
            put(hits, (float(m[1]), float(m[2])), size)
        else:
            raise ValueError(f"unsupported drill operation {line}")
    return hits


def nearest(a, b=None):
    """Exact distance between disks and/or rounded rectangles, with X pruning."""
    # For a single set, compare unique pairs. For two sets, compare across sets.
    boxes = [(x, y, w/2, h/2, r, i) for i, group in enumerate((a, b or {}))
             for (x, y), (w, h, r) in group.items()]
    boxes.sort(key=lambda v: v[0] - v[2] - v[4])
    best, pair = float("inf"), None
    for i, (x, y, dx, dy, radius, side) in enumerate(boxes):
        for j in range(i + 1, len(boxes)):
            u, v, du, dv, other, group = boxes[j]
            if u - du - other - x - dx - radius >= best:
                break
            if b is not None and group == side:
                continue
            gap = hypot(max(0, abs(x-u)-dx-du), max(0, abs(y-v)-dy-dv)) - radius - other
            if gap < best:
                best, pair = gap, ((x, y), (u, v))
    check(pair and best > 0, f"overlapping or missing openings {pair}")
    return round(best, 5), pair


def geometry(cam, board):
    def xy(item):
        return round(item["x"], 5), round(board["heightMm"] - item["y"], 5)

    smd, tht, via, mounts, circles, labels = {}, {}, {}, {}, {}, {}
    for part in board["components"]:
        for pad in part["pads"]:
            pos = xy(pad)
            put(labels, pos, f"{part['ref']}.{pad['number']}")
            if pad["drill"]:
                tht[pos] = pad["drill"]
                circles[pos] = pad["diameter"]
            else:
                smd[pos] = (pad["width"], pad["height"], 0)
    for item in board["vias"]:
        pos = xy(item)
        put(labels, pos, item["id"])
        via[pos] = item["drill"]
        circles[pos] = item["diameter"]
    for item in board["holes"]:
        pos = xy(item)
        put(labels, pos, item["id"])
        mounts[pos] = circles[pos] = item["drill"]

    same("plated drills", drills(cam["pth"], True), tht | via)
    same("via-only drills", drills(cam["vias"], True), via)
    same("non-plated drills", drills(cam["npth"], False), mounts)
    round_pads = {p: (0, 0, d/2) for p, d in circles.items()}
    for suffix in (".GTL", ".GBL", ".G1", ".G2"):
        if suffix in cam:
            same("copper " + suffix, flashes(cam[suffix], suffix),
                 round_pads | smd if suffix == ".GTL" else round_pads)

    # Bench preset: 1:1 paste, 40 um mask expansion per SMD edge,
    # 50 um around through-pads and mounting holes. Vias are tented.
    bottom = {p: (0, 0, round(d/2 + .05, 6)) for p, d in circles.items() if p not in via}
    top = bottom | {p: (w, h, .04) for p, (w, h, _) in smd.items()}
    paste = flashes(cam[".GTP"], ".GTP")
    same("paste", paste, smd)
    same("top mask", flashes(cam[".GTS"], ".GTS"), top)
    same("bottom mask", flashes(cam[".GBS"], ".GBS"), bottom)
    rim = min((circles[p]-d)/2 for p, d in (tht | via).items())
    check(rim > 0, "non-positive nominal annular ring")
    results = dict(smdPads=len(smd), pasteOpenings=len(paste), topMaskOpenings=len(top),
                   bottomMaskOpenings=len(bottom), thtPads=len(tht), vias=len(via),
                   pth=len(tht)+len(via), npth=len(mounts), minAnnularRingMm=round(rim, 5))
    holes = {p: (0, 0, d/2) for p, d in (tht | mounts | via).items()}
    for name, left, right in [
        ("minPasteWeb", paste, None), ("minMaskWeb", top, None),
        ("minViaPaste", {p: holes[p] for p in via}, paste),
        ("minDrillPaste", holes, paste),
        ("minViaMask", {p: holes[p] for p in via}, top)
    ]:
        mm, pair = nearest(left, right)
        results[name + "Mm"] = mm
        results[name + "Pair"] = [labels[p] for p in pair]
    return results


def documents(source, wanted):
    """Extract only the component, pin and wire records of the native sources."""
    docs, entries = {}, None
    for line in source.splitlines():
        if not line.startswith(('{"type":"DOCHEAD"', '{"type":"COMPONENT"', '{"type":"ATTR"',
                                '{"type":"PIN"', '{"type":"WIRE"', '{"type":"LINE"', '{"type":"PAD_NET"')):
            continue
        head, body = line.split("||", 1)
        if head == '{"type":"DOCHEAD"}':
            doc = json.loads(body[:-1])
            entries = None
            if doc["docType"] in wanted:
                entries = defaultdict(dict)
                put(docs, (doc["docType"], doc["uuid"]), entries)
        elif entries is not None:
            tag = json.loads(head)
            item = json.loads(body[:-1])
            if tag["type"] == "ATTR":
                put(entries["ATTR"].setdefault(item["parentId"], {}), item["key"], item["value"])
            else:
                put(entries[tag["type"]], tag["id"], item)
    return docs


def schematic(source):
    docs = documents(source, {"SYMBOL", "SCH_PAGE"})
    page, = [v for (kind, _), v in docs.items() if kind == "SCH_PAGE"]
    attrs = page["ATTR"]
    # These generated schematics contain named, orthogonal wire groups.
    # Index the segments themselves so a T contact is found along a segment,
    # while a crossing without a junction is not treated as a short.
    axes = [defaultdict(list), defaultdict(list)]
    groups, ends = defaultdict(list), set()
    for line in page["LINE"].values():
        a, b = (line["startX"], line["startY"]), (line["endX"], line["endY"])
        check((a[0] == b[0]) != (a[1] == b[1]), f"non-orthogonal wire {a} {b}")
        group = line["lineGroup"]
        fixed = 0 if a[0] == b[0] else 1
        lo, hi = sorted((a[1-fixed], b[1-fixed]))
        axes[fixed][a[fixed]].append((lo, hi, group))
        groups[group].append({a, b})
        ends.update((a, b))
    check(groups.keys() == page["WIRE"].keys(), "missing wire geometry")
    names = {g: attrs[g]["NET"] for g in groups}
    for group, path in groups.items():
        connected = set(path[0])
        todo = path[1:]
        while todo:
            matches = [leg for leg in todo if leg & connected]
            check(matches, "disconnected wire group " + names[group])
            connected.update(*matches)
            todo = [leg for leg in todo if leg not in matches]

    def touching(point):
        return {group for i in (0, 1) for lo, hi, group in axes[i][point[i]]
                if lo <= point[1-i] <= hi}

    for point in ends:
        check(len({names[g] for g in touching(point)}) == 1, f"net collision at {point}")
    nets, used = {}, set()
    for key, part in page["COMPONENT"].items():
        info = attrs[key]
        ref = info["Designator"]
        check(part["rotation"] == 0 and not part["isMirror"], "symbol transform " + ref)
        symbol = docs["SYMBOL", info["Symbol"]]
        for uid, pin in symbol["PIN"].items():
            check(pin["partId"] == part["partId"], "multi-part symbol " + ref)
            pin_info = symbol["ATTR"][uid]
            tag = ref + "." + pin_info["Pin Number"]
            hits = touching((part["x"] + pin["x"], part["y"] + pin["y"]))
            net = {names[g] for g in hits}
            nc = pin_info.get("NO_CONNECT") == "yes"
            check(len(net) == (0 if nc else 1), f"wire or NC disagreement {tag} {net}")
            put(nets, tag, None if nc else net.pop())
            used.update(hits)
    check(used == groups.keys(), "wire group without a pin")
    return nets, len(groups), len(page["LINE"])


def pcb_nets(source):
    pcb, = documents(source, {"PCB"}).values()
    nets = {}
    for uid, pin in pcb["PAD_NET"].items():
        _, key, number, _ = json.loads(uid)
        ref = pcb["ATTR"][key]["Designator"]
        check(key in pcb["COMPONENT"], "pad without component " + ref)
        put(nets, ref + "." + number, pin["padNet"] or None)
    return nets


def electrical(board, sch, pcb, ipc):
    expected, terminals = {}, {}
    for part in board["components"]:
        for pad in part["pads"]:
            tag = part["ref"] + "." + pad["number"]
            put(expected, tag, pad.get("net") or None)
            terminals[tag] = (expected[tag], round(pad["x"]*1000),
                              round((board["heightMm"]-pad["y"])*1000))
    actual, wires, lines = schematic(sch)
    same("schematic pin", actual, expected)
    same("PCB pin", pcb_nets(pcb), expected)
    check("P  UNITS  CUST 1" in ipc and "P  VER   IPC-D-356A" in ipc, "IPC units")
    probe = {}
    for line in ipc.splitlines():
        if line.startswith(("317", "327")):
            ref, pin, net = line[20:26].strip(), line[27:32].strip(), line[3:20].strip()
            if ref == "VIA":
                continue
            m = re.search(r"PA0[01]X\s*(\d+)Y\s*(\d+)X", line)
            check(m and pin, f"bad IPC terminal {line}")
            put(probe, ref + "." + pin, (None if net == "N/C" else net, int(m[1]), int(m[2])))
    same("IPC terminal", probe, terminals)
    return dict(pins=len(expected), nets=len(set(expected.values()) - {None}),
                nc=sum(v is None for v in expected.values()), wires=wires, wireSegments=lines)


def read_cam(data, layers):
    mapping = {"pth": "_PTH_Through.DRL", "npth": "_NPTH_Through.DRL",
               "vias": "_PTH_Through_Via.DRL"}
    with ZipFile(BytesIO(data)) as archive:
        names = archive.namelist()
        check(sum(f.file_size for f in archive.infolist()) < 128_000_000, "unexpected CAM size")
        copper = {Path(n).suffix for n in names if re.search(r"\.(GTL|GBL|G\d+)$", n)}
        check(copper == ({".GTL", ".GBL", ".G1", ".G2"} if layers == 4 else {".GTL", ".GBL"})
              and layers in {2, 4}, "unexpected copper stack")
        check(not any(n.endswith(".GBP") for n in names), "unexpected bottom paste")
        mapping.update({n: n for n in copper | {".GTP", ".GTS", ".GBS"}})
        result = {}
        for key, suffix in mapping.items():
            files = [n for n in names if n.endswith(suffix)]
            check(len(files) == 1, "missing or ambiguous CAM file " + suffix)
            result[key] = archive.read(files[0]).decode("utf-8-sig")
        return result


def inspect(path, row=None):
    with ZipFile(path) as archive:
        check(len(archive.namelist()) == len(set(archive.namelist())), "duplicate project file")
        design = json.loads(archive.read("design.json"))
        board, version = design["board"], design["id"]
        layers = design["spec"]["layerCount"]
        check(board.get("stackup", {}).get("count", 2) == layers, "design stack mismatch")
        key = row["key"] if row else version
        result = dict(key=key, case=name(key), id=version, layers=layers, parts=len(board["components"]))
        gerber, ipc = archive.read("native/gerber.zip"), archive.read("native/test.ipc")
        result.update(gerberSha256=sha256(gerber).hexdigest(), ipcSha256=sha256(ipc).hexdigest())
        result.update(geometry(read_cam(gerber, layers), board))
        result.update(electrical(board,
                                 archive.read("WishPCB/sch/Schematic1/P1.esch2").decode("utf-8-sig"),
                                 archive.read("WishPCB/pcb/PCB1.epcb2").decode("utf-8-sig"),
                                 ipc.decode("utf-8-sig")))
        if row:
            for field in ("parts", "pins", "nc", "nets", "layers"):
                check(result[field] == row[field], "library mismatch " + field)
            for field in ("gerberSha256", "ipcSha256"):
                check(result[field] == row["native"][field], "library hash mismatch " + field)
            check(result["vias"] == row["routing"]["vias"], "library via mismatch")
        return result


def name(key):
    return key if isinstance(key, str) else f"c{key:03d}"


def library(root, only):
    records = json.loads((root / "records.json").read_text(encoding="utf-8-sig"))
    wanted = {name(row["key"]): row for row in records}
    check(wanted and len(wanted) == len(records) and only <= wanted.keys(), "invalid library selection")
    paths = {}
    for path in root.glob("projects/*/WishPCB-v*.zip"):
        key = path.parent.name.split("-")[0]
        if not only or key in only:
            with ZipFile(path) as archive:
                if "native/gerber.zip" in archive.namelist():
                    put(paths, key, path)
    check(paths.keys() == (only or wanted.keys()), "incomplete library")
    for key, record in wanted.items():
        if key in paths:
            try:
                yield inspect(paths[key], record)
            except Exception as exc:
                raise ValueError(f"{key} {paths[key].name}: {exc}") from exc


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("--only", nargs="+", help="library case names")
    args = parser.parse_args()
    if args.path.is_file():
        check(not args.only, "--only requires a library")
        print(json.dumps(inspect(args.path)))
    else:
        for result in library(args.path, set(args.only or [])):
            print(json.dumps(result), flush=True)
