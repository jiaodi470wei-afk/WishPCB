import unittest
from bringup import next_light, scan


class BringupTests(unittest.TestCase):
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
