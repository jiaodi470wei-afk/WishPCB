import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readdir, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { runAgent } from '../scripts/agent.mjs'
import { loadDesign, readFiles } from '../src/store.mjs'
import { locked } from '../src/planner.mjs'

const initial = {
  prompt: '做一块 USB-C 供电的温湿度监测板，尺寸 ５０ × ３５ mm，100 套单板物料费不超过 30 元。',
  intent: { temperature: true, widthMm: 50, heightMm: 35, quantity: 100, budgetCny: 30 }
}
const light = {
  prompt: '新增光照传感器，板框、安装孔和 USB-C 接口位置不变。',
  intent: { light: true, moveUsb: false, moveHoles: false }
}
async function isolated(t) {
  const dir = await mkdtemp(join(tmpdir(), 'wishpcb-agent-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const verify = async () => ({ available: false, ok: false, files: [], detail: '离线测试' })
  const send = obj => runAgent(JSON.stringify(obj), { dir, verify })
  return { dir, send }
}

test('宿主意图生成真实文件，新增光照只改相关对象，反向改版恢复初始板图', async t => {
  const { dir, send } = await isolated(t)
  const first = await send(initial)
  assert.equal(first.ok, true)
  assert.equal(first.source, 'host')
  assert.equal(first.parent, null)
  assert.equal(first.eda.available, false)
  assert.deepEqual(first.intent, initial.intent)
  assert.equal(first.project, 'workspace/' + first.id + '/WishPCB/WishPCB.eprj3')
  const base = await loadDesign(first.id, dir)
  assert.equal(base.prompt, initial.prompt)
  const files = await readFiles(base, dir)
  for (const path of ['WishPCB/WishPCB.eprj3', 'WishPCB/sch/Schematic1/P1.esch2',
    'WishPCB/pcb/PCB1.epcb2', 'BOM.csv', 'fab/WishPCB.GTL', 'report.md']) {
    assert.ok(files[path].length > 0)
    assert.ok(first.files.includes('workspace/' + first.id + '/' + path))
  }
  const next = await send({ ...light, parent: first.id })
  assert.equal(next.ok, true)
  assert.equal(next.parent, first.id)
  assert.equal(next.spec.light, true)
  assert.ok(next.bom.estimated && next.bom.deltaCny > 0)
  assert.ok(next.checks.length > 0 && next.checks.every(c => c.ok))
  const changed = await loadDesign(next.id, dir)
  assert.deepEqual(locked(changed.board), locked(base.board))
  assert.equal(changed.board.traces.length, base.board.traces.length + 4)
  assert.ok(changed.board.components.some(c => c.ref === 'J2'))
  const back = await send({ parent: next.id, prompt: '移除光照传感器', intent: { light: false } })
  assert.deepEqual((await loadDesign(back.id, dir)).board, base.board)
  assert.deepEqual(await readFiles(base, dir), files)
})

test('宿主不能遗漏、逆转或重写约束，失败不产生新版本', async t => {
  const { dir, send } = await isolated(t)
  const first = await send(initial)
  const before = await readFile(join(dir, first.id, 'sha256.txt'))
  for (const change of [
    { prompt: '把 USB-C 接口向右移动 3 mm', intent: { moveUsb: true } },
    { prompt: '预算降到 10 元', intent: { budgetCny: 10 } },
    { prompt: '安装孔向右移动，增加光照', intent: { light: true } },
    { prompt: '不增加光照模块', intent: { light: true } },
    { prompt: '增加光照传感器', intent: { light: true, quantity: 80 } },
    { prompt: '加装 OLED 屏幕', intent: { unsupported: ['暂不支持 OLED'] } },
    { prompt: ' ', intent: { light: true } },
    { prompt: '加光照' + '。'.repeat(2000), intent: { light: true } },
    { ...light, intent: { ...light.intent, code: 'unexpected' } },
    { ...light, intent: { ...light.intent, light: 'true' } }
  ]) {
    const result = await send({ ...change, parent: first.id })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'REJECTED')
  }
  assert.deepEqual(await readdir(dir), [first.id])
  assert.deepEqual(await readFile(join(dir, first.id, 'sha256.txt')), before)
})

test('禁止选择输出路径、外部服务或任意父目录，失败不泄露本机路径', async t => {
  const { dir, send } = await isolated(t)
  for (const extra of [
    { dir: '..' }, { provider: 'openai' }, { parent: '../outside' }, { parent: 1 },
    { parent: 'v1-000000000000' }, { options: {} }, { verify: false },
    JSON.parse('{"__proto__":{}}')
  ]) {
    const result = await send({ ...initial, ...extra })
    assert.equal(result.ok, false)
    assert.equal(JSON.stringify(result).includes(dir), false)
  }
  assert.deepEqual(await readdir(dir), [])
})

test('命令行单参数和标准输入均只输出一条 JSON，校验失败退出码为 1', () => {
  const script = fileURLToPath(new URL('../scripts/agent.mjs', import.meta.url))
  const unsupported = JSON.stringify({ prompt: '加装 OLED', intent: { unsupported: ['不支持显示屏'] } })
  for (const [args, input, code] of [
    [[unsupported], '', 'REJECTED'], [[], '\uFEFF' + unsupported + '\n', 'REJECTED'],
    [['{}', '{}'], '', 'INVALID_INPUT'], [[], 'not-json', 'INVALID_INPUT'],
    [[], 'x'.repeat(32769), 'INVALID_INPUT'], [[], Buffer.from([0xff]), 'INVALID_INPUT']
  ]) {
    const r = spawnSync(process.execPath, [script, ...args], { input, encoding: 'utf8', timeout: 10000 })
    assert.equal(r.status, 1)
    assert.equal(r.stderr, '')
    assert.equal(r.stdout.trim().split('\n').length, 1)
    assert.equal(JSON.parse(r.stdout).code, code)
  }
})
