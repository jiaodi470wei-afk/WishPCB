import { isDeepStrictEqual as same } from 'node:util'
import { createBoard, defaults, patchBoard, bus } from './board.mjs'
import { checkFab } from './fab.mjs'

export class Conflict extends Error {
  constructor(detail, checks = []) {
    super(detail)
    this.checks = checks
  }
}

// Sample cents, explicitly not a live quotation. Connectors and cables are included.
function costSheet(spec) {
  const rows = [
    ['U1', 'ESP32-C3 SuperMini（带排针）', 1, 1180],
    ['U1 座', '单排母座 1×8 · 2.54 mm', 2, 35],
    ['J1', '直排针 1×4 · 2.54 mm', 1, 15],
    ['J1 外接', 'SHT30 模块及连接线', 1, 795],
  ]
  if (spec.light) rows.push(['J2', '直排针 1×4 · 2.54 mm', 1, 15], ['J2 外接', 'BH1750 模块及连接线', 1, 495])
  const cents = rows.reduce((sum, [, , count, price]) => sum + count * price, 0)
  return {
    items: rows.map(([ref, name, count, price]) => ({ ref, name, count, price: price / 100, total: count * price / 100 })),
    unit: cents / 100, batch: cents * spec.quantity / 100, estimated: true
  }
}

export function locked(board) {
  return {
    size: [board.widthMm, board.heightMm],
    holes: board.holes,
    fixed: board.components.filter(c => c.ref !== 'J2'),
    routes: board.traces.filter(t => !t.id.startsWith('J2-'))
  }
}

export function checkDesign(board, spec, before) {
  const checks = []
  const check = (id, label, ok, detail) => checks.push({ id, label, ok: !!ok, detail })
  const bom = costSheet(spec)
  const sensors = board.components.filter(c => c.ref.startsWith('J'))
  const u = board.components.find(c => c.ref === 'U1')
  const addr = sensors.map(c => c.address)
  const expected = spec.light ? ['0x44', '0x23'] : ['0x44']
  const pinMapOK = u && u.pads.length === 16 && new Set(u.pads.map(p => p.number)).size === 16 &&
    same(u.pads.filter(p => p.net).map(p => [p.number, p.name, p.net]),
      [['2','GND','GND'], ['3','3V3','3V3'], ['4','GPIO4','SDA'], ['5','GPIO3','SCL']]) &&
    sensors.every(c => c.pads.length === bus.length && c.pads.every((p,i) =>
      p.number === String(i+1) && p.net === bus[i])) &&
    same(board.components.map(c=>c.ref), spec.light ? ['U1','J1','J2'] : ['U1','J1'])
  check('pins', '接口与引脚映射', pinMapOK,
    pinMapOK ? 'GPIO4 → SDA，GPIO3 → SCL。排针从 1 脚依次为 GND、3V3、SDA、SCL。' : '引脚与预定网络不符')
  check('address', 'I²C 地址', same(addr, expected), '按模块地址脚接低电平计算，当前为 ' + addr.join(' / '))
  // A declared reference envelope, not an electrical measurement.
  const ma = (spec.light ? 2 : 1) * 10
  const pull = 4700 / sensors.length
  const riseNs = 0.8473 * pull * 0.1 // 100 pF
  check('rail', '外设供电预算', ma <= 50, '按每模块预留 10 mA，合计 ' + ma + ' / 50 mA，需实测稳压器余量。')
  check('bus', '上拉与上升时间估算', riseNs <= 1000 && 3300 / pull <= 3,
    '每模块按 4.7 kΩ 上拉，总线按 100 pF 估算。等效 ' + pull + ' Ω，约 ' + Math.round(riseNs) + ' ns，目标 100 kHz。')
  check('cost', '单板物料预算', bom.unit <= spec.budgetCny,
    '样例估算 ¥' + bom.unit.toFixed(2) + '，上限 ¥' + spec.budgetCny.toFixed(2) + '，不含板费、加工及运费。')
  const inside = board.components.every(({body:b}) => b.x >= 0 && b.y >= 0 &&
    b.x + b.width <= board.widthMm && b.y + b.height <= board.heightMm)
  check('body', '器件外形', inside, inside ? '载板器件均在板框内，传感器通过线束外接。' : '器件超出板框')
  const kept = same(locked(before ?? createBoard(spec)), locked(board)) &&
    same([spec.widthMm,spec.heightMm],[board.widthMm,board.heightMm]) && board.holes.length === 4
  check('locks', '约束保护', kept, !kept ? '锁定对象已改变' : before
    ? '比对板框、4 个安装孔、U1、J1 及原始走线，均未改变。' : '锁定板框、安装孔、U1、J1 及基础走线。')
  return [...checks, ...checkFab(board)]
}

