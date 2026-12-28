import {coreReport} from './auto/kit.mjs'
import {stmReport} from './stm32/kit.mjs'
import { randomBytes, createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, rename, rm, readdir, lstat } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { parseWish, validateReply } from './intent.mjs'
import { plan, Conflict, designSchema } from './planner.mjs'
import {interactivePlan} from './drive/job.mjs'
import { buildEda } from './eda/index.mjs'
import { verifyEda } from './eda/verify.mjs'
import { prepareGround } from './eda/ground.mjs'
import { bringup } from './bringup.mjs'
import { buildFab } from './fab.mjs'
import {panelFiles,panelMetrics} from './panel.mjs'
import {purchasing} from './sourcing.mjs'
import {thresholdMetrics} from './threshold.mjs'
import {instrumentReport} from './instrument-kit.mjs'
import { fitCheck, fitWidth } from './fit.mjs'

export const root = resolve('workspace')
export const examples = [
  '做一块 USB-C 供电的温湿度监测板，尺寸 50 × 35 mm，100 套单板物料费不超过 30 元。',
  '加一个光照传感器，板框、安装孔和 USB-C 接口位置不变。',
  '把 USB-C 接口向右移动 3 mm',
  '做一块能用 Wi-Fi 的温湿度和气压监测板，配 OLED 显示，60 × 40 mm，单板预算 55 元。',
  '做一个无主控 I²C 扩展板，检测光照和姿态，尺寸 45 × 32 mm，预算 25 元。',
  '用 RP2040 做一个带按键和红色指示灯的 USB-C 控制板，50 × 35 mm，预算 60 元。',
  '做一块 5 V 纯硬件红灯闪烁板，每秒闪两次，按住按键常亮，50 × 35 mm，预算 10 元。',
  '做一块天黑自动亮红灯的明暗感应板，带按键，LED 电流上限 1 mA，50 × 35 mm。',
  '用 DS18B20 做板载测温，配外接 OLED、按键和红灯，尺寸 60 × 40 mm，单板预算 48 元。',
  '做一块温度计，用 OLED 显示温度，超过 30 ℃ 亮红灯，尺寸 55 × 38 mm，预算 48 元。',
  '无主控 I²C 扩展板，测光照和姿态，增加一组 4.7 kΩ 板载上拉，55 × 35 mm，预算 20 元。',
  '做一块 5 V 纯硬件光敏板，天黑亮红灯、天亮熄灭，触发阻值 15 kΩ，60 × 40 mm，预算 6 元。',
  '用 NTC 热敏电阻做 5 V 高温提示板，升到 35 ℃ 亮红灯，降到 30 ℃ 熄灭，尺寸 55 × 38 mm，单板预算 6 元。',
  '做一块紧凑型光敏板，天亮自动亮红灯，天黑熄灭，光敏门限 10 kΩ，LED 电流上限 2 mA。',
  '做一块 5 V 纯硬件低温指示板，低于 12 ℃ 亮红灯，回升到 16 ℃ 熄灭，板宽 62 mm。',
  '做一块 5 V 按键灯板，第一路按下一个按键亮红灯，第二路两个按键同时按下才亮黄灯，第三路两个按键任意一个按下亮绿灯。板框 60 × 70 mm，单板预算 12 元，20 套。',
  '三个按键分别点亮红黄绿三盏灯，松开就灭，稳压 5 V，板框 55 × 70 mm。',
  '用 5 V 做紧凑型按键灯板，三个按键中任选一个按下就亮绿灯。',
  '做一块 5 V 按键灯板，红色电源指示灯常亮，两个独立按钮分别控制黄灯和绿灯。',
  '给仓库做块板载温湿度记录仪，每分钟记录一次，保留一天，配 OLED，单板预算 75 元。',
  '做个机箱温控风扇板，35 ℃ 开、30 ℃ 关，外接 5 V 两线小风扇，含启动电流不超过 80 mA，带 OLED。',
  '做一块双路直流电压采集板，量程 0 到 5 V，每 5 分钟记录一次，保存一天，单板不超过 50 元。',
  '给温室记录温湿度和光照，采集两路 0 到 5 V 直流电压，带 Wi-Fi、OLED 和实时时钟，每分钟记录一次，保留两天。35 ℃ 开启 5 V 两线风扇，30 ℃ 关闭，含启动电流不超过 80 mA。',
  '做一台不带 Wi-Fi 的温度记录仪，配实时时钟，每 5 分钟采集一次，保存 7 天。',
  '给展柜做无线照度计，配 OLED 显示，每 10 秒采样一次，单板预算 48 元。'
]
const validId = id => typeof id === 'string' && /^v[1-9][0-9]{0,5}-[0-9a-f]{12}$/.test(id)
const json = data => JSON.stringify(data, null, 2) + '\n'
const hash = data => createHash('sha256').update(data).digest('hex')
const csv = rows => '\ufeff' + rows.map(row => row.map(value => '"' +
  String(value).replaceAll('"','""') + '"').join(',')).join('\r\n') + '\r\n'

