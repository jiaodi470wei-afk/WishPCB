import { isDeepStrictEqual as same } from 'node:util'
import { features,controllers,modules,ledDesign,combinations,materialize,costSheet } from './catalog.mjs'
import { layout } from './layout.mjs'
import { checkFab } from './fab.mjs'

export class Conflict extends Error {
  constructor(detail, checks = []) {
    super(detail)
    this.checks = checks
  }
}

const flags=Object.keys(features)
const numbers=['ledMaxMa','widthMm','heightMm','budgetCny','quantity']
const defaults={widthMm:50,heightMm:35,budgetCny:60,quantity:100,wifi:false,
  ...Object.fromEntries(flags.map(k=>[k,false]))}
const fixed=c=>c.locked??['U1','J1'].includes(c.ref)
const lockedTrace=t=>t.locked??t.id.startsWith('J1-')
const sensors=board=>board.components.filter(c=>/^J[1-9]/.test(c.ref))
const meanings=names=>names.map(k=>features[k]).join('、')

export function locked(board) {
  return {size:[board.widthMm,board.heightMm],holes:board.holes,
    fixed:board.components.filter(fixed),routes:board.traces.filter(lockedTrace)}
}

function applyLocks(intent,base,changes) {
  if(!intent || (!Object.hasOwn(intent,'lockRefs')&&!Object.hasOwn(intent,'lockRoutes')))return base
  if(!base)throw new Conflict('锁定指定对象需要已生成的父版本。')
  const refs=intent.lockRefs
  if(Object.hasOwn(intent,'lockRefs')&&(!Array.isArray(refs)||!refs.length||
      refs.some(ref=>typeof ref!=='string'||!/^(?:SW|[JURCD])\d{1,3}$/.test(ref))))
    throw new Conflict('锁定列表需要有效位号。')
  if(Object.hasOwn(intent,'lockRoutes')&&intent.lockRoutes!==true)throw new Conflict('不能解除走线锁定。')
  const board=structuredClone(base.board)
  for(const ref of refs??[]){
    const part=board.components.find(c=>c.ref===ref)
    if(!part)throw new Conflict('父版中找不到 '+ref+'，请核对位号。')
    if(!fixed(part)){
      part.locked=true
      changes.push('锁定 '+ref+' '+part.value+' 的型号、封装及位置')
    }
  }
  if(intent.lockRoutes){
    const free=board.traces.filter(t=>!lockedTrace(t))
    for(const trace of free)trace.locked=true
    if(free.length)changes.push('锁定另外 '+free.length+' 条走线，保留父版全部铜线')
  }
  return {...base,board}
}

