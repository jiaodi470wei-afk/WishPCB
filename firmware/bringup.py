"""愿板通电自检。仅对照接线表核对模块并实测供电后，在 MicroPython 上运行。
外设地址扫描不代表传感器正常。明暗阈值为初始示例，须按实物标定。
"""

import time


def next_light(raw, was_on, low=6000, high=11000):
    if not (0 <= raw <= 65535 and 0 <= low < high <= 65535):
        raise ValueError("采样值或阈值越界")
    if raw < low:
        return True
    if raw > high:
        return False
    return was_on


def scan(bus, expected):
    found = bus.scan()
    return [name for name, address in expected.items() if address not in found]


def start_temperature(sensor):
    """只接受已安装的一颗 DS18B20，启动首次温度转换。"""
    roms = sensor.scan()
    if len(roms) != 1 or not roms[0] or len(roms[0]) != 8 or roms[0][0] != 0x28:
        raise ValueError("Expected one DS18B20 at U2. Check orientation, R5 and 3V3.")
    sensor.convert_temp()
    return roms[0]


def high_temperature(celsius, threshold, was_on, strict=False):
    """高温提示。回落 1 ℃ 后熄灯，仅用于实验观察。"""
    if celsius is None or not -55 <= celsius <= 125 or not -10 <= threshold <= 85:
        raise ValueError("Check the temperature reading and threshold.")
    if was_on:
        return celsius > threshold - 1
    return celsius > threshold if strict else celsius >= threshold


class OLED:
    """128x64 SSD1306，模块内置电荷泵。按 8 像素高的一行更新，减少对按键采样的影响。"""

    def __init__(self, bus, address):
        import framebuf
        self.bus = bus
        self.address = address
        self.buffer = bytearray(128)
        self.row = framebuf.FrameBuffer(self.buffer, 128, 8, framebuf.MONO_VLSB)
        self.last = [None] * 8
        # 关闭显示，设置 64 行复用、水平寻址、扫描方向及供电，然后清屏。
        self.command(0xAE, 0xD5, 0x80, 0xA8, 63, 0xD3, 0, 0x40, 0x8D, 0x14,
                     0x20, 0, 0xA1, 0xC8, 0xDA, 0x12, 0x81, 0x70,
                     0xD9, 0xF1, 0xDB, 0x20, 0xA4, 0xA6)
        for page in range(8):
            self.line(page, "")
        self.command(0xAF)

    def command(self, *values):
        self.bus.writeto(self.address, bytes([0]) + bytes(values))

    def line(self, page, text):
        text = text[:16]
        if text == self.last[page]:
            return
        self.row.fill(0)
        self.row.text(text, 0, 0, 1)
        self.command(0x21, 0, 127, 0x22, page, page)
        self.bus.writeto(self.address, b'\x40' + self.buffer)
        self.last[page] = text


def run(pins, expected, alarm_c=None, strict=False):
    from machine import Pin, ADC, SoftI2C
    screen = None
    if "SDA" in pins:
        bus = SoftI2C(sda=Pin(pins["SDA"]), scl=Pin(pins["SCL"]), freq=100000)
        missing = scan(bus, expected)
        print("I2C missing:", missing)
        if "SSD1306" in expected and "SSD1306" not in missing:
            screen = OLED(bus, expected["SSD1306"])
            screen.line(0, "WISHPCB   TEST")
            screen.line(1, "I2C missing: %d" % len(missing))
            if "ONEWIRE" in pins:
                screen.line(3, "Temp: reading...")
            if alarm_c is not None:
                screen.line(4, "LED %s %.2f C" % (">" if strict else ">=", alarm_c))
    light = None
    if "LIGHT_ADC" in pins:
        light = ADC(Pin(pins["LIGHT_ADC"]))
        if hasattr(light, "atten"):
            light.atten(ADC.ATTN_11DB)
    key = Pin(pins["KEY"], Pin.IN, Pin.PULL_UP) if "KEY" in pins else None
    led = Pin(pins["LED_OUT"], Pin.OUT, value=0) if "LED_OUT" in pins else None
    temperature = None
    if "ONEWIRE" in pins:
        import onewire
        import ds18x20
        temperature = ds18x20.DS18X20(onewire.OneWire(Pin(pins["ONEWIRE"])))
        rom = start_temperature(temperature)
        started = time.ticks_ms()
    if not (light or led or key or temperature):
        return
    state = False
    try:
        while True:
            if temperature and time.ticks_diff(time.ticks_ms(), started) >= 800:
                reading = temperature.read_temp(rom)
                if reading is None or not -55 <= reading <= 125:
                    raise ValueError("Invalid DS18B20 reading.")
                print("U2 [deg C]:", reading)
                if alarm_c is not None:
                    state = high_temperature(reading, alarm_c, state, strict)
                if screen:
                    screen.line(3, "Temp: %.2f C" % reading)
                temperature.convert_temp()
                started = time.ticks_ms()
            if key:
                a = key.value()
                time.sleep_ms(25)
                if key.value() != a:
                    continue
                print("Pressed:", not a)
                if screen:
                    screen.line(6, "Key: down" if not a else "Key: up")
            if light:
                raw = sum(light.read_u16() for _ in range(8)) // 8
                state = next_light(raw, state)
                print("ADC:", raw, "Dark:", state)
                if screen:
                    screen.line(5, "ADC: %d" % raw)
            elif alarm_c is not None:
                pass  # 等待下一次温度转换，保持指示灯状态。
            elif key:
                state = not a
            else:
                state = not state
            if led:
                led.value(int(state))
                if screen:
                    screen.line(7, "LED: on" if state else "LED: off")
            time.sleep_ms(150 if light or key or temperature else 600)
    finally:
        if led:
            led.value(0)
