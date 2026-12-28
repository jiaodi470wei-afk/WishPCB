# 愿板 0.20 · 一台多协议通信调试板

研发台架经常要同时接电脑、控制器、仪表和逻辑串口。这个版本从**对端接口、速率、初始状态、预算和结构约束**推导元件与连线。用户不用给芯片清单。端口是可组合的电路，规划器会重新分配控制器、方向脚、灯、连接器、去耦和端接。本文记录的是同一份源代码生成并经过嘉立创 EDA 专业版回读的一组设计。均待制板实测。

## 从功能到第一版

> 研发台架做一块共地的 USB 多协议通信调试板，一根线供电并连接电脑，同时收发经典 CAN 500 kbit/s、半双工 RS-485 115200、RS-232 57600 和一路跟随目标板 1.8/3.3/5 V 参考电源的 TTL 串口 115200。CAN 支持标准帧和扩展帧，上电只听，差分口各有可跳选 120 Ω 终端。每口独立活动灯，按键许可发送，电脑断联 2 秒撤销许可。分口显示时间戳、收发十六进制，能筛选并导出 CSV。单板物料 160 元以内，四角 R3，自动选层，优化布局布线。

[首版原理图](sheet-20.svg) · [首版布局](board-20.svg) · [输入原文与各版验收记录](hub-cases-20.json) · [宿主输入示例](agent.md)

