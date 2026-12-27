import {checkMixed} from './stm32/check.mjs'
import {makeSilk} from './stm32/silk.mjs'
import { edgeDistance,boxDistance,outlinePath,outlineLabel,radiusOf } from './outline.mjs'
import { topLegend } from './eda/silk.mjs'

// 毫米，顶视，左上角原点。项目阈值用于早期设计检查，需按实际板厂工艺复核。
const rules = {
  width: 0.2, clearance: 0.2, ring: 0.2, drill: 0.3, drillGap: 0.5,
  drillEdge: 0.5, copperEdge: 0.3, npthGap: 0.3, expansion: 0.05, maskWeb: 0.1,
}
const eps = 1e-8
const fixed = x => Number(x.toFixed(6))
const point = ({ x, y }) => [x, y]
const padsOf = board => board.components.flatMap(c =>
  c.pads.map(p => ({ ...p, id: `${c.ref}.${p.number}` })))

function validate(board) {
  const coord = n => Number.isFinite(n) && Math.abs(n) < 10000
  const size = n => coord(n) && n > 0
  const named = n => typeof n === 'string' && n.trim().length > 0
  const xy = p => Array.isArray(p) && p.length === 2 && p.every(coord)
  if (!size(board?.widthMm) || !size(board.heightMm) ||
      !Array.isArray(board.holes) || !Array.isArray(board.components) ||
      !board.components.length || !Array.isArray(board.traces)) return '缺少板框、器件、孔或走线数据'
  try{outlinePath(board)}catch(e){return e.message}
  for (const c of board.components) {
    if (!named(c?.ref) || !Array.isArray(c.pads) || !c.pads.length) return '缺少位号或通孔焊盘'
    if (c.body && (!xy(point(c.body)) || !size(c.body.width) || !size(c.body.height))) return `${c.ref} 外形数据无效`
    for (const p of c.pads) {
      if (!p || !xy(point(p)) || !size(p.drill) || !size(p.diameter) ||
          (p.net != null && !named(p.net))) return `${c.ref} 焊盘参数无效`
    }
  }
  if (board.holes.some(h => !h || !xy(point(h)) || !size(h.drill))) return '非金属化孔参数无效'
  for (const t of board.traces) {
    if (!named(t?.net) || !['top', 'bottom'].includes(t.layer) || !size(t.width) ||
        !Array.isArray(t.points) || t.points.length < 2 || !t.points.every(xy) ||
        t.points.every(([x, y]) => x === t.points[0][0] && y === t.points[0][1]))
      return '走线需提供网络、层、正线宽和两个以上不同坐标点'
  }
}

// 线段扫过半径为 r 的圆形成铜。圆焊盘可按长度为零的线段处理。
function pointDistance([x, y], [a, b], [c, d]) {
  const u = c - a, v = d - b
  const t = Math.max(0, Math.min(1, ((x - a) * u + (y - b) * v) / (u*u + v*v || 1)))
  return Math.hypot(x - a - t*u, y - b - t*v)
}

function side([x, y], [a, b], [c, d]) {
  return (a - x) * (d - y) - (b - y) * (c - x)
}

function distance(a, b, c, d) {
  if (side(a,b,c) * side(a,b,d) < 0 && side(c,d,a) * side(c,d,b) < 0) return 0
  return Math.min(pointDistance(a,c,d), pointDistance(b,c,d), pointDistance(c,a,b), pointDistance(d,a,b))
}

function pairs(items, fn) {
  for (let i = 1; i < items.length; i++)
    for (let j = 0; j < i; j++) fn(items[j], items[i])
}

