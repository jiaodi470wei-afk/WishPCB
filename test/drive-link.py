"""Offline protocol cross-check using the build's own Python host module."""
import subprocess
import sys
import drive as d

exe, enabled = sys.argv[1:]
result = subprocess.check_output([exe, d.packet(123).hex()], text=True)
raw = bytes.fromhex(result.strip())
stream = d.Stream()
assert list(stream.feed(b"prefix"+raw[:8])) == []
s, t = stream.feed(raw[8:]+raw)
assert s == t and s["state"] == int(enabled)
assert s["rpm"] == (-31.4, 7.8)[:d.AXES]
assert s["seq"] == (123 if int(enabled) else 0)
assert (s["flags"] & 1) == int(enabled)
assert d.packet(65536) == d.packet(0)
for a, b in [(d.MAX_RPM+1, 0), (-32768, 0)] + ([(0, 10)] if d.AXES == 1 else []):
    try:
        d.packet(12, d.SET, a, b)
    except ValueError:
        continue
    raise AssertionError("invalid setpoint")
for bad in [raw[:-1], raw[:-1]+bytes([raw[-1]^1]), d.frame(raw[:22]+bytes([raw[22]^1])+raw[23:26])]:
    try:
        d.parse(bad)
    except ValueError:
        continue
    raise AssertionError("bad status accepted")
print("protocol OK")
