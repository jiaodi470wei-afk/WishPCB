import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual as same } from 'node:util'
import { parseWish } from '../src/intent.mjs'
import { plan, Conflict, checkDesign } from '../src/planner.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const providers = ['local', 'openai', 'deepseek', 'qwen']
const spec = { temperature: true, widthMm: 50, heightMm: 35, quantity: 100, budgetCny: 30 }
const scenarios = [
  { id: 'create', input: '做一块 USB-C 供电的温湿度监测板，尺寸 50 × 35 mm，100 套单板物料费不超过 30 元。',
    expected: { intent: spec, status: 'accepted', light: false } },
  { id: 'add-light', input: '加一个光照传感器，板框、安装孔和 USB-C 接口位置不变。',
    expected: { intent: { light: true, moveUsb: false, moveHoles: false }, status: 'accepted', light: true } },
  { id: 'locked-usb', input: '把 USB-C 接口向右移动 3 mm',
    expected: { intent: { moveUsb: true }, status: 'usb-locked', light: true } },
  { id: 'remove-light', input: '移除光照传感器',
    expected: { intent: { light: false }, status: 'accepted', light: false } },
]
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function git(...args) {
  try {
    return execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch { return null }
}

async function version() {
  const files = ['scripts/benchmark.mjs', 'src/intent.mjs', 'src/planner.mjs', 'src/catalog.mjs', 'src/layout.mjs', 'src/fab.mjs']
  const sources = await Promise.all(files.map(name => readFile(join(root, name), 'utf8')))
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const status = git('status', '--porcelain')
  return { package: pkg.version, node: process.version, gitCommit: git('rev-parse', 'HEAD'),
    dirty: status === null ? null : Boolean(status), sourcesSha256: hash(sources), tasksSha256: hash(scenarios) }
}

function selectProviders(argv) {
  if (!argv.length) return ['local']
  const list = []
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i + 1]
    if (argv[i] !== '--provider' || !providers.includes(name) || list.includes(name)) {
      throw new Error('用法为 node scripts/benchmark.mjs [--provider local|openai|deepseek|qwen]，每家至多一次。')
    }
    list.push(name)
  }
  return list
}

// 独立核对原有对象和网络。只看 light 标志或规划器自己的 locks 结果会漏掉错误改版。
function inspect(state, first, scenario) {
  const { board, bom, checks } = state
  const { light } = scenario.expected
  const refs = board.components.map(c => c.ref)
  const traces = board.traces.map(t => t.id).sort()
  const headers = light ? ['J1', 'J2'] : ['J1']
  const nets = ['GND', '3V3', 'SDA', 'SCL']
  const links = board.traces.map(t=>t.net).sort()
  const expectedTraces = headers.flatMap(()=>nets).sort()
  const original = first ?? state
  const reviewed = checkDesign(board, state.spec, first?.board)
  const fixed = {
    ...board,
    components: board.components.filter(c => c.ref !== 'J2'),
    traces: board.traces.filter(t => ![t.from,t.to].some(p=>p?.startsWith('J2.'))),
  }
  const bomRefs = bom.items.map(item => item.ref)
  const tests = {
    specification: Object.entries({...spec,light,controller:'esp32c3'}).every(([k,v])=>state.spec[k]===v),
    outline: board.widthMm === 50 && board.heightMm === 35 && board.holes.length === 4,
    components: same(refs, ['U1', ...headers]),
    traces: same(links, expectedTraces) && new Set(traces).size===traces.length,
    headerNets: headers.every(ref => {
      const header = board.components.find(c => c.ref === ref)
      return header?.value === (ref === 'J1' ? 'SHT30' : 'BH1750') && same(header.pads.map(p => p.net), nets)
    }),
    lockedObjects: same(fixed, original.board),
    bom: light ? same(bom.items.filter(item => !item.ref.startsWith('J2')), original.bom.items)
      && bomRefs.includes('J2') && bomRefs.includes('J2 外接') && bom.unit > original.bom.unit
      : same(bom, original.bom) && !bomRefs.some(r => r.startsWith('J2')),
    checks: ['locks', 'cost', 'pins', 'address'].every(id => checks.some(c => c.id === id))
      && checks.every(c => c.ok === true) && reviewed.every(c => c.ok === true),
    restored: scenario.id !== 'remove-light' || same(board, original.board),
  }
  return { tests, boardSha256: hash(board), lockedSha256: hash(fixed), refs, traces,
    bomRefs, unitCny: bom.unit, checksRun: reviewed.length }
}

