# WishPCB tagged 32-byte readings. PROGRAM supplies PROFILE and CSV.
# A profile word is 0 (absent), a full scale in mV or bit 15 plus the lower
# bound in uA for a 20 mA input. The profile is covered by the frame CRC.
EMPTY = b'\xff' * 32
MAGIC = 0xB8
GAIN = (1.0, 1.0, 1.0, 1.0)
# Offsets are in the output units printed in CSV (mV or uA).
OFFSET = (0, 0, 0, 0)


def valid_input(value, code):
    if not code:
        return value is None
    if value is None:
        return False
    if code & 0x8000:
        # A 4 mA live zero allows detection of gross under-range only.
        return (3600 if code & 0x7fff else 0) <= value <= 21000
    return 0 <= value <= code * 1.05


def read_signal(adc, cfg, channel, wait):
    def read():
        if cfg["cpu"] == "c3":
            return adc.read_uv() / 1000.0
        return adc.read_u16() * (VREF_MV / 65535.0)
    read()
    wait(10)
    samples = []
    for _ in range(12):
        samples.append(read())
        wait(1)
    samples.sort()
    if samples[0] < 0 or samples[-1] > cfg["ceiling_mv"]:
        raise ValueError("ADC window IN%d" % (channel + 1))
    raw_mv = sum(samples[2:-2]) / 8
    code = PROFILE[channel]
    circuit = cfg["signals"][channel]
    if code & 0x8000:
        # The filter resistor is not in the shunt current path.
        nominal = raw_mv * 1000.0 / circuit["shunt_ohm"]
    else:
        nominal = raw_mv * (circuit["top_k"] + circuit["bottom_k"]) / circuit["bottom_k"]
    value = round(nominal * GAIN[channel] + OFFSET[channel])
    if not valid_input(value, code):
        raise ValueError("Signal range IN%d" % (channel + 1))
    return value


def encode(seq, reading):
    dated, stamp, temp, rh, a, b, c, d, lux = reading
    if not (0 <= seq <= 65535 and dated in (False, True)
            and 0 <= stamp <= (3155759999 if dated else 0xffffffff)
            and (temp is None or -55 <= temp <= 125)
            and (rh is None or 0 <= rh <= 100)
            and all(valid_input(x, k) for x, k in zip((a, b, c, d), PROFILE))
            and (lux is None or 0 <= lux < 65535)):
        raise ValueError("Record range")
    t = -32768 if temp is None else round(temp * 10)
    h = 65535 if rh is None else round(rh * 10)
    inputs = [65535 if x is None else x for x in (a, b, c, d)]
    buf = struct.pack("<BBHIhHHHHHH", MAGIC, int(dated), seq, stamp, t, h,
                      inputs[0], inputs[1], inputs[2], inputs[3], 65535 if lux is None else lux)
    body = buf + struct.pack("<HHHH", *PROFILE) + b'\x00'
    return body + bytes([crc8(body)])


def decode(data):
    if len(data) != 32 or data[0] != MAGIC or crc8(data[:31]) != data[31]:
        raise ValueError("Unknown EEPROM format or bad CRC. Writes disabled.")
    if struct.unpack("<HHHH", data[22:30]) != PROFILE:
        raise ValueError("Input profile changed. Export with previous firmware.")
    _, dated, seq, stamp, t, h, a, b, c, d, lux = struct.unpack("<BBHIhHHHHHH", data[:22])
    values = tuple(None if v == 65535 else v for v in (a, b, c, d, lux))
    reading = (bool(dated), stamp, None if t == -32768 else t / 10.0,
               None if h == 65535 else h / 10.0) + values
    if encode(seq, reading) != data:
        raise ValueError("Invalid record")
    return seq, reading


def measure(cfg, bus, probe, adcs, fan, previous, uptime, wait):
    t, rh = temperature(cfg, bus, probe, wait)
    running = next_fan(cfg, t, previous) if fan is not None else False
    stamp = rtc_seconds(bus) if cfg["rtc"] else uptime
    if len(adcs) != len(cfg["signals"]):
        raise ValueError("Incorrect input count")
    values = [None] * 4
    for i, adc in enumerate(adcs):
        values[i] = read_signal(adc, cfg, i, wait)
    lux = light_lux(bus, wait) if cfg["light"] else None
    # Never pulse a stopped fan on a partial or rejected measurement.
    if fan is not None:
        fan.value(int(running))
    return (cfg["rtc"], stamp, t, rh) + tuple(values) + (lux,), running


def display_signal(i, value):
    if PROFILE[i] & 0x8000:
        return "IN%d %2d.%03d mA" % (i + 1, value // 1000, value % 1000)
    return "IN%d %5d mV" % (i + 1, value)
