# 愿板 WishPCB

给愿板一句需求，生成可编辑的嘉立创 EDA 原理图、PCB、物料清单和制造预览。再提出变更，愿板会在原设计的副本上改动相关对象，保留旧版本，并说明哪些约束阻止了改版。

首版支持一个具体板型。ESP32-C3 SuperMini 由板载 USB-C 供电，J1 外接 SHT30 温湿度模块，J2 可选外接 BH1750 光照模块。可调整板框、物料预算和批量。其他板型、任意手改工程的导入与通用自动布线尚未实现。

![工作台中光照版载板及嘉立创 EDA 原生检查记录](docs/workbench.png)

## 运行

安装 Node.js 22 或更高版本，无需安装 npm 依赖。Windows 可双击 `WishPCB.cmd`，其他平台在项目根目录执行下方命令，访问 [本地工作台](http://127.0.0.1:4173)。默认模式使用本地规则，不发起模型调用。

```sh
node src/server.mjs
```

使用 AI 时，可在 Codex 中打开这个仓库，调用 [wishpcb Skill](docs/agent.md)，由宿主模型将原文转换成受约束的字段。网页还提供 OpenAI、DeepSeek 和通义千问 API 适配器。配置与四步评测见[模型验证](docs/models.md)。本地规则测试、宿主工作流和厂商 API 实测分别记录。

## 试一轮改版

| 输入 | 预期结果 |
| --- | --- |
| 做一块 USB-C 供电的温湿度监测板，尺寸 50 × 35 mm，100 套单板物料费不超过 30 元。 | 生成 V1，4 个安装孔、2 个器件、20 个通孔焊盘，样例物料费 20.60 元 |
| 加一个光照传感器，板框、安装孔和 USB-C 接口位置不变。 | 增加 J2 和 4 条分支走线，单板估算 25.70 元，原有连接保持不变 |
| 把 USB-C 接口向右移动 3 mm | 拒绝移动已锁定的 U1，保留 V2 |
| 移除光照传感器 | 从 V2 移除 J2 和相应走线，板上对象与物料恢复到 V1 的状态 |

在终端执行 `node src/cli.mjs demo` 可重放前三步。用 `node src/cli.mjs list` 查看版本，在任何已有版本上继续改版。下列命令中的版本号用实际 ID 替换。

```sh
node src/cli.mjs new "做一块 50 × 35 mm 的温湿度板"
node src/cli.mjs revise "版本号" "增加光照检测，单板预算 28 元"
node src/cli.mjs inspect "版本号"
```

## 工程与复验

- 生成结果保存在 `workspace/<版本号>/`。可以切回任意版本派生新分支。快照里的原文、解析结果和 SHA-256 校验信息均在本机。工程包也含需求原文，请勿把敏感数据写进需求。
- 点击「导出工程」后解压，完整保留 `WishPCB/` 目录及子目录，在嘉立创 EDA 专业版的本地工程目录中打开 `WishPCB.eprj3`。请编辑导出的副本。若修改快照中的受管文件，工作台会拒绝继续派生和导出该版本。
- 检测到客户端 CLI 时，生成器会调用 `format validate` 检查配置、图页和 PCB。没有 CLI 时明确标为未验证。文件校验无法替代原生电气规则检查。
- 运行原生检查需要已启动的嘉立创 EDA 专业版客户端和可调用的 `lceda-pro`。在工作台「检查」中运行，或执行 `node scripts/verify-native.mjs <版本号>`。它在独立隐藏会话中检查临时副本，读取 ERC、DRC、两端网表和几何数据。检查报告写入 `artifacts/`，与快照哈希匹配后才显示。此功能在 Windows 客户端 4.1.126 上开发。
- 导出包包含 `BOM.csv`、通孔装配参考坐标、接线表、变更说明、[双层 Gerber 和钻孔预览](docs/fab.md)。单价是示例数据，不含 PCB、加工或运费。外接模块按信号接线，不能假设各模块排针顺序相同。

## 设计假设

主控按 USB-C 朝上、两列间距 15.24 mm、排针节距 2.54 mm 的 [SuperMini 引脚定义](https://deepbluembedded.com/esp32-c3-pinout-super-mini-datasheet-schematic/)建模。GPIO4 接 SDA，GPIO3 接 SCL。两个接口的 1 至 4 脚依次为 GND、3V3、SDA 和 SCL。[SHT30](https://admin.sensirion.com/media/documents/213E6A3B/63A5A569/Datasheet_SHT3x_DIS.pdf) 和 [BH1750](https://atta.szlcsc.com/upload/public/pdf/source/20160723/1469258984787.pdf) 的地址脚假定接低电平。上拉、电容、外设电流和价格均为可复现的估算条件。详见[传感器程序与验证说明](firmware/README.md)。

本阶段尚未打样、烧录或实物测试。加工前要核对所购模块的引脚与跨距、天线净空、孔位装配、供电余量、总线上拉与板厂工艺。

## 可重复测试

可先用两个内置样例进行[原生 EDA 检查](docs/eda.md)，无需先生成版本。要核对某个已保存的版本，在命令末尾追加该版本 ID。

```sh
node scripts/verify-native.mjs
```

以下检查默认不访问外部模型。

```sh
node --test test/*.test.mjs
python -B firmware/test_sensor.py -v
node scripts/benchmark.mjs
```

第一条运行 Node 单元与工作流测试，第二条使用 Python 3 模拟传感器总线，第三条在本地执行四步需求评测并把报告写入 `artifacts/`。仓库默认忽略本机工程、密钥配置和运行报告。

[嘉立创 EDA AI 驱动硬件开发工具生态热身赛](https://oshwhub.com/activities/ai-hardware-tool-ecosystem) · AI Agent 赛道
