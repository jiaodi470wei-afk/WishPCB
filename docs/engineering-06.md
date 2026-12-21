# 愿板 0.6 · 从采集目标到可编辑载板

2026-12-21 · [回到首页](../README.md) · [原理图](sheet-06.svg) · [PCB](board-06.svg) · [宿主回答和逐版检查](instrument-06.json) · [复现方法](#复现方法)

在工作台选「新建设计」，自己写要测什么、多久存一次、保留多久、要不要无线或风扇。需要沿用板框和铜线时，在当前版本追加条件。「本地试排」可查看候选方案、器件和走线，不改动工作区。试排通过后点「按此方案生成」。正式生成会尝试调用嘉立创专业版建立实际覆铜。原生复验需要单独执行或勾选自动复验。

> 给温室记录温湿度和光照，采集两路 0 到 5 V 直流电压，带 Wi-Fi、OLED 和实时时钟，每分钟记录一次，保留两天。35 ℃ 开启 5 V 两线风扇，30 ℃ 关闭，含启动电流不超过 80 mA。

![温室记录仪及温控风扇原理图](sheet-06.svg)

## 这句话怎样决定用料

1. Wi-Fi 排除 RP2040。温湿度要求排除只测温度的 DS18B20+。按键、加热、自动浇水、锂电供电、云平台和高压负载不属于这条生成路径。
2. 要求每分钟一条、留存两天，至少需要 2,880 条记录。每条占 16 字节，共 46,080 字节。选用容量 65,536 字节的 24LC512，写满时循环覆盖。
3. 双路电压对应两组信号端子、分压器和 100 nF 滤波电容。XIAO ESP32C3 的两路 ADC1 分别使用 GPIO3、GPIO4。输入上限为 5 V，分压上臂 12 kΩ、下臂 8.2 kΩ，标称满量程到 ADC 约 2.030 V。
4. 风扇由独立 5 V 供电，开关器件用 TBD62003APG。风扇的供电和受控负极分别为 `FAN_5V`、`FAN_NEG`。`FAN_EN` 来自主控。
5. 规划器将主控 USB-C 放在上边缘，模拟输入放在左侧，传感器远离驱动区，右侧留给线束和外供接口。逐组试排、寻路，检查可达性、净空、丝印和电气约束。改版先占用父版已放置的器件及铜线。空间、容量、锁定条件或预算冲突时保留父版并说明原因。

![温室综合板双层布线和实铺地](board-06.svg)

这版板框 90 × 80 mm，四个 Ø2.7 mm 安装孔，25 个板上位号、90 个焊盘，其中 13 个明确悬空。11 个电气网络包括 `GND`、`3V3`、`SDA`、`SCL`、`IN1`、`IN2`、`ADC1`、`ADC2`、`FAN_EN`、`FAN_5V` 和 `FAN_NEG`。板图有 66 条走线。原生光绘回读得到一个连通的底层地铜区、30 个地焊盘和 114 条热焊连接。

估算单套 ¥80.09，含主控、母座、板上元件及选中模块和短线束。未计 PCB、装配、风扇、电源、运费。示例价仅用于方案筛选。单板默认预算 ¥120、数量 1 套。可输入 20–120 mm 宽、20–100 mm 高的矩形板框，实际下限由器件与布线决定。试排会报告无法满足的要求。

## 引脚、器件和供电

主控为带排针的 [XIAO 系列模块](https://files.seeedstudio.com/wiki/XIAO/Seeed-Studio-XIAO-Series-SOM-Datasheet.pdf)。U1 用两排 1×7 母座，脚距 2.54 mm，排距 15.24 mm，USB-C 朝板图上方。模块从 USB-C 取电，5 V 引脚悬空。外设逻辑与上拉均为 3.3 V。核实实际采购版本的针脚和高度。[ESP32C3 模块](https://wiki.seeedstudio.com/XIAO_ESP32C3_Getting_Started/)应连接配套外置天线，固定在远离铜区和金属外壳的位置并检查射频性能。

| 连接 | XIAO RP2040 · 102010428 | XIAO ESP32C3 · 113991054 |
| --- | --- | --- |
| D1、D2 · ADC1、ADC2 网络 | GPIO27、28 | GPIO3、4，两路均为芯片 ADC1 |
| D3 · DS18B20 数据线 | GPIO29 | GPIO5 |
| D4、D5 · SDA、SCL | GPIO6、7 | GPIO6、7 |
| D10 · FAN_EN | GPIO3 | GPIO10 |

按需配置下列器件。真实采购前先对照工程内的 `procurement.csv`、`wiring.csv`、`fit-check.pdf` 和各批次数据手册核对型号、孔径、插拔空间和一脚方向。按实际大小打印，用直尺先核准 50 mm 标尺。主控、外插模块和板上器件的数量分开核算，载板原生 BOM 只覆盖板上位号。

| 位号 | 用途与装配要求 |
| --- | --- |
| U2 | 测温可用三线 [DS18B20+](https://www.analog.com/media/en/technical-documentation/data-sheets/ds18b20.pdf)，DQ 上拉 4.7 kΩ。温湿度采用 [DHT20](https://www.aosong.com/userfiles/files/media/Data%20Sheet%20DHT20%20%20A1.pdf)，0x38，网格面朝板图下方，左至右 VDD、SDA、GND、SCL。 |
| U3 | [24LC64](https://ww1.microchip.com/downloads/en/DeviceDoc/24AA64-24FC64-24LC64-64-Kbit-I2C-Serial-EEPROM-20001189U.pdf)、[24LC256](https://ww1.microchip.com/downloads/en/DeviceDoc/24AA256-24LC256-24FC256-Data-Sheet-20001203V.pdf)、[24LC512](https://ww1.microchip.com/downloads/en/DeviceDoc/24AA512-24LC512-24FC512-512K-Bit-I2C-Serial-EEPROM-20001754Q.pdf) 的 -I/P 直插版本，地址 0x50。A0–A2 与 WP 接地，页长分别 32、64、128 字节，对应 512、2,048、4,096 条。 |
| J1 | 外接 [SSD1306](https://cdn-shop.adafruit.com/datasheets/SSD1306.pdf) 128×64 I²C 屏，内置电荷泵，0x3C。 |
| J2 | 外接 [DS3231](https://www.analog.com/media/en/technical-documentation/data-sheets/ds3231.pdf) 时钟，0x68，选无充电电路的 3.3 V 模块，使用前校时。 |
| J3 | 外接 [BH1750](https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/6165/bh1750fvi-e.pdf) 照度模块，ADDR 拉低，0x23。 |
| J11、J12 | 第 1 脚为低阻直流输入，第 2 脚为公共地。只装所选通道。 |
| J4、J5 | J4 的 1 脚接外供正极，2 脚接地。J5 的 1 脚接风扇正极，2 脚接受控负极。切勿再把 J5 的负极直接接地。 |

J1–J3 均按 1–4 脚 GND、3V3、SDA、SCL 逐线对应。外接模块排针顺序可能不同。先核查模块是否带上拉，移除重复上拉或 5 V 上拉，按[上拉计算](https://www.ti.com/lit/an/slva689/slva689.pdf)复查总线电容及上升时间。板载 R1、R2 为 4.7 kΩ，默认 100 kHz。注意带额外 EEPROM 的时钟模块可能占用其他地址。核对外设总电流、USB 供电和 3.3 V 稳压余量。

### 模拟采集

只支持一至两路同量程、非负、低阻、共地直流信号，上限可取 0.5–5 V。两路顺序采集。电阻筛选在标称输入上浮 5%、上臂偏低 1%、下臂偏高 1% 的条件下计算 ADC 最大电压，并限制分压器总阻和戴维南等效电阻。上述 5 V 范例算得 2.157 V。设计窗口上限取 RP2040 的 3.0 V、ESP32C3 的 2.25 V，参见 [C3 ADC 与衰减](https://docs.espressif.com/projects/esp-idf/en/v4.4.8/esp32c3/api-reference/peripherals/adc.html)及 [MicroPython ADC](https://docs.micropython.org/en/latest/esp32/quickref.html)。计算余量不能当成额外允许输入。

输入没有隔离、过压或反接保护。先开主控再接输入，先断输入再关主控。C3 需要支持 `read_uv()` 的固件。以已知直流源和电表逐路做两点标定，修正 `GAIN` 和 `OFFSET_MV`，再检验零点附近、满量程、通道切换和风扇启停时的误差。未验证精度。

### 温控输出

只接一只含启动电流在内不超过 80 mA 的两线 5 V 小风扇。该数值是原型约束。J4 用另一路限流稳压电源，与 USB 端共地。禁止从主控针脚为风扇供电。[TBD62003APG](https://toshiba.semicon-storage.com/info/TBD62003APG_datasheet_en_20150724.pdf?did=29886&prodName=TBD62003APG) 的 1 脚输入带 10 kΩ 下拉，8 脚地，9 脚 COM 接风扇正极，16 脚 O1 接负极。其余输入接地，未用输出悬空。[C5](https://na.industrial.panasonic.com/products/capacitors/aluminum-electrolytic-capacitors/series/83482/model/84770) 为 47 µF、16 V、直径 5 mm、脚距 2 mm，板图上正下负。

默认 35 ℃ 开、30 ℃ 停，至少相差 1 ℃。温控约每 2–4 秒检查一次，独立于历史记录周期。控制异常和程序退出时关闭输出。先用限流电源和小负载验证，测量 3.3 V 逻辑下的导通压降、风扇端电压、启动电流、温升和断电行为。不要直接套用数据手册 5 V 输入条件下的导通电阻。仅限实验性开关控制，不适用于安全保护、关键散热或无人值守。

## 实际改版与复验

| 需求链 | 复验结果 |
| --- | --- |
| 温湿度记录仪 → 留存两天 → 增加时钟与照度 | 60 × 55 mm，先只换 U3，再增 J2、J3，原有 9 个位置、26 条走线一直保留。首版锁住 U3 后再要求两天，拒绝生成，父版未变。 |
| 风扇 35/30 ℃ → 38/32 ℃ | 70 × 60 mm，保留 14 个位号和 35 条走线，更新程序阈值。 |
| 一路 0–5 V → 加第二路 | 70 × 40 mm，增 J12、R21、R22、C12，走线由 9 条增至 16 条。 |
| 双路 0–5 V → 0–3.3 V | 80 × 40 mm，RP2040 的两组上、下臂由 12/15 kΩ 改为 5.6/33 kΩ，保留 14 个位置和 30 条走线。 |
| 冷藏温度记录、无线照度计、温室综合板 | 分别采用 60 × 60、50 × 45、90 × 80 mm，按用途选择传感器、主控、存储和接口。 |

嘉立创 EDA 专业版 4.1.126.e878aa07 逐版运行。12 份原生工程的 ERC、DRC 计数均为 0，共 549 个焊盘、74 个按版本计的网络。核对原理图与 PCB 端点、原生几何、锁定、地铜、Gerber、钻孔、丝印及测试网表。`native/` 里有原生光绘、坐标、载板 BOM、测试网表、原理图 PDF 和图片。解压后从 `WishPCB/WishPCB.eprj3` 打开可编辑的 P1、PCB1。此处的检查未包含实板测试、射频认证和板厂 DFM。

## 固件与首次上电

按工程内 `firmware/README.md` 安装对应 MicroPython。断开输入和负载，检查短路、方向和电源，先测主控，再逐项接入外设。将 `firmware/main.py` 写入设备，串口观察 CSV。装有时钟时用 `set_clock(...)` 设定本地时间，无时钟时记录开机时间。首次使用全 FF 的匹配 EEPROM。按 Ctrl+C 后调用 `dump()` 导出历史。写入按 16 字节对齐，等待写周期后回读，遇到 CRC、地址或格式异常停写。突然断电可能损坏当前帧。更换芯片前先导出旧记录。

实时输出未指定间隔时默认 3 秒。新增记录默认 60 秒一条、保留 24 小时，用户明确指定的间隔会保留。可选间隔为 3–86,400 的整数秒。留存按向上取整的条数核算。存储容量不保证电源、时钟和采集链能连续工作。ESP32C3 默认离线。显式需要无线时，可按工程说明在设备上单独配置私网 UDP 接收端。明文数据仅用于可信测试网络，可能丢包。请勿上传本地配置或发送敏感信息。

## 复现方法

在仓库根目录运行，环境要求见[首页](../README.md)。

```sh
node --test test/instrument*.test.mjs
python -B -m unittest discover -s firmware -v
node scripts/instrument-matrix.mjs
```

第一项包括[公开记录回放](../test/instrument-replay.test.mjs)。逐条验证宿主回答，另用本地解析重新规划，对照板图与 BOM 的组合摘要、固件摘要、冲突与父版完整性。回放不会请求模型或启动 EDA。Python 测试模拟外围器件。组合脚本对 464 种有效配置分别生成原理图和 PCB，回读 7,024 个位号、25,680 个引脚、3,552 个按板计的网络。这些是离线数据。

要重做真实原生复验，请先连接嘉立创专业版的本地工程模式并启用 CLI，在空闲客户端运行以下命令。

```sh
node scripts/board-lab.mjs --instrument
```

命令使用本地解析，在 `artifacts/board-lab-<时间戳>/` 内生成独立版本、原生导出、严格检查包及 `index.json`。重新获取模型回答按 [Agent 说明](agent.md)操作。`--stdin --host-model=<实际名称>` 要求标准输入提供每条需求的新回答。[当次记录](instrument-06.json)保留了公开需求、宿主声明、结构化回答和摘要。仅回放已有文件时请标注为回放。
