"""Create a portable, deterministic LinkLab ZIP from the verified allowlist.
Usage: python scripts/hub-compress.py artifacts/WishPCB-LinkLab-20 [--verify]
Only the files named by the manifest and the manifest itself are included.
"""
import argparse
import hashlib
import json
import re
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED, ZIP_STORED

SUMS = "SHA256SUMS.txt"
TOP = {"index.html", "README.txt", "records.json"}
FILES = {"pcb.svg", "sheet.svg", "review.html", "bench.html", "assembly.html", "native/pcb.png",
         "native/schematic.pdf", "firmware/link.html", "channel-map.csv",
         "procurement.csv", "accessories.csv", "native-check.json"}
EXTRA = ("copper.html", "power.html", "smt-orientation.csv", "schematic-A4.pdf")
SOLID = {"mechanical/board-fit.step", "fit-3d.html"}
MECHANICAL = {"fit-check.pdf", "mechanical/outline-mount.dxf", "mechanical/access-map.dxf",
              "mechanical/access.csv", "mechanical/README.txt"}
ENTRY = re.compile(r"projects/([a-z]+|lab2|c\d{3})-([a-f0-9]{12})/(.+)")
ARCHIVE = re.compile(r"WishPCB-(v[1-9]\d*-[a-f0-9]{12})(-[A-Za-z0-9]+-link)?-([a-f0-9]{12})\.zip")


def require(value, name):
    if not value:
        raise ValueError("invalid or mismatched library entry: " + str(name))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def source(folder, name):
    rel = folder / name
    require(rel.resolve(strict=True) == rel and rel.is_file(), name)
    return rel.read_bytes()


def inventory(folder):
    manifest = source(folder, SUMS)
    entries = {SUMS: sha(manifest)}
    parts = {}
    for line in manifest.decode("utf-8").splitlines():
        digest, name = line.split("  ", 1)
        require(re.fullmatch(r"[a-f0-9]{64}", digest) and name not in entries, name)
        entries[name] = digest
        if name in TOP:
            continue
        info = ENTRY.fullmatch(name)
        require(info, name)
        ref, signature, leaf = info.groups()
        group = parts.setdefault(ref, {"dir": signature, "files": set()})
        require(group["dir"] == signature, name)
        if leaf in FILES or leaf in MECHANICAL or leaf in SOLID or leaf in EXTRA:
            group["files"].add(leaf)
        else:
            archive = ARCHIVE.fullmatch(leaf)
            require(archive, name)
            project, device, code = archive.groups()
            field = "firmware" if device else "project"
            require(digest[:12] == code and field not in group and (device or code == signature), name)
            group[field] = project
    require(TOP <= entries.keys() and parts, "library root")
    raw = source(folder, "records.json")
    require(sha(raw) == entries["records.json"], "records")
    records = json.loads(raw)
    keys = [row["key"] for row in records]
    require(len(keys) == len(parts) == len(set(keys)), "project count")
    contents = FILES | MECHANICAL if any(item["files"] & MECHANICAL for item in parts.values()) else FILES
    for page in EXTRA:
        if any(page in item['files'] for item in parts.values()):
            contents = contents | {page}
    if any(item['files'] & SOLID for item in parts.values()):
        contents = contents | SOLID
    for key in keys:
        ref = "c%03d" % key if isinstance(key, int) else key
        item = parts.get(ref)
        require(item and item["files"] == contents and item.get("project")
                and item.get("firmware") == item["project"], ref)
    return entries


def write(folder, archive, entries):
    # Exclusive create. A broken/incomplete pack is never presented as verified.
    fh = archive.open("xb")
    try:
        with fh, ZipFile(fh, "w") as package:
            for name, expected in sorted(entries.items()):
                data = source(folder, name)
                require(sha(data) == expected, name)
                info = ZipInfo(name)
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                method = ZIP_STORED if name.endswith(".png") else ZIP_DEFLATED
                package.writestr(info, data, compress_type=method, compresslevel=6)
    except BaseException:
        archive.unlink()
        raise


def verify(archive, entries):
    with ZipFile(archive) as package:
        require(package.namelist() == sorted(entries), "archive contents or duplicate")
        for name, digest in entries.items():
            # read() validates CRC as well.
            require(sha(package.read(name)) == digest, name)
    checksum = hashlib.sha256()
    with archive.open("rb") as file:
        for block in iter(lambda: file.read(1024*1024), b""):
            checksum.update(block)
    return {"files": len(entries), "bytes": archive.stat().st_size, "sha256": checksum.hexdigest()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("--verify", action="store_true", help="only check an existing ZIP")
    args = parser.parse_args()
    base = args.folder.resolve(strict=True)
    out = base.with_name(base.name + ".zip")
    files = inventory(base)
    if not args.verify:
        write(base, out, files)
    print(json.dumps(verify(out, files)))
