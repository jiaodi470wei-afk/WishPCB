"""Host-side checks. These simulate the buses, never touch a physical board."""
import contextlib
import datetime
import io
import subprocess
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import instrument as fw


class Bus:
    def __init__(self, size=8192):
        self.eeprom = bytearray(b"\xff" * size)
        self.rtc = bytearray(20)
        self.rtc[15] = 0x80
        self.status = 0x18
        self.commands = []
        self.writes = []
        self.fail = False
        self.dht = b"\x18\x80\x00\x06\x66\x66"  # 50% RH and about 30 C

    def scan(self):
        return [0x23, 0x38, 0x50, 0x68]

    def readfrom(self, addr, size):
        if addr == 0x23:
            return b'\x04\xb0'
        if addr != 0x38:
            raise OSError(5)
        if size == 1:
            return bytes([self.status])
        return self.dht + bytes([fw.crc8(self.dht) ^ int(self.fail)])

    def writeto(self, addr, buf):
        self.commands.append((addr, buf))

    def readfrom_mem(self, addr, offset, size, addrsize=8):
        if addr == 0x50 and addrsize == 16:
            return bytes(self.eeprom[offset:offset+size])
        if addr == 0x68 and addrsize == 8:
            return bytes(self.rtc[offset:offset+size])
        raise AssertionError("Wrong I2C address or address width")

    def writeto_mem(self, addr, offset, data, addrsize=8):
        if addr == 0x50 and addrsize == 16:
            self.writes.append((offset, len(data)))
            if not self.fail:
                self.eeprom[offset:offset+len(data)] = data
        elif addr == 0x68 and addrsize == 8:
            self.rtc[offset:offset+len(data)] = data
        else:
            raise AssertionError("Unexpected write")


def nothing(ms):
    pass


def sample(i):
    return (False, i, -6.3, 55.7, 3300, 5000, 65534)