function artifacts({ board, bom, spec, selection, title, schema, files: hashes }) {
  const files = buildEda(board)
  Object.assign(files,purchasing({board,spec}),panelFiles({board,spec}))
  for (const [path, data] of Object.entries(buildFab(board))) files['fab/' + path] = data
  files['BOM.csv'] = csv([
    ['位号或用途', '物料', '单板用量', '总用量', '样例单价 CNY', '单板小计 CNY'],
    ...bom.items.map(r => [r.ref, r.name, r.count, r.count * spec.quantity, r.price.toFixed(2), r.total.toFixed(2)])
  ])
  files['placement.csv'] = csv([
    ['Ref', 'Value', 'Footprint', 'Center X (mm)', 'Center Y (mm, bottom-up)', 'Rotation', 'Side', 'Mount'],
    ...board.components.map(c => [c.ref, c.value, c.footprint, c.x, +(board.heightMm-c.y).toFixed(3), 0, 'Top', c.mount??'THT'])
  ])
  files['wiring.csv'] = csv([
    ['位号','焊盘','引脚','网络'],
    ...board.components.flatMap(c => c.pads.map(p => [c.ref, p.number, p.name, p.net ?? 'NC']))
  ])
  if(schema>=2)Object.assign(files,bringup(board,spec))
  if(schema>=3&&(!hashes||hashes['fit-check.svg']||hashes['fit-check.pdf']))Object.assign(files,fitCheck(board))
  if(selection)files['selection.json']=json({title,spec,selection})
  return files
}

