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


def run(pins, expected):
    from machine import Pin, ADC, SoftI2C
    if "SDA" in pins:
        bus = SoftI2C(sda=Pin(pins["SDA"]), scl=Pin(pins["SCL"]), freq=100000)
        missing = scan(bus, expected)
        print("I2C missing:", missing)
    light = None
    if "LIGHT_ADC" in pins:
        light = ADC(Pin(pins["LIGHT_ADC"]))
        if hasattr(light, "atten"):
            light.atten(ADC.ATTN_11DB)
    key = Pin(pins["KEY"], Pin.IN, Pin.PULL_UP) if "KEY" in pins else None
    led = Pin(pins["LED_OUT"], Pin.OUT, value=0) if "LED_OUT" in pins else None
    if not (light or led or key):
        return
    state = False
    try:
        while True:
            if key:
                a = key.value()
                time.sleep_ms(25)
                if key.value() != a:
                    continue
                print("Pressed:", not a)
            if light:
                raw = sum(light.read_u16() for _ in range(8)) // 8
                state = next_light(raw, state)
                print("ADC:", raw, "Dark:", state)
            elif key:
                state = not a
            else:
                state = not state
            if led:
                led.value(int(state))
            time.sleep_ms(150 if light or key else 600)
    finally:
        if led:
            led.value(0)
