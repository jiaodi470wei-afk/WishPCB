# 愿板 WishPCB

**用一句话生成可编辑的嘉立创 EDA 原理图和 PCB。** 愿板根据功能、板框与预算选择主控、直焊元件和外接模块，计算限流与定时参数，在原工程上增删电路、保护锁定对象，并用专业版回读结果。

[0.3 开发与复验](docs/engineering-03.md) · [目标验收表](docs/targets.md) · [十二步复现](docs/validation.md) · [模型运行记录](docs/host-run.json) · [Codex Skill](docs/agent.md) · [原生检查](docs/eda.md) · [制造文件](docs/fab.md)

> 做一块 USB-C 供电的提示板，天黑亮红灯，天亮熄灭，单板预算 15 元。

平台未指定时，愿板比较候选主控和器件。这个例子选用 ESP32-C3 SuperMini，在板上放置 GL5528 光敏电阻、分压与滤波元件、红灯和限流电阻，单板物料估算 13.20 元。下图为追加按键、将红灯电流上限改到 1 mA 后的装配与走线预览。图形来自可编辑工程。

![带光敏电阻、滤波、红灯和按键的双层板](docs/board-03.svg)

## 先试一句

> 给桌面仪表做板载测温、明暗感应、按键和红灯，外接 OLED、实时时钟和姿态模块，带 I²C 板载上拉，预算 99 元。

这次没有指定尺寸。50 × 35 mm 与 55 × 38 mm 不能满足布局要求，第三次选中 60 × 40 mm，含 17 个器件和 55 个焊盘。打开「选型」展开板框试排记录。首次生成时也可说「做一个紧凑型数显温度计，高于 30 ℃ 亮红灯，预算 50 元」，程序会从小板框开始试排。只写宽度时会保留宽度，已有版本的板框和安装孔始终锁定。

按 `Ctrl+K` 或点顶部工程名，可按需求、器件、尺寸和版本号搜索，也可仅看同一工程的其他版本。在「概览」打开「装配与接线对照表」，可切换原理图和 PCB、逐网追踪接口、检查跳线与器件极性。

## 试三种不同的设计

| 输入一句话 | 应得到的电路 | 可以继续说 |
| --- | --- | --- |
| 用 5 V 做一块不用单片机的闪灯板，每秒闪两次，50 × 35 mm | TLC555CP、定时阻容、限流、复位和旁路，按器件值回算频率 | 改成 1 Hz。再加按键，按住常亮。 |
| 做一个数显温度计，超过 30 ℃ 亮红灯，55 × 38 mm | 直焊 DS18B20+、DQ 上拉、旁路、红灯及 SSD1306 外接端口 | 把高温报警阈值改为 32 ℃，保留孔位。 |
| 给小车做无主控 I²C 扩展板，测环境光和车身倾斜，55 × 35 mm | J0 主机口，两个线束端口外接 BH1750 和 MPU6050 | 增加 I²C 板载上拉电阻，板框和安装孔保持不变。 |

用「新建设计」开始一个独立项目。在已有版本继续输入会派生改版。点网络或焊盘可在原理图和 PCB 上追踪连接，点「EDA 原图」查看专业版实际导出图。工作台支持滚轮缩放、拖动画布和展开查看。更多实例和实测数据见 [0.3 工程记录](docs/engineering-03.md)。

## 安装和运行

