// All positions are absolute millimetres from the upper left in top view.
export const defaults = Object.freeze({
  widthMm: 50, heightMm: 35, budgetCny: 30, quantity: 100, temperature: true, light: false
})
export const bus = ['GND', '3V3', 'SDA', 'SCL']
const mm = x => Math.round(x * 1000) / 1000

function pad(number, name, net, x, y) {
  return { number: String(number), name, net, x: mm(x), y: mm(y), drill: 1, diameter: 1.75 }
}

function controller() {
  const right = ['5V', 'GND', '3V3', 'GPIO4', 'GPIO3', 'GPIO2', 'GPIO1', 'GPIO0']
  const left = [5, 6, 7, 8, 9, 10, 20, 21]
  return {
    ref: 'U1', value: 'ESP32-C3 SuperMini', footprint: 'SuperMini-2x08-P2.54-W15.24',
    x: 15.38, y: 11.25, body: { x: 6.38, y: 0, width: 18, height: 22.5 },
    pads: [
      ...right.map((name, i) => pad(i + 1, name, bus[i - 1] ?? null, 23, 3 + 2.54 * i)),
      ...left.map((n, i) => pad(i + 9, 'GPIO' + n, null, 7.76, 3 + 2.54 * i))
    ]
  }
}

function header(ref, part, x, y, address) {
  return {
    ref, value: part, address, footprint: 'PinHeader-1x04-P2.54',
    x, y: mm(y + 3.81), body: { x: mm(x - 1.27), y: mm(y - 1.27), width: 2.54, height: 10.16 },
    pads: bus.map((net, i) => pad(i + 1, net, net, x, y + 2.54 * i))
  }
}

// Two parallel 45-degree fanouts. Each new branch starts at an existing PTH.
// The base routes never have to be ripped up when the optional header is added.
function route(source, target) {
  return target.pads.map((end, i) => {
    const start = source.pads.find(p => p.net === end.net)
    const lead = mm((end.x - start.x - (end.y - start.y)) / 2)
    if (lead <= 0) throw new Error('当前扇出布局空间不足')
    return {
      id: target.ref + '-' + end.net, net: end.net,
      layer: i < 2 ? 'bottom' : 'top', width: i < 2 ? 0.5 : 0.3,
      points: [[start.x, start.y], [mm(start.x + lead), start.y],
        [mm(end.x - lead), end.y], [end.x, end.y]]
    }
  })
}

function addLight(board) {
  const j2 = header('J2', 'BH1750', 44, 18.54, '0x23')
  board.traces.push(...route(board.components.find(c => c.ref === 'J1'), j2))
  board.components.push(j2)
}

export function createBoard({ widthMm = 50, heightMm = 35, light = false } = {}) {
  const u1 = controller()
  const j1 = header('J1', 'SHT30', 31, 6.54, '0x44')
  const board = {
    widthMm, heightMm,
    holes: [[3, 3], [widthMm - 3, 3], [3, heightMm - 3], [widthMm - 3, heightMm - 3]]
      .map(([x, y], i) => ({ id: 'H' + (i + 1), x: mm(x), y: mm(y), drill: 2.7 })),
    components: [u1, j1], traces: route(u1, j1)
  }
  if (light) addLight(board)
  return board
}

export function patchBoard(original, { light }) {
  const next = structuredClone(original)
  const hasLight = next.components.some(c => c.ref === 'J2')
  if (light && !hasLight) addLight(next)
  if (light === false && hasLight) {
    next.components = next.components.filter(c => c.ref !== 'J2')
    next.traces = next.traces.filter(t => !t.id.startsWith('J2-'))
  }
  return next
}
