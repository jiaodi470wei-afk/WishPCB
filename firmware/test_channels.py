"""Run actual generated multi-channel programs against deterministic in-memory peripherals."""
import contextlib
import io
import json
import subprocess
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from test_instrument import Bus, nothing
import instrument as legacy


class Channels(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        code = """
        import {plan} from './src/planner.mjs'
        import {bringup} from './src/bringup.mjs'
        const variants=[
          {inputs:2,rangesV:[1.8,5],cpu:'c3'},
          {inputs:3,rangeV:5},
          {inputs:4,rangesV:[5,3.3,1.8,2.5],fan:true,display:true,logging:true,light:true,clock:true,air:true},
          {inputs:4,rangeV:5,sensor:'DS18B20',logging:true}
        ]
        process.stdout.write(JSON.stringify(variants.map(intent=>{
          const {board,spec}=plan({instrument:true,...intent})
          return bringup(board,spec)['firmware/main.py']
        })))
        """
        programs = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", code], cwd=Path(__file__).resolve().parents[1]))
        cls.envs = []
        for program in programs:
            env = {"__name__": "test_board"}
            exec(compile(program, "main.py", "exec"), env)
            cls.envs.append(env)

    def test_assignment_and_per_channel_limits(self):
        self.assertEqual(self.envs[1]["CONFIG"]["pins"], {"ADC1": 27, "ADC2": 28, "ADC3": 26})
        self.assertEqual(self.envs[3]["CONFIG"]["pins"]["DQ"], 0)
        self.assertEqual(self.envs[3]["CONFIG"]["pins"]["ADC4"], 29)
        for env in self.envs:
            cfg = env["CONFIG"]
            for i, (top, bottom) in enumerate(cfg["dividers"]):
                for factor in (0.5, 1.08):
                    target = cfg["range_mv"][i] * factor
                    mv = target * bottom / (top + bottom)
                    adc = SimpleNamespace(read_u16=lambda: round(mv * 65535 / 3300),
                                          read_uv=lambda: round(1000 * mv))
                    if factor > 1:
                        with self.assertRaises(ValueError):
                            env["voltage"](adc, cfg, i, nothing)
                    else:
                        self.assertAlmostEqual(env["voltage"](adc, cfg, i, nothing), target, delta=1)

    def test_record_clocks_crc_and_reserved_bits(self):
        env = self.envs[2]
        for stamp, dated in [(0, True), (3155759999, True), (0xffffffff, False)]:
            for t, rh, d, lux in [(-55, 100, 5250, 65534), (125, 0, 0, 0), (None, None, None, None)]:
                reading = (dated, stamp, t, rh, 10, 20, 30, d, lux)
                packet = env["encode"](65535, reading)
                self.assertEqual(len(packet), 32)
                self.assertEqual(env["decode"](packet), (65535, reading))
                self.assertEqual(len(env["row"](65535, reading).split(",")), 10)
                for pos in (0, 2, 9, 19, 30, 31):
                    damaged = bytearray(packet)
                    damaged[pos] ^= 4
                    if pos == 30:
                        damaged[31] = env["crc8"](damaged[:31])
                    with self.assertRaises(ValueError):
                        env["decode"](damaged)

    def test_ring_all_sizes_and_restart(self):
        env = self.envs[2]
        for size, page in ((8192, 32), (32768, 64), (65536, 128)):
            bus = Bus(size)
            log = env["Log"](bus, size, page, nothing)
            self.assertEqual(log.slots, size // 32)
            for i in range(log.slots + 4):
                log.append((False, i, 23.5, 45.6, 2001, 1211, 400, 312, 19))
            self.assertTrue(all(n == 32 and off % page + n <= page for off, n in bus.writes))
            resumed = env["Log"](bus, size, page, nothing)
            self.assertEqual((resumed.seq, resumed.count), (log.slots + 4, log.slots))
            with contextlib.redirect_stdout(io.StringIO()) as out:
                resumed.dump()
            rows = out.getvalue().splitlines()
            self.assertEqual(rows[0], env["CSV"])
            self.assertTrue(rows[1].startswith("4,uptime_s,4,"))
            self.assertIn(",2001,1211,400,312,19", rows[-1])

    def test_incompatible_format_never_overwritten(self):
        env = self.envs[1]
        bus = Bus(8192)
        bus.eeprom[:16] = legacy.encode(0, (False, 0, 20, 30, 20, 10, 8))
        with self.assertRaises(ValueError):
            env["Log"](bus, 8192, 32, nothing)
        self.assertFalse(bus.writes)
        bus.eeprom[:32] = env["encode"](0, (False, 0, None, None, 50, 60, 70, None, None))
        with self.assertRaises(ValueError):
            legacy.Log(bus, 8192, 32, nothing)
        self.assertFalse(bus.writes)

    def test_four_channel_loop_clock_fan_oled_and_shutdown(self):
        env = dict(self.envs[2])
        cfg = env["CONFIG"]
        self.assertEqual(cfg["memory"], [65536, 128])
        self.assertEqual(cfg["range_mv"], [5000, 3300, 1800, 2500])
        bus, display, writes, tick = Bus(65536), {}, [], [0]
        legacy.set_clock(2026, 12, 21, 12, 0, 0, bus)
        bus.dht = b"\x18\x80\x00\x08\x00\x00"

        class Pin:
            OUT = 1

            def __init__(self, n, mode=None, value=None):
                self.n = n
                if mode == self.OUT:
                    self.value(value)

            def value(self, state):
                writes.append((self.n, state))

        def adc(pin):
            i = [27, 28, 26, 29].index(pin.n)
            top, bottom = cfg["dividers"][i]
            v = (i + 1) * 350 * bottom / (top + bottom)
            return SimpleNamespace(read_u16=lambda: round(v * 65535 / 3300))

        def wait(t):
            tick[0] += t
            if tick[0] > 1500:
                raise KeyboardInterrupt()

        stubs = {"time": SimpleNamespace(sleep_ms=wait, ticks_ms=lambda: tick[0], ticks_diff=lambda a, b: a-b),
                 "OLED": lambda *args: SimpleNamespace(line=lambda i, s: display.update({i: s}))}
        machine = SimpleNamespace(Pin=Pin, ADC=adc, SoftI2C=lambda **kw: bus)
        with patch.dict(sys.modules, {"machine": machine}), patch.dict(env["run"].__globals__, stubs):
            with contextlib.redirect_stdout(io.StringIO()) as out, self.assertRaises(KeyboardInterrupt):
                env["run"](cfg)
        self.assertIn(env["CSV"], out.getvalue())
        self.assertEqual(bus.writes, [(0, 32)])
        _, frame = env["decode"](bus.eeprom[:32])
        self.assertEqual(frame[4:8], (350, 700, 1050, 1400))
        self.assertEqual(frame[8], 1000)
        self.assertIn((3, 1), writes)
        self.assertEqual(writes[-1], (3, 0))
        self.assertEqual(len(display), 8)
        self.assertTrue(all(len(line) <= 16 for line in display.values()))
        self.assertIn("IN4", display[5])
        self.assertIn("FAN ON", display[7])
