import { fileURLToPath, pathToFileURL } from 'node:url'
import { generate } from '../src/store.mjs'
import { Conflict } from '../src/planner.mjs'

// The host controls the requirement, never the executable, provider or output directory.
const workspace = fileURLToPath(new URL('../workspace/', import.meta.url))
const maxBytes = 32 * 1024
const allowed = new Set(['prompt', 'intent', 'parent'])
const failure = (code, error) => ({ ok: false, code, error })

async function readRequest(args, stream) {
  if (args.length > 1) throw new Error()
  if (args.length === 1) {
    if (Buffer.byteLength(args[0]) > maxBytes) throw new Error()
    return args[0]
  }
  if (stream.isTTY) throw new Error()
  const chunks = []
  let bytes = 0
  for await (const part of stream) {
    bytes += part.length
    if (bytes > maxBytes) throw new Error()
    chunks.push(part)
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
}

// Only the caller of this module can inject an isolated workspace for tests.
// No properties from the input JSON are ever forwarded as generator options.
export async function runAgent(raw, options = { dir: workspace }) {
  let data
  try {
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > maxBytes) throw new Error()
    data = JSON.parse(raw.replace(/^\uFEFF/, ''))
  } catch {
    return failure('INVALID_INPUT', '请提供一个不超过 32 KiB 的 UTF-8 JSON 对象。')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).some(k => !allowed.has(k)) ||
      typeof data.prompt !== 'string' || !data.intent ||
      typeof data.intent !== 'object' || Array.isArray(data.intent) ||
      (data.parent != null && typeof data.parent !== 'string')) {
    return failure('INVALID_INPUT', '需要 prompt 原文和 intent 对象，仅可另传 parent 版本号。')
  }
  try {
    const v = await generate({
      provider: 'host', prompt: data.prompt, parent: data.parent ?? null, hostIntent: data.intent
    }, options)
    const folder = 'workspace/' + v.id + '/'
    return {
      ok: true, id: v.id, parent: v.parent, revision: v.revision,
      title:v.title, selection:v.selection, source: v.parsed.source, intent: v.parsed.intent, spec: v.spec, changes: v.changes,
      bom: { unitCny: v.bom.unit, batchCny: v.bom.batch, deltaCny: v.delta, estimated: v.bom.estimated },
      checks: v.checks.map(c => ({ id: c.id, ok: c.ok })),
      eda: v.eda, copper:v.copper,
      project: folder + 'WishPCB/WishPCB.eprj3',
      report: folder + 'report.md',
      files: Object.keys(v.files).map(path => folder + path)
    }
  } catch (e) {
    if (e instanceof Conflict) return failure('REJECTED', e.message)
    if (e.code === 'ENOENT') return failure('MISSING_FILE', '工程或必要文件不存在，请核对父版本和工程完整性。')
    return failure('GENERATION_FAILED', '生成未完成，请检查本机文件、磁盘和 EDA 环境。')
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  let result
  try {
    result = await runAgent(await readRequest(process.argv.slice(2), process.stdin))
  } catch {
    result = failure('INVALID_INPUT', '请用一个 JSON 参数或 UTF-8 标准输入传入需求，最大 32 KiB。')
  }
  process.stdout.write(JSON.stringify(result) + '\n')
  if (!result.ok) process.exitCode = 1
}
