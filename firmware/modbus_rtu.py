# A single half-duplex RS-485 input-register server for the RP2040 carrier.
# MicroPython polls the UART between conversions. It cannot guarantee RTU
# character timing during GC, I2C, one-wire, or USB stalls.
import time


def rtu_crc(payload):
    value = 0xffff
    for octet in payload:
        value ^= octet
        for _ in range(8):
            value = (value >> 1) ^ (0xa001 if value & 1 else 0)
    return bytes((value & 255, value >> 8))


def read_reply(station, request, registers):
    # Silence on broadcasts, foreign addresses, noise, bad CRC or truncated ADUs.
    if not 4 <= len(request) <= 256 or request[0] != station or not 1 <= station <= 247:
        return None
    function = request[1]
    if function & 128 or request[-2:] != rtu_crc(request[:-2]):
        return None
    if function != 4:
        response = bytes((station, function | 128, 1))
    elif len(request) != 8:
        return None
    else:
        start, count = request[2] * 256 + request[3], request[4] * 256 + request[5]
        if not 1 <= count <= 125:
            response = bytes((station, 0x84, 3))
        elif start + count > len(registers):
            response = bytes((station, 0x84, 2))
        else:
            data = bytearray((station, 4, 2 * count))
            for value in registers[start:start + count]:
                data.append((value >> 8) & 255)
                data.append(value & 255)
            response = bytes(data)
    return response + rtu_crc(response)


class InputRegisters:
    def __init__(self, cfg):
        self.profile = tuple(cfg["profile"])
        self.options = (8 if cfg["rtc"] else 0) | (16 if "FAN_EN" in cfg["pins"] else 0)
        self.seq = 0
        self.frame = None
        self.flags = self.options
        self.updated = None

    def publish(self, frame, running, log_fault, now):
        # The snapshot is updated only after the entire measurement succeeds.
        self.frame = frame
        self.flags = self.options | (4 if log_fault else 0)
        if frame is None:
            self.flags |= 2
            self.updated = None
        else:
            self.seq = (self.seq + 1) & 0xffff
            self.flags |= 1 | (32 if running and self.options & 16 else 0)
            self.updated = now

    def words(self, now):
        # All input registers are 16-bit. Temperature is signed. Entries 11..14
        # always describe the design, even if its most recent conversion failed.
        values = [0x0100, self.flags, self.seq, 65535, 0x8000] + [65535] * 6
        values.extend(self.profile)
        if self.frame is None:
            return values + [65535, 65535]
        _, stamp, temp, rh = self.frame[:4]
        values[3] = min(65534, max(0, time.ticks_diff(now, self.updated) // 1000))
        if temp is not None:
            values[4] = round(temp * 10) & 0xffff
        if rh is not None:
            values[5] = round(rh * 10)
        if self.frame[-1] is not None:
            values[6] = self.frame[-1]
        for i, value in enumerate(self.frame[4:-1]):
            if value is not None:
                values[7 + i] = value
        return values + [(stamp >> 16) & 65535, stamp & 65535]


class RtuPort:
    def __init__(self, cfg):
        from machine import Pin, UART
        pins = cfg["pins"]
        self.enable = Pin(pins["RS_EN"], Pin.OUT, value=0)
        self.station = cfg["station"]
        self.data = InputRegisters(cfg)
        baud = cfg["baud"]
        even = cfg["framing"] == "8E1"
        self.uart = UART(0, baudrate=baud, bits=8, parity=0 if even else None,
                         stop=1 if even else 2, tx=Pin(pins["RS_TX"]), rx=Pin(pins["RS_RX"]),
                         rxbuf=256, timeout=0, timeout_char=0)
        if not hasattr(self.uart, "flush") or not hasattr(self.uart, "txdone"):
            raise ValueError("Update MicroPython for UART.flush and UART.txdone")
        self.t15 = (16500000 + baud - 1) // baud
        self.t35 = (38500000 + baud - 1) // baud
        self.char = (11000000 + baud - 1) // baud
        self.buffer = bytearray()
        self.reset()

    def reset(self):
        # After a blocking sensor read, packets in the UART may have been sent
        # to other stations long ago. Discard through a full quiet interval.
        self.enable.value(0)
        self.buffer = bytearray()
        self.discard = True
        self.last = time.ticks_us()

    def send(self, response):
        try:
            self.enable.value(1)
            time.sleep_us(10)
            if self.uart.write(response) != len(response):
                raise OSError("RS-485 short write")
            self.uart.flush()
            if not self.uart.txdone():
                raise OSError("RS-485 TX still busy")
            time.sleep_us(10)
        finally:
            self.reset()

    def poll(self):
        size = self.uart.any()
        now = time.ticks_us()
        gap = time.ticks_diff(now, self.last)
        if size:
            block = self.uart.read(min(size, 64))
            if not block:
                return
            # Elapsed times are measured at the end of each character.
            if (self.buffer and gap > self.t15 + self.char) or len(self.buffer) + len(block) > 256:
                self.discard = True
            if not self.discard:
                self.buffer.extend(block)
            self.last = time.ticks_us()
        elif gap >= self.t35:
            if self.discard:
                self.buffer = bytearray()
                self.discard = False
            elif self.buffer:
                request, self.buffer = self.buffer, bytearray()
                response = read_reply(self.station, request, self.data.words(time.ticks_ms()))
                # Do not assert DE over a new packet after a delayed callback.
                if response and not self.uart.any() and time.ticks_diff(time.ticks_us(), self.last) < 2 * self.t35 + 2000:
                    self.send(response)

    def serve(self, ms):
        start = time.ticks_ms()
        while time.ticks_diff(time.ticks_ms(), start) < ms:
            self.poll()
            time.sleep_us(100)