function validate(intent,base,addedLocks) {
  if(!intent||typeof intent!=='object'||Array.isArray(intent))throw new Conflict('需要明确的板卡需求')
  for(const [key,val] of Object.entries(intent)){
    if(key==='unsupported'&&Array.isArray(val)&&val.every(s=>typeof s==='string')){
      if(val.length)throw new Conflict(val.join('。'))
    } else if(key==='lockRefs'||key==='lockRoutes'){
      continue // applyLocks 已校验父版位号和保护范围。
    } else if([...flags,'wifi','moveUsb','moveHoles'].includes(key)){
      if(typeof val!=='boolean')throw new Conflict('开关参数类型不正确')
    } else if(numbers.includes(key)){
      if(!Number.isFinite(val)||val<=0||val>1000000||(key==='quantity'&&!Number.isInteger(val)))
        throw new Conflict('尺寸、预算或数量超出允许范围')
    } else if(key==='controller'){
      if(typeof val!=='string'||!Object.hasOwn(controllers,val))throw new Conflict('不支持该主控')
    } else if(key==='models'){
      if(!Array.isArray(val)||val.some(m=>typeof m!=='string'||!Object.hasOwn(modules,m)))throw new Conflict('不支持该外设型号')
    } else throw new Conflict('未知的需求字段，请重新描述')
  }
  if(intent.moveUsb||intent.moveHoles)
    throw new Conflict((intent.moveUsb?'USB-C 接口固定在 U1 上':'安装孔已锁定')+'，本次改版不能移动它。请保留原位置。')
  const previous=base?{...defaults,controller:'esp32c3',models:[],...base.spec}:null
  const spec={...(previous??defaults)}
  for(const key of [...numbers,...flags,'controller','wifi'])if(Object.hasOwn(intent,key))spec[key]=intent[key]
  if(base&&(spec.widthMm!==previous.widthMm||spec.heightMm!==previous.heightMm))throw new Conflict('板框已锁定。要修改尺寸，请新建一个设计。')
  if([spec.widthMm,spec.heightMm].some(v=>v!==+v.toFixed(3)))throw new Conflict('板框尺寸最多精确到 0.001 mm')
  if(spec.widthMm<20||spec.widthMm>120||spec.heightMm<16||spec.heightMm>100)
    throw new Conflict('支持板宽 20–120 mm、板高 16–100 mm，实际可用尺寸还需通过布局检查。')
  if(base&&spec.controller!==previous.controller)throw new Conflict('主控和上游接口已锁定，更换平台需新建设计。')
  if(intent.ledMaxMa!=null&&(!spec.led||intent.ledMaxMa<.5||intent.ledMaxMa>4))
    throw new Conflict('红色指示灯电流上限须在 0.5–4 mA 范围内，且设计需包含指示灯。')
  if(!spec.led)delete spec.ledMaxMa
  const resistor=base?.board.components.find(c=>c.ref==='R1')
  if(resistor&&fixed(resistor)&&spec.led&&resistor.value!==ledDesign(spec.ledMaxMa).ohms+'R')
    throw new Conflict('R1 阻值已锁定，请在新建设计中调整指示灯上限。')
  if(!flags.some(k=>spec[k]))throw new Conflict('请至少选择一个检测、显示、时钟、按键或指示功能。')
  const requested=intent.models??[]
  const retain=(previous?.models??[]).filter(n=>modules[n].functions.every(k=>spec[k]))
  spec.models=[...new Set([...retain,...requested])].sort()
  if(spec.models.some(n=>modules[n].functions.some(k=>!spec[k])))throw new Conflict('指定型号与所需功能不一致')
  if(base){
    for(const c of base.board.components.filter(fixed)){
      const used=c.features??modules[c.value]?.functions??[]
      if(used.some(k=>!spec[k]))throw new Conflict(c.ref+' '+c.value+' 已锁定，移除需要新建设计或从锁定前的版本另建分支。')
    }
    if(!addedLocks&&same(previous,spec))throw new Conflict('这项需求已满足，没有生成重复版本。')
  }
  return spec
}

function geometry(board,spec,before){
  const {widthMm:w,heightMm:h}=spec
  if(board.widthMm!==w||board.heightMm!==h||board.holes.length!==4)return false
  if(!board.holes.every((hole,i)=>hole.id==='H'+(i+1)&&hole.drill===2.7&&
    hole.x===+([3,w-3,3,w-3][i]).toFixed(3)&&hole.y===+([3,3,h-3,h-3][i]).toFixed(3)))return false
  if(!before)return board.components[0].body.y===0 && board.components.every(fixed)
  const keep=before.components.every(old=>{
    const c=board.components.find(x=>x.ref===old.ref)
    if(!c)return !fixed(old)
    const replaceR1=old.ref==='R1'&&!fixed(old)&&c.value===ledDesign(spec.ledMaxMa).ohms+'R'
    return (old.value===c.value||replaceR1)&&old.footprint===c.footprint&&same(old.body,c.body)&&(old.address===c.address||(!fixed(old)&&old.value==='MPU6050'&&c.address==='0x69'))&&
      old.x===c.x&&old.y===c.y&&(!fixed(old)||fixed(c))&&old.pads.every((p,i)=>{
        const next=c.pads[i]
        if(!next)return false
        // 只允许曾空闲或已经移除分支的主控脚重新分配。
        const freed=p.net&&!board.components.some(other=>other.ref!==c.ref&&other.pads.some(q=>q.net===p.net))
        return same(p,next)||(old.ref==='U1'&&(!p.net||freed)&&same({...p,net:next.net},next))
      })
  })
  return keep&&same(before.holes,board.holes)&&before.traces.every(t=>
    board.traces.some(next=>same(next,t)||(!lockedTrace(t)&&same(next,{...t,locked:true})))||(!lockedTrace(t)&&[t.from,t.to].some(id=>
      !board.components.some(c=>c.ref===id?.split('.')[0]))))
}

