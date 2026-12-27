# 0.13 · 只说功能，比较六款裸片和可选外围

本阶段把选芯片、挑外围、分引脚、摆件、布线、铺铜、生成调试程序和原生复验连起来。开发和复现使用本地规划器。公开算例无需账号或模型密钥。用户也可以在宿主中通过[愿板 Skill](agent.md)提交结构化需求。

## 先试一句自己的话

在 Windows 双击 `WishPCB-Auto.cmd`，或在 `WishPCB.cmd` 工作台打开「按功能选型」，写入用途和硬约束。也可以直接进入运行端口的 `/auto.html#new`。点击「选型并试排」，核对结果和预期。每次修改文字后重新试排，预览不写入工作区。下面是三种不同的起点。

| 说法 | 规划结果 | 需要复核 |
| --- | --- | --- |
| 室温超过三十度红灯亮，低于二十八度熄灭，不要声音。 | CH32V003、板载 TMP75、红色状态灯，省去蜂鸣器 | 测的是传感器附近的空气，避免热源与气流偏差 |
| 八路电压零到五伏，测出来发给电脑。 | ATmega168PA-AU，原生 5 V、8 路 10 位 ADC | 只接低阻共地源，信号不超出电源轨，外接匹配电平的串口适配器 |
| 给我做个四路采集板，分辨率十二位，数据发给电脑，尽量便宜。 | STM32F030C8T6，4 路 12 位 ADC、3.3 V 逻辑 | 12 位指转换器标称分辨率，实际准确度取决于参考电压、源阻抗和标定 |

首页的三幅预览分别展示[温室记录](board-13.svg)、[八路 5 V 采集](eight-13.svg)和[混合采集与 PWM](hybrid-13.svg)的双层 PCB。点「改写这句话」可以修改原文。

点击「生成可编辑工程」后会进入工作台。查看「选型」「检查」和「变更」，连接本机嘉立创 EDA 专业版后点「运行原生检查」。下载 ZIP 并完整解压，使用专业版本地工程模式打开 `WishPCB/WishPCB.eprj3`，在工程树内切换原理图与 PCB。原始图纸在 `WishPCB/sch` 和 `WishPCB/pcb` 下。复验通过的包另含 `native/schematic.pdf`、`native/pcb.png`、`native/gerber.zip` 等。

## 从同一温室板分两条改版路径

> 温室板载温湿度和光照，湿度超过 85% 声光报警，低于 70% 停止，每 5 分钟记录一次，保存 7 天，串口输出。

![温室原理图](sheet-13.svg)

![温室双层 PCB](board-13.svg)

这是工程文件回读的两张图。板上共 29 个器件，66 × 56 mm，四角 R2，四个 Ø2.7 mm 非金属化安装孔。5 V 供电，AP2112K 输出 3.3 V，U1 为 CH32V003F4P6。U6 用 DHT20 同时测温湿度，U5 测量照度，U4 保存环境记录。5 V 有源电磁蜂鸣器由 AO3400A 开关控制，栅极下拉，线圈并联续流二极管。估算单板物料 ¥28.09，价格仅用于候选排序，不含板厂费用、组装、运输或实时库存。

- 7 天共 2,016 条，每条 16 B，需 32,256 B。选 32 KB 的 AT24C256C，可装 2,048 条。计时基于上电秒数，断电不走时。一个月按 31 天留空间。
- 在首版写“锁定 U1、J2 和全部走线，记录保存时长改为 14 天。”保留全部 82 条铜线，U4 换为同封装 AT24C512C，4,032 条共 64,512 B。再写“湿度超过 80% 报警，回落到 65% 停止，锁定全部走线。”调整比较条件，铜线仍全部保留。
- 回到首版，写“增加两路 12 位 ADC 输入，保留原来的监测和记录。”原片标称 10 位，改选 STM32F030C8T6。保留板框、孔位和 33 条父版铜线，重新分配引脚及下载接口。J2 从 SWIO 换成 SWD，必须重新核对下载器。若在首版同时锁定 U1，再要求 12 位片内采集，规划器会拒绝冲突。