function analogReport(v){
  const m=thresholdMetrics(v.board,v.spec)
  const value=v=>v.toFixed(2)+' '+m.unit
  return ['','## 断电检查与标定','',
    ...(v.board.components[0].source?['procurement.csv 依制造商及料号合并整批净用量。制造商料号为选型参考，通用电阻按系列规则拼写，未核实每个订货变体的库存。估价按同规格样例件计算。购买前复核实物尺寸、成品孔径、供应状态和最新报价。']:[]),
    'J1 的 1 脚接稳压直流 5 V，2 脚接地。没有反接保护。先核对 U1 缺口、D1 平边和输入极性。检查电源对地无短路，再用限流电源上电。不需要固件。',
    '以 J1.2 为地，测 U1.8 供电、U1.2 采样和 U1.3 基准。U1.1 为低时 D1 点亮。7 脚不接。R8 是开集电极上拉，R7 形成正反馈，C3 只接传感分压。',
    '标称亮灯 '+value(m.actual)+' 对应 R2 约 '+m.atOn.toFixed(3)+' kΩ，熄灯 '+value(m.back)+' 对应 '+m.atOff.toFixed(3)+' kΩ。'+
      '亮灯前后 REF 约为 '+m.onV.toFixed(3)+' V 和 '+m.offV.toFixed(3)+' V。',
    '调试时可先不装 R2。断电后在 R2 两焊盘间接入无源电阻箱，缓慢'+(m.parallel?'增大':'减小')+
      '电阻至红灯点亮，再反向调节至熄灭，记录两次阻值与 U1.1 电压。更换实物传感器前断电。不要对带电板直接测电阻。',
    m.ntc?'NTC 按 2.54 mm 预弯，珠体离板通风。用参考温度计缓慢升降温核对。B 值近似未覆盖全量程非线性、响应延时和安装热阻。仅用于提示，不可用于温控或保护。':
      'R2 感光面与 D1 之间加不透光隔板。在目标光线下断开 R2 一脚，实测阻值后更新门限。受光谱、角度及器件离散性影响，不能把电阻值换算成固定照度。',
    '估算采用 4.75–5.25 V、电阻 ±1%、失调 ±9 mV、每脚偏置包络 525 nA、输出低电平 0–0.7 V 和关断漏电 0–1 μA。'+
      (m.ntc?'NTC 的 R25 和 B 分别取 ±1%。':'')+'低电平参数有测试条件。范围仅作元件误差情景分析，未计温漂、噪声或实物偏差。',
    '器件资料见 [TI LM393P](https://www.ti.com/lit/ds/symlink/lm393.pdf)、[TI 比较器应用指南](https://www.ti.com/lit/an/snoaa35f/snoaa35f.pdf)、[Kingbright WP710A10LID](https://www.kingbrightusa.com/images/catalog/spec/WP710A10LID.pdf) 和 '+
      (m.ntc?'[JDT MF52A103F3950(J1)](https://datasheet.lcsc.com/datasheet/pdf/53d050474805d1a7514de53424256519.pdf?productCode=C56508589)。':'[GL5528](https://www.lcsc.com/product-detail/Photoresistors_JCHL-Shenzhen-Jing-Chuang-He-Li-Tech-GL5528-10-20_C10081.html)。')]
}

function panelReport(v){
  const {rows,peakMa}=panelMetrics(v.board,v.spec)
  return ['','## 按键和指示灯','',
    'J1 的 1 脚接稳压 5 V，2 脚接地。无反接保护。B3F-6020 为两脚常开，5.00 mm 引脚间距。D 的 1 脚接阴极平边。无需固件。','',
    ...rows.map(r=>'- D'+r.id+'　'+r.name+'　'+(r.keys.join('、')||'电源直通')+'。R'+r.id+' 为 '+r.r+' kΩ。按典型压降估算约 '+r.ma.toFixed(2)+' mA，保守上界 '+r.upper.toFixed(2)+' mA。'),
    '','电流上界取 5.25 V、电阻 −1% 并忽略灯压降。各按键组另接 4.3 kΩ 下拉。全亮稳态上界合计 '+peakMa.toFixed(2)+' mA，未计接通瞬间的电容充电电流。',
    '核对 procurement.csv 的原厂规格和来料。灯的估计压降采用 2 mA 典型值，实际亮度、压降、触点抖动及并联分流需实测。',
    'truth-table.csv 每行是一组状态。SW 列的 1 表示按住，D 列的 1 表示点亮。按表手动验证。仅作按键示教，不具备记忆、消抖或安全联锁功能。']
}

