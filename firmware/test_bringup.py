import unittest
from bringup import next_light, scan, start_temperature


class BringupTests(unittest.TestCase):
    def test_start_temperature(self):
        class Probe:
            def __init__(self, roms):
                self.roms, self.conversions = roms, 0

            def scan(self):
                return self.roms

            def convert_temp(self):
                self.conversions += 1

        rom = bytes([0x28, 0, 0, 0, 0, 0, 0, 1])
        sensor = Probe([rom])
        self.assertEqual(start_temperature(sensor), rom)
        self.assertEqual(sensor.conversions, 1)
        for found in [[], [b""], [b"\x10"], [rom, rom]]:
            bad = Probe(found)
            with self.assertRaises(ValueError):
                start_temperature(bad)
            self.assertEqual(bad.conversions, 0)

    def test_hysteresis(self):
        state = False
        results = []
        for value in [16000, 7500, 5999, 7000, 11000, 11001, 10500]:
            state = next_light(value, state)
            results.append(state)
        self.assertEqual(results, [False, False, True, True, True, False, False])

    def test_thresholds(self):
        for raw, lo, hi in [(70000, 1, 2), (5, 8, 8), (5, 8, 1)]:
            with self.assertRaises(ValueError):
                next_light(raw, True, lo, hi)

    def test_scan(self):
        class Bus:
            def scan(self):
                return [0x76, 0x68]

        self.assertEqual(scan(Bus(), {"BME280": 0x76, "SSD1306": 0x3C}), ["SSD1306"])


if __name__ == "__main__":
    unittest.main()