严格比较会保留边界。例如首版以 0.1%RH 为单位，未报警时 85.0% 不触发，85.1% 触发。已报警时 70.0% 继续保持，69.9% 才解除。没有规定恢复点时按测量项留出回差。这里只支持一个触发量，界面提供滑块演示比较逻辑。

## 自主选型怎么实现

`src/auto/intent.mjs` 和 `language.mjs` 把中文数量、量程、时间、单位、报警方向、严格比较和否定词整理为约束。`requirements` 只保留用户明确提出的字段。改版时继承父版的硬约束，按照新条件重新选择，避免把上一次的默认型号误作锁定。若涉及其他功能，原有模块载板、仪表、现场量程、独立模拟电路等设计器仍可工作。

| 候选 | 当前库中使用的封装和资源 | 何时有优势 |
| --- | --- | --- |
| CH32V003F4P6 | TSSOP-20，16 KB Flash、2 KB RAM，10 位 ADC，24 或 48 MHz | 低成本环境测量、逻辑控制、共用 I²C 外设 |
| ATmega168PA-AU | TQFP-32，16 KB Flash、1 KB RAM、512 B 片内 EEPROM，8 MHz | 5 V 逻辑、多路模拟量、小参数区 |
| ATmega328P-AU | TQFP-32，32 KB Flash、2 KB RAM、1 KB 片内 EEPROM，8 MHz | 参数超过 512 B，或要求更大程序空间 |
| STM32F030C8T6 | LQFP48，64 KB Flash、8 KB RAM，12 位 ADC | 较低成本的 12 位采集 |
| STM32F103C8T6 | LQFP48，64 KB Flash、20 KB RAM，12 位 ADC | 三路串口、较高主频或 RAM 下限 |
| STM32F103CBT6 | LQFP48，128 KB Flash、20 KB RAM，12 位 ADC | 要求更大的片内 Flash |

这些是设计器采用的工作点。选型不能只看芯片价格。资源筛选还检查逻辑电平、时钟、供电、调试口、芯片存储器、复用引脚、器件摆放和全板 BOM。默认输入 5 V，信号 3.3 V，单板物料估价上限 ¥60。紧凑模式优先比较可用面积，常规模式比较整板估价，增量改版优先沿用可胜任的主控。选型表区分已实际布通的方案、只通过资源与摆放筛选的备选、受约束排除的方案。

引脚分配先固定电源、调试与总线，再为模拟、定时器和 GPIO 找到互不占用的实际管脚。密集板尝试不同的引出顺序、合法的串口或 SPI 映射，以及在未指定尺寸时扩展板框。J1 和四个孔是机械基准。改版时保留明确锁定的器件、铜线和孔位。走线后检查焊盘到网络的真实连通性、间距和地铜，候选无法布通会继续尝试允许的组合。连通和地铜检查只能筛查几何问题，信号完整性与地回流仍需工程复核。

### 外围也参与决策

- 温湿度按封装、传感器限高、典型精度、读数周期和估价筛选 DHT20、SHT40、SHT45。薄型每秒输出优先采用 SHT40，更高典型精度可更换 SHT45。传感器限高只约束该元件。装配需通风，避免污染感湿孔或贴近热源。
- 单独测温用 TMP75，测光用 VEML7700。环境数据共用一条带校验的记录。采样和保存可采用不同周期，保存间隔必须是读取间隔的整数倍。存储器按容量选择 AT24C64D、AT24C256C 或 AT24C512C。参数存储优先考虑 AVR 片内 EEPROM，外部参数和日志不能占用同一片存储器。
- 串口调占空比、12 位、指定公共频率或通道数超出片内能力时，可从片内定时器切换到 PCA9685。最多 16 路，共用频率，各路占空比独立。200 Hz 目标在当前预分频配置下约为 196.89 Hz，振荡器公差还需实测。外部 OE 上拉用于上电禁用。输出信号不提供电机、灯带或舵机所需的电源与功率驱动。
- 单项上限为 10 路 ADC、3 路串口、12 个 GPIO、16 路 PWM。组合能否成立要看复用与封装。5 V 逻辑只用 AVR，板载环境总线按 3.3 V 设计。5 V 输入与 5 V 逻辑是不同要求。未适配的探头、手机推送、隔离、现场保护、多项报警与超容量要求应先调整需求或补充电路规则。

