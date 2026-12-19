# WishPCB 0.2 验收与复现

这里保留 0.2 的宿主运行记录。新版本的四次宿主输入、十四次本地输入、原生检查及逐版复算方法见 [0.3 开发与复验](engineering-03.md)。

[原始运行报告](host-run.json) · [验收脚本](../scripts/acceptance.mjs) · [本轮源码](https://github.com/jiaodi470wei-afk/WishPCB/tree/ffc548a7d27b5a7cdbd395efd67791b03c1281cd) · [模型接入](agent.md)

2026 年 12 月 17 日 18:52–18:56（UTC+8），在干净的 Git 工作区和独立的空工程目录，使用 Node.js v24.15.0 和嘉立创 EDA 专业版 4.1.126.e878aa07 运行。12 个步骤达到预期。其中 10 个步骤生成独立工程，2 个步骤拒绝冲突。

**实际模型为 OpenAI Codex（GPT-6 宿主）**。本次由交互会话中的模型将 12 个样例请求转换成结构化意图，一次送入验收脚本，再逐步生成。模型没有直接输出 PCB 坐标、价格或检查结论。脚本没有调用单独的厂商 API。报告按会话可辨认的产品和代际标注，未取得服务端快照编号或厂商独立签名。`hostModelDeclared` 和标准输入可以由调用者指定，不能单独用来鉴别来源。未验证其他模型厂商。

## 预期和实测

| 步骤 | 本次预期与结果 | 单板估算（元） | 焊盘 / 铜线段 | ERC / DRC |
| --- | --- | ---: | ---: | ---: |
| expander | 无主控，J0 输入，外接 BH1750、MPU6050 | 13.70 | 12 / 8 | 0 / 0 |
| controls | XIAO RP2040，按键、红灯及 470 Ω 电阻 | 33.61 | 20 / 15 | 0 / 0 |
| station | 联网登山板，选 ESP32-C3 和 BME280 | 24.60 | 20 / 4 | 0 / 0 |
| screen | 保留原器件与 4 条走线，加 SSD1306 接口 | 34.55 | 24 / 8 | 0 / 0 |
| lock | 要求 USB-C 右移 3 mm，拒绝且父版不变 | — | — | — |
| undo | 从 screen 移除屏幕，板图和 BOM 恢复初版 | 24.60 | 20 / 4 | 0 / 0 |
| ambient | 明暗感应，GL5528、两只固定电阻与 100 nF 电容 | 13.04 | 24 / 20 | 0 / 0 |
| night | 加红灯并限制到 2 mA，选 910 Ω | 13.20 | 28 / 29 | 0 / 0 |
| limit | 上限改成 1 mA，板图只改 R1 到 1.8 kΩ | 13.20 | 28 / 29 | 0 / 0 |
| freeze | 追加锁定 R1、D1 和全部既有走线 | 13.20 | 28 / 29 | 0 / 0 |
| conflict | 再要求降至 0.6 mA，拒绝改动已锁定的 R1 | — | — | — |
| key | 保持所有既有铜线，加 SW1 到 GPIO6 | 13.45 | 30 / 37 | 0 / 0 |

每个工程的原理图与 PCB 网表、孔位、几何和锁定状态均与设计匹配。另逐项核对原生 Gerber、PTH、NPTH、IPC-D-356A、坐标和物料。每份包附有原生 PNG 与 PDF 原理图。焊盘数不含四个机械孔，铜线段按折线拆段统计。工程格式、规则检查和制造数据一致性不代表已经打样、通电或通过板厂 DFM。

## 亲自重做

1. 在安装 Node.js 22 或更高版本的电脑打开这个仓库，进入项目根目录。需要原生复验时启动嘉立创 EDA 专业版，执行 `lceda-pro doctor`，核对连接、版本和本地工程访问。详见[客户端条件](eda.md)。
2. 在 Codex 宿主中使用本项目的 `$wishpcb`，让它执行 `node scripts/acceptance.mjs --extended --tasks`。宿主应只根据这 12 条请求及 [Skill 字段](../.agents/skills/wishpcb/SKILL.md)生成同序的意图数组。任务标识用于关联父子版本，数组内无需传父版 ID。
3. 用 UTF-8 标准输入将数组传给下面的命令。这里记录本轮实际标注，复测要改成正在使用的宿主及版本。`--isolated` 把所有结果放入独立目录，不改变日常工作台历史。

```sh
node scripts/acceptance.mjs --extended --isolated --stdin --host-model=OpenAI/Codex-GPT-6 --native
```

无模型时可执行下列命令。第一条用[固定回答](../examples/extended-intents.json)回放，第二条还会真实运行嘉立创原生检查。两者均标记为 `fixture-replay`。不带 `--extended` 只执行前 6 步。不要将回放计为厂商实测。

```sh
node scripts/acceptance.mjs --extended --isolated
node scripts/acceptance.mjs --extended --isolated --native
```

每次输出 `artifacts/acceptance-<UTC 时间戳>/report.json` 和按步骤命名的 ZIP。若已生成完整快照后原生检查中断，可用 `node scripts/acceptance.mjs --extended --resume=acceptance-时间戳 --native` 重新核对现有快照，记录为 `existing-snapshots`。失败前尚未完成全部生成时请重跑。

## 如何核对结果

- `task.prompt`、`task.models` / `task.reject` 和 `request.intent` 是输入、预期和宿主回答。两个拒绝步骤的 `ok=false` 是工程未生成，验收要求错误原因匹配且目录列表、父版文件不变。
- 比较 `tasksSha256`、每步 `boardSha256`、选型、成本和原生检查状态。station 与 undo 的板图哈希应相同。脚本还会逐字节检查恢复后的原理图、PCB、BOM 及制造预览。报告与选型说明允许不同。
- 不同运行的版本 ID、时间、原生导出元数据和 ZIP 摘要可能不同。`zipSha256` 用于传输时核对同一份文件。`responsesSha256` 会受 JSON 属性顺序影响，判断语义一致性请按字段比较。
- 本次公开运行的 `report.json` SHA-256 为 `b0ba0fb12863505bde6ff820ad707443aba614b559d374db7e622e8d05732b64`。原文、工程 ID 和哈希只涉及公开样例。

## 在专业版打开图纸

2026 年 12 月 18 日用工作台本地规则新建了两组工程，在嘉立创 EDA 专业版 4.1.126 半离线模式下复验。下表记录这一轮的工程结果，不计入 12 月 17 日的模型运行次数。七个版本的 ERC 和 DRC 均为 0，网表、几何、锁定状态与制造数据均通过核对。

| 设计与改动 | 单板估算（元） | 金属化焊盘 | 铜线段 |
| --- | ---: | ---: | ---: |
| 明暗 V1，光敏分压和滤波 | 13.04 | 24 | 20 |
| 明暗 V2，加红灯和 910 Ω 电阻 | 13.20 | 28 | 29 |
| 明暗 V3，限流电阻改为 1.8 kΩ | 13.20 | 28 | 29 |
| 明暗 V4，锁定 R1、D1 和已有走线 | 13.20 | 28 | 29 |
| 明暗 V5，保留锁定项，增加按键 | 13.45 | 30 | 37 |
| 小车 V1，光照、姿态和实时时钟接口 | 21.05 | 16 | 12 |
| 小车 V2，加气压接口，单板预算调整至 27 元 | 26.45 | 20 | 16 |

明暗板使用[逐版需求](../README.md#验证一次只改电阻的改版)。五个版本各自的四份嘉立创源文件与前一天的 ambient、night、limit、freeze、key 逐字节一致。小车板可用下列两句话复现，第二次在首版上改版。

> 给小车做一块无主控的 I²C 扩展板，能测光照和姿态，带实时时钟，53 × 34 mm，单板预算 25 元。
>
> 增加气压检测。单板预算改为 27 元，已有走线保持不变。

在工作台点击「用 EDA 打开副本」，或运行 `node src/cli.mjs open <版本号>`。检查 P1 和 PCB1 后，使用 `node scripts/export.mjs <版本号> --native` 对原快照独立复验并生成工程包。此流程不会合并手工编辑，也不包括实物测试。
