"""Run inside the disposable firmware build, with its actual C serial frames."""
import contextlib
import csv
import io
import pathlib
import subprocess
import sys
import read_usb as usb

raw = pathlib.Path("frames.txt").read_bytes()
live = list(usb.rows(io.BytesIO(raw), offline=True))
assert len(live) == 7 and live[0]["RH_pct"] == "65.0"
assert live[0]["A3"] == 4095 and live[0]["saved"] == 1
assert live[2]["muted"] and not live[3]["muted"]
assert live[4]["status"] == "FAULT" and "degC" not in live[4] and live[4]["cause"] == 6
assert not live[-1]["alarm"]
latest, = usb.rows(io.BytesIO(raw), "latest", offline=True)
assert latest["slot"] == 0 and latest["seq"] == 1 and "A0" not in latest
assert "LX_CLIPPED" in usb.decode("SLOT=0 SEQ=1 S=0 LX=>5300.0 VALID=4 ALARM=1")["status"]


class Transport(io.BytesIO):
    def __init__(self, frames):
        super().__init__(frames)
        self.commands = []

    def write(self, cmd):
        self.commands.append(cmd)


def slot(n, seq):
    return ("SLOT=%d SEQ=%d S=0 VALID=0 ALARM=0\r\n" % (n, seq)).encode()


# Live frames interleave with the circular history. The dump must not
# duplicate the newest value or shift indices around a bad slot.
link = Transport(b"SLOT=4094 EMPTY_OR_BAD_CRC\n" + slot(4095, 4294967295) +
                 raw.replace(b"SEQ=1 ", b"SEQ=0 ") + b"SLOT=1 IO_ERROR\r\n")
log = list(usb.rows(link, "dump", limit=4))
assert [row["status"] for row in log] == ["EMPTY_OR_BAD_CRC", "ok", "ok", "IO_ERROR"]
assert link.commands == [b"R", b"N", b"N", b"N"]
link = Transport(raw)
assert list(usb.rows(link, "latest")) == [latest] and link.commands == [b"L"]
for bad in [slot(0, 1)+slot(0, 2), slot(0, 1)+slot(2, 3),
            slot(0, 1), slot(4096, 1), b"SLOT=0 SEQ=5 S=3 VALID=7 ALARM=0\r\n"]:
    try:
        list(usb.rows(io.BytesIO(bad), "dump", offline=True, limit=2))
    except ValueError:
        pass
    else:
        raise AssertionError("bad data accepted")
link = io.BytesIO(slot(0, 5) + slot(1, 7))
with contextlib.redirect_stderr(io.StringIO()) as warning:
    assert "SEQ_GAP" in list(usb.rows(link, "dump", offline=True, limit=2))[1]["status"]
assert "sequence gap at slot 1" in warning.getvalue()
args = [sys.executable, "-B", "read_usb.py", "--input", "frames.txt", "--out", "sample.csv"]
subprocess.run(args, check=True)
with open("sample.csv", encoding="utf-8-sig") as stream:
    assert [r["A1"] for r in csv.DictReader(stream)] == ["1024"]*7
assert subprocess.run(args, capture_output=True).returncode != 0
print("serial: live, latest, dump, sequence/slot rollover, incomplete frames and CSV OK")
