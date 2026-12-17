import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildFab, checkFab } from '../src/fab.mjs'
import { plan } from '../src/planner.mjs'

const pad = (number, x, y, net = 'A') => ({ number, x, y, net, drill: 1, diameter: 1.6 })
const wire = (net, layer, points) => ({ net, layer, points, width: 0.2 })
const result = (b, key) => checkFab(b).find(r => r.id === 'fab-' + key)

function fixture() {
  return {
    widthMm: 30, heightMm: 20,
    components: [{
      ref: 'J1', value: 'A&B <test>', footprint: 'header', body: { x: 4, y: 4, width: 22, height: 7 },
      pads: [pad(1, 5, 5), pad(2, 15, 10), pad(3, 25, 5), pad(4, 15, 5, null)],
    }],
    holes: [{ id: 'H1', x: 3, y: 17, drill: 2.1 }],
    traces: [wire('A', 'top', [[5,5], [15,10]]), wire('A', 'bottom', [[15,10], [25,5]])],
  }
}

test('PTH 连接两面，导出铜、阻焊、钻孔、闭合板框与装配图', () => {
  const b = fixture()
  const copy = structuredClone(b)
  assert.ok(checkFab(b).every(row => row.ok))
  const files = buildFab(b)
  assert.deepEqual(b, copy)
  assert.deepEqual(buildFab(b), files)
  for (const ext of ['GTL', 'GBL', 'GTS', 'GBS', 'GKO']) {
    assert.match(files['WishPCB.' + ext], /%FSLAX46Y46\*%\n%MOMM\*%/)
    assert.ok(files['WishPCB.' + ext].endsWith('M02*\n'))
  }
  for (const ext of ['GTL', 'GBL']) {
    assert.equal(files['WishPCB.' + ext].match(/D03\*/g).length, 4)
    assert.equal(files['WishPCB.' + ext].match(/D01\*/g).length, 1)
  }
  assert.match(files['WishPCB.GTL'], /X5000000Y15000000D02\*\nX15000000Y10000000D01\*/)
  assert.match(files['WishPCB.GBL'], /X15000000Y10000000D02\*\nX25000000Y15000000D01\*/)
  assert.match(files['WishPCB.GTS'], /FilePolarity,Negative/)
  assert.match(files['WishPCB.GBS'], /C,1\.700000\*/)
  assert.match(files['WishPCB.GKO'], /X0Y20000000D02\*[\s\S]*X0Y20000000D01\*\nM02/)
  assert.match(files['WishPCB-PTH.drl'], /X5\.000000Y15\.000000/)
  assert.match(files['WishPCB-NPTH.drl'], /T1C2\.100000[\s\S]*X3\.000000Y3\.000000/)
  assert.match(files['assembly.svg'], /A&amp;B &lt;test&gt;/)
  assert.ok(!Object.hasOwn(files, 'WishPCB.GTO'), '旧版工程文件清单保持兼容')
})

test('密集混合载板的顶面丝印避开扩窗、安装孔和板边，保留位号和极性标记', () => {
  const { board } = plan({ controller: 'xiao', temperature: true, pressure: true, motion: true, light: true,
    display: true, clock: true, led: true, button: true, budgetCny: 200, models: ['SHT30'] })
  const files = buildFab(board)
  const gerber = files['WishPCB.GTO']
  assert.match(gerber, /%TF.FileFunction,Legend,Top\*%/)
  assert.match(gerber, /%ADD10C,0\.150000\*%/)
  assert.match(gerber, /M02\*\n$/)
  assert.match(files['README.txt'], /未印位号：无。未印三角：无/)
  assert.match(files['assembly.svg'], /1 · K · GND.*2 · A · LED_A/)
  const openings = [...board.holes, ...board.components.flatMap(c => c.pads)]
  let head, count = 0
  for (const [, x, y, command] of gerber.matchAll(/X(-?\d+)Y(-?\d+)D0([12])\*/g)) {
    const point = [Number(x)/1e6, board.heightMm - Number(y)/1e6]
    assert.ok(Math.min(...point, board.widthMm - point[0], board.heightMm - point[1]) >= 0.375)
    if (command === '1') {
      const [u, v] = head, dx = point[0] - u, dy = point[1] - v
      for (const p of openings) {
        const t = Math.max(0, Math.min(1, ((p.x - u)*dx + (p.y - v)*dy)/(dx*dx + dy*dy)))
        const gap = Math.hypot(p.x - u - t*dx, p.y - v - t*dy) - (p.diameter ?? p.drill)/2 - 0.05 - 0.075
        assert.ok(gap >= 0.2, '丝印至开窗净距不足 0.2 mm')
      }
      count++
    }
    head = point
  }
  assert.ok(count > board.components.length * 10)
})

test('同网折线几何相交时，同层接通，异层无焊盘时断路', () => {
  const b = fixture()
  b.components[0].pads.splice(1, 1)
  assert.equal(result(b, 'connect').ok, false)
  assert.throws(() => buildFab(b), /未连至/)
  b.traces[1].layer = 'top'
  assert.equal(result(b, 'connect').ok, true)
  b.traces.push(wire('A', 'top', [[10,6], [10,11]]))
  assert.ok(result(b, 'connect').ok)
  b.traces[2].layer = 'bottom'
  assert.ok(!result(b, 'connect').ok)
})

test('异网线段相交与 NC 焊盘短接均报警，上下层交叉允许', () => {
  const b = fixture()
  b.components[0].pads.push(pad(5, 10, 3, 'B'), pad(6, 10, 14, 'B'))
  b.traces.push(wire('B', 'top', [[10,3],[10,14]]))
  assert.match(result(b, 'space').detail, /短接/)
  b.traces[2].layer = 'bottom'
  assert.ok(checkFab(b).every(row => row.ok))
  b.traces[0].points.splice(1, 0, [15,5])
  assert.match(result(b, 'space').detail, /J1\.4/)
})

test('检测平行走线间距，精确阈值允许通过', () => {
  const b = fixture()
  b.traces = [wire('A', 'top', [[7,12], [19,12]]), wire('B', 'top', [[8,12.4], [18,12.4]])]
  assert.ok(result(b, 'space').ok)
  b.traces[1].points[1][1] = 12.399
  assert.match(result(b, 'space').detail, /0\.199 mm/)
  assert.match(result(b, 'connect').detail, /没有焊盘/)
})

test('检查钻孔、边距、焊环、阻焊桥和机械孔下方走线', () => {
  const b = fixture()
  b.traces[0].width = 0.19
  b.components[0].pads[0].drill = 1.3
  b.components[0].pads.push(pad(5, 16.7, 5, null))
  b.holes.push({ id: 'H2', x: 10, y: 7.5, drill: 1 }, { id: 'H3', x: 29, y: 8, drill: 1.5 })
  assert.match(result(b, 'line').detail, /线宽.*焊环/)
  assert.match(result(b, 'edge').detail, /H3 .*H2/)
  assert.match(result(b, 'space').detail, /阻焊桥/)
  assert.throws(() => buildFab(b), RangeError)
})

test('无效坐标、层或孔径不能被误报为检查通过', () => {
  for (const bad of [NaN, Infinity, '5']) {
    const b = fixture()
    b.traces[0].points[0][0] = bad
    assert.equal(result(b, 'input').ok, false)
  }
  const b = fixture()
  b.traces[0].layer = 'inner'
  assert.throws(() => buildFab(b), RangeError)
  b.holes[0].drill = -1
  assert.equal(result(b, 'input').ok, false)
})