- 一口 CAN 加三路独立异步口，还需预留与电脑通信的 USART1。9 个候选中，5 款主控有本功能的引脚与驱动模型。可同时满足本例外设和引脚条件的是 STM32F072C8T6 与 STM32F072CBT6。按成本选前者。选型报告保留每个候选的排除原因。
- 电脑端走 USB-B、CH340N 和 USART1，预留 SWD、复位和 BOOT。USB 数据线没有占用主控的 CAN 引脚。5 V 经 TPS22918 上电斜率控制，再由 AP2112K 产生 3.3 V。参考 [TPS22918 说明与额定值](https://www.ti.com/product/TPS22918)、[AP2112 数据表](https://www.diodes.com/datasheet/download/AP2112.pdf) 和 [CH340 资料](https://www.wch.cn/downloads/CH340DS1_PDF.html)。
- 两层候选在本次搜索范围内未完整布通。四层搜索 17 个摆位与引脚分配方案，136 次布线中有 102 次布通。最终为 116 × 72 mm、R3、四层 FR-4。L1 放元件与信号，L2 是 GND，L3 是 3V3，L4 走信号。四个安装孔孔径 2.7 mm。选择两层时使用独立对地钳位的 [TPD2E2U06-Q1](https://www.ti.com/lit/ds/symlink/tpd2e2u06-q1.pdf)，避免保护支路的 VBUS 在底层穿越 USB 信号对。
- 主控采用 8 MHz 晶体和 48 MHz 系统时钟。经典 CAN 500 kbit/s 使用 16 个时间份额，采样点 87.5%。串口分频误差由各自主频和分频值计算，限制在 ±1.5% 内。接收环形缓存默认每串口 512 B。见 [F072 引脚与复用表](https://www.st.com/resource/en/datasheet/stm32f072cb.pdf#page=44) 和 [RM0091 外设说明](https://www.st.com/resource/en/reference_manual/rm0091-stm32f0x1stm32f0x2stm32f0x8-advanced-armbased-32bit-mcus-stmicroelectronics.pdf)。

## 在原工程上改动

> 保留所有接口位置，TTL 口上电、复位和撤销许可后 TX 自动高阻，接收保持开启，优化布局布线。

![高阻版四口通信台的顶视图](guard-20.svg)

[放大查看原理图](guard-sheet-20.svg) · [通信端口电路与候选型号](../src/hub/catalog.mjs) · [引脚和时序分配](../src/hub/resources.mjs)

首版的逻辑串口使用 TXU0202DCUR，TX 跳帽短接时，停止发数据后输出仍可处于空闲高电平。要一边监听、一边真正停止驱动发送线，接收方向就需要独立工作。改版将 U14 换成一颗 TXU0101DBVR，增加 U24、C63、C64 和 R84。U14 的 OE 由 PA5 控制，以 10 kΩ 下拉。U24 反向转换，OE 接目标参考。四个电源端分别就近放 100 nF。J24 保留为物理断点。固定 3.3 V 的独立门控方案则仅需一颗发送缓冲器，接收侧通过串联电阻连接主控。参考 [TXU0101 的管脚、使能真值表和 DBV 焊盘图](https://www.ti.com/lit/ds/symlink/txu0101.pdf) 与 [TXU0202 数据表](https://www.ti.com/lit/ds/symlink/txu0202.pdf)。

锁定对象为 J1、J2、J3、J11 至 J14、J21、J22、J24。程序对照了这 10 个接插件的封装、位置、引脚和网络。在重新布置的区域外，142 / 176 条原走线与 60 / 77 个原过孔逐对象保持一致。改变了 OE 电路，无法同时锁住全部已有走线。若强制全锁，程序拒绝改版。

### 从左到右接线

元件面朝上，USB-B 朝右。逻辑编号按需求次序，实际板边次序经过优化。用户明确要求从左到右排列时遵守输入顺序。

| 端口 | 1 脚起的信号 | 控制器与脚位 | 选型结果与接法 |
| --- | --- | --- | --- |
| P4 · J14 | TX / RX / REF / GND | USART4 · PA0 / PA1 | 两颗 TXU0101DBVR。REF 由目标板 1.8–5 V 逻辑电源提供。发送和接收交叉，许可后仍需 J24 接通 TX |
| P2 · J12 | A / B / GND | USART2 · PA2 / PA3 | THVD1410DR，115200 8N1。A 为同相端，按对端极性核对。J22 跳选 120 Ω |
| P3 · J13 | TX / RX / GND | USART3 · PB10 / PB11 | TRS3221EIPWR，57600 8N1。双极性 RS-232，收发交叉，严禁直连 TTL |
| P1 · J11 | L / H / GND | bxCAN · PA12 / PA11 | TCAN330DR，500 kbit/s。上电硬件静默，控制器只听。J21 跳选 120 Ω |

- 全部接口与电脑共地。REF 仅为转换器的目标侧供电，不能从本板取电。断电接线，先共地。仅在差分总线末端且缺少终端时接入跳帽。RS-422 版本仅在接收侧提供端接。
- [TCAN330 / 332 数据表](https://www.ti.com/lit/ds/symlink/tcan332.pdf) 中的硬件静默脚与控制器只听功能分开建模。[THVD14xx](https://www.ti.com/lit/ds/symlink/thvd1450.pdf) 根据半双工或全双工、速率和电平选型。RS-232 根据速率选择 [TRS3221E](https://www.ti.com/lit/ds/symlink/trs3221e.pdf) 或 [TRSF3221E](https://www.ti.com/lit/ds/symlink/trsf3221e.pdf)。
- J2 从 1 脚起为 3V3 参考、SWDIO、SWCLK、GND、NRST。正常启动 J3 断开。J1 是板上供电入口，下载器只取电压参考。初次上电先断开所有外部信号与跳帽。

## 布线和制造验证

| 同一组功能和物料 | 走线总长 mm | 转角数 | 信号过孔 |
| --- | ---: | ---: | ---: |
| 首版常规布局 | 1320.07 | 203 | 20 |
| 首版优化 | 1172.29 | 132 | 3 |
| 许可高阻版常规布局 | 1393.08 | 213 | 20 |
| 许可高阻版优化，保留接口 | 1243.81 | 145 | 5 |

对照使用相同板框、叠层、功能和元件多重集。常规方案可以重新分配主控端口和摆位。优化时先排除违反锁定、资源和制造约束的方案，再比较信号过孔、铜线长度、转角、晶体走线、差分线和短折线。高阻版两组差分线均在顶层，CAN 两条中心线各 21.951 mm，485 两条各 21.744 mm。中心线长度相同不代表阻抗已经验证。

1. 专业版 4.1.126.e878aa07 在独立副本运行 ERC、DRC 和铺铜。检查原生引脚号、网络、走线段、焊盘、过孔、板框四段圆弧以及内层顺序。高阻版 ERC 0、DRC 0，共 79 个器件、59 个网络、270 个焊盘，其中 16 个 NC。333 段铜线和 82 个过孔与制造记录一致，含 47 个接地、28 个 3V3、2 个 VBUS 和 5 个信号过孔。
2. 回读 Gerber、钻孔、IPC-D-356、BOM 和贴装坐标。解析真实参考层图形，以 0.025 mm 间隔查线中心和两边。高阻版两对外部总线共取样 3148 处，USB 两条线各 467 处，取样区内未发现回流缺口。外部线在同网插针周围让开焊盘半径加 0.325 mm，USB 从插座起始 1.35 mm 之后检查。参见 [外部总线取样](../scripts/hub-reference.mjs) 与 [铺铜检查](../src/eda/plot-check.mjs)。
3. 电气连通正确也可能有图面问题。复查时发现跳帽连线穿过 C64 符号。已重新分配去耦与跳帽区，并从实际图元检查导线是否穿过符号内部。故意复现旧的走线位置会被测试拦下。
4. [40 个立创编号与厂商型号](hub-parts-20.json) 已按公开产品页核对。另用[独立焊盘表](../src/hub/lands.mjs)逐脚核对本项目采用的焊盘尺寸、间距、孔径与顺序，禁止镜像。表中尺寸用于回归检查，仍须按下单批次的厂商图纸复核。核对型号的日期为 2026-12-28，不提供实时库存和报价。
5. 贴装表的角度以自定义封装为基准。U14 和 U24 的原生角度同为 0°，但从元件面看，1 脚分别在右上和左下。装配页按实际焊盘计算，1 脚坐标分别为 (17.575, 26.300) mm 和 (23.425, 23.700) mm，原点是板框左下角。只以贴装角度一列猜方向会出错。

## 机壳约束与紧凑版

> 研发台架做一块共地的 USB 多协议通信调试板，一根线供电并连接电脑，同时收发经典 CAN 500 kbit/s、半双工 RS-485 115200、RS-232 57600 和一路跟随目标板 1.8/3.3/5 V 参考电源的 TTL 串口 115200。CAN 支持标准帧和扩展帧，上电只听，差分口各有可跳选 120 Ω 终端。每口独立活动灯，按键许可发送，电脑断联 2 秒撤销许可。逻辑串口上电、复位和撤销许可后 TX 自动高阻，接收常开。分口显示时间戳、收发十六进制，能筛选并导出 CSV。板框不超过 100 × 70 mm，尽量紧凑。单板物料 160 元以内，四角 R3，自动选层，优化布局布线。

![96 × 68 mm 四口通信台](compact-20.svg)

[放大查看紧凑版原理图](compact-sheet-20.svg) · [尺寸计算](../src/hub/frame.mjs) · [锁定规则](../src/hub/locks.mjs)

板框上限与精确指定的长宽分别处理。紧凑模式根据接口数量、针距、端口文字、两侧留边和上半区深度计算尺寸下限。若排针和操作空间已经放不下，会在布线前报告需要的空间。这个例子在 **96 × 68 mm** 布通，四角 R3，板框矩形占地比 116 × 72 mm 版减少 21.84%。板框尺寸不含接头外伸量、线缆弯折和机壳壁厚。USB-B 沿右边缘伸出 2.81 mm，仍须给插头和开口留余量。

元件面朝上，USB-B 朝右。下缘从左到右是 **P3（J13，RS-232）、P2（J12，485）、P4（J14，TTL）、P1（J11，CAN）**。与上面的高阻版分别核对接线，不要按逻辑编号顺次插线。P4 的 REF 由目标板提供，只作电平转换侧的参考供电。U14 的使能改用 PB1，独立接收器 U24 保持工作。配置码 `AC885E816F7F`。

两层试排未完成，四层 21 种布局里有 20 种能布通，336 次搜索中完成 288 次。与同样 96 × 68 mm、相同物料和叠层的常规布局对照，走线总长从 1118.99 降至 1084.96 mm，转角从 194 减到 140，信号过孔从 8 减到 4。81 个过孔中另有 47 个 GND、28 个 3V3 与 2 个 VBUS。CAN 和 485 两对线都在顶层，每条分别为 21.951 和 21.744 mm。USB 两条线各 12.969 mm。这里统计的是走线中心线长度，板厂具体叠层的阻抗、波形与串扰待确认。

- 在紧凑版上把 232 换成第二路 485、要求其他接口不动，程序识别原来的 P3 位置，保留 9 个接插件、159 / 187 条走线和 67 / 81 个过孔。
- 在同一父版上只改 P1 和 P3 的速率、P3 帧格式和许可超时，锁住 10 个接插件、187 条走线和 81 个过孔。16 份生产图层与钻孔的有效命令一致，需要更新对应的固件。

### 机械核对与裸板连通

1. 将 `mechanical/outline-mount.dxf` 导入机械 CAD，只有闭合圆角板框与四个非金属化安装孔。另用 `access-map.dxf` 和 `access.csv` 查看按钮、灯、跳帽与连接器位置，不能直接拿它们切割面板。按实际尺寸打印 `fit-check.pdf` 并量 50 mm 校核线。导出参照 Autodesk 的 [LWPOLYLINE 圆弧和闭合标志](https://help.autodesk.com/cloudhelp/2017/ENU/AutoCAD-DXF/files/GUID-748FC305-F3F2-4F74-825A-61F04D757A50.htm)和[毫米单位设置](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-DXF/files/GUID-A85E8E67-27CD-4C59-BE61-4DC9FADBE74A.htm)。[机械检查](../test/hub-mechanical.py)会独立读取 DXF、PDF 和生产文件。
2. 打开 `copper.html` 切换铜层，选网络或选两个焊盘核对预期通断，导出探针坐标。这里检查的是未装元件的裸板，装上芯片、电阻或跳帽后的阻值不能直接套用。
3. [独立铜层复算](../test/hub_cam.py)以嘉立创实际导出的 [Gerber](https://www.ucamco.com/en/gerber/downloads/)、钻孔、IPC-D-356 和探针记录为输入，重建各层铜图形并通过金属化孔连接。紧凑版核对了 270 个焊盘、81 个过孔、59 个网络与 16 个 NC，异网铜最近间距约 0.1822 mm。该值是图形近似测量，不包含加工公差。当前读取器针对本项目的导出子集，未知指令会中止检查。
4. [故障试验](../test/hub-copper.py)只在内存副本中改动制造文件，断线、短接、孤铜、缺失孔环、漏钻、探针网络不符和不支持的绘图指令七种情况均被拦截。

### 物理管脚与程序能否对得上

[接口通路核对](../src/hub/circuit-test.mjs)另读专业版导出的 BOM、IPC-D-356A 和固件实际引用的 `board.h`，将订货型号、封装脚号、固件里的数字引脚和端口表互相对照。它不调用生成器的连线函数。每个功能节点只能对应一个实际网络，不同节点不能落入同一网络。所有贴片与通孔器件的焊盘都要归属明确，未连接脚另计。更换网络名字不影响这项连接检查。另按工程图核对名字和位置。

- 以紧凑版的参考电平口 P4 为例。发送由 PB10（U1.21）进入 U14.3，PB1（U1.19）控制 U14.5。接收经独立转换器 U24.4 到 PB11（U1.22）。REF、3V3、跳帽两侧分别检查。与 [F072 复用表](https://www.st.com/resource/en/datasheet/stm32f072cb.pdf#page=44)、[TXU0101 引脚与逻辑表](https://www.ti.com/lit/ds/symlink/txu0101.pdf)及[双通道 TXU0202 引脚表](https://www.ti.com/lit/ds/symlink/txu0202.pdf)对照。其他板用 [F030](https://www.st.com/resource/en/datasheet/stm32f030c8.pdf) 或 [F103](https://www.st.com/resource/en/datasheet/stm32f103c8.pdf) 的引脚与外设资源。
- 打开 `copper.html`，在「按接口选测点」中选 P4 与「收 PB11」。可用左右箭头逐对检查，导出 CSV 后填写实测结果。坐标原点在元件面左下角。紧凑版有 53 对应导通的测点和 10 对应绝缘的测点。19 版合计检查 4,521 个焊盘，生成 881 对导通和 170 对绝缘检查。清单涵盖关键通路，整板连接仍以逐网核对和板厂电测为准。
- [破坏性单元测试](../test/hub-circuits.test.mjs)仅修改内存样本，包括交换差分线、参考电源误接、错用收发器、移除使能下拉、碰到 NC 和错配固件复用等。此处的核验不推断信号的模拟性能。

## 除了这块四口板，还有哪些设计

[19 组工程与复验记录](hub-cases-20.json)包括 12 个新工程和 7 次增量改版。每个工程均单独完成 EDA 检查、生产文件回读和固件编译。首版、未给速率的输入、首版的高阻改版和紧凑版来自 Codex 宿主传入的原文和结构化意图。其余输入来自[本地回归用例](../scripts/hub-cases.mjs)。全部原文均用本地解析器重新求解，对比电路、布局、布线、BOM 和检查结论。几何一致后应用该版自己的原生铺铜，再对比四个工程源文件的 SHA-256。

| 代号 | 需求或变更 | 主控 | 层数 | 件数 | 单板物料估算，元 |
| --- | --- | --- | ---: | ---: | ---: |
| main | CAN、485、232 和参考电平 TTL | STM32F072C8T6 | 4 | 75 | 61.78 |
| implicit | 未给速率，CAN、两路 485、参考 TTL | STM32F072C8T6 | 4 | 73 | 59.11 |
| fast | P2 改 921600，1 秒超时 | STM32F072C8T6 | 4 | 75 | 63.68 |
| alt | P3 改 460800 8E1 | STM32F072C8T6 | 4 | 75 | 66.28 |
| deep | 每路缓存 2 KiB，Flash 至少 128 KiB | STM32F072CBT6 | 4 | 75 | 65.38 |
| quiet | 改为 CAN 控制器只听，250 kbit/s | STM32F072C8T6 | 4 | 74 | 60.85 |
| uart | 固定 3.3 V，无指示灯和按键 | STM32F030C8T6 | 2 | 33 | 22.09 |
| mix | 指定 CAN、422、485 的物理顺序 | STM32F103C8T6 | 4 | 62 | 54.41 |
| wide | 422 和 2.5 V 逻辑口，扩容 | STM32F103CBT6 | 4 | 54 | 48.16 |
| three | 1.8、3.3、5 V，三种波特率 | STM32F072C8T6 | 4 | 63 | 43.07 |
| guard | 首版保留接口，逻辑发送独立门控 | STM32F072C8T6 | 4 | 79 | 64.72 |
| highz | 单路 3.3 V，高阻监听 | STM32F030C8T6 | 2 | 44 | 27.49 |
| trioz | 三种电平同时高阻监听，自动选层 | STM32F072C8T6 | 4 | 76 | 52.37 |
| compact | 四口独立门控，板框不超过 100 × 70 mm | STM32F072C8T6 | 4 | 79 | 64.72 |
| exact | 精确 100 × 70 mm，R5，安装孔 3.2 mm | STM32F072C8T6 | 4 | 79 | 64.72 |
| duplex | 98 × 68 mm，CAN、422、485 与 3.3 V 逻辑口 | STM32F072C8T6 | 4 | 74 | 62.47 |
| mini | 86 × 68 mm，485 与 3.3 V 逻辑口 | STM32F103C8T6 | 2 | 55 | 39.33 |
| swap | 紧凑版 P3 换成第二路 485，其他接口保留 | STM32F072C8T6 | 4 | 77 | 62.05 |
| retime | 紧凑版改速率、帧格式和许可超时，保留所有接口和布线 | STM32F072C8T6 | 4 | 79 | 64.72 |

估价不含 PCB、组装、税费、运费、跳帽、线缆和下载器等外部附件。fast、alt、deep 以 main 为父版，锁定 10 个接口、176 条走线和 77 个过孔。分别更换一处物料 U12、U13、U1。按工艺数据逐文件比较，16 份图层和钻孔文件的有效命令均相同。trioz 的两层与四层都能布通，候选总长分别为 1150.36 和 965.46 mm，自动选择四层。

### 覆盖如何计算

- 最多一路经典 CAN，外加最多三路异步串口。异步口有半双工 RS-485、全双工 RS-422、RS-232、直连 3.3 V TTL、参考电平 TTL 五类，允许重复。排除空板后有 111 种基础组合。[本地求解](hub-matrix-20.json)和[同条件布局对比](hub-comparison-20.json)按输入一一对应。总线长减少 8.27%，转角减少 28.4%，信号过孔减少 79.46%。这是整体变化，其中有一组总长略增。
- 指定板边从左至右的实际顺序时，有 [741 种基本排列](hub-orders-20.json)。本地为每项生成板子，检查引脚、端口横坐标、布通情况及本地规则。740 种常规布局可完成，余下的一种扩大搜索后完成。此处统计的是不同顺序，不能与组合数相加。
- [选型枚举](../scripts/hub-variants.mjs)再纳入 CAN 的两种只听方案以及一路高速 485 或高速 232，共有 293 种不同的常规前端组合。对其中有逻辑口的 174 种，再增加全体逻辑发送独立关断、接收常开的设计，共计 **467 种**。同一型号的一颗门控与双向两颗门控按实际电路区分。已补齐 [182 种高速或不带独立静默脚的本地布线记录](hub-variants-20.json)。全体输入均未传入主控和接口芯片型号，通过需求解析、资源分配、预算和预期选型核对。
- 枚举固定了每类电路的代表速率、逻辑电平、尺寸策略和板层要求。它没有穷举所有电压、速率、线序、终端、预算和机械约束的笛卡尔积，也不能涵盖任意硬件。隔离、CAN FD、以太网、现场协议转换、连续满线速无损记录等超出本通道能力时，应明确提示。

## 如何使用和验证

工程包内打开 `review.html` 审查网络，`assembly.html` 查看装配方向，`bench.html` 核对接线、负载和测试步骤。解压后用专业版打开 `WishPCB/WishPCB.eprj3`。随工程提供固件源码与联调页。已编译的固件包须匹配工程 ID、主控、配置码和制造文件摘要。实际下板前先核对贴片数据和物料批次。

1. 首次调试先不接目标板，断电量阻、检查短路、1 脚、极性、装配方向及启动配置。用带限流和监测的低压电源按图验证上电、3V3、复位和时钟。TPS22918 控制上电斜率，不提供恒流限流。单独确认 [USB 电气要求](https://compliance.usb.org/index.asp?UpdateFile=Electrical)中的上电电流、挂起、枚举及参考阻抗。未经测试不要标称 USB 合规。
2. 经 SWD 写入匹配的 BIN，正常启动后用桌面 Edge 或 Chrome 打开 `firmware/link.html`。选择本板串口，主机端 921600 8N1。连接时先撤销许可。高阻版按下 SW2，在有效的 5 秒内从页面请求发送许可。电脑仍供电但停止心跳 2 秒后，固件撤销许可。匹配码用来防止误配工程，不是身份认证。参见[协议、状态和时间戳定义](../src/hub/fw/protocol.md)。
3. 先用共地、已知电平的测试设备逐口验证。用示波器核对上电、复位、失联时的 TX 释放与接收状态。CAN 发送测试需要另一正常应答节点。再进行并发收发、长时间运行和故障测试。车载、长线、户外、不同地电位、高压和工业现场须另作隔离与防护设计。
4. 固件针对低占空比的短报文。串口分块时间和 CAN 取 FIFO 时间以毫秒记录。主机串口线速折算上限为 92160 B/s，包含协议开销。联调页提供收发筛选、错误计数、序号与 CSV 导出。高阻版 4768 B Flash、4832 B 静态 RAM，配置码 `DF3303E526D4`。
5. 在浏览器与实际编译的 ARM 指令之间模拟串口和外设，19 版共检查 63 个端口、126 个收发事件、许可超时和错误配置拦截。此项验证软件行为。实物上的振荡器、波形、信号完整性、抗扰、供电、温升、ESD 与插拔仍待测试。

### 可复现命令

使用项目要求的 Node.js、本机嘉立创 EDA 专业版与已连接的配套 CLI。设置环境变量 `WISH_ARM_BIN` 指向包含 `arm-none-eabi-gcc` 的工具目录。本文编译器为 14.3.1。Python 复验用 Unicorn 2.1.4、Playwright 与桌面 Edge。仅在本机打开和复验，不代替下单。

```powershell
node scripts/wish.mjs --firmware --open "做一块共地 USB 通信调试板，帮我同时调试一条经典 CAN、两路 RS-485 和目标板的 TTL 串口，能看每口收发记录，按键确认后才允许发送，板框 R3，自动选层。"
# 把下面的父版参数换成上一条输出中的 id
node scripts/wish.mjs --parent "父版ID" --firmware --open "保留所有接口位置，TTL 口上电、复位和撤销许可后 TX 自动高阻，接收保持开启，优化布局布线。"
```

```powershell
node --test --test-concurrency=2 test/*.test.mjs
node scripts/hub-matrix.mjs --compare
node scripts/hub-permutations.mjs --route --compare
node scripts/hub-compare.mjs --compare
node scripts/hub-variants.mjs --complete
node scripts/hub-variants.mjs --solve --compare
```

将 `WISH_ROUTE_WORKERS` 设为 1 至 4 可限制新设计并发试排数。实际并发会随空闲内存和 CPU 调整，选择顺序不变，EDA 仍串行运行。

工程库复查还需 Python 的 ezdxf、PyMuPDF 与 Shapely（本次 2.0.7）。以下按 PowerShell 7 的 UTF-8 输出编写。批量复验会在独立目录生成大量工程。先做 19 个典型项目，默认保存在 `.scratch/hub-20`。需要全量时，把第一行的 `--cases` 换成 `--all`，额外运行 `node scripts/hub-replay.mjs --complete > matrix.jsonl`，并把第三行的 `--cases-only` 换成 `--complete`。可给全量复算传 `--from=1 --through=111` 等连续区间，按编号顺序合并输出。在新输出目录运行，保持 CLI 串行。可用 `--one=编号` 单验一项，或按 `--matrix`、`--extra`、`--highz` 分段执行第一行。

```powershell
node scripts/hub-qualify.mjs --cases
node scripts/hub-replay.mjs > replay.jsonl
node scripts/hub-pack.mjs --cases-only --out=artifacts/LinkLab
python -X utf8 -B test/hub-mcu.py artifacts/LinkLab
python -X utf8 -B test/hub-loop.py artifacts/LinkLab --channel msedge --all > loop.jsonl
python -X utf8 -B test/hub-library.py artifacts/LinkLab --channel msedge
python -X utf8 -B test/hub-foil.py artifacts/LinkLab --channel msedge
python -X utf8 -B test/hub-mechanical.py artifacts/LinkLab > mechanical.jsonl
python -X utf8 -B test/hub-copper.py artifacts/LinkLab > copper.jsonl
python -X utf8 -B test/hub-copper.py artifacts/LinkLab --challenge
python -X utf8 -B scripts/hub-records.py artifacts/LinkLab --replay replay.jsonl --loop loop.jsonl --copper copper.jsonl --mechanical mechanical.jsonl > cases.json
python -X utf8 -B scripts/hub-compress.py artifacts/LinkLab
python -X utf8 -B scripts/hub-compress.py artifacts/LinkLab --verify
```

全量归档时再给记录脚本传 `--matrix`，把 `--replay replay.jsonl` 换成 `--replay matrix.jsonl`。本机工程编号和原生导出时间可能变化。比较本次存档时可传 `--compare 文件名`，不要把另一批制造文件的校验值套到新工程。