## 调试包

`BOM.csv`、`procurement.csv`、`mcu-pins.csv`、`pinout.csv`、`clock.json`、`fit-check.pdf` 与 `firmware/` 来自同一设计。`firmware/board.h` 使用实际排针和芯片管脚。先复核实物料号、焊接方向、下载器、接线、短路、反供风险与外部电平，断开外接负载再限流上电。J1 没有反接保护。CH32 使用 SWIO，AVR 使用 2×3 ISP，STM32 使用 SWD，禁止同时从下载器和 J1 供电。

1. 先读 `firmware/BUILD.md`，按选中的处理器和工具链编译。固件提供板级自检、读数、阈值与已适配的控制逻辑。额外 GPIO 或外接 SPI 从机需要对应应用程序。
2. 串口为 9600 8N1。日志默认只读。确认专用空片或已备份，再用 `-DENABLE_LOG=1` 编译，写满会覆盖最旧记录。串口发大写 L 读取最新一槽，R 从下一写入槽开始，N 读下一槽。也可运行 `python readlog.py eeprom.bin` 解析镜像。日志不含日历时间。
3. 参数区默认禁止写入。显式启用 `-DENABLE_PARAM_WRITE=1` 后才能调用写入接口。用于验证页边界、范围与回读。通电、写入中断与寿命仍需样机验证。
4. 片内 PWM 默认不输出，空载测试可用 `-DTEST_PWM=1`。外部 PCA9685 的串口帧用 `python pwmctl.py 1 2048` 生成。收到 ACK 表示寄存器回读一致，实际波形请用示波器核对。串口中断会保持已设输出。

## 复现和验收

本轮验收使用 Node.js 24，本地重新生成所有设计。测试清单放在 [web/examples.js](../web/examples.js)，原始结果和文件摘要见 [auto-13.json](auto-13.json)。

| 命令 | 覆盖范围 |
| --- | --- |
| `npm run auto` | 从 28 条原文重建原理图、PCB、固件定义与改版数据，核对焊盘、锁线和本地制造检查 |
| `npm run auto:matrix` | 6 类目标与 12 种接口组合，共 72 个不点名主控的输入，逐例检查功能、布线、图纸回读和固件引脚 |
| `npm run auto:host` | 使用 C 编译器与 Python 3 运行测量换算、回差、日志回卷及重启、写入中断、参数跨页及 PWM 协议测试 |
| `npm run auto:firmware` | 交叉编译公开示例的默认和测试配置，检查目标架构、入口、Flash 与静态 RAM。也可追加实际版本号，只编译已保存并校验过的版本 |
| `npm run auto:images -- <版本号>` | 只为已经通过原生复验的自动选型版本编译默认自检映像。核对工程快照、引脚、编译目标和映像摘要，单独输出到 artifacts 目录 |
| `npm test` | 含全项目回归、功能组合、拒绝案例及对照留档的重建测试 |
| `node scripts/export.mjs <版本号> --native` | 连接嘉立创专业版，在副本上检查 ERC、DRC、原理图与 PCB 一致性，核对光绘、钻孔、IPC、底层地铜和闭合圆角板框 |
| `npm run auto:gallery -- <版本号> [更多版本号]` | 将通过原生复验的公开实例及改版父链打包为离线目录与 ZIP。在版本号前加 `--images` 可附自检包。解压后打开 `index.html`，只读取相对路径。不会扫描工作区收集其他设计 |

交叉编译器需另装。用 `WISH_WCH_BIN`、`WISH_AVR_BIN`、`WISH_ARM_BIN` 指向包含相应 GCC 与 binutils 的目录，或直接放入 PATH。本轮使用 RISC-V WCH GCC 15.2.0、AVR GCC 7.3.0 和 Arm GNU 14.3.1。`WISH_HOST_CC` 指向本机 C 编译器，在 Windows 上也支持 Zig 的 `zig cc`。可用 `WISH_PYTHON` 指定 Python。运行试排和打开工程不依赖上述编译器。