1. 安装 [Node.js](https://nodejs.org/) 22 或更新版。推荐使用本项目验证过的 Node.js 24。无需安装 npm 依赖。
2. 下载仓库的 ZIP 并解压，或执行下列命令。Windows 可在项目根目录双击 `WishPCB.cmd`。使用终端时，在根目录启动服务后，访问[本地工作台](http://127.0.0.1:4173)。

```sh
git clone https://github.com/jiaodi470wei-afk/WishPCB.git
cd WishPCB
node src/server.mjs
```

3. 网页默认使用本地规则，不需要模型密钥。要让模型根据**产品用途**推断所需功能，在 Codex 中打开本仓库，使用[项目自带的 Skill](.agents/skills/wishpcb/SKILL.md)。也可以在工作台点「复制给 Codex」，粘贴到会话中。生成后点版本记录旁的「刷新」。解析、工程生成和本地复验的分工见[调用说明](docs/agent.md)。
4. 原生复验还需要[嘉立创 EDA 专业版桌面客户端](https://prodocs.lceda.cn/cn/api/guide/cli.html)。启动专业版，在工作台选中工程并点击「检查 → 检测连接」，也可运行 `lceda-pro doctor` 和 `lceda-pro mode query`。需客户端连接成功、CLI 版本匹配、半离线或全离线本地工程模式，并允许外部交互。工作台不改动全局模式。没有可用的本地工程接口时仍可生成和导出预览。详见[运行模式与常见问题](docs/eda.md#在本机复验)。

## 用模型试一轮

在同一 Codex 会话依次发送以下需求。第一条选中一块同时覆盖温度、湿度和气压的 BME280 模块。气压可用于推算海拔，还需要参考气压、校准和应用固件。

> $wishpcb 做一块能用 Wi-Fi 的登山板，测温湿度，还要估测海拔，60 × 40 mm，单板预算 55 元。
>
> 配一块小屏让我能直接看清读数，板框、安装孔和 USB-C 接口不动。
>
> 把 USB-C 接口向右移动 3 mm。
>
> 在加屏的版本上移除 OLED 显示屏。

预期单板估算从 24.60 元增至 34.55 元。第 2 步增加一个 SSD1306 接口和四条分支走线，旧连接保留。第 3 步拒绝移动已锁定的主控，不新增版本。第 4 步恢复原始板图、BOM 与制造预览。

[运行记录](docs/validation.md)标注的实际宿主为 OpenAI Codex（GPT-6）。本次在交互会话中由模型提供字段，没有独立的 API 快照回执。网页提供 OpenAI、DeepSeek、通义千问的可选 API 适配器，已做离线模拟测试。厂商 API 另行计费，未计入宿主实测。[查看配置和评测方法](docs/models.md)

## 四个可直接运行的案例

在根目录逐条执行。命令行默认使用本地规则，若已有 `WISH_PROVIDER` 环境变量，先将其设为 `local`。每次新建会产生一个唯一版本号，各案例可独立运行。

```sh
node src/cli.mjs new "做一个无主控 I²C 扩展板，检测光照和姿态，尺寸 45 × 32 mm，预算 25 元。"
node src/cli.mjs new "用 RP2040 做一个带按键和红色指示灯的 USB-C 控制板，50 × 35 mm，预算 60 元。"
node src/cli.mjs new "做一块能用 Wi-Fi 的温湿度和气压监测板，配 OLED 显示，60 × 40 mm，单板预算 55 元。"
node src/cli.mjs new "做一块天黑亮红灯、天亮熄灭的 USB-C 提示板，LED 电流上限 2 mA，单板预算 15 元。"
```

| 案例 | 预期的电路或外接模块 | 单板估算 | 金属化焊盘 |
| --- | --- | ---: | ---: |
| 光照和姿态扩展 | J0 接外部 3.3 V 主机，外接 BH1750、MPU6050 | ¥13.70 | 12 |
| 按键和指示灯 | XIAO RP2040、SW1、红灯和 470 Ω 电阻 | ¥33.61 | 20 |
| 气象显示板 | ESP32-C3、BME280 和 SSD1306 两个外接接口 | ¥34.55 | 24 |
| 明暗感应提示板 | ESP32-C3、板上光敏分压与滤波、910 Ω 限流 | ¥13.20 | 28 |

## 验证一次只改电阻的改版

首版锁定板框、四个安装孔、初始器件和已有铜线。如果希望后续调整红灯，先做不带灯的明暗板，第二版再加灯。把下方 `<V1>` 等换成实际返回的 ID。若中途遇到冲突，继续使用上次成功的父版 ID。

```sh
node src/cli.mjs new "做一块 USB-C 供电、能感应明暗的板子，尺寸 50 × 35 mm，单板预算 15 元。"
node src/cli.mjs revise <V1> "加一个指示灯，天黑亮红灯，天亮熄灭，LED 电流上限 2 mA，安装孔和 USB-C 不动。"
node src/cli.mjs revise <V2> "把 LED 电流上限降到 1 mA，其他部分保持不变。"
node src/cli.mjs revise <V3> "锁定 R1 和 D1，锁定全部现有走线。"
node src/cli.mjs revise <V4> "LED 电流上限改成 0.6 mA。"
node src/cli.mjs revise <V4> "增加一个按键，安装孔和 USB-C 不动。"
```

第 3 版只把 R1 从 910 Ω 换成 1.8 kΩ，保留所有焊盘和走线。考虑供电 +5%、红灯压降低至 1.8 V 和电阻 −5% 后，电流上界估算从 1.926 mA 降至 0.974 mA。第 4 版追加锁定后，降至 0.6 mA 的请求必须失败。最后一步可正常增加 SW1。

![工作台将改动的 R1 标紫，并列出每个受影响指标的前后值](docs/revision.png)

## 导出与核对

- 工程保存在 `workspace/<ID>/`。快照包含需求原文，请勿输入密钥或个人信息。可从任意版本派生新分支。工作台「用 EDA 打开副本」会在本地工程目录建立一份独立副本，依次打开原理图和 PCB。也可解压导出包，打开 `WishPCB/WishPCB.eprj3` 并保留相邻文件。外部手改内容尚不能合并回快照。
- 生成时检测 CLI，对原理图配置、图页、PCB 做格式校验。勾选「生成后用本机 EDA 自动复验」或在「检查」中单独运行，读取 ERC、DRC、网表、几何、锁定状态及实际制造文件。命令行用 `node scripts/export.mjs <ID> --native` 复验并严格打包。已有完整记录可用 `--checked`。
- ZIP 包含原理图和 PCB 源文件、选型依据、BOM、接线、坐标、`metrics.json`、改版报告和 `fab/` 裸走线预览。带主控的新版工程附带 [MicroPython 自检样例](firmware/README.md)。原生复验通过时，`native/` 另附光绘、钻孔、测试网表、坐标、载板物料、原理图 PNG/PDF 和 PCB PNG。实铺铜及丝印应核对 `native/gerber.zip`。
- 连接专业版本地工程模式后，新设计会在独立副本重建 GND 覆铜。仅有铺铜边界或使用旧工程时，可输入「优化原理图和PCB」，保留器件与已锁定走线。用 `fit-check.svg` 查看孔位，选实际大小打印 `fit-check.pdf`，先量 50 mm 标尺再核对实物。

## 复现和测试

```sh
node scripts/audit.mjs
node scripts/brief.mjs
node scripts/acceptance.mjs --extended --isolated
node scripts/acceptance.mjs --extended --isolated --native
```

前两条离线复算[已记录的宿主意图](docs/host-run.json)，核对 10 份板图和 2 次拦截，并生成 `artifacts/WishPCB-report.html`。第三条用固定意图在空目录重建工程，第四条还会运行真实嘉立创复验。两条回放均不调用新模型。若需要真实宿主重新作答，按[验收指南](docs/validation.md)运行。结果在 `artifacts/acceptance-<时间戳>/`。

```sh
node --test test/*.test.mjs
python -B -m unittest discover -s firmware -v
node scripts/benchmark.mjs
node scripts/matrix.mjs
```

依次执行 Node 测试、Python 3 固件模拟测试、本地四步需求评测和 252 条组合需求的离线工程回归。默认不需要额外 API 密钥。

## 适用边界

当前在[器件目录](src/catalog.mjs)和[定时电路](src/timer.mjs)内组合矩形双层通孔板，每个功能最多一路。主控与扩展板宽 20–120 mm、高 16–100 mm，默认预算 60 元。5 V 独立闪灯板宽 44–120 mm、高 30–100 mm，默认预算 20 元、频率 1 Hz，可指定 0.5–10 Hz。需实际通过布局与走线检查。数量默认 100 套。采用样例价格，未接入实时报价，不含 PCB、加工及运费。

[SuperMini](https://deepbluembedded.com/esp32-c3-pinout-super-mini-datasheet-schematic/) 使用 GPIO4、GPIO3 作为 SDA、SCL，[XIAO RP2040](https://wiki.seeedstudio.com/XIAO-RP2040/) 使用 GPIO6、GPIO7。I²C 模块通过 3.3 V 线束外接，按 GND、3V3、SDA、SCL 逐一对线。光敏分压与 DS18B20+ 在板上。请按购买批次核实封装、地址跳线、上拉、供电余量、天线净空和外壳。项目尚未完成实物打样、烧录和板厂 DFM，原生检查覆盖载板设计与导出的一致性。

[嘉立创 EDA AI 驱动硬件开发工具生态热身赛](https://oshwhub.com/activities/ai-hardware-tool-ecosystem) · AI Agent 赛道

#嘉立创EDA AI生态热身赛
