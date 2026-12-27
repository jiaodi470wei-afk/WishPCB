"""Decode a raw AT24C dump to CSV. Reads a file only, never opens a board."""
import binascii
import csv
import pathlib
import struct
import sys

def read_records(data):
    slots = len(data) // 16
    if len(data) not in (8192, 32768, 65536):
        raise ValueError("需要 8192、32768 或 65536 字节的完整 EEPROM 镜像")
    rows = []
    invalid = 0
    latest = None
    for slot in range(slots):
        p = data[slot * 16:slot * 16 + 16]
        if p == b"\xff" * 16:
            continue
        seq, seconds = struct.unpack_from("<II", p, 4)
        if (p[:4] != b"WT\x01\x00" or seq % slots != slot or
                binascii.crc_hqx(p[:14], 0xffff) != int.from_bytes(p[14:], "little")):
            invalid += 1
            continue
        raw = int.from_bytes(p[12:14], "big", signed=True)
        rows.append((seq, seconds, raw / 256, slot))
        if latest is None or 0 < ((seq - latest) & 0xffffffff) < 0x80000000:
            latest = seq
    if latest is not None:
        rows.sort(key=lambda row: (latest - row[0]) & 0xffffffff, reverse=True)
    return rows, invalid

if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("用法：python readlog.py eeprom.bin > temperature.csv")
    rows, skipped = read_records(pathlib.Path(sys.argv[1]).read_bytes())
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(("sequence", "uptime_s", "board_temperature_C", "slot"))
    writer.writerows(rows)
    print("有效记录 %d 条，跳过异常记录 %d 条" % (len(rows), skipped), file=sys.stderr)