export function checkDesign(board,spec,before) {
  const checks=[]
  const check=(id,label,ok,detail)=>checks.push({id,label,ok:!!ok,detail})
  const parts=board.components, headers=sensors(board), names=headers.map(c=>c.value)
  const bom=costSheet(spec,parts)
  const expected=materialize(spec,names,board)
  const match=expected.length===parts.length&&expected.every((c,i)=>{
    const actual=parts[i]
    return c.ref===actual.ref&&c.value===actual.value&&c.footprint===actual.footprint&&
      actual.pads.length===c.pads.length&&c.pads.every((p,j)=>{
        const q=actual.pads[j]
        return q.number===p.number&&q.name===p.name&&q.net===p.net&&q.drill===p.drill&&q.diameter===p.diameter&&
          Math.abs(q.x-actual.x-p.x)<.001&&Math.abs(q.y-actual.y-p.y)<.001
      })
  })
  const mapping=parts[0].pads.filter(p=>p.net&&p.net!==p.name).map(p=>p.name+' → '+p.net)
  check('pins','接口与引脚映射',match,match?[...mapping,...(headers.length?['排针 1–4 脚依次为 GND、3V3、SDA、SCL']:[])].join('，'):'引脚与预定网络不符')
  const provided=parts.flatMap(c=>modules[c.value]?.functions??(c.kind==='led'||c.kind==='button'?[c.kind]:c.kind==='photoresistor'?['ambient']:[]))
  check('coverage','功能覆盖',flags.every(k=>spec[k]===provided.includes(k))&&spec.models.every(m=>names.includes(m))&&
    (!spec.wifi||controllers[spec.controller].wifi),meanings(flags.filter(k=>spec[k])))
  const addresses=headers.map(c=>c.address)
  const valid=headers.every(c=>c.address===modules[c.value].address||(c.value==='MPU6050'&&c.address==='0x69'))
  check('address','I²C 地址',valid&&new Set(addresses).size===headers.length,
    headers.map(c=>c.ref+' '+c.address+' '+(c.address==='0x69'?'AD0 接高':modules[c.value].setting)).join('，')||'无 I²C 外设')
  const ma=names.reduce((sum,n)=>sum+modules[n].ma,0)+(spec.led?ledDesign(spec.ledMaxMa).maxMa:0)+(spec.button?1:0)+(spec.ambient?1:0)
  check('rail','外设供电预算',ma<=100,'3.3 V 外设预留 '+ma+' / 100 mA，需确认'+(spec.controller==='passive'?'外部电源':'主控稳压器')+'余量。')
  if(headers.length){
    const cap=50+headers.length*25
    const rise=0.8473*4700*cap/1000
    check('bus','上拉与上升时间估算',rise<=1000&&3300/4700<=3,
      '100 kHz，整条总线仅留一组 4.7 kΩ 至 3.3 V 的上拉，其余断开。估计 '+cap+' pF，上升约 '+Math.round(rise)+' ns，须实测。')
  }
  if(spec.led){
    const {ohms,nominal,worst,maxMa,powerMw}=ledDesign(spec.ledMaxMa)
    check('led','LED 电流与功率',parts.some(c=>c.ref==='R1'&&c.value===ohms+'R')&&worst<=maxMa&&powerMw<125,
      'R1 选 '+ohms+' Ω。按 3.3 V、红灯 2 V 估算 '+nominal.toFixed(2)+' mA。按供电 +5%、Vf 低至 1.8 V、电阻 −5% 估计上界 '+worst.toFixed(2)+' / '+maxMa+' mA，电阻耗散 '+powerMw.toFixed(1)+' mW。')
  }
  if(spec.ambient){
    const max=3.465*10100/(4653+10100)
    const input=ldr=>3.3*10000/(ldr+14700)
    const sensor=parts.find(c=>c.ref==='R2')
    const pin=parts[0].pads.find(p=>p.net==='LIGHT_ADC')
    if(spec.led){
      const lamp=parts.find(c=>c.ref==='D1')
      const distance=lamp&&sensor?Math.hypot(lamp.x-sensor.x,lamp.y-sensor.y):0
      check('optics','发光与感光器件间距',distance>=15,'D1 与 R2 中心相距 '+distance.toFixed(2)+' mm，设计目标至少 15 mm。需核查遮光和壳内反射。')
    }
    check('adc','明暗分压与滤波',sensor?.value==='GL5528'&&pin&&max<2.5,
      (pin?.name??'ADC')+' 采样，R3 4.7 kΩ、R4 10 kΩ 按 1% 计算。光敏电阻按 1 MΩ、10 kΩ 估算约 '+input(1e6).toFixed(3)+' V、'+input(1e4).toFixed(2)+' V，短路及容差上界 '+max.toFixed(3)+' V。C1 100 nF 滤波。只判断相对明暗，请按环境标定。')
  }
  if(spec.button)check('key','按键电平',parts.some(c=>c.ref==='SW1'&&c.pads[1].net==='GND'),'常开按键，固件须开启内部上拉并消抖，低电平有效。')
  check('cost','单板物料预算',bom.unit<=spec.budgetCny,'估算 ¥'+bom.unit.toFixed(2)+'，上限 ¥'+spec.budgetCny+'，未含板费、加工、运费。')
  const inside=parts.every(({body:b})=>b.x>=0&&b.y>=0&&b.x+b.width<=board.widthMm&&b.y+b.height<=board.heightMm)
  check('body','器件外形',inside,inside?'载板器件均在板框内，I²C 模块通过线束外接。':'器件超出板框')
  const kept=geometry(board,spec,before)
  check('locks','约束保护',kept,kept?'保护板框、四个安装孔、已锁定器件和既有分支。':'锁定对象或既有走线被改动')
  return [...checks,...checkFab(board)]
}

