"""CPython 离线总线测试。硬件依赖仅在固件的 main() 中导入。"""

import json
import unittest

if __package__:
    from . import main as sensor
else:
    import main as sensor


class Bus:
    def __init__(self):
        self.devices = {0x44: b"\x66\x66\x93\x80\x00\xa2", 0x23: b"\x04\xb0"}
        self.events = []
        self.nack = None

    def scan(self):
        return sorted(self.devices)

    def writeto(self, address, command):
        self.events.append(("write", address, command))
        return len(command) - (address == self.nack)

    def readfrom(self, address, count):
        self.events.append(("read", address, count))
        data = self.devices[address]
        if isinstance(data, OSError):
            raise data
        return data

    def wait(self, duration):
        self.events.append(("wait", duration))


class SensorTests(unittest.TestCase):
    def setUp(self):
        self.bus = Bus()

    def sample(self):
        return sensor.sample(self.bus, self.bus.wait)

    def test_crc_reference_vector(self):
        self.assertEqual(sensor.crc8(b"\xbe\xef"), 0x92)

    def test_protocol_and_readings(self):
        row = self.sample()
        self.assertEqual(json.loads(json.dumps(row)), {
            "addresses": ["0x23", "0x44"], "temperature_c": 25.0,
            "humidity_pct": 50.0, "light_lx": 1000.0, "errors": [],
        })
        self.assertEqual(self.bus.events, [
            ("write", 0x44, b"\x24\x00"), ("wait", 20), ("read", 0x44, 6),
            ("write", 0x23, b"\x20"), ("wait", 190), ("read", 0x23, 2),
        ])

    def test_bad_temperature_or_humidity_invalidates_frame_only(self):
        original = self.bus.devices[0x44]
        for index, name in [(2, "温度"), (5, "湿度")]:
            data = bytearray(original)
            data[index] ^= 1
            self.bus.devices[0x44] = data
            row = self.sample()
            self.assertIn(name + " CRC", row["errors"][0])
            self.assertIsNone(row["temperature_c"])
            self.assertIsNone(row["humidity_pct"])
            self.assertEqual(row["light_lx"], 1000)

    def test_missing_optional_then_missing_required(self):
        del self.bus.devices[0x23]
        row = self.sample()
        self.assertFalse(row["errors"])
        self.assertIn("可选", row["note"])
        self.assertIsNone(row["light_lx"])
        self.bus.devices.clear()
        row = self.sample()
        self.assertIn("未发现 SHT30", row["errors"][0])
        self.assertIsNone(row["temperature_c"])

    def test_nack_and_short_read(self):
        self.bus.nack = 0x44
        self.bus.devices[0x23] = b"\xff"
        row = self.sample()
        self.assertIn("完整应答", row["errors"][0])
        self.assertIn("收到 1 字节", row["errors"][1])
        self.assertNotIn(("read", 0x44, 6), self.bus.events)

    def test_scan_timeout_and_recovery(self):
        def timeout():
            raise OSError("timeout")
        self.bus.scan = timeout
        self.assertIn("扫描失败", self.sample()["errors"][0])
        self.assertEqual(self.bus.events, [])
        del self.bus.scan
        self.bus.devices[0x23] = OSError("NACK")
        row = self.sample()
        self.assertIn("NACK", row["errors"][0])
        self.assertEqual(row["temperature_c"], 25)
        self.bus.devices[0x23] = b"\0\0"
        self.assertEqual(self.sample()["light_lx"], 0)

    def test_saturated_light(self):
        self.bus.devices[0x23] = b"\xff\xff"
        row = self.sample()
        self.assertIn("饱和", row["errors"][0])
        self.assertIsNone(row["light_lx"])


if __name__ == "__main__":
    unittest.main()
