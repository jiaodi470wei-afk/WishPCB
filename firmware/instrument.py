"""WishPCB instrument for MicroPython. Do not use for protective control.

Wire 3.3 V peripherals before powering up. Only the fan circuit uses an
independent current-limited 5 V input. Stop with Ctrl-C before servicing.
"""
import time
import struct

# Default scale factors. Calibrate against a meter before using the readings.
VREF_MV = 3300
GAIN = (1.0, 1.0)
OFFSET_MV = (0, 0)
CSV = "seq,time_basis,time,temp_c,rh_pct,in1_mv,in2_mv,lux"
DAYS = (31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
EMPTY = b'\xff' * 16
MAGIC = 0xB6


def crc8(data):
    acc = 0xff
    for byte in data:
        acc ^= byte
        for _ in range(8):
            acc = ((acc << 1) ^ (0x31 if acc & 128 else 0)) & 255
    return acc


def dht20(bus, wait):
    # Read address 0x71 is the 7-bit address 0x38 plus the read bit.
    state = bus.readfrom(0x38, 1)[0]
    if (state & 0x98) != 0x18:
        raise ValueError("DHT20 busy or uncalibrated")
    wait(10)
    bus.writeto(0x38, b'\xac\x33\x00')
    wait(90)
    b = bus.readfrom(0x38, 7)
    if len(b) != 7 or (b[0] & 0x98) != 0x18 or crc8(b[:6]) != b[6]:
        raise ValueError("DHT20 status/CRC")
    rh = (b[1] << 12) | (b[2] << 4) | (b[3] >> 4)
    temp = ((b[3] & 15) << 16) | (b[4] << 8) | b[5]
    t = temp * (200.0 / 1048576) - 50.0
    if not -40 <= t <= 80:
        raise ValueError("DHT20 temperature outside rated range")
    return t, rh * (100.0 / 1048576)


def ds18b20(probe, wait):
    roms = probe.scan()
    if len(roms) != 1 or len(roms[0]) != 8 or roms[0][0] != 0x28:
        raise ValueError("U2 must be one three-wire DS18B20")
    probe.convert_temp()
    wait(800)
    t = probe.read_temp(roms[0])
    if t is None or not -55 <= t <= 125 or t == 85:
        raise ValueError("DS18B20 invalid or power-up value")
    return t, None


def light_lux(bus, wait):
    bus.writeto(0x23, b'\x01')
    bus.writeto(0x23, b'\x20')  # One-time H-resolution, MTreg 69.
    wait(190)
    high, low = bus.readfrom(0x23, 2)
    raw = high * 256 + low
    if raw == 65535:
        raise ValueError("BH1750 saturated")
    return round(raw / 1.2)


def next_fan(cfg, t, previous):
    if t is None or not -55 <= t <= 125:
        return False
    if previous:
        return t >= cfg["offC"] if cfg["offStrict"] else t > cfg["offC"]
    return t > cfg["onC"] if cfg["onStrict"] else t >= cfg["onC"]


def voltage(adc, cfg, channel, wait):
    # Allow the source divider and capacitor to settle after a channel change.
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
    raw = sum(samples[2:-2]) / 8
    top, bottom = cfg["dividers"][channel]
    mv = round(raw * (top + bottom) / bottom * GAIN[channel] + OFFSET_MV[channel])
    if mv < 0 or mv > cfg["range_mv"] * 1.05 or raw > cfg["ceiling_mv"]:
        raise ValueError("ADC overrange")
    return mv


def days(year, month):
    return 29 if month == 2 and year % 4 == 0 else DAYS[month - 1]


def pack_date(year, month, date, hour, minute, second):
    if not (2000 <= year <= 2099 and 1 <= month <= 12 and 1 <= date <= days(year, month)
            and 0 <= hour <= 23 and 0 <= minute <= 59 and 0 <= second <= 59):
        raise ValueError("DS3231 calendar")
    elapsed = (year - 2000) * 365 + (year - 1997) // 4
    for m in range(1, month):
        elapsed += days(year, m)
    return (elapsed + date - 1) * 86400 + hour * 3600 + minute * 60 + second


def calendar(stamp):
    whole, tail = divmod(stamp, 86400)
    year, month = 2000, 1
    while whole >= (366 if year % 4 == 0 else 365):
        whole -= 366 if year % 4 == 0 else 365
        year += 1
    while whole >= days(year, month):
        whole -= days(year, month)
        month += 1
    return "%04d-%02d-%02dT%02d:%02d:%02d" % (
        year, month, whole+1, tail//3600, tail//60 % 60, tail % 60)


def bcd(byte):
    if (byte & 15) > 9 or byte > 0x99:
        raise ValueError("DS3231 BCD")
    return (byte >> 4) * 10 + (byte & 15)


def rtc_seconds(bus):
    if bus.readfrom_mem(0x68, 15, 1)[0] & 128:
        raise ValueError("DS3231 clock stopped. Set the time.")
    sec, minute, hour, weekday, date, month, year = bus.readfrom_mem(0x68, 0, 7)
    if hour & 0x40 or month & 0x80 or not 1 <= weekday <= 7:
        raise ValueError("Use DS3231 24-hour mode, 2000-2099")
    return pack_date(2000 + bcd(year), bcd(month), bcd(date), bcd(hour), bcd(minute), bcd(sec))


def set_clock(year, month, date, hour, minute, second, bus=None):
    """Manual REPL command, never called automatically. Monday = 1."""
    if bus is None:
        if not CONFIG["rtc"]:
            raise ValueError("No DS3231 configured")
        bus = i2c(CONFIG)
    stamp = pack_date(year, month, date, hour, minute, second)
    weekday = (stamp // 86400 + 5) % 7 + 1
    buf = bytes([(v // 10) * 16 + v % 10 for v in (second, minute, hour, weekday, date, month, year - 2000)])
    control, status = bus.readfrom_mem(0x68, 14, 2)
    bus.writeto_mem(0x68, 14, bytes([control & 127]))
    bus.writeto_mem(0x68, 0, buf)
    bus.writeto_mem(0x68, 15, bytes([status & 127]))
    if rtc_seconds(bus) not in (stamp, stamp+1):
        raise ValueError("DS3231 write/read mismatch")


def encode(seq, reading):
    """16-byte versioned frame. All multibyte fields use little endian."""
    dated, stamp, temp, humidity, adc1, adc2, lux = reading
    if not (0 <= stamp <= (3155759999 if dated else 0xffffffff)
            and (temp is None or -55 <= temp <= 125)
            and (humidity is None or 0 <= humidity <= 100)
            and all(v is None or 0 <= v <= 5250 for v in (adc1, adc2))
            and (lux is None or 0 <= lux < 65535)):
        raise ValueError("Record range")
    t = 2047 if temp is None else round(temp * 10) + 600
    rh = 1023 if humidity is None else round(humidity * 10)
    a = 8191 if adc1 is None else adc1
    b = 8191 if adc2 is None else adc2
    # 11 temp + 1 RTC + 10 RH + 2 x 13 ADC + 16 lux = 64 data bits.
    body = struct.pack("<BHIHHHH", MAGIC, seq, stamp, t | (int(dated) << 11) | ((rh & 15) << 12),
                       a | (((rh >> 4) & 7) << 13), b | ((rh >> 7) << 13), 65535 if lux is None else lux)
    return body + bytes([crc8(body)])


def decode(data):
    if len(data) != 16 or data[0] != MAGIC or crc8(data[:15]) != data[15]:
        raise ValueError("Unknown EEPROM format or bad CRC. Writes disabled.")
    _, seq, stamp, t, a, b, lux = struct.unpack("<BHIHHHH", data[:15])
    rh = (t >> 12) | ((a >> 13) << 4) | ((b >> 13) << 7)
    dated = bool(t & 2048)
    t, a, b = t & 2047, a & 8191, b & 8191
    reading = (dated, stamp, None if t == 2047 else (t-600)/10.0, None if rh == 1023 else rh/10.0,
               None if a == 8191 else a, None if b == 8191 else b, None if lux == 65535 else lux)
    if encode(seq, reading) != data:
        raise ValueError("Invalid record")
    return seq, reading


def row(seq, reading):
    dated, stamp, t, rh, a, b, lux = reading
    data = (seq, "rtc" if dated else "uptime_s", calendar(stamp) if dated else stamp,
            None if t is None else "%.1f" % t, None if rh is None else "%.1f" % rh, a, b, lux)
    return ",".join("" if v is None else str(v) for v in data)


class Log:
    """Power-on scan. Never erase an unrecognized chip or repair a torn write silently."""
    def __init__(self, bus, size, page, wait):
        if (size, page) not in ((8192, 32), (32768, 64), (65536, 128)):
            raise ValueError("Unsupported EEPROM geometry")
        self.bus, self.page, self.wait = bus, page, wait
        self.slots, self.count, self.seq = size // len(EMPTY), 0, 0
        newest, largest = None, 0
        for offset in range(0, size, page):
            data = self.read(offset, page)
            for i in range(0, page, len(EMPTY)):
                packet = data[i:i+len(EMPTY)]
                if packet == EMPTY:
                    continue
                seq, _ = decode(packet)
                if seq % self.slots != (offset+i)//len(EMPTY):
                    raise ValueError("EEPROM slot mismatch")
                self.count += 1
                largest = max(largest, seq)
                if newest is None or 0 < (seq - newest) % 65536 < 32768:
                    newest = seq
        if self.count < self.slots and self.count and largest + 1 != self.count:
            raise ValueError("Noncontiguous EEPROM history")
        if newest is not None:
            self.seq = (newest + 1) % 65536
            # Reject a discontinuity at the overwrite boundary before enabling writes.
            if self.count == self.slots:
                oldest = self.read(self.seq % self.slots * len(EMPTY), len(EMPTY))
                if decode(oldest)[0] != (self.seq - self.slots) % 65536:
                    raise ValueError("EEPROM wrap mismatch")

    def read(self, offset, length):
        data = self.bus.readfrom_mem(0x50, offset, length, addrsize=16)
        if len(data) != length:
            raise ValueError("Short EEPROM read")
        return data

    def append(self, reading):
        offset = self.seq % self.slots * len(EMPTY)
        packet = encode(self.seq, reading)
        if offset % self.page + len(EMPTY) > self.page:
            raise ValueError("EEPROM page boundary")
        target = self.read(offset, len(EMPTY))
        if self.count == self.slots:
            if decode(target)[0] != (self.seq - self.slots) % 65536:
                raise ValueError("Unexpected record before overwrite")
        elif target != EMPTY:
            raise ValueError("Expected erased slot. Verify EEPROM size.")
        self.bus.writeto_mem(0x50, offset, packet, addrsize=16)
        self.wait(7)
        if self.read(offset, len(EMPTY)) != packet:
            raise ValueError("EEPROM read-back failed")
        self.seq = (self.seq + 1) % 65536
        self.count = min(self.count + 1, self.slots)

    def dump(self):
        print(CSV)
        for i in range(self.count):
            seq = (self.seq - self.count + i) % 65536
            actual, reading = decode(self.read(seq % self.slots * len(EMPTY), len(EMPTY)))
            if actual != seq:
                raise ValueError("EEPROM sequence mismatch")
            print(row(seq, reading))

def i2c(cfg):
    from machine import Pin, SoftI2C
    pins = cfg["pins"]
    return SoftI2C(sda=Pin(pins["SDA"]), scl=Pin(pins["SCL"]), freq=100000, timeout=50000)


def dump():
    """Ctrl-C, then dump() at the MicroPython REPL. No writes."""
    if not CONFIG["memory"]:
        raise ValueError("No EEPROM configured")
    size, page = CONFIG["memory"]
    Log(i2c(CONFIG), size, page, time.sleep_ms).dump()


def connect_wifi():
    # Credentials are local and optional. Never include them in a shared project.
    try:
        import wifi_config as local
    except ImportError:
        print("# Wi-Fi disabled. Add wifi_config.py locally to enable LAN UDP.")
        return None
    import network
    import socket
    address = tuple(int(octet) for octet in local.HOST.split("."))
    if not (len(address) == 4 and all(0 <= x <= 255 for x in address) and 0 < address[3] < 255
            and (address[0] == 10 or address[:2] == (192, 168) or address[0] == 172 and 16 <= address[1] <= 31)
            and 1024 <= local.PORT <= 65535):
        raise ValueError("Set a private receiver IPv4 and port 1024-65535")
    wlan = network.WLAN(network.STA_IF)
    wlan.active(True)
    if not wlan.isconnected():
        wlan.connect(local.SSID, local.PASSWORD)
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.settimeout(0.15)
    return wlan, sock, (local.HOST, local.PORT)


def init_analog(cfg):
    from machine import Pin, ADC
    inputs = []
    for n in range(len(cfg["dividers"])):
        pin = Pin(cfg["pins"]["ADC%d" % (n+1)])
        adc = ADC(pin)
        if cfg["cpu"] == "c3":
            adc.atten(ADC.ATTN_11DB)
            if not hasattr(adc, "read_uv"):
                raise ValueError("ESP32C3 needs MicroPython ADC.read_uv")
        inputs.append(adc)
    return inputs


def temperature(cfg, bus, probe, wait):
    if cfg["sensor"] == "DHT20":
        return dht20(bus, wait)
    if cfg["sensor"] == "DS18B20":
        return ds18b20(probe, wait)
    return None, None


def measure(cfg, bus, probe, adcs, fan, previous, uptime, wait):
    # Read the control sensor first. On a sensor error, never hold the last ON state.
    t, rh = temperature(cfg, bus, probe, wait)
    running = False
    if fan is not None:
        running = next_fan(cfg, t, previous)
    stamp = rtc_seconds(bus) if cfg["rtc"] else uptime
    values = [None, None]
    for i, adc in enumerate(adcs):
        values[i] = voltage(adc, cfg, i, wait)
    lux = light_lux(bus, wait) if cfg["light"] else None
    # Never pulse a stopped fan on a partial or rejected measurement.
    if fan is not None:
        fan.value(int(running))
    return (cfg["rtc"], stamp, t, rh, values[0], values[1], lux), running


def show(display, reading, state, count, fault):
    dated, stamp, t, rh, a, b, lux = reading
    lines = ["WISHPCB " + (calendar(stamp)[11:] if dated else "%ds" % stamp)]
    if t is not None:
        lines.append("T    %6.1f C" % t)
    if rh is not None:
        lines.append("RH   %6.1f %%" % rh)
    for title, v in (("IN1", a), ("IN2", b)):
        if v is not None:
            lines.append("%s  %6d mV" % (title, v))
    if lux is not None:
        lines.append("LUX  %6d lx" % lux)
    if state is not None:
        lines.append("FAN  " + ("ON" if state else "OFF"))
    if fault:
        lines.append("LOG ERROR")
    elif count is not None:
        lines.append("LOG  %6d" % count)
    for i in range(8):
        display.line(i, lines[i] if i < len(lines) else "")


def next_slot(elapsed, period, fan):
    # Split each logging interval into equal sub-intervals for fan polling.
    # A four-second period uses one sample. Never shorten the DHT20 recovery below 2 s.
    steps = max(1, min((period+2999)//3000, period//2100)) if fan else 1
    slot = (elapsed*steps)//period+1
    due = (slot*period+steps-1)//steps
    if due - elapsed < 2000:
        due = ((slot+1)*period+steps-1)//steps
    return due


def run(cfg):
    from machine import Pin
    pins, wait = cfg["pins"], time.sleep_ms
    fan = Pin(pins["FAN_EN"], Pin.OUT, value=0) if "FAN_EN" in pins else None
    link = None
    try:
        wait(120)
        bus = i2c(cfg) if "SDA" in pins else None
        if bus is not None:
            found = bus.scan()
            missing = [name for name in cfg["expected"] if cfg["expected"][name] not in found]
            print("# Missing I2C:", missing)
        probe = None
        if cfg["sensor"] == "DS18B20":
            import ds18x20
            import onewire
            probe = ds18x20.DS18X20(onewire.OneWire(Pin(pins["DQ"])))
        adcs = init_analog(cfg)
        screen, history, log_fault = None, None, False
        if cfg["oled"]:
            try:
                screen = OLED(bus, 0x3c)
                screen.line(0, "WISHPCB  START")
            except (OSError, ImportError) as err:
                print("# OLED unavailable", err)
        if cfg["memory"]:
            try:
                size, page = cfg["memory"]
                history = Log(bus, size, page, wait)
                print("# History rows:", history.count)
            except (ValueError, OSError) as err:
                log_fault = True
                print("# Log disabled:", err)
        if cfg["wifi"]:
            try:
                link = connect_wifi()
            except Exception:
                print("# Wi-Fi config unavailable. Serial only.")
        print(CSV)
        running, elapsed, next_output, next_read, serial = False, 0, 0, 0, 0
        prev = time.ticks_ms()
        period = cfg["interval_s"] * 1000
        while True:
            now = time.ticks_ms()
            elapsed += time.ticks_diff(now, prev)
            prev = now
            if elapsed < next_read:
                wait(min(100, next_read-elapsed))
                continue
            # Never issue back-to-back conversions after an overrun.
            next_read = next_slot(elapsed, period, fan is not None)
            try:
                frame, running = measure(cfg, bus, probe, adcs, fan, running, elapsed//1000, wait)
            except (ValueError, OSError, IndexError) as err:
                print("# Sample rejected:", err)
                running = False
                if fan is not None:
                    fan.value(0)
                if screen is not None:
                    try:
                        for page in range(8):
                            screen.line(page, "SAMPLE ERROR" if page == 0 else "")
                    except OSError:
                        screen = None
                continue
            if elapsed >= next_output:
                # Keep the requested long-term cadence even for a period not divisible by 3.
                next_output += ((elapsed-next_output)//period+1)*period
                number = history.seq if history is not None else serial
                line = row(number, frame)
                print(line)
                serial = (number + 1) % 65536
                if history is not None:
                    try:
                        history.append(frame)
                    except (ValueError, OSError) as err:
                        print("# Log disabled:", err)
                        history, log_fault = None, True
                if link is not None:
                    try:
                        wlan, sock, target = link
                        if wlan.isconnected():
                            sock.sendto((line+"\n").encode(), target)
                    except OSError:
                        print("# UDP delivery failed")
            if screen is not None:
                try:
                    show(screen, frame, running if fan is not None else None,
                         history.count if history is not None else None, log_fault)
                except OSError:
                    print("# Display disconnected")
                    screen = None
    finally:
        if fan is not None:
            fan.value(0)
        if link is not None:
            link[1].close()