function validate(intent, base) {
  if (!intent || typeof intent !== 'object' || Array.isArray(intent)) throw new Conflict('需要明确的板卡需求')
  for (const [key, val] of Object.entries(intent)) {
    if (key === 'unsupported' && Array.isArray(val) && val.every(s => typeof s === 'string')) {
      if (val.length) throw new Conflict(val.join('。'))
    } else if (['light','temperature','moveUsb','moveHoles'].includes(key)) {
      if (typeof val !== 'boolean') throw new Conflict('开关参数类型不正确')
    } else if (['widthMm','heightMm','budgetCny','quantity'].includes(key)) {
      if (!Number.isFinite(val) || val <= 0 || val > 1000000 || (key === 'quantity' && !Number.isInteger(val)))
        throw new Conflict('尺寸、预算或数量超出允许范围')
    } else throw new Conflict('未知的需求字段，请重新描述')
  }
  if (intent.moveUsb || intent.moveHoles)
    throw new Conflict((intent.moveUsb ? 'USB-C 接口固定在 U1 上' : '安装孔已锁定') + '，本次改版不能移动它。请保留原位置。')
  if (intent.temperature === false || (!base && !intent.temperature))
    throw new Conflict('当前模板要求包含温湿度监测。请描述温湿度板，可同时选择光照检测。')
  const spec = {...(base?.spec ?? defaults)}
  for (const key of Object.keys(spec)) if (Object.hasOwn(intent, key)) spec[key] = intent[key]
  if (base && (spec.widthMm !== base.spec.widthMm || spec.heightMm !== base.spec.heightMm))
    throw new Conflict('板框已锁定。要修改尺寸，请新建一个设计。')
  if (spec.widthMm < 40 || spec.widthMm > 100 || spec.heightMm < 30 || spec.heightMm > 80)
    throw new Conflict('此载板的尺寸范围为宽 40–100 mm、高 30–80 mm。')
  if (spec.light && (spec.widthMm < 48 || spec.heightMm < 33))
    throw new Conflict('J2 与安装孔需要净空。固定布局加入光照接口至少需要 48 × 33 mm，请新建设计或保留原功能。')
  if (base && same(base.spec, spec)) throw new Conflict('这项需求已满足，没有生成重复版本。')
  return spec
}

export function plan(intent, base = null) {
  const spec = validate(intent, base)
  const board = base ? patchBoard(base.board, spec) : createBoard(spec)
  const checks = checkDesign(board, spec, base?.board)
  if (checks.some(c => !c.ok)) throw new Conflict(checks.filter(c => !c.ok).map(c => c.label + '未通过。' + c.detail).join(' '), checks)
  const bom = costSheet(spec)
  const changes = []
  if (!base) changes.push('建立双层载板和 4 个安装孔', '连接 U1 与 J1 温湿度接口')
  if (spec.light !== (base?.spec.light ?? false)) changes.push(spec.light
    ? '新增 J2 光照接口和 4 条分支走线' : '移除 J2 光照接口和 4 条分支走线')
  if (base) {
    if (spec.quantity !== base.spec.quantity) changes.push('批量调整为 ' + spec.quantity + ' 套')
    if (spec.budgetCny !== base.spec.budgetCny) changes.push('预算调整为 ¥' + spec.budgetCny.toFixed(2))
  }
  const removed = base?.spec.light && !spec.light ? {
    component: base.board.components.find(c => c.ref === 'J2'),
    traces: base.board.traces.filter(t => t.id.startsWith('J2-'))
  } : null
  return { spec, board, bom, checks, changes, removed, delta: base ? +(bom.unit - base.bom.unit).toFixed(2) : 0 }
}
