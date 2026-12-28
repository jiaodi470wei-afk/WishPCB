"""Re-open each generated panel in ezdxf and compare to the native job.
No board JSON, archive manifest or DXF producer internals supply the geometry.
Requires Python 3.9+, ezdxf, PyMuPDF. Native artwork is in metric X45/Y45.
"""
import argparse
from collections import Counter
import csv
import hashlib
import io
import json
from pathlib import Path
import re
from zipfile import ZipFile

import ezdxf
import fitz


def key(x, y):
    return round(float(x), 4), round(float(y), 4)


def drill_hits(content):
    rows = content.decode("ascii").splitlines()
    assert "METRIC,LZ,0000.00000" in rows and "G90" in rows
    tools, holes = {}, Counter()
    active = None
    for line in rows:
        definition = re.fullmatch(r"(T\d+)C([\d.]+)", line)
        if definition:
            tools[definition[1]] = float(definition[2])
        elif line in tools:
            active = tools[line]
        elif line.startswith("X"):
            at = re.fullmatch(r"X(-?[\d.]+)Y(-?[\d.]+)", line)
            assert at and active
            holes[key(*at.groups()) + (round(active, 4),)] += 1
    assert holes
    return holes


def contour(raw):
    # Every line is a separate path in this file. Ignore direction when
    # comparing the DXF and Gerber, but require equal centres and arc spans.
    assert b"%MOMM*%" in raw and b"%FSLAX45Y45*%" in raw and b"G75*" in raw
    prev = None
    segments = Counter()
    for line in raw.decode("utf-8").splitlines():
        if not line.startswith(("G01X", "G02X", "G03X")):
            continue
        match = re.fullmatch(r"G0([123])X(-?\d+)Y(-?\d+)(?:I(-?\d+)J(-?\d+))?D0([12])\*", line)
        assert match, line
        mode, x, y, i, j, pen = match.groups()
        end = key(int(x)/1e5, int(y)/1e5)
        if pen == "1":
            assert prev is not None
            center = ()
            if mode != "1":
                center = key(prev[0]+int(i)/1e5, prev[1]+int(j)/1e5)
                # Directed 90-degree arc. A reflex arc with the same endpoints is not equivalent.
                a, b = key(prev[0]-center[0], prev[1]-center[1])
                u, v = key(end[0]-center[0], end[1]-center[1])
                assert (u, v) == ((b, -a) if mode == "2" else (-b, a))
            segments[(*sorted([prev, end]), center)] += 1
        prev = end
    assert sum(segments.values()) in (4, 8)
    return segments


def read_dxf(raw):
    doc = ezdxf.read(io.StringIO(raw.decode("ascii"), newline=None))
    audit = doc.audit()
    assert not audit.errors and not audit.fixes, audit.errors + audit.fixes
    assert doc.dxfversion == "AC1015" and doc.units == 4
    return list(doc.modelspace())


def verify_shape(entities, gko, npth):
    loops = [e for e in entities if e.dxf.layer == "PCB_OUTLINE"]
    assert len(loops) == 1 and loops[0].closed
    shape = Counter()
    for s in loops[0].virtual_entities():
        if s.dxftype() == "ARC":
            a, b = s.start_point, s.end_point
            assert abs((s.dxf.end_angle-s.dxf.start_angle) % 360-90) < 1e-6
            center = key(s.dxf.center.x, s.dxf.center.y)
        else:
            assert s.dxftype() == "LINE"
            a, b = s.dxf.start, s.dxf.end
            center = ()
        shape[(*sorted([key(a.x, a.y), key(b.x, b.y)]), center)] += 1
    assert shape == gko, (shape, gko)
    mounts = Counter((key(e.dxf.center.x, e.dxf.center.y)+(round(e.dxf.radius*2, 4),))
                     for e in entities if e.dxf.layer == "MOUNT_NPTH")
    assert npth == mounts and sum(mounts.values()) == 4


def overlay(entities, table, plated, npth):
    rows = list(csv.reader(io.StringIO(table.decode("utf-8-sig"))))[1:]
    assert all(len(r) == 11 for r in rows)
    drill = Counter(key(r[4], r[5])+(float(r[6]),) for r in rows if r[6])
    assert drill == plated + npth
    labels = Counter(key(r[4], r[5]) for r in rows if r[2] == "1")
    power = [r for r in rows if r[0] == "J4"]
    if power:
        assert [(r[2], r[3], float(r[6])) for r in power] == [("1", "EXT5V", 1), ("2", "GND", 1)]
        x, y = key(*power[0][4:6])
        assert key(*power[1][4:6]) == key(x-2.5, y)
        for line in power:
            assert key(*line[7:9]) == key(x-4.95, y-2.35)
            assert key(*line[9:11]) == key(x+2.45, y+3.4)
    refs = Counter()
    pads = Counter()
    boxes = Counter()
    for e in entities:
        layer = e.dxf.layer
        if layer in ("MOUNT_NPTH", "PCB_OUTLINE"):
            continue
        if layer == "PIN1_REF":
            refs[key(e.dxf.center.x, e.dxf.center.y)] += 1
        elif layer in ("LEAD_REF", "USB_SHIELD"):
            pads[key(e.dxf.center.x, e.dxf.center.y)+(round(e.dxf.radius*2, 4),)] += 1
        else:
            assert layer in ("LED_BODY", "HEADER_BODY", "USB_BODY", "LAMP_BODY", "SWITCH_BODY")
            assert e.dxftype() == "LWPOLYLINE" and e.closed and len(e) == 4
            xs, ys = zip(*e.get_points("xy"))
            boxes[key(min(xs), min(ys))+key(max(xs), max(ys))] += 1
    expected = Counter(key(r[7], r[8])+key(r[9], r[10]) for r in rows if r[2] == "1")
    assert refs == labels and pads == plated and boxes == expected
    return sum(labels.values())


