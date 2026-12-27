"""Test the exact single-file images packaged with three generated boards."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch


class Clock:
    def __init__(self):
        self.us = 0

    def ticks_us(self):
        return self.us % (1 << 30)

    def ticks_ms(self):
        return (self.us // 1000) % (1 << 30)

    @staticmethod
    def ticks_diff(now, old):
        return ((now - old + (1 << 29)) % (1 << 30)) - (1 << 29)

    def sleep(self, seconds):
        self.us += round(1e6 * seconds)

    def sleep_ms(self, n):
        self.us += 1000 * n

    def sleep_us(self, n):
        self.us += n


class Pin:
    OUT = 1

    def __init__(self, n, mode=None, value=None):
        self.n = n
        self.history = [value]

    def value(self, x):
        self.history.append(x)


class UART:
    def __init__(self, ident, **kw):
        self.ident, self.kw = ident, kw
        self.incoming = bytearray()
        self.sent, self.events = [], []

    def any(self):
        return len(self.incoming)

    def read(self, size):
        data = self.incoming[:size]
        del self.incoming[:size]
        return data

    def write(self, message):
        self.events.append("write")
        self.sent.append(message)
        return len(message)

    def flush(self):
        self.events.append("flush")

    def txdone(self):
        self.events.append("done")
        return True


def load_program(files, path):
    ns = {"__name__": "fixture"}
    exec(compile(files["firmware/" + path + ".py"], path + ".py", "exec"), ns)
    ns["time"] = Clock()
    return ns


class RtuTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        js = """
        import {plan} from './src/planner.mjs'
        import {bringup} from './src/bringup.mjs'
        const cases=[
          {station:7,air:true,baud:9600},
          {station:23,signals:['4-20mA',10,'0-20mA',3.3],inputs:4,air:true,fan:true,clock:true,baud:9600},
          {station:247,inputs:4,rangeV:10,sensor:'DS18B20',framing:'8N2'},
          {stations:[11,12,13,19],air:true,inputs:2,signals:['4-20mA',10]}
        ]
        process.stdout.write(JSON.stringify(cases.map(i=>{
          const {board,spec}=plan({instrument:true,rs485:true,...i})
          return bringup(board,spec)
        })))
        """
        cls.files = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", js], cwd=Path(__file__).resolve().parents[1]))

    def setUp(self):
        self.images = [load_program(f, "main") for f in self.files[:3]]
        self.host = load_program(self.files[0], "poll")
        self.env = self.images[1]
        self.read = self.env["read_reply"]
        self.crc = self.env["rtu_crc"]
        self.decode = self.host["decode_reply"]
        self.request = self.host["request_for"]
        self.data = self.env["InputRegisters"](self.env["CONFIG"])
        self.frame = (True, 1234567890, -0.1, 64.2, 4000, 3000, 0, 3210, 234)
        self.request23 = self.request(23)

    def start(self, env):
        with patch.dict(sys.modules, machine=SimpleNamespace(Pin=Pin, UART=UART)):
            port = env["RtuPort"](env["CONFIG"])
        self.assertEqual(port.uart.ident, 0)
        self.assertEqual([port.uart.kw[k].n for k in ["tx", "rx"]] + [port.enable.n], [0, 1, 2])
        self.assertEqual(port.enable.history[-1], 0)
        env["time"].sleep_us(port.t35)
        port.poll()
        return port

    def packet(self, *body):
        return bytes(body) + self.crc(body)

    def test_known_crc_and_wire_order(self):
        self.assertEqual(self.crc(b"123456789"), bytes.fromhex("374b"))
        self.assertEqual(self.crc(bytes.fromhex("01030000000a")), bytes.fromhex("c5cd"))
        self.assertEqual(self.crc(self.request23), b"\x00\x00")
        partial = self.read(23, self.packet(23, 4, 0, 0, 0, 2), self.data.words(0))
        self.assertEqual(partial, self.packet(23, 4, 4, 1, 0, 0, 24))

    def test_errors_broadcast_and_function_codes(self):
        def answer(raw):
            return self.read(23, raw, self.data.words(0))

        for raw in (self.packet(0, 4, 0, 0, 0, 1), self.request(7), self.packet(23, 4, 0),
                    self.request23[:-1], self.request23 + self.request23, bytes(257),
                    self.packet(23, 0x84, 2), b""):
            self.assertIsNone(answer(raw))
        for i in range(64):
            damaged = bytearray(self.request23)
            damaged[i // 8] ^= 1 << (i % 8)
            self.assertIsNone(answer(damaged))
        for function in (3, 5, 6, 16):
            self.assertEqual(answer(self.packet(23, function, 0, 0, 0, 1)), self.packet(23, function | 128, 1))
        for start, n, reason in [(0, 0, 3), (16, 2, 2), (17, 1, 2), (0, 126, 3), (255, 125, 2)]:
            self.assertEqual(answer(self.packet(23, 4, 0, start, 0, n)), self.packet(23, 0x84, reason))

    def test_complete_snapshot_and_invalidated_previous_values(self):
        data = self.data

        def sample(ms):
            return self.decode(23, self.read(23, self.request23, data.words(ms)))

        self.assertEqual(sample(0)["status"], "waiting")
        data.seq = 65535
        data.publish(self.frame, True, False, (1 << 30) - 300)
        s = sample(1800)
        self.assertEqual((s["seq"], s["age_s"], s["temp_c"], s["rh_pct"], s["lux"]), (0, 2, -.1, 64.2, 234))
        self.assertEqual((s["in1_ua"], s["in2_mv"], s["in3_ua"], s["in4_mv"]), (4000, 3000, 0, 3210))
        self.assertEqual(s["in1_range_ua"], [4000, 20000])
        self.assertEqual(s["in4_range_mv"], [0, 3300])
        self.assertEqual((s["time_basis"], s["time_s"], s["fan_on"]), ("rtc2000", self.frame[1], True))
        self.assertEqual(sample(76000000)["age_s"], 65534)
        data.publish(None, False, True, 2180)
        self.assertEqual(sample(2200), {"station": 23, "seq": 0, "status": "sample_error", "log_error": True})
        self.assertEqual(data.words(2300)[3:11], [65535, 32768] + [65535] * 6)
        self.assertEqual(data.words(2300)[15:], [65535, 65535])
        data.publish(self.frame, False, False, 3000)
        self.assertEqual(sample(3200)["seq"], 1)
        self.assertFalse(sample(3200)["fan_on"])

    def test_two_nodes_do_not_collide(self):
        nodes = [self.start(env) for env in self.images[:2]]
        nodes[0].data.publish((False, 7, 21.5, 40, None, None, None), False, False, 0)
        nodes[1].data.publish(self.frame, True, False, 0)
        for station in (23, 7, 11, 0, 23):
            request = self.packet(station, 4, 0, 0, 0, 17)
            replies = []
            for env, port in zip(self.images, nodes):
                clock = env["time"]
                clock.sleep_us(port.t35)
                port.poll()
                for octet in request:
                    clock.sleep_us(port.char)
                    port.uart.incoming.append(octet)
                    port.poll()
                clock.sleep_us(port.t35 - 1)
                port.poll()
                self.assertFalse(port.uart.sent)
                clock.sleep_us(1)
                port.poll()
                if port.uart.sent:
                    self.assertEqual(port.uart.events[-3:], ["write", "flush", "done"])
                    self.assertEqual(port.enable.history[-2:], [1, 0])
                    replies.append(self.decode(station, port.uart.sent.pop()))
            self.assertEqual(len(replies), int(station in (7, 23)))
            if replies:
                self.assertEqual(replies[0]["temp_c"], 21.5 if station == 7 else -.1)

    def test_timeout_overflow_truncated_and_busy_bytes(self):
        port = self.start(self.env)
        clock = self.env["time"]

        def deliver(block, elapsed):
            clock.sleep_us(elapsed)
            port.uart.incoming.extend(block)
            port.poll()

        deliver(self.request23[:3], 0)
        deliver(self.request23[3:], port.char + port.t15 + 10)
        deliver(b"", port.t35)
        deliver(self.request23 * 2, 100)
        deliver(b"", port.t35)
        for _ in range(9):
            deliver(bytes(64), 100)
            self.assertLessEqual(len(port.buffer), 256)
        deliver(b"", port.t35)
        port.reset()
        deliver(self.request23, 0)
        deliver(b"", port.t35)
        self.assertEqual(port.uart.sent, [])
        deliver(self.request23, 2000)
        port.serve(10)
        self.assertEqual(len(port.uart.sent), 1)

    def test_de_always_goes_low(self):
        for operation, effect in (("flush", KeyboardInterrupt), ("write", OSError), ("txdone", None), ("write", None)):
            port = self.start(self.images[-1])
            self.assertEqual((port.uart.kw["parity"], port.uart.kw["stop"], port.uart.kw["baudrate"]), (None, 2, 19200))
            with patch.object(port.uart, operation, side_effect=effect, return_value=0):
                with self.assertRaises((OSError, KeyboardInterrupt)):
                    port.send(b"abcdef")
            self.assertEqual(port.enable.history[-2:], [1, 0])

    def test_computer_tool_rejects_corrupt_response(self):
        self.data.publish(self.frame, True, False, 0)
        out = self.read(23, self.request23, self.data.words(0))
        port = UART(1)
        port.reset_input_buffer = lambda: port.incoming.clear()

        def write(payload):
            self.assertEqual(payload, self.request23)
            port.incoming.extend(out)
            return len(payload)

        port.write = write
        self.assertEqual(self.host["query"](port, 23)["in4_mv"], 3210)
        for packet in (b"", out[:-1], out + out, out[:4] + b"!" + out[5:], self.packet(23, 132, 3),
                       self.packet(23, 4, 2, 0, 12), self.packet(23, 4, 34, *([0] * 34))):
            with self.assertRaises(ValueError):
                self.decode(23, packet)
        with self.assertRaises(ValueError):
            self.decode(7, out)
        with self.assertRaises(ValueError):
            self.request(0)

    def test_group_requires_the_assigned_station_before_init(self):
        files = self.files[3]
        raw = files["firmware/main.py"]
        self.assertIn("CONFIG[\"station\"] = STATION", raw)
        self.assertIn("from station import STATION", raw)
        testable = raw.replace("    run(CONFIG)\n", "    boot(CONFIG)\n")
        program = compile(testable, "main.py", "exec")
        booted = []

        def boot(cfg):
            booted.append(cfg["station"])

        for station in [None, True, 0, 21, 247, "11"]:
            module = SimpleNamespace(STATION=station) if station is not None else None
            with patch.dict(sys.modules, station=module), self.assertRaises(ValueError):
                exec(program, {"__name__": "__main__", "boot": boot})
        self.assertFalse(booted)
        for station in [11, 12, 13, 19]:
            name = "firmware/stations/%03d/station.py" % station
            module = SimpleNamespace()
            exec(compile(files[name], name, "exec"), vars(module))
            with patch.dict(sys.modules, station=module), contextlib.redirect_stdout(io.StringIO()):
                exec(program, {"__name__": "__main__", "boot": boot})
        self.assertEqual(booted, [11, 12, 13, 19])
        self.assertIn("args.stations or [11, 12, 13, 19]", files["firmware/poll.py"])

    def test_pc_hex_output_and_browser_agree_on_a_device_response(self):
        self.data.publish(self.frame, True, False, 0)
        reply = self.read(23, self.request23, self.data.words(0))
        port = UART(1)
        port.reset_input_buffer = lambda: port.incoming.clear()

        def write(payload):
            self.assertEqual(payload, self.request23)
            port.incoming.extend(reply)
            return len(payload)

        port.write = write
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            pc = self.host["query"](port, 23, trace=True)
        self.assertEqual(bytes.fromhex(output.getvalue()), reply)
        js = """
        import {parseReply,readCommand} from './web/rtu.js'
        const s={rs485:true,station:23,fan:true,clock:true,light:true,sensor:'DHT20',
          inputs:4,signals:['4-20mA',10,'0-20mA',3.3]}
        const read=Object.fromEntries(parseReply(s,process.argv[1]))
        console.log(JSON.stringify([readCommand(s),read]))
        """
        request, decoded = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", js, output.getvalue().strip()],
            cwd=Path(__file__).resolve().parents[1]))
        self.assertEqual(bytes.fromhex(request), self.request23)
        self.assertEqual(decoded["温度"], "%.1f ℃" % pc["temp_c"])
        self.assertEqual(decoded["J11 · 第 1 路"], "%.3f mA" % (pc["in1_ua"] / 1000))
        self.assertEqual(decoded["J12 · 第 2 路"], "%.3f V" % (pc["in2_mv"] / 1000))
        self.assertEqual(decoded["J13 · 第 3 路"], "0.000 mA")

    def test_browser_rejects_inconsistent_valid_crc_frames(self):
        self.data.publish(self.frame, True, False, 0)
        words = self.data.words(0)
        packets = []
        for index, value in [(3, 126), (3, 65535), (1, 3), (1, 121), (4, 1300), (5, 1001),
                             (7, 0), (8, 10501), (9, 21001), (10, 3466), (15, 65535)]:
            changed = list(words)
            changed[index] = value
            # Real device packet builder, including a correct CRC for each broken value.
            packets.append(self.read(23, self.request23, changed).hex())
        js = """
        import {parseReply} from './web/rtu.js'
        import assert from 'node:assert/strict'
        const s={rs485:true,station:23,fan:true,clock:true,light:true,sensor:'DHT20',
          intervalS:60,inputs:4,signals:['4-20mA',10,'0-20mA',3.3]}
        const [slow,...bad]=JSON.parse(process.argv[1])
        const result=Object.fromEntries(parseReply(s,slow))
        assert.equal(result['采样至回包'],'126 秒')
        assert.match(result['采样延迟'],/两个采样周期/)
        assert.equal(result['外接时钟读数'],'2039-02-13 23:31:30')
        const expected=[/时刻/,/状态位/,/状态位/,/温度/,/湿度/,/第 1 路/,/第 2 路/,/第 3 路/,/第 4 路/,/时刻/]
        bad.forEach((raw,i)=>assert.throws(()=>parseReply(s,raw),expected[i]))
        """
        subprocess.check_call(["node", "--input-type=module", "-e", js, json.dumps(packets)],
                              cwd=Path(__file__).resolve().parents[1])

    def test_real_main_loop_clears_registers_on_failed_sample(self):
        env = self.env
        seen, pins, frames = [], {}, [self.frame, None]
        clock = env["time"]

        def sample(cfg, bus, probe, adcs, fan, previous, uptime, wait):
            frame = frames.pop(0)
            if frame is None:
                raise ValueError("rejected")
            fan.value(1)
            return frame, True

        def pin(n, mode=None, value=None):
            pins[n] = Pin(n, mode, value)
            return pins[n]

        def serve(port, ms):
            flags = port.data.words(clock.ticks_ms())[1]
            if not seen or seen[-1] != flags:
                seen.append(flags)
            if seen[-1] & 2:
                raise KeyboardInterrupt
            clock.sleep_ms(ms)

        pin.OUT = Pin.OUT
        machine = SimpleNamespace(Pin=pin, UART=UART)
        env.update(measure=sample, i2c=lambda cfg: SimpleNamespace(scan=lambda: []), init_analog=lambda cfg: [])
        with patch.object(env["RtuPort"], "serve", serve), patch.dict(sys.modules, machine=machine):
            with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(KeyboardInterrupt):
                env["run"](env["CONFIG"])
        self.assertEqual(seen, [1 + 8 + 16 + 32, 2 + 8 + 16])
        self.assertEqual(pins[env["CONFIG"]["pins"]["FAN_EN"]].history[-1], 0)
        self.assertEqual(pins[2].history[-1], 0)


if __name__ == "__main__":
    unittest.main()
