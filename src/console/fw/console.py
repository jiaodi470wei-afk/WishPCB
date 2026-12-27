"""愿板 · 串口面板和测试工装。无 --set 参数时只读，不改变输出。"""
import argparse
import csv
import datetime as dt
import sys
import time
from pathlib import Path

# GENERATED CONFIG


def headings():
    return (["ms", "state", "pickup", "scene", "error"]
            + ["RV%d" % (i + 1) for i in range(KNOBS)]
            + ["VI%d" % (i + 1) for i in range(INPUTS)]
            + ["set%d" % (i + 1) for i in range(TARGETS)]
            + (["logic"] if INDEPENDENT else []))


def decode(line):
    values = line.strip().split(",")
    limits = [4294967295, (1 << max(KEYS + CONTACTS, OUTPUTS)) - 1, (1 << KNOBS) - 1, SCENES, 127 if IDLE else 63]
    limits += [4095] * (KNOBS + INPUTS + TARGETS)
    if INDEPENDENT:
        limits.append((1 << LOGIC) - 1)
    if values[0] != "WB" or len(values) != 1 + len(limits):
        raise ValueError("状态行与本项目的通道数量不符")
    numbers = []
    for s, high in zip(values[1:], limits):
        if not s.isascii() or not s.isdigit() or len(s) > 10 or int(s) > high:
            raise ValueError("字段超出量程")
        numbers.append(int(s))
    return numbers


def command(text):
    items = text.strip().split()
    if len(items) != 3 or items[0] not in ("A", "D") or not all(
            s.isascii() and s.isdigit() and len(s) < 5 for s in items[1:]):
        raise ValueError("需输入 A 通道 原码 或 D 通道 状态")
    n, v = (int(x) for x in items[1:])
    analog = items[0] == "A"
    if not 1 <= n <= (TARGETS if analog else LOGIC if INDEPENDENT else max(OUTPUTS, KEYS)) or v > (4095 if analog else 1):
        raise ValueError("命令超出本版范围")
    if not analog and not INDEPENDENT and (WINDOW or n <= LOCK_KEYS):
        raise ValueError("由本地动作决定，禁止覆盖")
    if not analog and not INDEPENDENT and KEYS < n <= KEYS + CONTACTS:
        raise ValueError("触点为只读")
    return ("%s %d %d\n" % (items[0], n, v)).encode("ascii")


def preview():
    for i in range(12):
        row = [i * REPORT, (i // 3) % 2 if max(KEYS + CONTACTS, OUTPUTS) else 0, 0, 0, 0]
        row += [(i * 256 + n * 64) % 4096 for n in range(KNOBS + INPUTS + TARGETS)]
        if INDEPENDENT:
            row.append(1 << (i % LOGIC))
        yield "WB," + ",".join(map(str, row))


def frames(port, instructions, hold=False):
    try:
        import serial
        from serial.tools import list_ports
    except ImportError as exc:
        raise SystemExit("请先安装 pyserial 或用 --demo 查看离线数据。") from exc
    if not port:
        matches = [p.device for p in list_ports.comports()
                   if p.vid == 0x1A86 and (p.pid == 0x7523 or "CH340" in (p.description or "").upper())]
        if len(matches) != 1:
            raise SystemExit("没有找到唯一的 CH340 串口。请连接设备或用 --port 指定。")
        port = matches[0]
    with serial.Serial(port, 115200, timeout=max(1, REPORT / 500), write_timeout=1) as conn:
        started = time.monotonic()
        last_tx = None
        pending = list(instructions)
        while True:
            packet = conn.read_until(b"\n", size=192)
            if not packet or not packet.endswith(b"\n"):
                if time.monotonic() - started > 3 + REPORT / 500:
                    raise SystemExit("未等到本版完整状态，请核对端口、下载的固件和线缆。")
                continue
            text = packet.decode("ascii", errors="replace").strip()
            if text == "ERR":
                raise SystemExit("板端拒绝了设置。")
            try:
                row = decode(text)
            except ValueError:
                if time.monotonic() - started > 3 + REPORT / 500:
                    raise SystemExit("数据与本工程不匹配，已停止。")
                continue
            started = time.monotonic()
            yield text
            if last_tx is not None and (pending or hold) and row[4]:
                raise SystemExit("板端报告故障，停止后续写入和心跳。")
            if pending:
                if row[4] & 63:
                    raise SystemExit("检测到故障，取消写入。")
                conn.write(pending.pop(0))
                last_tx = time.monotonic()
            elif hold and last_tx is not None and time.monotonic() - last_tx >= IDLE / 3000:
                conn.write(b"K\n")
                last_tx = time.monotonic()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", help="例如 COM7")
    parser.add_argument("--demo", action="store_true", help="仅离线样本，不会访问串口")
    parser.add_argument("--csv", type=Path, help="新建日志文件，禁止覆盖")
    parser.add_argument("--set", action="append", default=[], metavar="CMD",
                        help='发一次设定，例如 --set "A 1 2048"。需明确指定端口')
    parser.add_argument("--hold", action="store_true", help="仅在明确设定且支持断联清零时维持心跳")
    opts = parser.parse_args()
    if opts.hold and (not IDLE or not opts.set):
        parser.error("维持心跳要求存在断联清零规则且显式使用 --set")
    if opts.set and (opts.demo or not opts.port):
        parser.error("写入需要明确的实体端口")
    try:
        cmds = [command(x) for x in opts.set]
    except ValueError as exc:
        parser.error(str(exc))
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    dest = opts.csv or (None if opts.demo else Path("wish-" + stamp + ".csv"))
    log = dest.open("x", encoding="utf-8-sig", newline="") if dest else None
    try:
        cols = ["time", *headings()]
        if log:
            writer = csv.writer(log)
            writer.writerow(cols)
            print("日志", dest, file=sys.stderr)
        print(("离线样本 " if opts.demo else "") + "  ".join(cols), flush=True)
        for text in preview() if opts.demo else frames(opts.port, cmds, opts.hold):
            values = decode(text)
            row = [dt.datetime.now().isoformat(timespec="milliseconds"), *values]
            if log:
                writer.writerow(row)
                log.flush()
            print(*row, flush=True)
    except KeyboardInterrupt:
        pass
    finally:
        if log:
            log.close()


if __name__ == "__main__":
    main()