def verify_print(raw, npth, width, height):
    unit = 25.4/72
    with fitz.open(stream=raw, filetype="pdf") as doc:
        assert len(doc) == 1
        p = doc[0]
        text = p.get_text()
        assert "50 mm" in text and "100%" in text
        marks = p.get_drawings()
        assert any(abs(m["rect"].width*unit-50) < .001 and m["rect"].height < .001 for m in marks)
        # Determine PDF placement from its actual outline, not the generator.
        outlines = [m["rect"] for m in marks if abs(m["rect"].width*unit-width) < .001
                    and abs(m["rect"].height*unit-height) < .001]
        assert len(outlines) == 1
        left, bottom = outlines[0].x0, outlines[0].y1
        circles = set()
        for m in marks:
            r = m["rect"]
            if abs(r.width-r.height) > .001 or len(m["items"]) != 4 or m["items"][0][0] != "c":
                continue
            circles.add((round(((r.x0+r.x1)/2-left)*unit, 3), round((bottom-(r.y0+r.y1)/2)*unit, 3),
                         round(r.width*unit, 3)))
        assert set(npth) <= circles, (set(npth), len(circles))
        pitch = [max(a[i] for a in npth)-min(a[i] for a in npth) for i in (0, 1)]
        assert f"{pitch[0]:g} x {pitch[1]:g} mm" in text


def verify(archive):
    with ZipFile(archive) as z:
        with ZipFile(io.BytesIO(z.read("native/gerber.zip"))) as plots:
            gko = contour(plots.read("Gerber_BoardOutlineLayer.GKO"))
            npth = drill_hits(plots.read("Drill_NPTH_Through.DRL"))
            drills = drill_hits(plots.read("Drill_PTH_Through.DRL"))
            vias = drill_hits(plots.read("Drill_PTH_Through_Via.DRL"))
            assert not vias-drills
            plated = drills-vias
        top = [point for shape in gko for point in shape[:2]]
        w, h = (max(p[i] for p in top) for i in [0, 1])
        verify_print(z.read("fit-check.pdf"), npth, w, h)
        root = "mechanical/"
        head = z.read(root+"README.txt").decode("utf8")
        files = {}
        for name in ["outline-mount.dxf", "access-map.dxf", "access.csv"]:
            files[name] = raw = z.read(root+name)
            assert hashlib.sha256(raw).hexdigest() in head
        panel = read_dxf(files["outline-mount.dxf"])
        assert len(panel) == 5
        view = read_dxf(files["access-map.dxf"])
        for entities in [panel, view]:
            verify_shape(entities, gko, npth)
        count = overlay(view, files["access.csv"], plated, npth)
        return {"size": [w, h], "npth": sum(npth.values()), "pth": sum(plated.values()),
                "locations": count, "outlineSha256": hashlib.sha256(files["outline-mount.dxf"]).hexdigest()}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("target", type=Path)
    src = ap.parse_args().target
    if src.is_file():
        print(json.dumps(verify(src)))
    else:
        verified = []
        for folder in sorted((src/"projects").iterdir()):
            packs = [z for z in folder.glob("WishPCB-*.zip") if "-link-" not in z.stem]
            assert len(packs) == 1
            try:
                item = verify(packs[0])
            except Exception as e:
                raise RuntimeError(str(folder)) from e
            for name in ["fit-check.pdf", "mechanical/access-map.dxf", "mechanical/outline-mount.dxf",
                         "mechanical/access.csv", "mechanical/README.txt"]:
                with ZipFile(packs[0]) as z:
                    assert (folder/name).read_bytes() == z.read(name)
            verified.append(item)
            print(json.dumps({"case": folder.name.rsplit("-", 1)[0], **item}))
        assert len(json.loads((src/"records.json").read_text(encoding="utf8"))) == len(verified) > 0
        print(json.dumps({"verified": len(verified), "pth": sum(a["pth"] for a in verified),
                          "npth": sum(a["npth"] for a in verified),
                          "locations": sum(a["locations"] for a in verified)}))
