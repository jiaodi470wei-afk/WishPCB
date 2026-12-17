import { randomBytes, createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, rename, rm, readdir, lstat } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { parseWish, validateReply } from './intent.mjs'
import { plan, Conflict } from './planner.mjs'
import { buildEda } from './eda/index.mjs'
import { verifyEda } from './eda/verify.mjs'
import { bringup } from './bringup.mjs'
import { buildFab } from './fab.mjs'

export const root = resolve('workspace')
export const examples = [
  '做一块 USB-C 供电的温湿度监测板，尺寸 50 × 35 mm，100 套单板物料费不超过 30 元。',
  '加一个光照传感器，板框、安装孔和 USB-C 接口位置不变。',
  '把 USB-C 接口向右移动 3 mm',
  '做一块能用 Wi-Fi 的温湿度和气压监测板，配 OLED 显示，60 × 40 mm，单板预算 55 元。',
  '做一个无主控 I²C 扩展板，检测光照和姿态，尺寸 45 × 32 mm，预算 25 元。',
  '用 RP2040 做一个带按键和红色指示灯的 USB-C 控制板，50 × 35 mm，预算 60 元。'
]
const validId = id => typeof id === 'string' && /^v[1-9][0-9]{0,5}-[0-9a-f]{12}$/.test(id)
const json = data => JSON.stringify(data, null, 2) + '\n'
const hash = data => createHash('sha256').update(data).digest('hex')
const csv = rows => '\ufeff' + rows.map(row => row.map(value => '"' +
  String(value).replaceAll('"','""') + '"').join(',')).join('\r\n') + '\r\n'

function artifacts({ board, bom, spec, selection, title, schema }) {
  const files = buildEda(board)
  for (const [path, data] of Object.entries(buildFab(board))) files['fab/' + path] = data
  files['BOM.csv'] = csv([
    ['位号或用途', '物料', '单板用量', '总用量', '样例单价 CNY', '单板小计 CNY'],
    ...bom.items.map(r => [r.ref, r.name, r.count, r.count * spec.quantity, r.price.toFixed(2), r.total.toFixed(2)])
  ])
  files['placement.csv'] = csv([
    ['Ref', 'Value', 'Footprint', 'Center X (mm)', 'Center Y (mm, bottom-up)', 'Rotation', 'Side', 'Mount'],
    ...board.components.map(c => [c.ref, c.value, c.footprint, c.x, +(board.heightMm-c.y).toFixed(3), 0, 'Top', 'THT'])
  ])
  files['wiring.csv'] = csv([
    ['位号','焊盘','引脚','网络'],
    ...board.components.flatMap(c => c.pads.map(p => [c.ref, p.number, p.name, p.net ?? 'NC']))
  ])
  if(schema>=2)Object.assign(files,bringup(board))
  if(selection)files['selection.json']=json({title,spec,selection})
  return files
}

function report(v) {
  return ['# 愿板 · '+v.title+' · 版本 ' + v.revision, '', '本次需求', '', v.prompt.split(/\r?\n/).map(line=>'    '+line).join('\n'), '',
    '## 选型与约束', '', v.selection.reason, '',
    '板框 '+v.spec.widthMm+' × '+v.spec.heightMm+' mm，数量 '+v.spec.quantity+' 套，单板预算 ¥'+v.spec.budgetCny+'。', '',
    ...v.selection.choices.map(c=>'- '+c.ref+' · '+c.model+'　'+c.reason),
    ...v.selection.alternatives.map(c=>'- 备选 '+c.models+'（¥'+c.unit.toFixed(2)+'） '+c.reason),
    '', '## 工程变更', '',
    ...v.changes.map(s => '- ' + s), '', '## 单板物料估算', '',
    '约 ¥' + v.bom.unit.toFixed(2) + '，采用样例价格。排针和外接模块分开核算，不含 PCB、制造及运输费用。',
    '', '## 复验', '', ...v.checks.map(c => '- ' + (c.ok ? '通过' : '待处理') + ' · ' + c.label + '　' + c.detail),
    '', '## 嘉立创 EDA', '', v.eda.detail, '',
    '打开 WishPCB/WishPCB.eprj3 时请保留相邻子目录。请在副本中编辑，原版本用于增量对比。',
    '工作台只检查指定载板的引脚、几何与连通性。下单前须复核电路、原厂封装、线束、天线净空、上拉电阻、供电和板厂规则。尚未完成实物验证。',
    v.spec.controller==='passive'?'由 J0 接入外部 3.3 V 主机，禁止接 5 V。':'USB-C 由 U1 模块提供，连接器朝向板顶。请核对采购批次的排距和板边位置。',
    ...(v.board.components.some(c=>c.kind==='header')?['I²C 模块以 3.3 V 线束外接。按信号逐一接线，勿按模块排针顺序直接插接。上拉及地址跳线按复验说明配置。']:[]),
    ...(v.spec.controller==='passive'?[]:['firmware/main.py 为 MicroPython 自检示例，按实际 GPIO 生成。可扫描地址、检查按键、驱动指示灯或感应明暗。请先检查供电和引脚，阈值需现场标定。']),
    '所有载板焊点均为通孔。placement.csv 记录封装参考点，原生坐标表的 Mid 是焊盘中心，Ref 是封装参考点。', ''].join('\n')
}

