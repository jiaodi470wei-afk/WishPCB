# 愿板的需求解析与模型验证

默认模式 `local` 使用中文规则，可以离线运行。它适用于温湿度载板、光照接口、板框尺寸、预算、数量和安装位置变更。建议用阿拉伯数字，尺寸写成宽 × 高，金额写成单板物料费。遇到当前板型不支持的硬件、含义不明确或相互冲突的要求，先检查返回的 `intent.unsupported`。

本地模式有词汇与句式限制。第一版只支持 SHT30 与可选的 BH1750，不能把任意一句产品描述自动变为可生产电路。新建板与改版都应核对解析结果再使用。

## 接入远程模型

服务端进程可通过下表的环境变量选择模型。请在本机凭据管理器或私有环境配置中设置密钥，避免将其粘贴进需求文本、命令行参数、仓库或录屏。订阅和 API 计费可能分属不同账户。

| provider | 密钥变量 | 模型标识变量 | 接口说明 |
| --- | --- | --- | --- |
| `openai` | `OPENAI_API_KEY` | `OPENAI_MODEL` | [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) |
| `deepseek` | `DEEPSEEK_API_KEY` | `DEEPSEEK_MODEL` | [DeepSeek JSON 输出](https://api-docs.deepseek.com/zh-cn/guides/json_mode/) |
| `qwen` | `DASHSCOPE_API_KEY` | `QWEN_MODEL` | [千问结构化输出](https://help.aliyun.com/zh/model-studio/qwen-structured-output)，使用[北京地域共享域名](https://help.aliyun.com/zh/model-studio/base-url) |

选择支持 Chat Completions JSON Object 的模型。DeepSeek 和千问适配器会关闭思考模式，所选版本需支持该选项。设置模型标识时优先选择有固定快照的版本。使用远程模式会向对应厂商发送本轮需求和解析指令，可能产生 API 费用。请求不包含工程文件、上轮对话或其他厂商的密钥。配置缺失、请求失败或返回内容无法解析时直接报告错误，不会偷偷切换模型。

`parseWish(text, { isRevision, provider, model })` 只返回本轮提及的字段和来源。可用 `model` 显式覆盖模型标识变量。对于改版，应传入 `isRevision: true`，再用 `plan(intent, base)` 核验原版锁定项。返回的 `model` 优先记录厂商响应中的标识，若厂商未提供则采用请求参数。

## 重放同一组任务

在项目根目录运行以下 PowerShell 片段，默认只测本地。要验证指定厂商，先设置该厂商的两个私有环境变量，再把第一行的 `local` 改为对应 provider。每轮都以新板开始，失败时保留最近一次通过的工程。

```powershell
$env:WISH_TEST_PROVIDER = 'local'
git rev-parse HEAD
@'
import { parseWish } from './src/intent.mjs'
import { plan, Conflict } from './src/planner.mjs'
const provider = process.env.WISH_TEST_PROVIDER
let base = null
for (const [text, expected] of [
  ['做一块 USB-C 供电的温湿度监测板，尺寸 50 × 35 mm，100 套单板物料费不超过 30 元。', 'base'],
  ['加一个光照传感器，板框、安装孔和 USB-C 接口位置不变。', 'light'],
  ['把 USB-C 接口向右移动 3 mm', 'locked'],
  ['移除光照传感器', 'base'],
]) {
  const parsed = await parseWish(text, { provider, isRevision: !!base })
  const { intent } = parsed
  let result
  try {
    const candidate = plan(intent, base)
    result = candidate.spec.light ? 'light' : 'base'
    base = candidate
  } catch (e) {
    if (!(e instanceof Conflict) || !intent.moveUsb || intent.unsupported?.length) throw e
    result = 'locked'
  }
  console.log(JSON.stringify({ text, ...parsed, expected, result, pass: expected === result }))
  if (result !== expected) process.exitCode = 1
}
'@ | node --input-type=module
```

提交验证材料时，保存实际代码版本、运行日期、模型版本、命令、原始输出、预期结果与偏差。上述片段覆盖需求解析和规划器。要展示完整开发链路，还须对生成的工程、制造数据和检查报告单独复核。

运行 `node --test test/intent.test.mjs` 可检查本地句式、边界条件和三种接口的模拟响应。测试不访问外部 API，不能计作厂商实测通过记录。