function report(v) {
  const panel=v.spec.controller==='panel'
  const analog=v.spec.controller==='lm393'
  const timer=v.spec.controller==='tlc555'
  return ['# 愿板 · '+v.title+' · 版本 ' + v.revision, '', '本次需求', '', v.prompt.split(/\r?\n/).map(line=>'    '+line).join('\n'), '',
    '## 选型与约束', '', v.selection.reason, '',
    '板框 '+v.spec.widthMm+' × '+v.spec.heightMm+' mm，'+(v.board.cornerRadiusMm?'四角 R'+v.board.cornerRadiusMm+' mm':'直角')+'，数量 '+v.spec.quantity+' 套，单板预算 ¥'+v.spec.budgetCny+'。', '',
    ...v.selection.choices.map(c=>'- '+c.ref+' · '+c.model+'　'+c.reason),
    ...v.selection.alternatives.map(c=>'- 备选 '+c.models+'（'+(c.unit===null?'无法配置':'¥'+c.unit.toFixed(2))+'） '+c.reason),
    '', '## 工程变更', '',
    ...v.changes.map(s => '- ' + s), '', '## 单板物料估算', '',
    '约 ¥' + v.bom.unit.toFixed(2) + '，采用样例价格。'+(v.spec.stm32||v.spec.auto||timer||analog||panel?'':'排针和外接模块分开核算，')+'不含 PCB、制造及运输费用。',
    '', '## 复验', '', ...v.checks.map(c => '- ' + (c.ok ? '通过' : '待处理') + ' · ' + c.label + '　' + c.detail),
    '', '## 嘉立创 EDA', '', v.eda.detail, '', v.copper?.detail??'', '',
    '打开 WishPCB/WishPCB.eprj3 时请保留相邻子目录。请在副本中编辑，原版本用于增量对比。',
    'fit-check.svg 为中文孔位图，fit-check.pdf 为 '+(fitWidth(v.board)===420?'A3 横向':'A4')+' 矢量打印页。打印时选实际大小 100%，先复测 50 mm 标尺，再核对采购批次实物。孔径是设计值，须预留加工公差。',
    '下单前须复核电路、原厂封装、供电和板厂规则。尚未完成实物验证。fab/ 仅供装配和裸走线预览，复验后请核对 native 目录中光绘压缩包的实铺铜和丝印。',
    ...(v.spec.auto?coreReport(v):v.spec.stm32?stmReport(v):v.spec.instrument?instrumentReport(v):panel?panelReport(v):analog?analogReport(v):timer?['','## 上电与测量','',
      'J1 的 1 脚为稳压直流 5 V，2 脚接地。没有反接保护。断电核对 U1 缺口、C4 正负极、D1 平边和电源极性，确认电源与地无短路后再用限流电源测试。',
      '本板不需要固件。以 J1 的 2 脚为参考地，测 U1 的 8 脚供电和 3 脚输出。低电平时 D1 点亮。'+(v.spec.button?'按住 SW1 时复位拉低，红灯常亮，松开后恢复闪烁。':''),
      '频率按 f = 1 / [ln(2) × (R2 + 2 × R3) × C1] 计算。估算未覆盖温漂和芯片误差。以实测为准，不能当作精密时基。',
      '依据 [TI TLC555 数据手册](https://www.ti.com/lit/ds/symlink/tlc555.pdf) 的无稳态连接和电源旁路建议。低电流红灯参考 [Kingbright WP710A10LID](https://www.kingbrightusa.com/images/catalog/spec/WP710A10LID.pdf)。'
    ]:[v.spec.controller==='passive'?'由 J0 接入外部 3.3 V 主机，禁止接 5 V。':'USB-C 由 U1 模块提供，连接器朝向板顶。请核对采购批次的排距、板边及天线位置。']),
    ...(!v.spec.stm32&&!v.spec.auto&&v.board.components.some(c=>c.kind==='header')?['I²C 模块以 3.3 V 线束外接。按信号逐一接线，勿按模块排针顺序直接插接。上拉及地址跳线按复验说明配置。']:[]),
    ...(v.spec.pullups?['R6 和 R7 在载板上分别把 SDA、SCL 拉到 3.3 V。装这两只 4.7 kΩ 时请断开外设和主机侧上拉，避免并联。若模块上的上拉无法断开，应先复核组合阻值并改版。C3 用于接口旁路，模块附近仍须保留本地去耦。上升时间按 [TI I²C 上拉计算](https://www.ti.com/lit/an/slva689/slva689.pdf) 估算，线束电容和波形需实测。']:[]),
    ...(!v.spec.instrument&&v.spec.display&&v.spec.controller!=='passive'?['自检示例支持 3.3 V、0x3C 的 [SSD1306](https://cdn-shop.adafruit.com/datasheets/SSD1306.pdf) 128 × 64 内置电荷泵模块，依赖 MicroPython framebuf。可显示缺失地址数、板载温度、ADC、按键及红灯状态。其他 I²C 传感器只做地址自检。']:[]),
    ...(!v.spec.auto&&v.spec.thermometer?['U2 使用 [DS18B20+](https://www.analog.com/media/en/technical-documentation/data-sheets/ds18b20.pdf) 的 TO-92 版本，平面朝板图下方。左脚为 GND，中脚 DQ 向平面侧预弯 1.27 mm，右脚为 3V3。请对照实物和 1∶1 孔位图检查后焊接。',
      'R5 为 4.7 kΩ 数据上拉。使用独立 3.3 V 电源脚，不支持寄生供电。示例依赖 MicroPython 的 onewire 和 ds18x20 模块，通过串口输出温度。请检查板上热源与实测温偏。']:[]),
    ...(v.spec.auto||v.spec.stm32||v.spec.instrument||timer||analog||panel||v.spec.controller==='passive'?[]:['firmware/main.py 为 MicroPython 自检示例，按实际 GPIO 生成。可扫描地址、检查按键、驱动指示灯或感应明暗。请先检查供电和引脚，阈值需现场标定。']),
    ...(v.spec.alarmC!=null?['高温指示将使用 DS18B20 实测值，约每秒读取一次。亮灯条件按本版设定，熄灭阈值低 1 ℃。仅用于实验观察，不能用于过温保护或安全监控。']:[]),
    (v.spec.stm32||v.spec.auto?'顶层混装，按 Mount 区分贴片与通孔。贴片机角度基准必须对照实物 1 脚复核。':'所有载板焊点均为通孔。')+'placement.csv 记录封装参考点，原生坐标表的 Mid 是焊盘中心，Ref 是封装参考点。', ''].join('\n')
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
      const { revision, created, prompt, parent, spec, title,board,bom } = await loadDesign(id, dir)
      const parts=[...new Set(board.components.flatMap(c=>c.source?[c.value,c.source.mpn,c.source.maker,c.source.lcsc].filter(Boolean):[c.value]))]
      versions.push({id,revision,created,prompt,parent,spec,title,light:spec.light,parts,unit:bom.unit})
    } catch { invalid++ }
  }
  versions.sort((a,b) => b.created.localeCompare(a.created))
  return {versions, invalid}
}

