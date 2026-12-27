"""WishPCB motion console. Reads only unless a bounded bench run is requested."""
import argparse
import binascii
import struct
import sys
import time

# GENERATED CONFIG
STATES = ("等待", "零速准备", "确认沿", "已许可")
TRIPS = ("正常", "停止指令", "通信超时", "帧错误", "序号跳变", "常闭回路或动力未就绪",
         "驱动故障", "A 无反馈", "B 无反馈", "A 方向错误", "B 方向错误",
         "A 超速", "B 超速", "控制超时", "按键停机", "需要零速", "轴未静止")
RX = struct.Struct("<2sBBHhhI")
TX = struct.Struct("<2sBBHBBBBhhhhHHI")
IDLE, SET, STOP = 0x10, 0x11, 0x1F


def frame(data):
    return data + struct.pack("<H", binascii.crc_hqx(data, 0xffff))


def packet(seq, op=IDLE, a=0, b=0):
    if op not in (IDLE, SET, STOP) or (op != SET and (a or b)) or (AXES == 1 and b):
        raise ValueError("操作码、轴数或零速命令有误")
    if any(v and not MIN_RPM <= abs(v) <= MAX_RPM for v in (a, b)):
        raise ValueError(f"目标为零或 ±{MIN_RPM} 至 ±{MAX_RPM} rpm")
    return frame(RX.pack(b"\xa5\x5a", op, AXES, seq & 65535, a, b, CONFIG_ID))


def parse(data):
    if len(data) != 28 or frame(data[:-2]) != data:
        raise ValueError("回传长度或 CRC 错误")
    head, version, axes, seq, state, trip, flags, _, a, b, da, db, ca, cb, config = TX.unpack(data[:-2])
    if (head, version, axes, config) != (b"\x5a\xa5", 0x21, AXES, CONFIG_ID):
        raise ValueError("回传配置不属于当前工程，请核对板型和版本")
    if state >= len(STATES) or trip >= len(TRIPS) or flags & ~31:
        raise ValueError("未知状态码")
    return dict(seq=seq, state=state, trip=trip, flags=flags, rpm=(a/10, b/10)[:axes],
                duty=(da, db)[:axes], counts=(ca, cb)[:axes])


class Stream:
    def __init__(self):
        self.data = bytearray()

    def feed(self, chunk):
        self.data.extend(chunk)
        while len(self.data) >= 28:
            pos = self.data.find(b"\x5a\xa5")
            if pos < 0:
                del self.data[:-1]
                return
            del self.data[:pos]
            if len(self.data) < 28:
                return
            raw = bytes(self.data[:28])
            del self.data[:28]
            yield parse(raw)


def describe(s):
    bits = s["flags"]
    base = f"{STATES[s['state']]}  {TRIPS[s['trip']]}  SW2={int(bool(bits&2))} GO={int(bool(bits&4))}"
    return base + "".join(f"  {'AB'[i]} {rpm:+.1f} rpm / {s['duty'][i]:+d}‰ / {s['counts'][i]}"
                          for i, rpm in enumerate(s["rpm"]))


def demo():
    assert binascii.crc_hqx(b"123456789", 0xffff) == 0x29b1
    example = frame(TX.pack(b"\x5a\xa5", 0x21, AXES, 65535, 0, 0, 8, 0,
                            250, -125 if AXES == 2 else 0, 0, 0, 100, 0, CONFIG_ID))
    stream = Stream()
    assert not list(stream.feed(b"noise" + example[:10]))
    print("离线示例，没有连接串口")
    print(describe(next(stream.feed(example[10:]))))
    print("零速帧", packet(0).hex(" "))


def session(port, args):
    stream = Stream()
    seq = 0
    started = active = None
    now = last_rx = time.monotonic()
    gap = REPORT_MS/1000*2.5 + .25
    due = now
    try:
        while True:
            now = time.monotonic()
            if now-last_rx > gap:
                raise RuntimeError("未收到本工程的有效状态帧")
            if active is not None and now-active >= args.seconds:
                break
            if started is not None and active is None and now-started > 15:
                raise RuntimeError("等待按键确认超时")
            for s in stream.feed(port.read(256)):
                last_rx = time.monotonic()
                print(describe(s), flush=True)
                if not args.bench:
                    continue
                if not s["flags"] & 1:
                    raise RuntimeError("当前是只读固件，退出且不发送命令")
                if started is None:
                    if s["state"] or s["flags"] & 4:
                        raise RuntimeError("另一会话可能正在控制，拒绝接管")
                    started = last_rx
                    print("发送零速心跳。看到就绪后再按 SW2，检查空载、限流和常闭回路。")
                elif s["state"] == 0:
                    raise RuntimeError("许可撤销，结束本次联调")
                elif s["state"] == 3:
                    if not s["flags"] & 4:
                        raise RuntimeError("许可读回不一致")
                    if active is None:
                        active = last_rx
                        print("已许可，开始限时联调。再次按 SW2 或断开 J13 可停驱。")
                elif active is not None:
                    raise RuntimeError("不允许自动重启")
                elif s["state"] == 1 and s["flags"] & 16 and last_rx-started > .25:
                    print("就绪，按 SW2 确认。")
            now = time.monotonic()
            if active is not None and now-active >= args.seconds:
                break
            if started is not None and now >= due:
                msg = packet(seq) if active is None else packet(seq, SET, args.a, args.b)
                if port.write(msg) != len(msg):
                    raise RuntimeError("命令写入不完整")
                seq = (seq+1) & 65535
                due = now + .040
    finally:
        if started is not None:
            port.write(packet(seq, STOP))
            print("已写入停驱命令，请核对 GO 和机械状态。")


def cli():
    ap = argparse.ArgumentParser(description="默认只读。仅限已固定的空载低压台架。")
    action = ap.add_mutually_exclusive_group(required=True)
    action.add_argument("--demo", action="store_true", help="离线解析示例，不打开串口")
    action.add_argument("--port", help="USB 串口名，默认只读")
    ap.add_argument("--bench", action="store_true", help="允许下发指令，须配合运行版、零速心跳和手动确认")
    ap.add_argument("--a", type=int, default=0, help="A 轴整数转速，单位 rpm")
    ap.add_argument("--b", type=int, default=0, help="B 轴整数转速，单轴板必须为 0")
    ap.add_argument("--seconds", type=float, help="收到许可后持续时间，0.2 至 10 秒")
    args = ap.parse_args()
    if args.bench:
        if args.demo or args.seconds is None or not 0.2 <= args.seconds <= 10:
            ap.error("台架模式必须指定端口和 0.2 至 10 秒的持续时间")
        packet(0, SET, args.a, args.b)
    elif args.a or args.b or args.seconds is not None:
        ap.error("只读模式不能设置转速或持续时间")
    if args.demo:
        demo()
        return
    import serial
    with serial.Serial(args.port, 115200, timeout=.01, write_timeout=.08) as port:
        session(port, args)


if __name__ == "__main__":
    try:
        cli()
    except KeyboardInterrupt:
        print("已结束")
    except (OSError, ValueError, ImportError, RuntimeError) as error:
        sys.exit(str(error))
