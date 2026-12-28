"""Rebuild each SMD's angle from labelled pads and exercise the actual offline export."""
import argparse
import csv
import hashlib
import io
import json
import math
from pathlib import Path
from zipfile import ZipFile


def angle(dx, dy):
    return math.degrees(math.atan2(dy, dx))


def verify(folder):
    [path] = [p for p in folder.glob("WishPCB-*.zip") if "-link-" not in p.name]
    with ZipFile(path) as z:
        pick = z.read("native/pick.tsv")
        raw = z.read("smt-orientation.csv")
        page = z.read("assembly.html")
        design = json.loads(z.read("design.json"))
    assert raw == (folder/"smt-orientation.csv").read_bytes()
    assert page == (folder/"assembly.html").read_bytes()
    text = page.decode("utf-8").split("\nconst board=", 1)[1]
    view, _ = json.JSONDecoder().raw_decode(text)
    assert view["id"] == design["id"]
    rawpick = list(csv.reader(io.StringIO(pick.decode("utf-16")), delimiter="\t"))[1:]
    rows = list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))))
    parts = {c["ref"]:c for c in design["board"]["components"] if c["mount"] == "SMD"}
    native = {r[0]:r for r in rawpick if r and r[12] == "Yes"}
    model = {c["ref"]:c for c in view["parts"] if c["mount"] == "SMD"}
    assert set(native) == set(parts) == set(model) == {r["位号"] for r in rows}
    assert len(rows) == len(parts) == view["stats"]["smd"]
    height = design["board"]["heightMm"]
    digest = hashlib.sha256(pick).hexdigest()
    groups, offsets = {}, {}
    for r in rows:
        ref = r["位号"]
        c = parts[ref]
        p = c["pads"][0]
        n = native[ref]
        mpn = r["制造商料号"]
        assert mpn == c["source"]["mpn"] == model[ref]["mpn"]
        assert r["工程"] == design["id"] and r["原生贴装表 SHA-256"] == digest
        assert int(r["原生封装角 °"]) == int(n[11]) == 0
        for actual, expected in zip(n[3:9], (float(r["X mm"]), float(r["Y mm"]), c["x"], height-c["y"], p["x"], height-p["y"])):
            assert abs(float(actual[:-2])-expected) <= .011 and actual.endswith("mm")
        zero = [float(r["愿板零位 1 脚 Δ"+axis+" mm"]) for axis in "XY"]
        before = angle(*zero)
        now = angle(p["x"]-c["x"], c["y"]-p["y"])
        rotation = int(r["设计角 CCW °"])
        assert rotation in (0, 90, 180, 270) and model[ref]["pose"]["ccw"] == rotation
        assert abs(math.remainder(now-before-rotation, 360)) < .01
        assert abs(math.hypot(*zero)-math.dist((p["x"],p["y"]),(c["x"],c["y"]))) < .001
        group = groups.setdefault(mpn, [])
        group.append(ref)
        sample = parts[r["同料样件"]]
        assert sample["source"]["mpn"] == mpn
        assert len(sample["pads"]) == len(c["pads"])
        delta = int(r["相对样件 CCW °"])
        offsets[ref] = delta
        # Use a complex-plane rotation independent of the generator.
        spin = complex(math.cos(math.radians(delta)), math.sin(math.radians(delta)))
        for a,b in zip(sample["pads"],c["pads"]):
            assert a["number"] == b["number"] and a["name"] == b["name"]
            axy = complex(a["x"]-sample["x"],sample["y"]-a["y"])
            bxy = complex(b["x"]-c["x"],c["y"]-b["y"])
            assert abs(axy*spin-bxy)<.001
            assert sorted([a["width"],a["height"]]) == sorted([b["width"],b["height"]])
    mixed = [g for g in groups.values() if any(offsets[ref] for ref in g)]
    return dict(id=design["id"],smd=len(parts),groups=len(groups),varied=len(mixed),
                different=sum(map(len,mixed)),sha256=hashlib.sha256(raw).hexdigest()),rows


def ui(folder, rows, channel):
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=channel,headless=True)
        p = browser.new_page(viewport={"width":1440,"height":960},accept_downloads=True)
        p.set_default_timeout(6000)
        errors = []
        p.on("pageerror",lambda e:errors.append(str(e)))
        p.goto((folder/"assembly.html").resolve().as_uri())
        p.click("#angles summary")
        assert p.is_disabled("#approved") and p.is_disabled("#machine")
        with p.expect_download() as d:
            p.click("#designAngles")
        assert Path(d.value.path()).read_bytes()==(folder/"smt-orientation.csv").read_bytes()
        p.select_option('[data-lot="D1"] select',"270")
        assert p.inner_text('[data-end="D11"]').strip()=="· 0°"
        p.click('[data-chip="D11"]')
        assert p.inner_text("#ref") == "D11" and "阴极 K" in p.inner_text("#side")
        assert p.is_disabled("#machine")
        for width in [1440,1024,790,390,360]:
            p.set_viewport_size(dict(width=width,height=920))
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
            assert p.evaluate("document.getElementById('lots').scrollWidth<=document.getElementById('lots').clientWidth")
        # Deliberately synthetic offsets. The download is a transient test.
        samples = p.eval_on_selector_all("#lots .lot","els=>els.map(e=>e.dataset.lot)")
        values = {s:90*((i+2)%4) for i,s in enumerate(samples)}
        assert len(samples) == len(values) == 26
        for ref, value in values.items():
            p.select_option('[data-lot="'+ref+'"] select',str(value))
        assert p.is_enabled("#approved") and p.is_disabled("#machine")
        p.check("#approved")
        assert p.is_enabled("#machine")
        p.select_option('[data-lot="D1"] select',"")
        assert not p.is_checked("#approved") and p.is_disabled("#approved") and p.is_disabled("#machine")
        p.select_option('[data-lot="D1"] select',str(values["D1"]))
        p.check("#approved")
        with p.expect_download() as d:
            p.click("#machine")
        with Path(d.value.path()).open(encoding="ascii",newline="") as f:
            cpl=list(csv.DictReader(f))
        expected={r["位号"]:r for r in rows}
        assert len(cpl)==len(expected)==65
        for line in cpl:
            src=expected.pop(line["Designator"])
            assert line["Mid X"] == src["X mm"]+"mm" and line["Mid Y"] == src["Y mm"]+"mm"
            assert line["Layer"] == "Top"
            assert int(line["Rotation"]) == (values[src["同料样件"]]+int(src["相对样件 CCW °"]))%360
        assert not expected and not errors,errors
        browser.close()


if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("path",type=Path)
    parser.add_argument("--channel",help="Also exercise the station's CSV exports in a headless browser.")
    args=parser.parse_args()
    root=args.path
    library=(root/"records.json").exists()
    folders=sorted((root/"projects").iterdir()) if library else [root]
    if library:
        assert len(folders)==len(json.loads((root/"records.json").read_text("utf-8")))
    ran=False
    for folder in folders:
        summary,rows=verify(folder)
        key=folder.name.rsplit("-",1)[0] if library else "station"
        if key=="station" and args.channel:
            ui(folder,rows,args.channel)
            ran=True
        print(json.dumps(dict(key=key,**summary)),flush=True)
    assert not args.channel or ran