class InstrumentTest(unittest.TestCase):
    def test_sensor_crc_busy_and_illuminance(self):
        self.assertEqual(fw.crc8(b"123456789"), 0xf7)
        bus = Bus()
        waits = []
        temp, rh = fw.dht20(bus, waits.append)
        self.assertEqual(waits, [10, 90])
        self.assertAlmostEqual(temp, 30, places=3)
        self.assertEqual(rh, 50)
        self.assertEqual(bus.commands[-1], (0x38, b"\xac\x33\x00"))
        self.assertEqual(fw.light_lux(bus, waits.append), 1000)
        self.assertEqual(bus.commands[-1], (0x23, b"\x20"))
        bus.fail = True
        with self.assertRaisesRegex(ValueError, "CRC"):
            fw.dht20(bus, nothing)
        for state in (0, 0x98, 0x10):
            bus.status = state
            with self.assertRaises(ValueError):
                fw.dht20(bus, nothing)

    def test_one_wire(self):
        rom = bytes([0x28] + [0]*7)
        probe = SimpleNamespace(scan=lambda: [rom], convert_temp=lambda: None, read_temp=lambda r: 21.75)
        waits = []
        self.assertEqual((21.75, None), fw.ds18b20(probe, waits.append))
        self.assertEqual([800], waits)
        for value in (None, 85, -127, 126):
            probe.read_temp = lambda r: value
            with self.assertRaises(ValueError):
                fw.ds18b20(probe, nothing)
        probe.scan = lambda: [rom, rom]
        with self.assertRaises(ValueError):
            fw.ds18b20(probe, nothing)

    def test_hysteresis(self):
        for strict in (True, False):
            cfg = dict(onC=35, offC=30, onStrict=strict, offStrict=strict)
            states = [False]
            for t in (34, 35, 37, 31, 30, 29, 31, 40, None):
                states.append(fw.next_fan(cfg, t, states[-1]))
            self.assertEqual(states, [False, False, not strict, True, True, strict, False, False, True, False])

    def test_steady_sampling_and_independent_fan(self):
        for period in (3000, 4000, 5000, 7000, 11000, 60000, 3600000, 86400000):
            for fan in (False, True):
                t = 0
                while t < period:
                    due = fw.next_slot(t, period, fan)
                    self.assertTrue(2000 <= due-t <= (4000 if fan else period))
                    t = due
                self.assertEqual(period, t)
        self.assertGreaterEqual(fw.next_slot(2800, 60000, True)-2800, 2000)

    def test_adc_attenuation_and_filter(self):
        cfg = dict(cpu="c3", dividers=[[12, 8.2]], range_mv=5000, ceiling_mv=2250)
        values = iter([1, 0, 0]+[820000]*8+[2200000, 2200000])
        adc = SimpleNamespace(read_uv=lambda: next(values))
        self.assertEqual(fw.voltage(adc, cfg, 0, nothing), 2020)
        with self.assertRaises(ValueError):
            fw.voltage(SimpleNamespace(read_uv=lambda: 2350000), cfg, 0, nothing)
        cfg.update(cpu="rp2040", dividers=[[10, 10]], ceiling_mv=3000)
        self.assertEqual(fw.voltage(SimpleNamespace(read_u16=lambda: 32768), cfg, 0, nothing), 3300)

    def test_clock_stop_leap_days_and_epoch(self):
        bus = Bus()
        with self.assertRaisesRegex(ValueError, "stopped"):
            fw.rtc_seconds(bus)
        for values in ((2000, 1, 1, 0, 0, 0), (2000, 2, 29, 23, 59, 59), (2024, 3, 1, 12, 30, 0),
                       (2028, 2, 29, 6, 7, 8), (2099, 12, 31, 23, 59, 59)):
            fw.set_clock(*values, bus=bus)
            date = datetime.datetime(*values)
            stamp = int((date-datetime.datetime(2000, 1, 1)).total_seconds())
            self.assertEqual(stamp, fw.rtc_seconds(bus))
            self.assertEqual(date.isoformat(), fw.calendar(stamp))
            self.assertEqual(date.isoweekday(), bus.rtc[3])
        for change in ((2026, 2, 29), (2100, 1, 1), (2026, 4, 31)):
            with self.assertRaises(ValueError):
                fw.pack_date(*change, 1, 0, 0)
        bus.rtc[2] |= 0x40
        with self.assertRaises(ValueError):
            fw.rtc_seconds(bus)

    def test_record_range_crc_and_missing_channels(self):
        for reading in (sample(123), (False, 0, None, None, None, None, None),
                        (True, 3155759999, -55, 0, 0, 0, 0), (True, 99999, 125, 100, 5250, None, 50000)):
            encoded = fw.encode(65535, reading)
            self.assertEqual(16, len(encoded))
            self.assertEqual(fw.decode(encoded), (65535, reading))
            self.assertEqual(len(fw.row(65535, reading).split(",")), 8)
            for i in range(16):
                corrupt = bytearray(encoded)
                corrupt[i] ^= 8
                with self.assertRaises(ValueError):
                    fw.decode(corrupt)

    def test_all_eeprom_sizes_power_cycle_wrap_and_export(self):
        for size, page in ((8192, 32), (32768, 64), (65536, 128)):
            slots = size//16
            bus = Bus(size)
            log = fw.Log(bus, size, page, nothing)
            log.append(sample(0))
            log = fw.Log(bus, size, page, nothing)
            self.assertEqual((log.seq, log.count), (1, 1))
            for i in range(1, slots+2):
                log.append(sample(i))
            self.assertTrue(all(n == 16 and pos % page + n <= page for pos, n in bus.writes))
            self.assertEqual(bus.writes[-3], (size-16, 16))
            log = fw.Log(bus, size, page, nothing)
            self.assertEqual((slots+2, slots), (log.seq, log.count))
            with contextlib.redirect_stdout(io.StringIO()) as serial:
                log.dump()
            lines = serial.getvalue().strip().splitlines()
            self.assertEqual(len(lines), slots+1)
            self.assertEqual(lines[1], fw.row(2, sample(2)))
            self.assertEqual(lines[-1], fw.row(slots+1, sample(slots+1)))

    def test_sequence_wrap(self):
        bus = Bus()
        for i in range(65536-512, 65536):
            pos = (i % 512)*16
            bus.eeprom[pos:pos+16] = fw.encode(i, sample(i))
        log = fw.Log(bus, 8192, 32, nothing)
        self.assertEqual(log.seq, 0)
        log.append(sample(65536))
        log = fw.Log(bus, 8192, 32, nothing)
        self.assertEqual(log.seq, 1)

    def test_foreign_corrupt_short_and_write_protected(self):
        bus = Bus()
        bus.eeprom[0] = 0
        with self.assertRaises(ValueError):
            fw.Log(bus, 8192, 32, nothing)
        self.assertFalse(bus.writes)
        bus.eeprom[0] = 255
        with self.assertRaisesRegex(ValueError, "Short"):
            fw.Log(bus, 32768, 64, nothing)
        log = fw.Log(bus, 8192, 32, nothing)
        bus.fail = True
        with self.assertRaisesRegex(ValueError, "read-back"):
            log.append(sample(99))
        self.assertEqual(log.count, 0)
        bus.eeprom[:16] = fw.encode(0, sample(0))
        bus.eeprom[32:48] = fw.encode(2, sample(2))
        with self.assertRaisesRegex(ValueError, "Noncontiguous"):
            fw.Log(bus, 8192, 32, nothing)

    def test_actual_generated_firmware_and_loop(self):
        """Use the generator's real output with deterministic device stubs."""
        root = Path(__file__).resolve().parents[1]
        js = """
          import {plan} from './src/planner.mjs'
          import {bringup} from './src/bringup.mjs'
          import {examples} from './src/store.mjs'
          import {parseWish} from './src/intent.mjs'
          const programs=[]
          for(const prompt of examples.slice(19,25)){
            const {spec,board}=plan((await parseWish(prompt)).intent)
            programs.push(bringup(board,spec)['firmware/main.py'])
          }
          process.stdout.write(JSON.stringify(programs))
        """
        import json
        scripts = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", js], cwd=root))
        self.assertEqual(6, len(scripts))
        envs = []
        for program in scripts:
            ctx = {"__name__": "test_device"}
            exec(compile(program, "firmware/main.py", "exec"), ctx)
            envs.append(ctx)
        self.assertEqual(envs[0]["CONFIG"]["memory"], [32768, 64])
        self.assertEqual(envs[1]["CONFIG"]["pins"]["DQ"], 29)
        self.assertEqual(envs[2]["CONFIG"]["pins"]["ADC1"], 27)
        self.assertEqual(envs[2]["CONFIG"]["pins"]["ADC2"], 28)
        env = envs[3]
        cfg = env["CONFIG"]
        self.assertEqual(cfg["pins"], {"FAN_EN": 10, "ADC1": 3, "ADC2": 4, "SCL": 7, "SDA": 6})
        self.assertEqual(cfg["expected"], {"SSD1306": 60, "DHT20": 56, "DS3231": 104,
                                          "BH1750": 35, "24LC512": 80})
        self.assertEqual(envs[4]["CONFIG"]["interval_s"], 300)
        self.assertEqual(envs[5]["CONFIG"]["interval_s"], 10)
        bus = Bus(65536)
        fw.set_clock(2026, 12, 20, 12, 0, 0, bus)
        bus.dht = b"\x18\x80\x00\x08\x00\x00"  # 50 C
        changes, display = [], {}
        clock = [0]

        class Pin:
            OUT = 1

            def __init__(self, pin, mode=None, value=None):
                self.pin = pin
                if mode == self.OUT:
                    self.value(value)

            def value(self, value):
                changes.append((self.pin, value))

        class ADC:
            ATTN_11DB = 3

            def __init__(self, pin):
                self.pin = pin.pin

            def atten(self, att):
                self.att = att

            def read_uv(self):
                return self.pin * 250000

        def wait(ms):
            clock[0] += ms
            if clock[0] > 3500:
                bus.fail = True
            if clock[0] >= 7000:
                raise KeyboardInterrupt()

        env["time"] = SimpleNamespace(ticks_ms=lambda: clock[0], ticks_diff=lambda a, b: a-b, sleep_ms=wait)
        env["OLED"] = lambda *args: SimpleNamespace(line=lambda i, text: display.update({i: text}))
        env["connect_wifi"] = lambda: None
        machine = SimpleNamespace(ADC=ADC, Pin=Pin, SoftI2C=lambda **kwargs: bus)
        with patch.dict(sys.modules, {"machine": machine}):
            with contextlib.redirect_stdout(io.StringIO()) as out:
                with self.assertRaises(KeyboardInterrupt):
                    env["run"](cfg)
        self.assertEqual(changes[0], (10, 0))
        self.assertIn((10, 1), changes)
        self.assertEqual(changes[-2:], [(10, 0), (10, 0)])
        self.assertEqual("SAMPLE ERROR", display[0])
        self.assertIn("Sample rejected", out.getvalue())
        self.assertEqual(bus.writes, [(0, 16)])
        seq, frame = fw.decode(bus.eeprom[:16])
        self.assertEqual(seq, 0)
        self.assertEqual(frame[2:4], (50.0, 50.0))
        self.assertEqual(frame[6], 1000)
        self.assertIn("2026-12-20T12:00:00", out.getvalue())
