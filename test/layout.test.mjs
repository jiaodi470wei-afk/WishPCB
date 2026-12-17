import test from 'node:test'
import assert from 'node:assert/strict'
import { createBoard } from '../src/board.mjs'
import { materialize } from '../src/catalog.mjs'
import { checkFab } from '../src/fab.mjs'
import { layout } from '../src/layout.mjs'

const modules = ['SHT30', 'BH1750', 'BMP280', 'MPU6050', 'SSD1306', 'DS3231']

function design(controller, count, options = {}, previous = null) {
  const components = materialize({ controller, ...options }, modules.slice(0, count), previous)
  return layout({ widthMm: 50, heightMm: 35, components }, previous)
}

function verify(board) {
  assert.deepEqual(checkFab(board).filter(c => !c.ok), [])
  assert.equal(board.components[0].body.y, 0)
  assert.equal(new Set(board.traces.map(t => t.id)).size, board.traces.length)
  const pads = new Map()
  const nets = new Set()
  let connected = 0
  for (const c of board.components) {
    for (const p of c.pads) {
      if (!p.net) continue
      connected++
      nets.add(p.net)
      pads.set(c.ref + '.' + p.number, { ...p, locked: c.locked })
    }
  }
  // 每个网络是一棵树，支路两端都必须落在同名网络的真实通孔焊盘上。
  assert.equal(board.traces.length, connected - nets.size)
  const segments = []
  for (const trace of board.traces) {
    const a = pads.get(trace.from), b = pads.get(trace.to)
    assert.equal(trace.net, a.net)
    assert.equal(trace.net, b.net)
    assert.deepEqual(trace.points[0], [a.x, a.y])
    assert.deepEqual(trace.points.at(-1), [b.x, b.y])
    assert.equal(trace.locked, a.locked && b.locked)
    for (let i = 1; i < trace.points.length; i++) {
      const [x, y] = trace.points[i-1], [u, v] = trace.points[i]
      const dx = u-x, dy = v-y
      assert.ok(dx || dy)
      assert.ok(!dx || !dy || Math.abs(Math.abs(dx)-Math.abs(dy)) < 1e-7)
      // 同层同网短接是合法的，但不应在同一直线上重复绘制铜线。
      const slope = dx === 0 ? Infinity : Math.round(dy/dx)
      const offset = dx === 0 ? x : y-slope*x
      const bounds = (dx === 0 ? [y, v] : [x, u]).sort((a, b) => a-b)
      for (const s of segments) {
        if (s.layer !== trace.layer || s.slope !== slope || Math.abs(s.offset-offset) > 1e-7) continue
        assert.ok(bounds[1] <= s.bounds[0] || s.bounds[1] <= bounds[0], trace.id)
      }
      segments.push({ layer: trace.layer, slope, offset, bounds })
    }
  }
}

test('通用布板覆盖不同主控、纯 I²C 扩展、两排接口和独立按键与灯', () => {
  for (const controller of ['esp32c3', 'xiao', 'passive']) {
    for (const count of [1, 2, 4, 6]) {
      const board = design(controller, count)
      verify(board)
      assert.equal(board.traces.length, 4 * count)
      assert.ok(board.traces.every(t => t.locked))
      assert.deepEqual(new Set(board.traces.map(t => t.layer)), new Set(['top', 'bottom']))
    }
    if (controller !== 'passive') {
      for (const count of [0, 2, 6]) verify(design(controller, count, { led: true, button: true }))
    }
  }
})

test('异侧总线可绕过未接引脚，给定相同输入可重复生成同一板图', () => {
  const spec = {
    widthMm: 56, heightMm: 38,
    components: materialize({ controller: 'xiao', led: true }, ['BMP280', 'SSD1306'])
  }
  const original = structuredClone(spec)
  const board = layout(spec)
  verify(board)
  assert.deepEqual(spec, original)
  assert.deepEqual(layout(spec), board)
  assert.ok(board.traces.some(t => t.net === 'SDA' && t.points.length > 3))
})

test('从仅有按键的板追加首条总线和灯，旧支路不变，撤销可还原父版', () => {
  const base = design('esp32c3', 0, { button: true })
  const snapshot = structuredClone(base)
  const next = design('esp32c3', 2, { button: true, led: true }, base)
  verify(next)
  assert.deepEqual(base, snapshot)
  assert.deepEqual(next.holes, base.holes)
  assert.deepEqual(next.traces.slice(0, base.traces.length), base.traces)
  assert.ok(next.traces.slice(base.traces.length).every(t => !t.locked))
  assert.deepEqual(design('esp32c3', 0, { button: true }, next), base)
})

test('锁定首版后逐项增加指示灯、按键及四路外设，逐项移除仍可还原', () => {
  for (const controller of ['esp32c3', 'xiao']) {
    const base = design(controller, 1)
    let board = design(controller, 1, { led: true }, base)
    for (const count of [1, 2, 3, 4, 5, 4, 3, 2, 1]) {
      const next = design(controller, count, { led: true, button: true }, board)
      verify(next)
      assert.deepEqual(next.traces.filter(t => t.locked), base.traces)
      if (count === 4) {
        const ys = next.components.filter(c => c.kind === 'header').map(c => c.y)
        assert.equal(new Set(ys).size, 1)
      }
      board = next
    }
    const buttonOnly = design(controller, 1, { button: true }, board)
    verify(buttonOnly)
    assert.deepEqual(design(controller, 1, {}, buttonOnly), base)
  }
})

test('依据坐标继承老工程走线，移除非锁定的接口时仅重连受影响网络', () => {
  const legacy = createBoard({ light: true })
  const before = structuredClone(legacy)
  const next = design('esp32c3', 3, {}, legacy)
  assert.deepEqual(legacy, before)
  assert.deepEqual(next.traces.slice(0, legacy.traces.length), legacy.traces)
  assert.deepEqual(next.components[0].pads, legacy.components[0].pads)
  const components = materialize({ controller: 'esp32c3' }, ['SHT30', 'BMP280'], next)
  const reduced = layout({ ...next, components }, next)
  assert.deepEqual(checkFab(reduced).filter(c => !c.ok), [])
  assert.deepEqual(reduced.traces.slice(0, 4), legacy.traces.slice(0, 4))
  assert.ok(reduced.traces.every(t => !t.id.includes('J2')))
  assert.deepEqual(reduced.components.find(c => c.ref === 'J3'), next.components.find(c => c.ref === 'J3'))
})

test('放不下、位号重复、修改板框或切断锁定走线时明确失败', () => {
  const board = design('esp32c3', 1)
  const { components } = board
  assert.throws(() => layout({ ...board, widthMm: 20 }), /板框/)
  assert.throws(() => layout({ ...board, components: [...components, components[1]] }), /位号/)
  assert.throws(() => layout({ ...board, heightMm: 37 }, board), /锁定/)
  assert.throws(() => layout({ ...board, components: [components[0]] }, board), /锁定/)
  const broken = structuredClone(board)
  broken.components[1].pads[0].net = null
  assert.throws(() => layout(broken, board), /锁定/)
})
