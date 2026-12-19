import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import bringup


class FakeBus:
    def __init__(self):
        self.sent = []

    def scan(self):
        return [0x3c]

    def writeto(self, address, data):
        self.sent.append((address, bytes(data)))


class FakeFrame:
    def __init__(self, data, w, h, mode):
        assert (w, h, mode) == (128, 8, 0)
        self.data = data

    def fill(self, pixel):
        self.data[:] = bytes(128)

    def text(self, value, x, y, on):
        assert len(value) <= 16
        self.data[:len(value)] = value.encode("ascii")


class FakePin:
    IN = PULL_UP = 0
    OUT = 1
    history = []

    def __init__(self, number, *args, value=0):
        self.number = number

    def value(self, flag=None):
        if flag is None:
            return 1
        self.history.append((self.number, flag))


class EndTest(Exception):
    pass


class TemperatureTests(unittest.TestCase):
    def test_threshold_equality_and_hysteresis(self):
        self.assertFalse(bringup.high_temperature(30, 30, False, True))
        self.assertTrue(bringup.high_temperature(30, 30, False))
        self.assertTrue(bringup.high_temperature(29.5, 30, True))
        self.assertFalse(bringup.high_temperature(29, 30, True))
        for bad in [None, float("nan"), 130, -128]:
            with self.assertRaises(ValueError):
                bringup.high_temperature(bad, 30, False)
        with self.assertRaises(ValueError):
            bringup.high_temperature(15, 90, True)

    def test_ssd1306_page_writes_and_unchanged_lines(self):
        bus = FakeBus()
        module = SimpleNamespace(FrameBuffer=FakeFrame, MONO_VLSB=0)
        with patch.dict(sys.modules, {"framebuf": module}):
            display = bringup.OLED(bus, 0x3c)
        self.assertEqual(bus.sent[0][1][:2], b'\x00\xae')
        self.assertEqual(bus.sent[-1], (60, b'\x00\xaf'))
        self.assertEqual(len(bus.sent), 18)
        display.line(3, "Temp: 26.00 C")
        display.line(3, "Temp: 26.00 C")
        self.assertEqual(len(bus.sent), 20)
        self.assertEqual(bus.sent[-2], (60, bytes([0, 0x21, 0, 127, 0x22, 3, 3])))
        self.assertEqual(len(bus.sent[-1][1]), 129)
        self.assertTrue(bus.sent[-1][1].startswith(b'\x40Temp: 26.00 C'))

    def test_loop_does_not_block_on_conversion_or_override_alarm_with_key(self):
        bus = FakeBus()
        tick = [0]
        conversions, readings = [], []
        samples = iter([30, 31.25, 29.75, 29])
        rom = bytes([0x28, 1, 2, 3, 4, 5, 6, 7])

        def sleep_ms(ms):
            self.assertLessEqual(ms, 150)
            tick[0] += ms
            if tick[0] > 3900:
                raise EndTest

        def read(r):
            self.assertEqual(r, rom)
            self.assertGreaterEqual(tick[0] - conversions[-1], 800)
            readings.append(tick[0])
            return next(samples)

        sensor = SimpleNamespace(scan=lambda: [rom], read_temp=read,
                                 convert_temp=lambda: conversions.append(tick[0]))
        modules = {
            "machine": SimpleNamespace(Pin=FakePin, ADC=None, SoftI2C=lambda **kw: bus),
            "onewire": SimpleNamespace(OneWire=lambda pin: pin),
            "ds18x20": SimpleNamespace(DS18X20=lambda ow: sensor),
            "framebuf": SimpleNamespace(FrameBuffer=FakeFrame, MONO_VLSB=0),
        }
        clock = SimpleNamespace(ticks_ms=lambda: tick[0], ticks_diff=lambda a, b: a - b,
                                sleep_ms=sleep_ms)
        pins = {"SDA": 4, "SCL": 3, "KEY": 6, "LED_OUT": 5, "ONEWIRE": 1}
        FakePin.history = []
        with patch.dict(sys.modules, modules), patch.object(bringup, "time", clock), patch("builtins.print"):
            with self.assertRaises(EndTest):
                bringup.run(pins, {"SSD1306": 0x3c}, 30, True)
        self.assertEqual(len(readings), 4)
        self.assertIn((5, 1), FakePin.history)
        self.assertEqual(FakePin.history[-1], (5, 0))
        self.assertIn(b'@Temp: 31.25 C', [data.rstrip(b'\x00') for _, data in bus.sent])
        led = [data.rstrip(b'\x00') for _, data in bus.sent if data.startswith(b'@LED:')]
        self.assertEqual(led, [b'@LED: off', b'@LED: on', b'@LED: off'])


if __name__ == "__main__":
    unittest.main()
