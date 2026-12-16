# 监测载板的串口验证程序

`main.py` 面向运行 MicroPython 的 ESP32-C3 SuperMini。首版读取温湿度，增配光照时同一程序会探测 BH1750。当前仅在电脑上通过模拟总线测试，**尚未用实物验证，也未烧录任何设备**。

## 电脑离线测试

在仓库根目录用 Python 3 运行以下命令。只用标准库，不访问串口。

```sh
python -B firmware/test_sensor.py -v
```

测试覆盖读写顺序、等待时间、温湿度 CRC、设备缺失、超时恢复、部分应答、短帧和光照饱和。模拟数据只用于检查解析逻辑。

## 接口和读数

J1 和 J2 的 1 至 4 脚依次为 GND、3V3、SDA 和 SCL。SDA 接 GPIO4，SCL 接 GPIO3，I²C 速率设为 100 kHz。装配前对照 `assembly.svg` 和模块丝印核对顺序，不同模块可能要使用转接线。确认 SDA 和 SCL 都有上拉至 3.3 V 的电阻，并核对两模块并联后的上拉值。参考 [MicroPython I²C 文档](https://docs.micropython.org/en/latest/library/machine.I2C.html)。

| 接口 | 7 位地址 | 采样方式 |
| --- | --- | --- |
| J1 · SHT30 | `0x44` | 发送 `0x2400`，等待 20 ms，校验温度和湿度各自的 CRC。见 [Sensirion SHT3x-DIS 手册](https://admin.sensirion.com/media/documents/213E6A3B/63A5A569/Datasheet_SHT3x_DIS.pdf)第 4.3、4.12、4.13 节 |
| J2 · BH1750，可选 | `0x23` | 发送 `0x20`，等待 190 ms。按默认 MTreg 69 将读数除以 1.2 得到照度。见 [ROHM BH1750FVI 手册](https://atta.szlcsc.com/upload/public/pdf/source/20160723/1469258984787.pdf)第 5、7、11 页 |

每轮输出一行 JSON，再等待 2 秒。温度 `temperature_c` 以 ℃ 计，相对湿度 `humidity_pct` 以 %RH 计，照度 `light_lx` 以 lx 计。读数不可用时为 `null`，成因见 `errors` 或 `note`。首版缺少 J2 属于预期情况。若装了 J2，核对扫描结果 `addresses` 是否同时出现 `0x44` 和 `0x23`。地址有应答仅表示该地址上存在设备。

## 实物到手后

在已装好 MicroPython 的测试板上，可以选择 [mpremote 的 run 命令](https://docs.micropython.org/en/latest/reference/mpremote.html)从内存运行脚本，保留板上的原文件。该命令会打断正在运行的程序，先确认端口属于测试板。将示例的 `COM5` 换成实际端口。

```sh
mpremote connect list
mpremote connect COM5 run firmware/main.py
```

记录首版温湿度读数和错误信息。断电后接入 J2，再运行同一脚本，遮挡和移开遮挡物时观察照度变化，并确认温湿度仍可读取。按 Ctrl+C 停止。需要评价测量精度时，请与校准过的参考仪表比较。