export function checkFab(board) {
  if(board.stm32||board.core)return checkMixed(board)
  const invalid = validate(board)
  if (invalid) return [{ id: 'fab-input', label: '制造数据', ok: false, detail: invalid }]
  const pads = padsOf(board), drills = pads.concat(board.holes)
  const traces = board.traces.map((t, i) => ({ ...t, id: `${t.net} 走线 #${i + 1}` }))
  const copper = pads.map(p => ({ ...p, r: p.diameter/2, a: point(p), b: point(p), owner: p }))
  for (const t of traces) {
    t.points.slice(1).forEach((b, i) => copper.push({
      id: t.id, net: t.net, r: t.width/2, layer: t.layer, a: t.points[i], b, owner: t,
    }))
  }
  const line = new Set(), edge = new Set(), space = new Set(), connect = new Set()
  function min(bucket, name, gap, limit) {
    if (gap + eps < limit) bucket.add(`${name} ${fixed(gap)} mm，需 ≥ ${limit} mm`)
  }
  const border = ([x, y]) => edgeDistance(board,x,y)
  if(radiusOf(board)) {
    for(const {ref,body} of board.components)if(body)
      min(edge,ref+' 外形到板边',boxDistance(board,body.x,body.y,body.x+body.width,body.y+body.height),0)
    // 安装孔还带有宽 0.16 mm、半径为孔半径 + 0.67 mm 的装配丝印圈。
    if(board.artwork)for(const h of board.holes)
      min(edge,h.id+' 孔圈丝印到板边',border(point(h))-h.drill/2-.75,.14)
  }
  const gap = (p, q) => Math.hypot(p.x - q.x, p.y - q.y)
  for (const t of traces) min(line, t.id + ' 线宽', t.width, rules.width)
  for (const p of pads) min(line, p.id + ' 焊环', (p.diameter - p.drill)/2, rules.ring)
  for (const h of drills) {
    min(line, h.id + ' 孔径', h.drill, rules.drill)
    min(edge, h.id + ' 孔到板边', border(point(h)) - h.drill/2, rules.drillEdge)
  }
  pairs(drills, (p, q) => {
    const key = `${p.id} 与 ${q.id}`
    min(space, key + ' 孔壁间距', gap(p, q) - (p.drill + q.drill)/2, rules.drillGap)
    const mask = (h) => (h.diameter ?? h.drill)/2 + rules.expansion
    min(space, key + ' 阻焊桥', gap(p, q) - mask(p) - mask(q), rules.maskWeb)
  })
  for (const s of copper) {
    min(edge, s.id + ' 铜到板边', Math.min(border(s.a), border(s.b)) - s.r, rules.copperEdge)
    for (const h of board.holes) {
      const free = pointDistance(point(h), s.a, s.b) - h.drill/2 - s.r
      min(edge, `${s.id} 到 ${h.id} 孔边`, free, rules.npthGap)
    }
  }

  // 每根折线是一个导体。只有金属化焊盘能同时接触两层。
  const parents = new Map()
  function root(node) {
    while (parents.has(node)) node = parents.get(node)
    return node
  }
  pairs(copper, (a, b) => {
    if (a.owner === b.owner || (a.layer && b.layer && a.layer !== b.layer)) return
    const free = distance(a.a, a.b, b.a, b.b) - a.r - b.r
    if (a.net == null || a.net !== b.net) {
      min(space, `${a.id} 与 ${b.id} ${free <= eps ? '短接，铜间距' : '铜间距'}`, free, rules.clearance)
    } else if (free < -eps && root(a.owner) !== root(b.owner)) {
      parents.set(root(a.owner), root(b.owner))
    }
  })
  const firstPad = new Map()
  for (const obj of [...pads, ...traces]) {
    if (obj.net == null) continue
    if (obj.diameter && !firstPad.has(obj.net)) firstPad.set(obj.net, obj)
    const first = firstPad.get(obj.net)
    if (!first) connect.add(`${obj.net} 没有焊盘`)
    else if (root(obj) !== root(first)) connect.add(`${obj.id} 未连至 ${first.id}（${obj.net}）`)
  }
  const result = (key, label, errors, summary) => ({
    id: 'fab-' + key, label, ok: !errors.size,
    detail: errors.size ? [...errors].join('；') : summary,
  })
  return [
    result('line', '线宽、钻孔与焊环', line, `${traces.length} 根走线，${pads.length} 个通孔焊盘，${board.holes.length} 个机械孔`),
    result('edge', '板边与机械孔净空', edge, `铜到板边 ≥ ${rules.copperEdge} mm，孔到板边 ≥ ${rules.drillEdge} mm`),
    result('space', '铜间距与阻焊桥', space, `异网铜间距 ≥ ${rules.clearance} mm，阻焊桥 ≥ ${rules.maskWeb} mm`),
    result('connect', '双层网络连通性', connect, `核对 ${firstPad.size} 个有名网络，跨层连接经金属化孔`),
  ]
}

