"""Offline checks of generated current/voltage firmware against known signals."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch, MagicMock

from test_mcp3204 import SpiModel
from test_instrument import Bus, nothing
import instrument as legacy


class AnalogSignals(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        js = """
        import {plan} from './src/planner.mjs'
        import {bringup} from './src/bringup.mjs'
        const cases=[
          {signals:['4-20mA',10,'0-20mA',5],wifi:true,display:true,logging:true,fan:true,air:true},
          {signals:['0-20mA',10,'4-20mA',5],wifi:true,display:true,logging:true,fan:true,air:true},
          {signals:['4-20mA',10],wifi:true},
          {signals:['0-20mA',10]},
          {rangeV:10,inputs:1,logging:true},
          {signals:['4-20mA',10,5],wifi:true}
        ]
        process.stdout.write(JSON.stringify(cases.map(i=>{
          const {board,spec}=plan({instrument:true,inputs:i.signals?.length,...i})
          return bringup(board,spec)
        })))
        """
        cls.files = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", js], cwd=Path(__file__).resolve().parents[1]))
        cls.programs = []
        for files in cls.files:
            ns = {"__name__": "test_board"}
            source = files["firmware/main.py"]
            exec(compile(source, "main.py", "exec"), ns)
            cls.programs.append(ns)

    def test_known_currents_and_voltage_endpoints(self):
        for env in self.programs:
            cfg = env["CONFIG"]
            for i, circuit in enumerate(cfg["signals"]):
                code = env["PROFILE"][i]
                if code & 0x8000:
                    c3_onchip = cfg["cpu"] == "c3" and not cfg.get("adc")
                    self.assertEqual(circuit["shunt_ohm"], 100 if c3_onchip else 120)
                    points = [4000, 12000, 20000] if code & 0x7fff else [0, 15000, 20000]
                else:
                    points = [0, code // 2, code]
                for target in points:
                    if code & 0x8000:
                        raw = target * circuit["shunt_ohm"] / 1000.0
                    else:
                        raw = target * circuit["bottom_k"] / (circuit["top_k"] + circuit["bottom_k"])
                    adc = SimpleNamespace(read_mv=lambda: raw, read_uv=lambda: round(1000 * raw),
                                          read_u16=lambda: round(raw * 65535 / 3300))
                    self.assertAlmostEqual(env["read_signal"](adc, cfg, i, nothing), target, delta=1)
                self.assertTrue(env["valid_input"](points[0], code))
                self.assertFalse(env["valid_input"](points[-1] * 1.06, code))
        e = self.programs[0]
        for value in [0, 3599, 21001]:
            with self.assertRaisesRegex(ValueError, "Signal range IN1"):
                e["read_signal"](SimpleNamespace(read_mv=lambda: value * .12), e["CONFIG"], 0, nothing)
        for value in [3600, 21000]:
            self.assertTrue(e["valid_input"](value, e["PROFILE"][0]))
        with self.assertRaisesRegex(ValueError, "ADC window"):
            e["read_signal"](SimpleNamespace(read_mv=lambda: 3001), e["CONFIG"], 0, nothing)

    def test_record_types_crc_restart_and_reject_reinterpretation(self):
        env, changed = self.programs[:2]
        sample = (False, 0, 23.5, 76.2, 12000, 10000, 5000, 1234, None)
        size, page = env["CONFIG"]["memory"]
        bus = Bus(size)
        log = env["Log"](bus, size, page, nothing)
        for i in range(log.slots + 2):
            log.append(sample)
        self.assertEqual(env["Log"](bus, size, page, nothing).seq, log.slots + 2)
        packet = bus.eeprom[:32]
        self.assertEqual(env["decode"](packet), (log.slots, sample))
        self.assertEqual(len(packet), 32)
        before = list(bus.writes)
        with self.assertRaisesRegex(ValueError, "profile changed"):
            changed["Log"](bus, size, page, nothing)
        self.assertEqual(before, bus.writes)
        with self.assertRaises(ValueError):
            legacy.Log(bus, size, page, nothing)
        self.assertEqual(before, bus.writes)
        for index in [0, 10, 22, 29, 30, 31]:
            damaged = bytearray(packet)
            damaged[index] ^= 1
            with self.assertRaises(ValueError):
                env["decode"](damaged)
        short = self.programs[4]
        frame = (False, 30, None, None, 10000, None, None, None, None)
        self.assertEqual(short["decode"](short["encode"](7, frame)), (7, frame))
        with self.assertRaises(ValueError):
            short["encode"](7, frame[:5] + (0, None, None, None))
        self.assertEqual(short["row"](7, frame), "7,uptime_s,30,,,10000,,,,")

    def test_display_units_and_zero_padding(self):
        env = self.programs[0]
        self.assertIn("in1_ua,in2_mv,in3_ua,in4_mv", env["CSV"])
        lines = {}
        env["show"](SimpleNamespace(line=lambda i, s: lines.update({i: s})),
                    (False, 42, 35, 58, 12003, 10000, 1, 5000, 600),
                    True, 19, False)
        self.assertTrue(all(len(row) <= 16 for row in lines.values()))
        self.assertIn("12.003 mA", lines[2])
        self.assertIn("10000 mV", lines[3])
        self.assertIn("0.001 mA", lines[4])
        self.assertIn("FAN ON", lines[7])
        three = self.programs[-1]
        cfg = three["CONFIG"]
        adc = [SimpleNamespace(read_mv=lambda: 1440.0)] * 3
        frame, running = three["measure"](cfg, None, None, adc, None, False, 90, nothing)
        self.assertEqual(frame[4], 12000)
        self.assertIsNone(frame[7])
        self.assertFalse(running)
        self.assertEqual(three["decode"](three["encode"](1, frame)), (1, frame))

    def test_generated_loop_fault_actions_and_matched_receiver(self):
        env = self.programs[0]
        cfg = env["CONFIG"]
        fan = cfg["pins"]["FAN_EN"]
        for code, valid in [(0, False), (3200, False), (1787, True)]:
            bus = Bus(cfg["memory"][0])
            bus.dht = b"\x18\x80\x00\x08\x00\x00"  # 50 C would turn the fan on
            model = SpiModel(cfg, [code, 1500, 0, 1200])
            model.machine.SoftI2C = lambda **kw: bus
            packets = []
            target = ("192.168.0.55", 31337)
            link = (SimpleNamespace(isconnected=lambda: True),
                    SimpleNamespace(sendto=lambda b, t: packets.append((b, t)), close=lambda: None), target)

            def wait(ms):
                model.advance(ms * 1000)
                if model.elapsed > 1500000:
                    raise KeyboardInterrupt()

            model.clock.sleep_ms = wait
            model.clock.ticks_ms = lambda: model.elapsed // 1000
            stubs = {"time": model.clock, "connect_wifi": lambda: link,
                     "OLED": lambda *args: SimpleNamespace(line=lambda *args: None)}
            with patch.dict(sys.modules, {"machine": model.machine}), patch.dict(env, stubs):
                with contextlib.redirect_stdout(io.StringIO()) as out, self.assertRaises(KeyboardInterrupt):
                    env["run"](cfg)
            self.assertEqual(model.levels[fan], 0)
            self.assertEqual((fan, 1) in model.writes, valid)
            if not valid:
                self.assertIn("Sample rejected", out.getvalue())
                self.assertEqual((bus.writes, packets), ([], []))
                continue
            self.assertEqual(bus.writes, [(0, 32)])
            seq, frame = env["decode"](bus.eeprom[:32])
            self.assertAlmostEqual(frame[4], 12000, delta=5)
            self.assertEqual(frame[6], 0)
            row = env["row"](seq, frame)
            [(data, addr)] = packets
            self.assertEqual(addr, target)
            self.assertEqual(data, ("WP9-8fa0271080001388 " + row + "\n").encode())
            for i, expected in enumerate([[row], []]):
                peer = ("192.168.0.77", 1234)
                listener = MagicMock()
                listener.__enter__.return_value = listener
                listener.recvfrom.side_effect = [(data, ("8.8.8.8", 1234)), (data[21:], peer),
                                                (data, peer), StopIteration()]
                network = SimpleNamespace(AF_INET=2, SOCK_DGRAM=2, socket=lambda *args: listener)
                with patch.dict(sys.modules, {"socket": network}), patch.object(sys, "argv", ["receive.py", "31337"]):
                    with contextlib.redirect_stdout(io.StringIO()) as captured, self.assertRaises(StopIteration):
                        exec(compile(self.files[i]["firmware/receive.py"], "receive.py", "exec"), {})
                self.assertEqual(captured.getvalue().splitlines(), [self.programs[i]["CSV"], *expected])
