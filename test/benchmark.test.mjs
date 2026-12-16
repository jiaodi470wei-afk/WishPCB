import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { benchmark } from '../scripts/benchmark.mjs'
import { plan, Conflict } from '../src/planner.mjs'

async function run(t, argv = [], options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'wishpcb-bench-'))
  t.after(async () => {
    for (const name of await readdir(directory)) await unlink(join(directory, name))
    await rmdir(directory)
  })
  const { report, file } = await benchmark(argv, { directory, env: {}, ...options })
  assert.deepEqual((await readdir(directory)).map(name => join(directory, name)), [file])
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), report)
  return report
}

const expected = [
  { temperature: true, widthMm: 50, heightMm: 35, budgetCny: 30, quantity: 100 },
  { light: true, moveHoles: false, moveUsb: false },
  { moveUsb: true },
  { light: false },
]
const secret = 'not-a-live-test-key'
const env = { OPENAI_API_KEY: secret, OPENAI_MODEL: 'configured-alias' }
const response = intent => ({ ok: true, json: async () => ({
  model: 'resolved-snapshot',
  choices: [{ message: { content: JSON.stringify(intent) }, finish_reason: 'stop' }],
}) })

test('默认离线运行四步，只写一份含输入、版本、期望与实际结果的报告', async t => {
  const report = await run(t, [], { env: new Proxy({}, { get: () => assert.fail('本地模式访问了环境变量') }) })
  assert.equal(report.command, 'node scripts/benchmark.mjs')
  assert.equal(report.testDoubles, false)
  assert.equal(report.pass, true)
  assert.match(report.version.sourcesSha256, /^[a-f0-9]{64}$/)
  assert.ok(Date.parse(report.finishedAt) >= Date.parse(report.startedAt))
  assert.deepEqual(report.runs.map(r => r.provider), ['local'])
  const [runLocal] = report.runs
  assert.equal(runLocal.passed, 4)
  assert.deepEqual(runLocal.tasks.map(task => task.result.intent), expected)
  const [first, added, rejected, removed] = runLocal.tasks.map(task => task.result)
  assert.equal(added.traces.length - first.traces.length, 4)
  assert.deepEqual(added.refs, ['U1', 'J1', 'J2'])
  assert.equal(rejected.status, 'usb-locked')
  assert.equal(added.lockedSha256, first.lockedSha256)
  assert.equal(added.boardSha256, rejected.boardSha256)
  assert.equal(removed.boardSha256, first.boardSha256)
  assert.equal(removed.unitCny, first.unitCny)
})

test('两家重放同一组任务，显式远程模式记录响应型号（模拟响应）', async t => {
  let count = 0
  const report = await run(t, ['--provider', 'local', '--provider', 'openai'], {
    env, fetchImpl: async () => response(expected[count++]),
  })
  assert.equal(count, 4)
  assert.equal(report.testDoubles, true)
  assert.equal(report.pass, true)
  const [local, remote] = report.runs
  assert.deepEqual(remote.tasks.map(t => t.input), local.tasks.map(t => t.input))
  assert.equal(remote.configuredModel, 'configured-alias')
  assert.ok(remote.tasks.every(t => t.result.model === 'resolved-snapshot' && t.result.source === 'openai'))
  assert.ok(!JSON.stringify(report).includes(secret))
})

test('远程错误不回退，不记录请求密钥、异常正文或服务输出', async t => {
  for (const [reason, suppliedEnv, fetchImpl] of [
    ['configuration', {}, async () => assert.fail('未配置时禁止请求')],
    ['request', env, async () => { throw new Error('remote-raw-error ' + secret) }],
    ['invalid-response', env, async () => response({ command: 'remote-raw-error' })],
    ['unsupported', env, async () => response({ unsupported: ['remote-raw-error'] })],
    ['unsupported', env, async () => response({ light: true })],
    ['wrong-intent', env, async () => response({ ...expected[0], moveUsb: false })],
  ]) {
    const report = await run(t, ['--provider', 'openai'], { env: suppliedEnv, fetchImpl })
    assert.equal(report.pass, false)
    assert.deepEqual(report.runs[0].tasks.map(i => i.result.status), [reason, 'skipped', 'skipped', 'skipped'])
    assert.ok(!JSON.stringify(report).includes(secret))
    assert.ok(!JSON.stringify(report).includes('remote-raw-error'))
  }
})

test('冲突须由 USB 锁触发，普通拒绝、异常和直接返回原版均不算通过', async t => {
  for (const onMove of [
    () => { throw new Conflict('预算超限') },
    () => { throw new Error('USB-C 已锁定') },
    base => base,
    base => { base.spec.budgetCny++; throw new Conflict('USB-C 已锁定') },
  ]) {
    const planner = (intent, base) => intent.moveUsb ? onMove(base) : plan(intent, base)
    const report = await run(t, [], { planner })
    assert.equal(report.pass, false)
    assert.equal(report.runs[0].passed, 2)
  }
})

test('发现锁定对象漂移、漏走线和 BOM 未更新时拒绝改版', async t => {
  for (const [field, mutate] of [
    ['lockedObjects', ({ board }) => { board.holes[0].x++ }],
    ['traces', ({ board }) => { board.traces.pop() }],
    ['bom', ({ bom }) => { bom.items.pop() }],
  ]) {
    const planner = (intent, base) => {
      const next = plan(intent, base)
      if (intent.light) mutate(next)
      return next
    }
    const report = await run(t, [], { planner })
    assert.equal(report.pass, false)
    assert.equal(report.runs[0].tasks[1].result.tests[field], false)
  }
})

test('拼写错误、重复厂商或额外参数在任何请求之前失败', async () => {
  const fetchImpl = async () => assert.fail('不应触发远程调用')
  for (const args of [['--provider'], ['--provider', 'typo'], ['--key', secret],
    ['--provider', 'openai', '--provider', 'openai']]) {
    await assert.rejects(benchmark(args, { env, fetchImpl }), error =>
      error.message.includes('用法') && !error.message.includes(secret))
  }
})
