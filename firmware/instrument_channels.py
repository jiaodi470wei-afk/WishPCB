# Additional MicroPython source for 3- and 4-channel RP2040 instruments.
# The generator includes these functions with the common drivers, Log and run().
CSV = "seq,time_basis,time,temp_c,rh_pct,in1_mv,in2_mv,in3_mv,in4_mv,lux"
EMPTY = b'\xff' * 32
MAGIC = 0xB7
GAIN = (1.0, 1.0, 1.0, 1.0)
OFFSET_MV = (0, 0, 0, 0)


def encode(seq, reading):
    """One 32-byte slot per sample. The 9 reserved bytes must stay zero."""
    dated, stamp, temp, rh, a, b, c, d, lux = reading
    if not (0 <= seq <= 65535 and dated in (False, True)
            and 0 <= stamp <= (3155759999 if dated else 0xffffffff)
            and (temp is None or -55 <= temp <= 125)
            and (rh is None or 0 <= rh <= 100)
            and all(v is not None and 0 <= v <= 5250 for v in (a, b, c))
            and (d is None or 0 <= d <= 5250)
            and (lux is None or 0 <= lux < 65535)):
        raise ValueError("Record range")
    t = -32768 if temp is None else round(temp * 10)
    h = 65535 if rh is None else round(rh * 10)
    buf = struct.pack("<BBHIhHHHHHH", MAGIC, int(dated), seq, stamp, t, h,
                      a, b, c, 65535 if d is None else d, 65535 if lux is None else lux)
    body = buf + b'\x00' * 9
    return body + bytes([crc8(body)])


def decode(data):
    if len(data) != 32 or data[0] != MAGIC or crc8(data[:31]) != data[31]:
        raise ValueError("Unknown EEPROM format or bad CRC. Writes disabled.")
    _, dated, seq, stamp, t, h, a, b, c, d, lux = struct.unpack("<BBHIhHHHHHH", data[:22])
    reading = (bool(dated), stamp, None if t == -32768 else t / 10.0,
               None if h == 65535 else h / 10.0, a, b, c,
               None if d == 65535 else d, None if lux == 65535 else lux)
    if encode(seq, reading) != data:
        raise ValueError("Invalid record")
    return seq, reading


def row(seq, reading):
    dated, stamp, t, rh, a, b, c, d, lux = reading
    data = (seq, "rtc" if dated else "uptime_s", calendar(stamp) if dated else stamp,
            None if t is None else "%.1f" % t, None if rh is None else "%.1f" % rh, a, b, c, d, lux)
    return ",".join("" if v is None else str(v) for v in data)


def measure(cfg, bus, probe, adcs, fan, previous, uptime, wait):
    t, rh = temperature(cfg, bus, probe, wait)
    running = False
    if fan is not None:
        running = next_fan(cfg, t, previous)
    stamp = rtc_seconds(bus) if cfg["rtc"] else uptime
    readings = [voltage(adc, cfg, i, wait) for i, adc in enumerate(adcs)]
    if len(readings) == 3:
        readings.append(None)
    lux = light_lux(bus, wait) if cfg["light"] else None
    # Never pulse a stopped fan on a partial or rejected measurement.
    if fan is not None:
        fan.value(int(running))
    return (cfg["rtc"], stamp, t, rh) + tuple(readings) + (lux,), running


def show(display, reading, state, count, fault):
    dated, stamp, temp, rh, a, b, c, d, lux = reading
    # SSD1306 shows eight lines, each with at most sixteen characters.
    lines = ["WISHPCB " + calendar(stamp)[11:] if dated else "UP %ds" % stamp]
    if temp is not None:
        line = "%.1f C" % temp
        if rh is not None:
            line += " %.1f %%" % rh
        lines.append(line)
    for i, mv in enumerate((a, b, c, d)):
        if mv is not None:
            lines.append("IN%d  %4d mV" % (i + 1, mv))
    if lux is not None:
        lines.append("LUX %5d lx" % lux)
    status = "LOG ERR" if fault else "LOG %d" % count if count is not None else ""
    if state is not None:
        status += (" " if status else "") + ("FAN ON" if state else "FAN OFF")
    lines.append(status)
    for i in range(8):
        display.line(i, lines[i] if i < len(lines) else "")
