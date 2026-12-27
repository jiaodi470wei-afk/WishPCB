"""WishPCB USB serial reader. Never programs the board or the external EEPROM."""
import argparse
import contextlib
import csv
import re
import sys
import time

BOARD = "BOARD_NAME_HERE"
ADC = ADC_COUNT_HERE
SLOTS = SLOT_COUNT_HERE
FIELDS = ["kind", "status", "slot", "seq", "seconds", "degC", "RH_pct", "lux",
          "valid", "alarm", "cause", "muted", "key", "saved"] + ["A%d" % n for n in range(ADC)]
NUMBER = re.compile(r"-?[0-9]{1,6}\.[0-9]$")


def decode(line):
    """Only export validated fields, including missing/fault conditions."""
    line = line.strip()
    live = line.startswith("S=")
    if not (live or line.startswith("SLOT=")):
        return None
    result = {"kind": "live" if live else "record", "status": "ok"}
    tokens = line.split()
    attrs = dict(item.split("=", 1) for item in tokens if "=" in item)
    if len(attrs) != sum("=" in item for item in tokens):
        raise ValueError("duplicate field")
    def integer(key, limit=4294967295):
        val = attrs[key]
        if not re.fullmatch("[0-9]{1,10}", val) or int(val) > limit:
            raise ValueError("invalid " + key)
        return int(val)
    if not live:
        result["slot"] = integer("SLOT", SLOTS-1)
        for flag in ("EMPTY_OR_BAD_CRC", "IO_ERROR"):
            if flag in tokens:
                result["status"] = flag
                return result
        result["seq"] = integer("SEQ")
    result.update(seconds=integer("S"), valid=integer("VALID", 15), alarm=integer("ALARM", 1))
    for bit, key, field in ((1, "T", "degC"), (2, "RH", "RH_pct"), (4, "LX", "lux")):
        if not result["valid"] & bit:
            continue
        value = attrs[key]
        if key == "LX" and value.startswith(">"):
            value = value[1:]
            result["status"] = "LX_CLIPPED"
        if not NUMBER.fullmatch(value):
            raise ValueError("invalid " + key)
        result[field] = value
    if live:
        flags = [flag for flag in ("FAULT", "PWM_READY") if flag in tokens]
        if attrs.get("LOG") in ("FAILED", "SKIP"):
            flags.append("LOG_" + attrs["LOG"])
        if result["status"] != "ok":
            flags.append(result["status"])
        result["status"] = "|".join(flags) or "ok"
        for key, field, hi in (("CAUSE","cause",7), ("MUTE","muted",1), ("KEY","key",1), ("SAVED","saved",4294967295)):
            if key in attrs:
                result[field] = integer(key, hi)
        for n in range(ADC):
            key = "A%d" % n
            result[key] = "ERR" if attrs[key] == "ERR" else integer(key, 4095)
    return result


def rows(channel, mode="live", offline=False, limit=None):
    """One outstanding read at a time. Never replay N after a dropped reply."""
    if mode != "live" and not SLOTS:
        raise ValueError("this build has no readable environment log")
    count = 0
    previous = seq = None
    total = {"live": None, "latest": 1, "dump": SLOTS}[mode]
    if limit is not None:
        total = min(total or limit, limit)
    if not offline and mode != "live":
        channel.write(b"L" if mode == "latest" else b"R")
    deadline = time.monotonic() + 20
    while True:
        raw = channel.readline(512)
        if not raw and offline:
            if total is not None and count < total:
                raise ValueError("input ended early")
            return
        if not offline and mode != "live" and time.monotonic() > deadline:
            raise TimeoutError("no reply, wait for boot scan then start a fresh read")
        if not raw:
            continue
        try:
            text = raw.decode("ascii").strip()
            if text.startswith("WishPCB ") and text != "WishPCB " + BOARD:
                raise ValueError("board does not match")
            if not text.startswith("S=" if mode == "live" else "SLOT="):
                continue
            if not raw.endswith(b"\n") and not offline:
                raise ValueError("truncated line")
            item = decode(text)
        except (KeyError, UnicodeError, ValueError) as error:
            if mode != "live" or offline or str(error) == "board does not match":
                raise ValueError("bad serial frame: " + str(error)) from error
            print("skipped incomplete frame:", error, file=sys.stderr)
            continue
        if mode != "live":
            if previous is not None and item["slot"] != (previous + 1) % SLOTS:
                raise ValueError("missing or duplicate slot, run a fresh dump")
            previous = item["slot"]
            if "seq" in item:
                if seq is not None and (seq + 1) % (1 << 32) != item["seq"]:
                    item["status"] += "|SEQ_GAP"
                    print("sequence gap at slot", previous, file=sys.stderr)
                seq = item["seq"]
        yield item
        count += 1
        if count == total:
            return
        if not offline and mode == "dump":
            channel.write(b"N")
            deadline = time.monotonic() + 5


def main():
    p = argparse.ArgumentParser(description=__doc__)
    inp = p.add_mutually_exclusive_group(required=True)
    inp.add_argument("--port", help="e.g. COM5 or /dev/ttyUSB0")
    inp.add_argument("--input", help="parse saved ASCII serial output, no port access")
    p.add_argument("--mode", choices=("live", "latest", "dump"), default="live")
    p.add_argument("--out", help="create a new UTF-8 CSV, default stdout")
    p.add_argument("--limit", type=int, help="stop after N live readings or slots")
    args = p.parse_args()
    if args.limit is not None and args.limit < 1:
        p.error("--limit needs a positive integer")
    with contextlib.ExitStack() as stack:
        if args.input:
            channel = stack.enter_context(open(args.input, "rb"))
        else:
            try:
                import serial
            except ImportError:
                p.error("install pyserial for live use (python -m pip install pyserial)")
            channel = stack.enter_context(serial.Serial(args.port, 9600, timeout=1, write_timeout=2))
        out = stack.enter_context(open(args.out, "x", newline="", encoding="utf-8-sig")) if args.out else sys.stdout
        writer = csv.DictWriter(out, fieldnames=FIELDS, lineterminator="\n")
        writer.writeheader()
        for row in rows(channel, args.mode, bool(args.input), args.limit):
            writer.writerow(row)
            out.flush()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError) as exc:
        sys.exit(str(exc))
