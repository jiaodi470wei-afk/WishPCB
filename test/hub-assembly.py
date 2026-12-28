"""Offline validation on the four-port guarded project. Does not access a device."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import argparse
import csv
import hashlib

parser = argparse.ArgumentParser()
parser.add_argument("html", type=Path)
parser.add_argument("--channel")
parser.add_argument("--screenshots", type=Path)
args = parser.parse_args()

with sync_playwright() as pw:
    b = pw.chromium.launch(channel=args.channel, headless=True)
    page = b.new_page(viewport={"width": 1460, "height": 1010}, accept_downloads=True)
    page.set_default_timeout(6500)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.goto(args.html.resolve(strict=True).as_uri())
    def snap(name):
        if args.screenshots:
            args.screenshots.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=args.screenshots/("placement-"+name+".png"))
    def inside():
        return page.evaluate("""() => Array.from(document.querySelectorAll('#chip g[data-num]')).every(g=>{
          const r=g.getBoundingClientRect(),v=g.ownerSVGElement.getBoundingClientRect()
          return r.x>=v.x-1 && r.right<=v.right+1 && r.y>=v.y-1 && r.bottom<=v.bottom+1
        })""")
    try:
        assert not errors, errors
        assert page.locator("#board [data-ref]").count() == 79
        assert page.inner_text("#ref") == "U14" and "右上" in page.inner_text("#side")
        assert "17.575 / 26.300" in page.inner_text("#lead")
        snap("desktop")
        page.click('#chip [data-num="4"]')
        assert "P4_EN" in page.inner_text("#lead")
        page.click("#flag")
        assert "1 / 79" in page.inner_text("#progress")
        page.click("[data-peer=U24]")
        assert page.inner_text("#ref") == "U24" and "左下" in page.inner_text("#side")
        assert "P4_REF" in page.inner_text("#lead")
        page.click('#chip [data-num="4"]')
        assert "P4_REF" in page.inner_text("#lead")
        assert "C7136368" in page.get_attribute("#vendor", "href")
        for k, expected in [("U1",48), ("J1",6), ("D4",6), ("U13",16), ("J2",5), ("C1",2), ("J14",4)]:
            page.click("#board [data-ref="+k+"]")
            assert page.inner_text("#ref") == k
            assert page.locator("#chip [data-num]").count() == expected, k
            assert inside(), k
        page.select_option("#filter","diff")
        assert page.locator("#rows button").count() == 7
        page.fill("#find","C7136368")
        assert page.locator("#rows button").count() == 2
        page.click("#rows [data-ref=U14]")
        page.click("#next")
        assert page.inner_text("#ref") == "U24"
        page.click("#clear")
        page.fill("#find","P4_EN")
        assert page.locator("#rows [data-ref=U14]").count() == 1
        assert page.locator("#rows [data-ref=R84]").count() == 1
        page.click("#clear")
        with page.expect_download() as pending:
            page.click("#csv")
        with Path(pending.value.path()).open(encoding="utf-8-sig",newline="") as f:
            table = list(csv.DictReader(f))
        assert len(table)==79
        assert [row["位号"] for row in table if row["人工核对状态"]=="已核对"] == ["U14"]
        assert all(len(row["原生贴装表 SHA-256"])==64 for row in table)
        if (args.html.parent/"native/pick.tsv").exists():
            pick = (args.html.parent/"native/pick.tsv").read_bytes()
            assert table[0]["原生贴装表 SHA-256"] == hashlib.sha256(pick).hexdigest()
        for w in (1024, 790, 390, 360):
            page.set_viewport_size({"width":w,"height":920})
            assert page.evaluate("document.documentElement.scrollWidth")<=w,w
            assert inside()
            if w==390:
                page.evaluate("window.scrollTo(0,0)")
                snap("phone")
        assert not errors, errors
        print("79 placements, pin vectors, related parts, filters, CSV & responsive UI OK")
    finally:
        b.close()