function errorCategory(error) {
  if (/^请在本机配置/.test(error.message)) return 'configuration'
  if (/^模型请求|^模型服务/.test(error.message)) return 'request'
  return 'invalid-response'
}

function publicModel(value, provider, env) {
  if (provider === 'local' || typeof value !== 'string' || !/^[a-zA-Z0-9_./:-]{1,128}$/.test(value)) return null
  const keyName = provider === 'qwen' ? 'DASHSCOPE_API_KEY' : provider.toUpperCase() + '_API_KEY'
  const key = env[keyName]?.trim()
  return /^sk-/i.test(value) || (key && value.includes(key)) ? null : value
}

async function step(scenario, provider, base, first, { env, fetchImpl, planner }) {
  let parsed
  try {
    parsed = await parseWish(scenario.input, { isRevision: !!base, provider, env, fetchImpl })
  } catch (error) {
    return { result: { status: errorCategory(error) }, pass: false }
  }
  // 不把服务返回的文本、请求头或异常正文写进文件。
  const { unsupported, ...intent } = parsed.intent
  const result = { source: parsed.source, model: publicModel(parsed.model, provider, env), intent }
  if (unsupported?.length || parsed.source !== provider || !same(intent, scenario.expected.intent)) {
    return { result: { ...result, status: unsupported?.length ? 'unsupported' : 'wrong-intent' }, pass: false }
  }
  const before = structuredClone(base)
  let next
  try {
    next = planner(intent, base)
    result.status = 'accepted'
  } catch (error) {
    if (!(error instanceof Conflict) || !intent.moveUsb || !/USB-C.*(?:固定|锁定)/.test(error.message)) {
      return { result: { ...result, status: 'unexpected-rejection' }, pass: false }
    }
    result.status = 'usb-locked'
    next = base
  }
  try {
    Object.assign(result, inspect(next, first, scenario))
  } catch {
    return { result: { ...result, status: 'invalid-design' }, pass: false }
  }
  result.tests.previousUnchanged = same(before, base)
  const pass = result.status === scenario.expected.status && Object.values(result.tests).every(Boolean)
  return { result, pass, next }
}

async function runProvider(provider, options) {
  const tasks = []
  let base = null, first = null
  for (const scenario of scenarios) {
    if (tasks.at(-1)?.pass === false) {
      tasks.push({ ...scenario, pass: false, result: { status: 'skipped' } })
      continue
    }
    const start = performance.now()
    const { next, result, pass } = await step(scenario, provider, base, first, options)
    tasks.push({ ...scenario, pass, result, durationMs: Math.round(performance.now() - start) })
    if (pass) {
      base = next
      first ??= structuredClone(next)
    }
  }
  const passed = tasks.filter(t => t.pass).length
  const configuredModel = provider === 'local' ? null
    : publicModel(options.env[provider.toUpperCase() + '_MODEL'], provider, options.env)
  return { provider, configuredModel, tasks, passed, pass: passed === tasks.length }
}

export async function benchmark(argv = [], {
  directory = join(root, 'artifacts'), env = process.env, fetchImpl = fetch, planner = plan,
} = {}) {
  const selected = selectProviders(argv)
  const startedAt = new Date().toISOString()
  const report = { command: ['node', 'scripts/benchmark.mjs', ...argv].join(' '),
    startedAt, testDoubles: fetchImpl !== fetch || planner !== plan, version: await version(), runs: [] }
  for (const provider of selected) report.runs.push(await runProvider(provider, { env, fetchImpl, planner }))
  report.finishedAt = new Date().toISOString()
  report.pass = report.runs.every(run => run.pass)
  await mkdir(directory, { recursive: true })
  const file = join(directory, 'benchmark-' + startedAt.replaceAll(':', '-') + '-' + randomUUID().slice(0, 8) + '.json')
  await writeFile(file, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  return { file, report }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const { file, report } = await benchmark(process.argv.slice(2))
    for (const run of report.runs) console.log(run.provider, run.passed + '/' + run.tasks.length, run.pass ? '通过' : '未通过')
    console.log('报告已保存到', relative(process.cwd(), file))
    if (!report.pass) process.exitCode = 1
  } catch {
    console.error('无法运行基准。请检查写入权限及参数 --provider local|openai|deepseek|qwen，每家至多一次。')
    process.exitCode = 1
  }
}