本轮 28 个实例逐份在嘉立创专业版 4.1.126 复验，ERC、DRC 均为 0，底层 GND 为一个连续区域。编译两种配置共 56 次。另有 72 组本地组合检查，六种主控各入选 12 次。公开数据包含本地重建摘要、对应原生复验结果、Gerber 摘要和两种固件的代码大小。重跑本地测试不等同于再次驱动嘉立创。更换布线、封装或元件后需对新版本重新复验。

这些记录覆盖文件、几何、数字逻辑和编译结果。没有实物通电、环境标定、波形、EMC 或连续运行结果，也没有代下单或烧写芯片。静态 RAM 统计不含运行时栈。请先用首件验证。

### 已编译的上电自检包

生成自检包需要可用的交叉编译器。启动时配置相应的 `WISH_*_BIN` 后，已通过原生复验的版本可在工作台「概览」中点「编译并下载自检包」。`WishPCB-Auto.cmd` 也识别当前项目内 `.scratch/auto/tools` 下已有的三套本地工具。仓库不分发这些工具。每个包仅对应一个工程编号和一种主控，包括 `manifest.json`、自检说明、排针表、芯片引脚表、构建步骤以及默认程序映像。AVR 输出 HEX 并逐条验证校验和、地址和程序内容。STM32 与 CH32 输出 BIN。静态检查与编译通过后仍需工程师确认电源、引脚、编程工具、目标地址和设备签名。默认包不附启用写入或 PWM 测试的映像，不接触下载器和实际板卡。

## 器件资料与封装依据

- [WCH CH32V003 数据手册](https://www.wch.cn/downloads/CH32V003DS0_PDF.html)、[CH32V003 参考手册](https://www.wch.cn/downloads/CH32V003RM_PDF.html)、[Microchip ATmega 系列数据手册](https://ww1.microchip.com/downloads/aemDocuments/documents/MCU08/ProductDocuments/DataSheets/ATmega48A-PA-88A-PA-168A-PA-328-P-DS-DS40002061B.pdf)与 [TQFP-32 图纸](https://ww1.microchip.com/downloads/aemDocuments/documents/product-documents/package-drawings/32L-TQFP-7x7x1.0-PT-C04-00074d.pdf)。
- [STM32F030C8](https://www.st.com/resource/en/datasheet/stm32f030c8.pdf)、[RM0360](https://www.st.com/resource/en/reference_manual/dm00091010.pdf)、[STM32F103C8/CB](https://www.st.com/resource/en/datasheet/stm32f103c8.pdf)、[RM0008](https://www.st.com/resource/en/reference_manual/cd00171190.pdf)。
- [DHT20](https://www.aosong.com/userfiles/files/media/Data%20Sheet%20DHT20%20%20A1.pdf)、[SHT4x](https://sensirion.com/media/documents/33FD6951/6A7C10A0/HT_DS_Datasheet_SHT4x_V7.3.pdf)、[VEML7700](https://www.vishay.com/docs/84286/veml7700.pdf)与[光照应用说明](https://www.vishay.com/docs/84323/designingveml7700.pdf)。
- [PCA9685](https://www.nxp.com/docs/en/data-sheet/PCA9685.pdf)、[TSSOP28 图纸](https://www.nxp.com/docs/en/package-information/SOT361-1.pdf)、[CMI-9605IC-0580T](https://www.sameskydevices.com/product/resource/cmi-9605ic-0580t.pdf)、[AO3400A](https://www.aosmd.com/sites/default/files/res/datasheets/AO3400A.pdf)、[1N5819HW](https://www.diodes.com/assets/Datasheets/1N5819HW.pdf)。
- 每个工程的 `report.md` 和 `procurement.csv` 列出对应器件的型号及核对依据。STM32 最小系统、EEPROM、TMP75 的资料与验证延续[前一阶段工程记录](engineering-12.md)。
