"""Read a WishPCB environment EEPROM image. Never writes the input file."""
import csv
import struct
import sys
from pathlib import Path


def crc8(data):
    crc = 0xFF
    for octet in data:
        crc ^= octet
        for _ in range(8):
            crc = ((crc << 1) ^ (0x31 if crc & 0x80 else 0)) & 0xFF
    return crc


def read_records(data):
    if len(data) not in (8192, 32768, 65536):
        raise ValueError("Expected a complete 8, 32, or 64 KiB EEPROM image")
    rows = []
    latest = None
    for offset in range(0, len(data), 16):
        block = data[offset:offset+16]
        if block[14] & 0xF0 != 0xA0 or crc8(block[:15]) != block[15]:
            continue
        seq, seconds, t, h, lx, flags, _ = struct.unpack("<IIhHHBB", block)
        if latest is None or 0 < (seq - latest) % 2**32 < 2**31:
            latest = seq
        rows.append((seq, seconds, t / 10 if flags & 1 else "",
                     h / 10 if flags & 2 else "", lx / 10 if flags & 4 else "",
                     int(bool(flags & 8)), offset // 16))
    return sorted(rows, key=lambda row: (latest - row[0]) % 2**32, reverse=True)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("python readlog.py eeprom.bin > environment.csv")
    values = read_records(Path(sys.argv[1]).read_bytes())
    out = csv.writer(sys.stdout, lineterminator="\n")
    out.writerow(("sequence", "elapsed_s", "temp_C", "relative_humidity_pct",
                  "illuminance_lx", "alarm", "slot"))
    out.writerows(values)
