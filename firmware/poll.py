"""WishPCB RS-485 只读联调工具。使用自动换向的 USB 转 RS-485 适配器。"""
import argparse
import json
import time

from modbus_rtu import rtu_crc

STATION, BAUD, FRAMING = 1, 19200, "8E1"
REGISTERS = 17


def request_for(station):
    if not 1 <= station <= 247:
        raise ValueError("站号范围为 1–247")
    body = bytes((station, 4, 0, 0, 0, REGISTERS))
    return body + rtu_crc(body)


def decode_reply(station, packet):
    if len(packet) < 5 or packet[0] != station or packet[-2:] != rtu_crc(packet[:-2]):
        raise ValueError("超时、站号不匹配或 CRC 错误")
    if packet[1] == 0x84 and len(packet) == 5:
        raise ValueError("从站异常码 %02X" % packet[2])
    if len(packet) != 5 + 2 * REGISTERS or packet[1:3] != bytes((4, 2 * REGISTERS)):
        raise ValueError("响应长度或功能码不符")
    words = [packet[i] * 256 + packet[i + 1] for i in range(3, len(packet) - 2, 2)]
    if words[0] != 0x0100:
        raise ValueError("寄存器表版本不兼容")
    flags = words[1]
    result = {"station": station, "seq": words[2], "log_error": bool(flags & 4)}
    if flags & 3 != 1:
        result["status"] = "sample_error" if flags & 2 else "waiting"
        return result
    result.update(status="valid", age_s=words[3], time_basis="rtc2000" if flags & 8 else "uptime",
                  time_s=(words[15] << 16) + words[16])
    if flags & 16:
        result["fan_on"] = bool(flags & 32)
    if words[4] != 0x8000:
        result["temp_c"] = (words[4] - (65536 if words[4] & 32768 else 0)) / 10
    if words[5] != 65535:
        result["rh_pct"] = words[5] / 10
    if words[6] != 65535:
        result["lux"] = words[6]
    for i, code in enumerate(words[11:15]):
        value = words[7 + i]
        if code == 0 and value == 65535:
            continue
        if value == 65535 or not (500 <= code <= 10000 or code in (32768, 36768)):
            raise ValueError("第 %d 路量程和读数不匹配" % (i + 1))
        key = "in%d" % (i + 1)
        if code & 32768:
            result[key + "_ua"] = value
            result[key + "_range_ua"] = [code & 32767, 20000]
        else:
            result[key + "_mv"] = value
            result[key + "_range_mv"] = [0, code]
    return result


def query(port, station, trace=False):
    packet = request_for(station)
    port.reset_input_buffer()
    time.sleep(.01)
    if port.write(packet) != len(packet):
        raise OSError("请求未完整发送")
    port.flush()
    head = port.read(3)
    if len(head) != 3 or head[0] != station or head[1] not in (4, 0x84):
        raise ValueError("未收到有效响应头，请检查接线、站号及串口设置")
    size = 2 if head[1] == 0x84 else REGISTERS * 2 + 2
    reply = head + port.read(size)
    if trace:
        print(" ".join("%02X" % b for b in reply))
    return decode_reply(station, reply)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("port", help="已确认的本地串口，例如 COM6")
    p.add_argument("stations", type=int, nargs="*", help="同一总线上的站号，用空格隔开")
    p.add_argument("--count", type=int, default=1, help="轮询轮数，默认 1")
    p.add_argument("--hex", action="store_true", help="另打印接收帧，供工作台离线解码")
    args = p.parse_args()
    stations = args.stations or [STATION]
    if args.count < 1 or len(set(stations)) != len(stations) or any(n < 1 or n > 247 for n in stations):
        p.error("站号应互不相同且在 1–247 内，轮数至少为 1")
    import serial
    failed = False
    even = FRAMING == "8E1"
    with serial.Serial(args.port, BAUD, bytesize=8, parity="E" if even else "N",
                       stopbits=1 if even else 2, timeout=.35, write_timeout=.35) as port:
        for lap in range(args.count):
            if lap:
                time.sleep(1)
            for station in stations:
                for attempt in range(3):
                    try:
                        sample = query(port, station, args.hex)
                        print(json.dumps(sample, ensure_ascii=False))
                        failed |= sample["status"] != "valid" or sample["log_error"]
                        break
                    except (ValueError, OSError) as err:
                        if attempt == 2:
                            failed = True
                            print(json.dumps({"station": station, "error": str(err)}, ensure_ascii=False))
                        else:
                            time.sleep(.55)
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
