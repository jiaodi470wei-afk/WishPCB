# 载板自检和传感器示例

## 随工程导出的自检程序

新版含主控的设计会生成 `workspace/<版本号>/firmware/main.py`。它由本目录的 `bringup.py` 与工程自己的 GPIO、I²C 地址表组成。无主控扩展板需要外部主机，不附加本地程序。生成程序优先按实际焊盘映射检查以下功能。

- 有 I²C 时以 100 kHz 扫描并列出缺失的地址。按 [SSD1306](https://cdn-shop.adafruit.com/datasheets/SSD1306.pdf) 的 128 × 64、0x3C 配置，使用 [framebuf](https://docs.micropython.org/en/latest/library/framebuf.html) 在外接屏上显示自检状态、缺失设备数量和已配置的板载温度、ADC、按键或指示灯状态。其他外接模块只做地址扫描，仍需各自的测量驱动。地址应答不能确认器件型号。
- [DS18B20+](https://www.analog.com/media/en/technical-documentation/data-sheets/ds18b20.pdf) 用三线独立供电。按装配图俯视，TO-92 平面朝图下方，从左至右为 GND、DQ、3V3。中脚向平面侧预弯 1.27 mm。R5 用 4.7 kΩ 把 DQ 上拉到 3V3，C2 就近旁路 100 nF。SuperMini 接 GPIO1，XIAO RP2040 接 GPIO4。检查 MicroPython 是否包含 [onewire 与 ds18x20](https://docs.micropython.org/en/latest/esp8266/tutorial/onewire.html)。程序要求总线上恰有一颗系列码为 0x28 的器件，发起转换后至少等待 800 ms 再读值。
- 高温指示支持「超过」与「达到」两种条件，熄灯回差为 1 ℃。依赖传感器、软件和供电正常，仅用于观察。温度阈值改版后需重新部署生成的 `firmware/main.py`，不提供安全报警、保护或温控功能。
- 按键使用内部上拉和两次采样消抖。只有按键和灯时，灯显示按键状态。只有灯时程序使其闪烁。
- 明暗板每轮取八次 ADC 均值，低于 6000 开灯，高于 11000 关灯，中间区域保留状态。两值是 16 位原始读数的示例门限，需要在实际外壳和环境中校准。有光敏电阻时红灯响应明暗，按键状态单独通过串口输出。

运行 `python -B -m unittest discover -s firmware -v` 可在电脑上测试自检和下方的专用示例。未连接设备、烧录或采集实物数据。

## 仓库内的 SHT30 与 BH1750 专用示例

本目录中独立的 `firmware/main.py` 面向运行 MicroPython 的 ESP32-C3 SuperMini。首版读取温湿度，增配光照时同一程序会探测 BH1750。当前仅在电脑上通过模拟总线测试，**尚未用实物验证，也未烧录任何设备**。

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
