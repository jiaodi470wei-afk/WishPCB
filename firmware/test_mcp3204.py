"""Offline protocol checks against generated main.py and receive.py."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from test_instrument import Bus


class SpiModel:
    def __init__(self, cfg, codes):
        self.pins = cfg["pins"]
        self.codes = codes
        self.levels = {self.pins["SPI_MISO"]: 1}
        self.transfers = []
        self.writes = []
        self.elapsed = 0
        self.issue = None
        model = self

        class Pin:
            IN, OUT = 0, 1

            def __init__(self, gpio, mode=None, value=None):
                self.gpio = gpio
                if value is not None:
                    self.value(value)

            def value(self, v=None):
                if v is not None:
                    model.levels[self.gpio] = v
                    model.writes.append((self.gpio, v))
                return model.levels[self.gpio]

        def soft_spi(**kw):
            assert self.cs == 1 and (kw["polarity"], kw["phase"], kw["bits"]) == (0, 0, 8)
            assert kw["baudrate"] == 100000
            for pin, net in [("sck", "SPI_CLK"), ("mosi", "SPI_MOSI"), ("miso", "SPI_MISO")]:
                assert kw[pin].gpio == self.pins[net]
            return self

        self.machine = SimpleNamespace(Pin=Pin, SoftSPI=soft_spi)
        self.clock = SimpleNamespace(sleep_us=self.advance, ticks_us=lambda: self.elapsed, ticks_diff=lambda x, y: x-y)

    def advance(self, delta):
        self.elapsed += delta

    @property
    def cs(self):
        return self.levels[self.pins["SPI_CS"]]

    def write_readinto(self, tx, rx):
        assert self.cs == 0 and len(tx) == len(rx) == 3
        assert tx[0] == 6 and tx[1] in (0, 64, 128, 192) and tx[2] == 0
        channel = tx[1] // 64
        self.transfers.append(channel)
        self.advance(1500 if self.issue == "slow" else 240)
        if self.issue == "io":
            raise OSError("SPI")
        code = self.codes[channel]
        rx[:] = b"\xff\xff\xff" if self.issue == "open" else bytes((255, 0xe0 | (code >> 8), code & 255))


class Converter(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        code = """
        import {plan} from './src/planner.mjs'
        import {bringup} from './src/bringup.mjs'
        const list=[
          {inputs:4,wifi:true,rangesV:[5,3.3,1.8,2.5]},
          {inputs:3,wifi:true,rangeV:5},
          {inputs:2,externalAdc:true,cpu:'rp2040',rangesV:[1.8,5],display:true},
          {inputs:4,wifi:true,rangesV:[5,3.3,1.8,2.5],fan:true,air:true,logging:true},
          {inputs:2,externalAdc:true,wifi:true,rangesV:[1.8,5]}
        ].map(i=>{
          const {spec,board}=plan({instrument:true,...i})
          return bringup(board,spec)
        })
        process.stdout.write(JSON.stringify(list))
        """
        cls.files = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", code], cwd=Path(__file__).resolve().parents[1]))
        cls.programs = []
        for files in cls.files:
            env = {"__name__": "test_board"}
            exec(compile(files["firmware/main.py"], "main.py", "exec"), env)
            cls.programs.append(env)

    def connect(self, env, codes):
        cfg = env["CONFIG"]
        self.assertEqual(cfg["adc"], "MCP3204")
        model = SpiModel(cfg, codes)
        env["time"] = model.clock
        with patch.dict(sys.modules, {"machine": model.machine}):
            inputs = env["init_analog"](cfg)
        return model, inputs

    def test_words_and_control(self):
        for env in self.programs:
            cfg = env["CONFIG"]
            codes = [0, 1, 0xabc, 4095]
            model, inputs = self.connect(env, codes)
            self.assertEqual(len(inputs), len(cfg["dividers"]))
            for i, adc in enumerate(inputs):
                self.assertAlmostEqual(adc.read_mv(), codes[i]*3300/4096)
                self.assertEqual(model.cs, 1)
            self.assertEqual(model.transfers, list(range(len(inputs))))

    def test_invalid_null_timeout_bus_failure_and_stuck_low(self):
        env = self.programs[0]
        model, inputs = self.connect(env, [0, 0, 0, 0])
        for problem in ("open", "slow", "io"):
            model.issue = problem
            with self.assertRaises(OSError):
                inputs[0].read_mv()
            self.assertEqual(model.cs, 1)
        model.issue = None
        model.levels[model.pins["SPI_MISO"]] = 0
        with self.assertRaisesRegex(OSError, "stuck low"):
            inputs[0].read_mv()
        self.assertEqual(model.cs, 1)
        self.assertEqual(len(model.transfers), 3)
        model.levels[model.pins["SPI_MISO"]] = 1
        self.assertEqual(inputs[0].read_mv(), 0)

    def test_millivolts_and_range_rejection(self):
        for env in self.programs:
            if env["CONFIG"]["sensor"]:
                continue
            cfg = env["CONFIG"]
            targets = [850, 1234, 769, 1200][:len(cfg["dividers"])]
            codes = [round(v*b/(a+b)*4096/3300) for v, (a, b) in zip(targets, cfg["dividers"])]
            model, inputs = self.connect(env, codes)
            frame, _ = env["measure"](cfg, None, None, inputs, None, False, 60, lambda _: None)
            for i, target in enumerate(targets):
                self.assertAlmostEqual(frame[4+i], target, delta=1)
            self.assertEqual(model.transfers, [i for i in range(len(inputs)) for _ in range(13)])
            self.assertEqual(env["decode"](env["encode"](7, frame)), (7, frame))
            self.assertEqual(len(env["CSV"].split(",")), len(env["row"](7, frame).split(",")))
            model.codes[0] = 4095
            with self.assertRaisesRegex(ValueError, "overrange"):
                env["measure"](cfg, None, None, inputs, None, False, 60, lambda _: None)

    def test_network_receiver_and_generated_rows(self):
        for files, env in zip(self.files, self.programs):
            cfg = env["CONFIG"]
            if not cfg["wifi"]:
                self.assertNotIn("firmware/receive.py", files)
                continue
            n = len(cfg["dividers"])
            mv = [1000, 2000, 1100, 1200][:n]
            if n == 3:
                mv.append(None)
            row = env["row"](123, (False, 300, -12.5, 43.1, *mv, 1000))
            dated = env["row"](124, (True, 100000000, None, None, *mv, None))
            payload = (row + "\n").encode()
            listener = MagicMock()
            listener.__enter__.return_value = listener
            peer = ("192.168.12.34", 2345)
            listener.recvfrom.side_effect = [
                (payload, ("8.8.8.8", 4321)), (payload[:-1] + b",9\n", peer),
                (payload.split(b",")[0] + b"\n", peer), (b"\xff\n", peer),
                (payload, peer), ((dated + "\n").encode(), peer), StopIteration()]
            network = SimpleNamespace(AF_INET=2, SOCK_DGRAM=2, socket=lambda *a: listener)
            with patch.dict(sys.modules, {"socket": network}), patch.object(sys, "argv", ["receive.py", "31337"]):
                with contextlib.redirect_stdout(io.StringIO()) as out, self.assertRaises(StopIteration):
                    exec(compile(files["firmware/receive.py"], "receive.py", "exec"), {})
            listener.bind.assert_called_once_with(("", 31337))
            self.assertEqual(out.getvalue().splitlines(), [env["CSV"], row, dated])

    def test_no_fan_pulse_record_or_packet_on_fault(self):
        env = self.programs[3]
        cfg = env["CONFIG"]
        fan = cfg["pins"]["FAN_EN"]
        for issue in ("slow", "open", "io", None):
            bus = Bus(cfg["memory"][0])
            bus.dht = b"\x18\x80\x00\x08\x00\x00"  # valid 50 C calls for cooling
            model = SpiModel(cfg, [1000] * 4)
            model.issue = issue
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
            stubs = {"time": model.clock, "connect_wifi": lambda: link}
            with patch.dict(sys.modules, {"machine": model.machine}), patch.dict(env, stubs):
                with contextlib.redirect_stdout(io.StringIO()) as out, self.assertRaises(KeyboardInterrupt):
                    env["run"](cfg)
            self.assertEqual(model.cs, 1)
            self.assertEqual(model.levels[fan], 0)
            self.assertIn(env["CSV"], out.getvalue())
            if issue:
                self.assertIn("Sample rejected", out.getvalue())
                self.assertNotIn((fan, 1), model.writes)
                self.assertEqual((bus.writes, packets), ([], []))
            else:
                self.assertIn((fan, 1), model.writes)
                self.assertEqual(bus.writes, [(0, 32)])
                seq, frame = env["decode"](bus.eeprom[:32])
                self.assertEqual(packets, [((env["row"](seq, frame) + "\n").encode(), target)])