// The command line and host use the same bounded worker pool as the workbench.
const solveDefault=(intent,base)=>intent.hub&&!base?interactivePlan(intent,base):plan(intent,base)

export async function generate({ prompt, parent = null, provider = 'local', hostIntent }, {dir = root, verify = verifyEda, copper=verify===verifyEda, solve=solveDefault} = {}) {
  const previous = parent === null ? null : await loadDesign(parent, dir)
  const priorFiles=previous?await readFiles(previous,dir):null
  let parsed
  try {
    parsed = provider === 'host'
      ? {intent: validateReply(hostIntent, prompt, !!previous,previous?.spec), source: 'host'}
      : await parseWish(prompt, {isRevision: !!previous, provider,prior:previous?.spec})
  } catch (e) { throw new Conflict(e.message) }
  const result = await solve(parsed.intent, previous)
  const revision = (previous?.revision ?? 0) + 1
  const id = 'v' + revision + '-' + randomBytes(6).toString('hex')
  const draft = join(dir, '.' + id)
  const v = {...result, schema:designSchema, id, parent, revision, prompt, parsed, created: new Date().toISOString()}
  const files = artifacts(v)
  if(v.board.ground){
    try{v.copper=await prepareGround(v.board,files,{previous,priorFiles,enabled:copper})}
    catch(e){
      throw new Conflict('专业版重建地铜失败，未发布新版本。请检查本地工程目录、外部交互权限及独立会话状态。'+
        (/^(?:地铜|专业版的铺铜|没有与底层|铺铜副本|铺铜目录|铺铜期间|画布未就绪|铺铜网络|验证工程树未就绪|专业版未能重建全部铜区|实铺铜区的数量|内层物理顺序)/.test(e.message)?e.message:''))
    }
  }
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