export async function loadDesign(id, dir = root) {
  if (!validId(id)) throw new Conflict('无效的版本号')
  const folder = join(dir, id)
  if (!(await lstat(folder)).isDirectory()) throw new Conflict('版本目录异常')
  const data = await readFile(join(folder, 'design.json'))
  const stamp = await readFile(join(folder, 'sha256.txt'), 'utf8')
  if (hash(data) !== stamp.trim()) throw new Conflict('设计快照被修改，已停止派生新版本。')
  const design = JSON.parse(data)
  if (design.id !== id) throw new Conflict('版本号与快照不符')
  return design
}

// Read only expected outputs. Never include unrelated files left in the directory.
export async function readFiles(v, dir = root) {
  const files = {}
  const expected = [...Object.keys(artifacts(v)), 'report.md']
  for (const path of expected) {
    const data = await readFile(join(dir, v.id, path))
    if (hash(data) !== v.files[path]) throw new Conflict(path + ' 发生外部修改，已停止导出和改版。请保留手改副本并恢复基线。')
    files[path] = data
  }
  files['design.json'] = Buffer.from(json(v))
  files['sha256.txt'] = Buffer.from(hash(files['design.json']) + '\n')
  return files
}

export async function listDesigns(dir = root) {
  await mkdir(dir, {recursive:true})
  const ids = (await readdir(dir)).filter(validId)
  const versions = []
  let invalid = 0
  for (const id of ids) {
    try {
      const { revision, created, prompt, parent, spec, title } = await loadDesign(id, dir)
      versions.push({id, revision, created, prompt, parent, spec, title, light:spec.light})
    } catch { invalid++ }
  }
  versions.sort((a,b) => b.created.localeCompare(a.created))
  return {versions, invalid}
}

export async function generate({ prompt, parent = null, provider = 'local', hostIntent }, {dir = root, verify = verifyEda} = {}) {
  const previous = parent === null ? null : await loadDesign(parent, dir)
  if (previous) await readFiles(previous, dir)
  let parsed
  try {
    parsed = provider === 'host'
      ? {intent: validateReply(hostIntent, prompt, !!previous), source: 'host'}
      : await parseWish(prompt, {isRevision: !!previous, provider})
  } catch (e) { throw new Conflict(e.message) }
  const result = plan(parsed.intent, previous)
  const revision = (previous?.revision ?? 0) + 1
  const id = 'v' + revision + '-' + randomBytes(6).toString('hex')
  const draft = join(dir, '.' + id)
  const v = {...result, schema:2, id, parent, revision, prompt, parsed, created: new Date().toISOString()}
  const files = artifacts(v)
  await mkdir(dir, {recursive:true})
  await mkdir(draft)
  try {
    for (const [path,data] of Object.entries(files)) {
      await mkdir(dirname(join(draft,path)), {recursive:true})
      await writeFile(join(draft,path), data, {flag:'wx'})
    }
    v.eda = await verify(draft)
    if (v.eda.available && !v.eda.ok) throw new Conflict('EDA 格式验证失败。' + v.eda.detail)
    files['report.md'] = report(v)
    await writeFile(join(draft,'report.md'), files['report.md'])
    v.files = Object.fromEntries(Object.entries(files).map(([path,data]) => [path,hash(data)]))
    await writeFile(join(draft,'design.json'), json(v))
    await writeFile(join(draft,'sha256.txt'), hash(json(v)) + '\n')
    if (previous) await readFiles(previous, dir)
    await rename(draft, join(dir, id))
    return v
  } catch (e) {
    await rm(draft, {recursive:true,force:true})
    throw e
  }
}