function candidates(spec,base){
  const platforms=spec.controller?[spec.controller]:['esp32c3','xiao']
  const results=[]
  for(const controller of platforms){
    if(spec.wifi&&!controllers[controller].wifi)continue
    if(controller==='passive'&&(spec.led||spec.button||spec.ambient))continue
    for(const names of combinations(spec,base?.board)){
      const functions=names.flatMap(s=>modules[s].functions)
      if(functions.length!==new Set(functions).size)continue
      const next={...spec,controller}
      const components=materialize(next,names,base?.board)
      const bom=costSheet(next,components)
      // 优先减少外接线束，同等数量下优先沿用已验证的 SHT30 接口，再比较物料费用。
      const rank=names.length*1000+(names.includes('AHT20')?10:0)+bom.unit
      results.push({spec:next,components,bom,rank,models:[controllers[controller].name,...names].join(' + '),unit:bom.unit})
    }
  }
  return results.sort((a,b)=>a.rank-b.rank)
}

function explain(c,spec){
  if(c.kind==='controller')return c.value.includes('ESP32')?'集成 USB-C 供电和 Wi-Fi，满足本轮接口需求':'USB-C 供电，按 RP2040 引脚分配'
  if(c.kind==='upstream')return '由外部主机提供 3.3 V 和 I²C 信号'
  if(c.kind==='header')return meanings(c.features)+'，地址 '+c.address+'，预留 '+modules[c.value].ma+' mA'
  if(c.feature==='ambient')return {R2:'光照越强阻值越小，采样电压上升',R3:'限制强光端的输入电压',R4:'下拉分压，设定感应范围',C1:'对 ADC 输入做低通滤波'}[c.ref]
  return {led:'低电流红色指示',button:'常开按键，按下接地',resistor:'按 '+ledDesign(spec.ledMaxMa).maxMa+' mA 上限选取 E24 阻值'}[c.kind]
}

