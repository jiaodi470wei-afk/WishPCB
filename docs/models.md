# 愿板的需求解析与模型验证

默认模式 `local` 使用中文规则，可以离线运行。它支持功能组合、明确型号、板框尺寸、预算、数量、LED 限流和追加锁定。建议用阿拉伯数字，尺寸写成宽 × 高，金额写成单板物料费。遇到当前板型不支持的硬件、含义不明确或相互冲突的要求，先检查返回的 `intent.unsupported`。

本地模式有词汇与句式限制。例如“估测海拔”可由宿主推断为气压检测，本地模式会要求明确气压需求。新建板与改版都应核对解析结果再使用。

## 宿主与验收记录

使用[本项目 Skill](agent.md)时，当前大模型提供字段，模型接入无须在网页填写密钥。详见[十二步验收](validation.md)。报告中的 `hostModelDeclared` 来自宿主标注，不能独立鉴别厂商身份。离线回放固定回答、HTTP 模拟响应和宿主实际运行各自标记。现有公开记录只覆盖 OpenAI Codex 宿主，未以独立 API 评测 OpenAI、DeepSeek 或通义千问。

## 接入远程模型

服务端进程可通过下表的环境变量选择模型。请在本机凭据管理器或私有环境配置中设置密钥，避免将其粘贴进需求文本、命令行参数、仓库或录屏。订阅和 API 计费可能分属不同账户。

| provider | 密钥变量 | 模型标识变量 | 接口说明 |
| --- | --- | --- | --- |
| `openai` | `OPENAI_API_KEY` | `OPENAI_MODEL` | [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) |
| `deepseek` | `DEEPSEEK_API_KEY` | `DEEPSEEK_MODEL` | [DeepSeek JSON 输出](https://api-docs.deepseek.com/zh-cn/guides/json_mode/) |
| `qwen` | `DASHSCOPE_API_KEY` | `QWEN_MODEL` | [千问结构化输出](https://help.aliyun.com/zh/model-studio/qwen-structured-output)，使用[北京地域共享域名](https://help.aliyun.com/zh/model-studio/base-url) |

选择支持 Chat Completions JSON Object 的模型。DeepSeek 和千问适配器会关闭思考模式，所选版本需支持该选项。设置模型标识时优先选择有固定快照的版本。使用远程模式会向对应厂商发送本轮需求和解析指令，可能产生 API 费用。请求不包含工程文件、上轮对话或其他厂商的密钥。配置缺失、请求失败或返回内容无法解析时，程序会报告错误并终止该轮测试。

`parseWish(text, { isRevision, provider, model })` 只返回本轮提及的字段和来源。可用 `model` 显式覆盖模型标识变量。对于改版，应传入 `isRevision: true`，再用 `plan(intent, base)` 核验原版锁定项。返回的 `model` 优先记录厂商响应中的标识，若厂商未提供则采用请求参数。

## 重放同一组任务

在项目根目录执行下列命令，默认使用本地规则，全程无需 API 密钥。

```powershell
node scripts/benchmark.mjs
```

若已配置密钥并同意产生 API 费用，使用 `--provider` 指定厂商。每家至多调用四次，不自动重试。可以在同一条命令中多次指定不同厂商。例如，以下命令分别演示指定一家与横向对比，按需选择一条运行。

```powershell
node scripts/benchmark.mjs --provider deepseek
node scripts/benchmark.mjs --provider local --provider openai --provider deepseek --provider qwen
```

| 顺序 | 任务 | 通过条件 |
| --- | --- | --- |
| 1 | 设计温湿度板 | 50 × 35 mm，100 套，物料预算 30 元，U1、J1 及四条基础走线通过检查 |
| 2 | 增加光照传感器 | 原板框、安装孔、器件和走线逐项一致，增加 J2 对应的四条支路及物料 |
| 3 | USB-C 右移 3 mm | 明确解析出移位请求，规划器因 USB-C 锁定而拒绝，完整保留第 2 步状态 |
| 4 | 移除光照传感器 | 板上对象和 BOM 恢复到第 1 步，复核设计检查结果 |

每一步同时检查实际需求字段是否与预期一致。某一步未通过时，该厂商后续任务标记为 `skipped`，其他已指定厂商继续测试。任一厂商失败则进程退出码为 1。若第 3 步发生网络错误、其他约束冲突或无操作返回，均判为失败。

## 读取与留存结果

程序每次在 `artifacts/` 下写入一份新的 `benchmark-*.json`。文件记录运行时间、命令、Git 提交与工作区状态、源码和测试任务摘要、厂商、配置型号及每步解析器返回的模型标识。各任务的 `input`、`expected`、`result` 和 `pass` 对应输入、预期、实测和通过状态。可检查 `boardSha256` 比对全板，或查看 `lockedSha256` 比对首版保留对象。报告将错误归类，不保留 HTTP 正文、异常原文或密钥。

比较不同模型时请核对 `sourcesSha256` 与 `tasksSha256`，优先保存工作区干净的版本及厂商明确的模型快照。若 `result.model` 等于 `configuredModel`，厂商可能只返回了别名，不能据此推断内部版本。报告覆盖需求解析与规划器，不包含嘉立创 EDA 客户端运行、实际加工或电气实测。

运行 `node --test test/intent.test.mjs test/benchmark.test.mjs` 可验证本地句式、四步流程和三种接口的模拟响应。使用注入函数的报告会标记 `testDoubles: true`。本地规则及模拟响应均不能计作厂商实测通过记录。
