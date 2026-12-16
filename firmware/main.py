"""WishPCB 示例载板，MicroPython 串口读数。导入模块不会访问硬件。"""

import json
import time

SDA_PIN = 4
SCL_PIN = 3
SHT30 = 0x44
BH1750 = 0x23


def crc8(data):
    """SHT3x 的 CRC-8，初值 0xff，多项式 0x31，无反射。"""
    value = 0xFF
    for byte in data:
        value ^= byte
        for _ in range(8):
            value = ((value << 1) ^ (0x31 if value & 0x80 else 0)) & 0xFF
    return value


def _measure(bus, address, command, duration, count, wait_ms):
    if bus.writeto(address, command) != len(command):
        raise OSError("命令未得到完整应答")
    wait_ms(duration)
    data = bus.readfrom(address, count)
    if len(data) != count:
        raise ValueError("预期 %d 字节，收到 %d 字节" % (count, len(data)))
    return data


def read_sht30(bus, wait_ms):
    # 单次高重复性测量，关闭时钟延展。两组原始值分别附带 CRC。
    data = _measure(bus, SHT30, b"\x24\x00", 20, 6, wait_ms)
    if crc8(data[:2]) != data[2]:
        raise ValueError("温度 CRC 错误")
    if crc8(data[3:5]) != data[5]:
        raise ValueError("湿度 CRC 错误")
    temperature = (data[0] << 8) | data[1]
    humidity = (data[3] << 8) | data[4]
    return -45 + 175 * temperature / 65535, 100 * humidity / 65535


def read_bh1750(bus, wait_ms):
    # 上电默认 MTreg=69，单次高分辨率测量，完成后自动休眠。
    data = _measure(bus, BH1750, b"\x20", 190, 2, wait_ms)
    raw = (data[0] << 8) | data[1]
    if raw == 0xFFFF:
        raise ValueError("读数已饱和，请检查光强与总线")
    return raw / 1.2


def sample(bus, wait_ms):
    """采样一次。设备故障互相隔离，每次重新探测，避免复用旧值。"""
    row = {"temperature_c": None, "humidity_pct": None, "light_lx": None, "errors": []}
    try:
        addresses = bus.scan()
    except OSError as exc:
        row["errors"].append("I2C 扫描失败，请核对接线与上拉。%s" % exc)
        return row
    row["addresses"] = ["0x%02X" % addr for addr in addresses]
    if SHT30 in addresses:
        try:
            temperature, humidity = read_sht30(bus, wait_ms)
            row["temperature_c"] = round(temperature, 2)
            row["humidity_pct"] = round(humidity, 2)
        except (OSError, ValueError) as exc:
            row["errors"].append("SHT30 0x44 %s" % exc)
    else:
        row["errors"].append("未发现 SHT30 0x44，请检查 J1 接线与地址")

    if BH1750 in addresses:
        try:
            row["light_lx"] = round(read_bh1750(bus, wait_ms), 1)
        except (OSError, ValueError) as exc:
            row["errors"].append("BH1750 0x23 %s" % exc)
    else:
        row["note"] = "未发现可选 BH1750 0x23，若已装配请检查 J2 接线与地址"
    return row


def main():
    from machine import I2C, Pin

    try:
        bus = I2C(0, sda=Pin(SDA_PIN), scl=Pin(SCL_PIN), freq=100000)
    except (ValueError, OSError) as exc:
        print(json.dumps({"errors": ["I2C 初始化失败 %s" % exc]}))
        return
    time.sleep_ms(20)
    while True:
        print(json.dumps(sample(bus, time.sleep_ms)))
        time.sleep_ms(2000)


if __name__ == "__main__":
    main()