export function plan(intent,base=null) {
  const changes=[]
  base=applyLocks(intent,base,changes)
  const requirements=validate(intent,base,changes.length)
  const pool=candidates(requirements,base)
  if(!pool.length)throw new Conflict('所选平台、指定型号与功能冲突。无主控板仅支持 I²C，Wi-Fi 需要 ESP32-C3，既有模块不能被隐式替换。')
  let chosen,board,checks
  for(const candidate of pool){
    if(candidate.unit>requirements.budgetCny){candidate.reason='超出单板预算';continue}
    if(chosen){candidate.reason='备选，按模块数、接口偏好及成本排序，未布线';continue}
    try{
      const next=layout({...candidate.spec,components:candidate.components},base?.board)
      const reviewed=checkDesign(next,candidate.spec,base?.board)
      const failed=reviewed.filter(c=>!c.ok)
      if(failed.length){candidate.reason=failed.map(c=>c.label+'未通过。'+c.detail).join(' ');continue}
      chosen=candidate
      board=next
      checks=reviewed
    } catch(e){candidate.reason=e.message}
  }
  if(!chosen){
    const lowest=Math.min(...pool.map(c=>c.unit))
    throw new Conflict(lowest>requirements.budgetCny?'单板物料预算不足，最低估算 ¥'+lowest.toFixed(2)+'。':pool.find(c=>c.unit<=requirements.budgetCny).reason)
  }
  const {spec,bom}=chosen
  const title=meanings(flags.filter(k=>spec[k]))+(spec.controller==='passive'?'扩展板':'板')
  if(!base)changes.push('建立 '+spec.widthMm+' × '+spec.heightMm+' mm 双层板与四个安装孔')
  const old=base?.board.components??[]
  const removed=old.filter(c=>!board.components.some(n=>n.ref===c.ref))
  for(const c of board.components.filter(n=>!old.some(o=>o.ref===n.ref)))changes.push('新增 '+c.ref+' '+c.value)
  for(const c of removed)changes.push('移除 '+c.ref+' '+c.value)
  if(base){
    const r1=board.components.find(c=>c.ref==='R1')
    const former=old.find(c=>c.ref==='R1')
    if(former&&r1&&former.value!==r1.value)changes.push('调整 R1 限流电阻 '+former.value+' → '+r1.value+'，保留焊盘及走线')
    for(const c of sensors(board)){
      const before=old.find(o=>o.ref===c.ref)
      if(before&&before.address!==c.address)changes.push(c.ref+' 地址改为 '+c.address+'，需将模块 AD0 接高')
    }
    if(spec.quantity!==base.spec.quantity)changes.push('批量调整为 '+spec.quantity+' 套')
    if(spec.budgetCny!==base.spec.budgetCny)changes.push('预算调整为 ¥'+spec.budgetCny.toFixed(2))
    if(!changes.length)changes.push('更新功能约束，沿用现有电路')
  }
  const selection={
    reason:'枚举 '+pool.length+' 种组合，先满足平台、预算和锁定条件，再优先减少线束、沿用已验证接口并比较成本。已选方案通过布局布线复验。',
    choices:board.components.map(c=>({ref:c.ref,model:c.value,reason:explain(c,spec)})),
    alternatives:pool.filter(c=>c!==chosen).map(({models,unit,reason})=>({models,unit,reason}))
  }
  return {title,spec,board,bom,selection,checks,changes,removed:removed.length?{
    component:removed[0],components:removed,traces:base.board.traces.filter(t=>!board.traces.some(n=>n.id===t.id))
  }:null,delta:base?+(bom.unit-base.bom.unit).toFixed(2):0}
}