// Gerber 与钻孔文件共用左下角原点，底层仍按顶视投影。
function gerber(board, layer, flashes, paths, polarity = 'Positive') {
  const code = n => Math.round(n * 1e6)
  const xy = ([x, y]) => `X${code(x)}Y${code(board.heightMm - y)}`
  const lines = [
    'G04 WishPCB design preview*', '%FSLAX46Y46*%', '%MOMM*%',
    '%TF.Part,Single*%', `%TF.FileFunction,${layer}*%`, `%TF.FilePolarity,${polarity}*%`,
  ]
  const apertures = new Map()
  const aperture=p=>p.smd?'R,'+p.width.toFixed(6)+'X'+p.height.toFixed(6):p.diameter??p.width
  for (const item of [...flashes, ...paths]) {
    const size = aperture(item)
    if (!apertures.has(size)) {
      const d = 10 + apertures.size
      apertures.set(size, d)
      lines.push(item.smd?`%ADD${d}${size}*%`:`%ADD${d}C,${size.toFixed(6)}*%`)
    }
  }
  lines.push('%LPD*%', 'G01*')
  for (const p of flashes) lines.push(`D${apertures.get(aperture(p))}*`, xy(point(p)) + 'D03*')
  for (const path of paths) {
    lines.push(`D${apertures.get(path.width)}*`)
    if(path.outline){
      lines.push('G75*')
      path.outline.forEach(([x,y,i,j],k)=>{
        const turn=i!==undefined
        lines.push((turn?'G02':'G01')+'X'+code(x)+'Y'+code(y)+(turn?'I'+code(i)+'J'+code(j):'')+(k?'D01*':'D02*'))
      })
    }else path.points.forEach((p, i) => lines.push(xy(p) + (i ? 'D01*' : 'D02*')))
  }
  return [...lines, 'M02*', ''].join('\n')
}

function drillFile(board, holes, type) {
  const tools = [...new Set(holes.map(h => h.drill))].sort((a,b) => a - b)
  const plating = type === 'PTH' ? 'Plated' : 'NonPlated'
  const rows = [
    'M48', '; WishPCB design preview', `; #@! TF.FileFunction,${plating},1,2,${type},Drill`,
    'FMAT,2', 'METRIC', 'G90', type === 'PTH' ? ';TYPE=PLATED' : ';TYPE=NON_PLATED',
    ...tools.map((d, i) => `T${i + 1}C${d.toFixed(6)}`), '%', 'G05',
  ]
  tools.forEach((size, i) => {
    rows.push(`T${i + 1}`)
    for (const h of holes) {
      if (h.drill === size) rows.push(`X${h.x.toFixed(6)}Y${(board.heightMm - h.y).toFixed(6)}`)
    }
  })
  return [...rows, 'M30', ''].join('\n')
}

const xml = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

function assembly(board, legend) {
  const { widthMm: w, heightMm: h, components } = board
  const scale = Math.min(840 / w, 650 / h)
  const bottom = 84 + scale * h
  const rowHeight = legend ? 54 : 35
  const height = bottom + 94 + components.length * rowHeight
  const rows = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="${height}" viewBox="0 0 960 ${height}" font-family="Segoe UI, Microsoft YaHei, sans-serif" fill="#183446">`,
    '<title>WishPCB 顶面装配参考图</title>',
    '<rect width="100%" height="100%" fill="#f7f9fb"/>',
    '<text x="60" y="45" font-size="23" font-weight="700">WishPCB　顶面装配参考图</text>',
    `<text x="900" y="45" text-anchor="end" font-size="17">${w} × ${h} mm${radiusOf(board)?'　·　'+outlineLabel(board):''}　·　金色标记为 1 脚</text>`,
    `<g transform="translate(${480 - w * scale / 2} 84) scale(${scale})">`,
    `<rect width="${w}" height="${h}"${radiusOf(board)?` rx="${radiusOf(board)}"`:''} fill="#064a47"/>`,
  ]
  for (const t of board.traces) {
    const color = t.layer === 'top' ? '#27857a' : '#145e61'
    rows.push(`<polyline fill="none" stroke="${color}" stroke-width="${t.width}" stroke-linecap="round" stroke-linejoin="round" points="${t.points.join(' ')}"/>`)
  }
  for(const v of board.vias??[])rows.push(`<circle cx="${v.x}" cy="${v.y}" r="${v.diameter/2}" fill="#82ab92"/><circle cx="${v.x}" cy="${v.y}" r="${v.drill/2}" fill="#062737"/>`)
  for (const {x, y, drill} of board.holes)
    rows.push(`<circle cx="${x}" cy="${y}" r="${drill / 2}" fill="#f7f9fb"/>`)
  for (const c of components) {
    const { body, ref } = c
    const header = body && body.width < 4
    if (body) {
      const textY = header ? (body.y >= 2 ? body.y - 1.1 : body.y + body.height + 1.1) : body.y + body.height/2
      rows.push(`<rect x="${body.x}" y="${body.y}" width="${body.width}" height="${body.height}" fill="#072832" fill-opacity=".78" stroke="#bde8e3" stroke-width=".12"/>`)
      if (!legend&&!board.stm32&&!board.core) rows.push(`<text x="${body.x + body.width/2}" y="${textY}" text-anchor="middle" dominant-baseline="central" font-size="1.4" font-weight="700" fill="#fff">${xml(ref)}</text>`)
    }
    for (const p of c.pads) {
      const color = String(p.number) === '1' ? '#ffbf32' : '#cdd9e1'
      if(p.smd){
        rows.push(`<rect x="${p.x-p.width/2}" y="${p.y-p.height/2}" width="${p.width}" height="${p.height}" fill="${color}"><title>${xml(ref)}.${xml(p.number)} ${xml(p.net??"NC")}</title></rect>`)
        continue
      }
      rows.push(`<g transform="translate(${p.x} ${p.y})"><title>${xml(ref)}.${xml(p.number)}　${xml(p.name)}　${xml(p.net ?? 'NC')}</title>`,
        `<circle r="${p.diameter/2}" fill="${color}"/><circle r="${p.drill/2}" fill="#0f2631"/>`,
        `<text font-size="${p.drill * 0.65}" text-anchor="middle" dominant-baseline="central" fill="#fff">${xml(p.number)}</text>`)
      if (p.name && ((!legend && !board.stm32 && !board.core && (header || body?.width > 14)) || c.kind === 'controller')) {
        const right = header ? w - p.x > 4.5 : p.x < body.x + body.width/2
        const label = p.net && p.net !== p.name ? `${p.name} / ${p.net}` : p.name
        rows.push(`<text x="${right ? 1.75 : -1.75}" text-anchor="${right ? 'start' : 'end'}" dominant-baseline="central" font-size=".84" fill="#e1f6f5" stroke="#072832" stroke-width=".16" paint-order="stroke">${xml(label)}</text>`)
      }
      rows.push('</g>')
    }
  }
  if(board.stm32||board.core){
    for(const [ref,g] of makeSilk(board)){
      for(const p of g.paths)rows.push(p.circle?
        `<circle fill="none" stroke="#fff" stroke-width="${p.width}" cx="${p.circle[0]}" cy="${p.circle[1]}" r="${p.circle[2]}"/>`:
        `<polyline fill="none" stroke="#fff" stroke-width="${p.width}" points="${p.points.join(' ')}"/>`)
      for(const s of [...g.labels,...(g.label?[{...g.label,size:.82,value:ref}]:[])])
        rows.push(`<text x="${s.x}" y="${s.y}" text-anchor="middle" dominant-baseline="central" font-size="${s.size}" fill="#fff">${xml(s.value)}</text>`)
    }
  }
  if (legend) {
    for (const { paths, text } of legend.values()) {
      for (const p of [...paths, ...text]) {
        rows.push(`<polyline fill="none" stroke="#fff" stroke-width="${p.width}" stroke-linecap="round" stroke-linejoin="round" points="${p.points.join(' ')}"/>`)
      }
    }
  }
  rows.push('</g>', `<g transform="translate(60 ${bottom + 40})" font-size="16">`)
  components.forEach((c, i) => {
    const pin = c.pads.find(p => String(p.number) === '1')
    rows.push(`<g transform="translate(0 ${rowHeight*i})"><text font-weight="700">${xml(c.ref)}</text><text x="80">${xml(c.value)}</text><text x="386">${xml(c.footprint)}</text>`,
      `<text x="840" text-anchor="end">${pin ? `1 脚 (${pin.x}, ${pin.y})` : ''}</text>`)
    if (legend) {
      const labels = c.pads.filter(p => c.kind !== 'controller' || p.net).map(p =>
        [p.number, p.name !== String(p.number) && p.name !== p.net && p.name, p.net ?? 'NC'].filter(Boolean).join(' · '))
      rows.push(`<text x="80" y="21" font-size="13" fill="#48627a">${xml(labels.join('　　'))}</text>`)
    }
    rows.push('</g>')
  })
  rows.push(`<text y="${components.length*rowHeight + 9}" font-size="14" fill="#48627a">装配坐标以左上角为原点，向右、向下为正，单位 mm。请按实物复核引脚方向、外形与净空。</text>`, '</g></svg>', '')
  return rows.join('\n')
}

export function buildFab(board) {
  const failures = checkFab(board).filter(row => !row.ok)
  if (failures.length) throw new RangeError(failures.map(row => row.detail).join('；'))
  const { widthMm: w, heightMm: h, traces, holes } = board
  const pads = padsOf(board)
  const openings = pads.concat(holes).map(p => ({
    ...p, diameter: fixed((p.diameter ?? p.drill) + 2 * rules.expansion),
  }))
  const outline = radiusOf(board) ? [{width:.05,outline:outlinePath(board)}] : [{ width: 0.05, points: [[0,0], [w,0], [w,h], [0,h], [0,0]] }]
  if(board.stm32||board.core){
    const smd=pads.filter(p=>p.smd),pth=pads.filter(p=>!p.smd),through=[...pth,...board.vias]
    const mask=[...pth,...holes].map(p=>({...p,diameter:fixed((p.diameter??p.drill)+.10)}))
    const surface=smd.map(p=>({...p,width:fixed(p.width+.08),height:fixed(p.height+.08)}))
    return {
      'WishPCB.GTL':gerber(board,'Copper,L1,Top',[...through,...smd],traces.filter(t=>t.layer==='top')),
      'WishPCB.GBL':gerber(board,board.stackup?'Copper,L4,Bot':'Copper,L2,Bot',through,traces.filter(t=>t.layer==='bottom')),
      'WishPCB.GTS':gerber(board,'Soldermask,Top',[...mask,...surface],[],'Negative'),
      'WishPCB.GBS':gerber(board,'Soldermask,Bot',mask,[],'Negative'),
      'WishPCB.GTP':gerber(board,'Paste,Top',smd,[]),
      'WishPCB.GKO':gerber(board,'Profile,NP',[],outline),
      'WishPCB-PTH.drl':drillFile(board,through,'PTH'),
      'WishPCB-NPTH.drl':drillFile(board,holes,'NPTH'),
      'assembly.svg':assembly(board,null),
      'README.txt':board.stackup?'四层板外层几何预览，禁止投产。此处仅有外层显式布线，缺少 L2 地铜、L3 电源铜及生产丝印。核对原生复验报告后，请独立使用 native/gerber.zip，严禁合并两套文件。\n':(board.core?board.core.device.model:'STM32')+' 混装板几何预览，禁止用于生产。此目录不含底层地铜实铺和生产丝印，阻焊预览按矩形外包络绘制。\n'+
        '请用嘉立创专业版重铺 GND，通过 ERC、DRC 和文件回读后复核 native/gerber.zip。不要合并两套文件。\n'
    }
  }
  const legend = topLegend(board)
  const missing = key => [...legend].filter(([, row]) => !row[key]).map(([ref]) => ref).join('、') || '无'
  const silk = legend ? [...legend.values()].flatMap(({ paths, text }) => [...paths, ...text]) : []
  return {
    'WishPCB.GTL': gerber(board, 'Copper,L1,Top', pads, traces.filter(t => t.layer === 'top')),
    'WishPCB.GBL': gerber(board, 'Copper,L2,Bot', pads, traces.filter(t => t.layer === 'bottom')),
    'WishPCB.GTS': gerber(board, 'Soldermask,Top', openings, [], 'Negative'),
    'WishPCB.GBS': gerber(board, 'Soldermask,Bot', openings, [], 'Negative'),
    ...(legend && { 'WishPCB.GTO': gerber(board, 'Legend,Top', [], silk) }),
    'WishPCB.GKO': gerber(board, 'Profile,NP', [], outline),
    'WishPCB-PTH.drl': drillFile(board, pads, 'PTH'),
    'WishPCB-NPTH.drl': drillFile(board, holes, 'NPTH'),
    'assembly.svg': assembly(board, legend),
    'README.txt': `WishPCB　双层通孔板制造预览　${w} × ${h} mm
${board.ground?'此目录仅供检查显式走线和装配位置，不含底层实铺铜及完整丝印。复验后请核对 native 目录中的原生光绘压缩包。':''}

GTL / GBL 为顶层和底层铜。GTS / GBS 为双面阻焊开窗，径向扩窗 ${rules.expansion} mm。
GKO 为闭合板框，按线中心加工。PTH 为金属化焊盘孔，NPTH 为非金属化机械孔。
Gerber 4.6 与 Excellon 十进制钻孔均使用毫米、顶视，以左下角为原点，向上为正。
assembly.svg 是顶视装配参考图，沿用源设计的左上角原点，向下为正。

${legend ? `GTO 为顶面丝印，三角指向 1 脚，LED 的 1 脚为阴极 K。请按装配图核对。
为避让开窗和板边，部分轮廓可能省略。未印位号：${missing('label')}。未印三角：${missing('marked')}。
本版仅含通孔器件，不含钢网。` : '本版仅含通孔模块，不含钢网和丝印。'}文件按项目几何数据生成。
请在独立 CAM 查看器中复核叠层、孔径、板框、阻焊及网络，对照模块实物和
数据手册确认尺寸与引脚。投产前需通过工程 DRC 和板厂 DFM 复核。
`,
  }
}
