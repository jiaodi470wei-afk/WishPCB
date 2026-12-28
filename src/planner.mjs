import { isDeepStrictEqual as same } from 'node:util'
import {defaultRadius,validRadius,radiusOf,outlineLabel} from './outline.mjs'
import {instrumentPlan,checkInstrument} from './instrument.mjs'
import {checkPanel,panelPlan,panelSizes,PanelLayoutError} from './panel.mjs'
import { features,controllers,modules,ledDesign,combinations,materialize,costSheet } from './catalog.mjs'
import { layout, clearZones, fabricationZones, wireLength, busPaths } from './layout.mjs'
import { checkFab } from './fab.mjs'
import {comparatorPlan,checkComparator,ComparatorLayoutError} from './comparator.mjs'
import {timerPlan,checkTimer,TimerLayoutError} from './timer.mjs'
import {assemblyGraphics} from './eda/artwork.mjs'

import {stm32Plan} from './stm32/plan.mjs'
import {checkStm} from './stm32/check.mjs'
import {surfacePlan} from './console/plan.mjs'
import {checkSurface} from './console/check.mjs'
import {hubPlan} from './hub/plan.mjs'
import {checkHub} from './hub/check.mjs'
import {meterPlan} from './rail/plan.mjs'
import {checkMeter} from './rail/check.mjs'
import {capturePlan} from './capture/plan.mjs'
import {checkCapture} from './capture/check.mjs'
import {drivePlan} from './drive/plan.mjs'
import {checkDrive} from './drive/check.mjs'
import {autoPlan} from './auto/plan.mjs'
import {checkAuto} from './auto/check.mjs'
export const designSchema=5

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
  return {size:[board.widthMm,board.heightMm],cornerRadiusMm:radiusOf(board),holes:board.holes,
    fixed:board.components.filter(fixed),routes:board.traces.filter(lockedTrace),...(board.vias?{vias:board.vias.filter(v=>v.locked)}:{})}
}

function applyLocks(intent,base,changes) {
  if(!intent || (!Object.hasOwn(intent,'lockRefs')&&!Object.hasOwn(intent,'lockRoutes')))return base
  if(!base)throw new Conflict('锁定指定对象需要已生成的父版本。')
  const refs=intent.lockRefs
  if(Object.hasOwn(intent,'lockRefs')&&(!Array.isArray(refs)||!refs.length||
      refs.some(ref=>typeof ref!=='string'||!/^(?:RV|SW|BZ|[JURCDYQ])\d{1,3}$/.test(ref))))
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
    for(const v of board.vias??[])v.locked=true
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
    } else if(key==='alarmC'){
      if(!Number.isFinite(val)||val< -10||val>85||val!==+val.toFixed(2))throw new Conflict('高温提示阈值支持 −10 至 85 ℃，最多两位小数。请另行核对实物测温误差。')
    } else if([...flags,'wifi','moveUsb','moveHoles','alarmStrict','cancelAlarm'].includes(key)){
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
  if(Object.hasOwn(intent,'cancelAlarm')){
    if(!intent.cancelAlarm||previous?.alarmC==null||intent.alarmC!=null||intent.alarmStrict!=null)
      throw new Conflict('只能单独取消已有的高温提示。')
    delete spec.alarmC
    delete spec.alarmStrict
  }
  if(intent.alarmStrict!=null&&intent.alarmC==null)throw new Conflict('改变高温提示条件时请同时给出温度阈值。')
  if(intent.alarmC!=null){
    spec.alarmC=intent.alarmC
    spec.alarmStrict=intent.alarmStrict??previous?.alarmStrict??false
  }
  if(spec.alarmC!=null&&(!spec.thermometer||!spec.led||spec.ambient))
    throw new Conflict('高温提示需要板载 DS18B20 和一颗独立红灯。请先取消高温提示，再改为明暗控制或移除器件。')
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
  if(spec.pullups&&!['temperature','light','pressure','motion','display','clock'].some(k=>spec[k]))
    throw new Conflict('板载上拉需要 I²C 外设接口，请指定要连接的模块。')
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
  if(!before)return (board.components[0].body.y===0 ||
    (board.artwork&&board.components[0].kind==='upstream'&&board.components[0].y===+(h/2).toFixed(3))) && board.components.every(fixed)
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
  if(radiusOf(board)!==radiusOf(spec))
    return [{id:'outline',label:'板框圆角',ok:false,detail:'实际板框圆角与设计约束不符。'}]
  if(spec.hub||board.stm32?.hub)return checkHub(board,spec,before)
  if(spec.meter||board.stm32?.meter)return checkMeter(board,spec,before)
  if(spec.capture||board.stm32?.capture)return checkCapture(board,spec,before)
  if(spec.surface||board.stm32?.surface)return checkSurface(board,spec,before)
  if(spec.drive||board.stm32?.drive)return checkDrive(board,spec,before)
  if(spec.auto)return checkAuto(board,spec,before)
  if(spec.stm32)return checkStm(board,spec,before)
  if(spec.instrument)return checkInstrument(board,spec,before)
  if(spec.controller==='panel')return checkPanel(board,spec,before)
  if(spec.controller==='lm393')return checkComparator(board,spec,before)
  if(spec.controller==='tlc555')return checkTimer(board,spec,before)
  const checks=[]
  const check=(id,label,ok,detail)=>checks.push({id,label,ok:!!ok,detail})
  const parts=board.components, headers=sensors(board), names=headers.map(c=>c.value)
  const bom=costSheet(spec,parts)
  const expected=materialize(spec,names,board,{modern:!!board.artwork})
  const match=expected.length===parts.length&&expected.every((c,i)=>{
    const actual=parts[i]
    return c.ref===actual.ref&&c.kind===actual.kind&&c.value===actual.value&&c.footprint===actual.footprint&&
      c.body.width===actual.body.width&&c.body.height===actual.body.height&&c.pitchAxis===actual.pitchAxis&&
      Math.abs(actual.body.x-actual.x-c.body.x)<.001&&Math.abs(actual.body.y-actual.y-c.body.y)<.001&&
      actual.pads.length===c.pads.length&&c.pads.every((p,j)=>{
        const q=actual.pads[j]
        return q.number===p.number&&q.name===p.name&&q.net===p.net&&q.drill===p.drill&&q.diameter===p.diameter&&
          Math.abs(q.x-actual.x-p.x)<.001&&Math.abs(q.y-actual.y-p.y)<.001
      })
  })
  const mapping=parts[0].pads.filter(p=>p.net&&p.net!==p.name).map(p=>p.name+' → '+p.net)
  check('pins','接口与引脚映射',match,match?[...mapping,...(headers.length?['排针 1–4 脚依次为 GND、3V3、SDA、SCL']:[])].join('，'):'引脚与预定网络不符')
  const provided=parts.flatMap(c=>modules[c.value]?.functions??(['led','button','thermometer'].includes(c.kind)?[c.kind]:c.kind==='photoresistor'?['ambient']:c.ref==='R6'?['pullups']:[]))
  check('coverage','功能覆盖',flags.every(k=>spec[k]===provided.includes(k))&&spec.models.every(m=>names.includes(m))&&
    (!spec.wifi||controllers[spec.controller].wifi),meanings(flags.filter(k=>spec[k])))
  const addresses=headers.map(c=>c.address)
  const valid=headers.every(c=>c.address===modules[c.value].address||(c.value==='MPU6050'&&c.address==='0x69'))
  check('address','I²C 地址',valid&&new Set(addresses).size===headers.length,
    headers.map(c=>c.ref+' '+c.address+' '+(c.address==='0x69'?'AD0 接高':modules[c.value].setting)).join('，')||'无 I²C 外设')
  const ma=names.reduce((sum,n)=>sum+modules[n].ma,0)+(spec.led?ledDesign(spec.ledMaxMa).maxMa:0)+(spec.button?1:0)+(spec.ambient?1:0)+(spec.thermometer?3:0)
  check('rail','外设供电预算',ma<=100,'3.3 V 外设预留 '+ma+' / 100 mA，需确认'+(spec.controller==='passive'?'外部电源':'主控稳压器')+'余量。')
  if(headers.length){
    const cap=50+headers.length*25
    const rise=0.8473*4700*cap/1000
    check('bus','上拉与上升时间估算',rise<=1000&&3300/4700<=3,
      '100 kHz，整条总线仅留一组 4.7 kΩ 至 3.3 V 的上拉，其余断开。估计 '+cap+' pF，上升约 '+Math.round(rise)+' ns，须实测。')
    if(spec.pullups){
      const {supply,ground,sda,scl,ok}=busPaths(board)
      check('pullups','板载上拉与排针旁路',ok&&
        rise*1.01<=1000&&['R6','R7'].every(ref=>parts.some(c=>c.ref===ref&&c.value==='4K7')),
        'R6 接 SDA，R7 接 SCL，到接口分别 '+sda.toFixed(2)+' 和 '+scl.toFixed(2)+' mm。C3 至电源和地分别 '+supply.toFixed(2)+
        ' 和 '+ground.toFixed(2)+' mm。装上 R6、R7 时断开模块上的上拉。外接模块仍须自行去耦。')
    }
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
    if(board.artwork){
      const a=wireLength(board,'LIGHT_ADC','U1.'+pin?.number,'C1.1')
      const b=wireLength(board,'LIGHT_ADC','U1.'+pin?.number,'R3.2')
      check('adc-wire','ADC 采样路径',a<=12&&b<=42,'从 ADC 脚沿铜线到 C1 为 '+a.toFixed(2)+' mm，到 R3 为 '+b.toFixed(2)+' mm。布线目标分别不超过 12 和 42 mm。')
    }
  }
  if(spec.button)check('key','按键电平',parts.some(c=>c.ref==='SW1'&&c.pads[1].net==='GND'),'常开按键，固件须开启内部上拉并消抖，低电平有效。')
  if(spec.thermometer){
    const sensor=parts.find(c=>c.kind==='thermometer'),data=parts[0].pads.find(p=>p.net==='ONEWIRE')
    const rail=wireLength(board,'3V3','U2.3','C2.1'),gnd=wireLength(board,'GND','U2.1','C2.2')
    const distance=sensor?Math.hypot(sensor.x-parts[0].x,sensor.y-parts[0].y):0
    check('temperature-probe','板载温度计接线与去耦',sensor?.value==='DS18B20+'&&data&&distance>=15&&rail<=11&&gnd<=11&&
      parts.some(c=>c.ref==='R5'&&c.value==='4K7')&&parts.some(c=>c.ref==='C2'&&c.value==='100nF'),
      (data?.name??'GPIO')+' 接 DQ，4.7 kΩ 上拉至 3.3 V。C2 至电源和地分别为 '+rail.toFixed(2)+' 和 '+gnd.toFixed(2)+
      ' mm。U2 与主控中心相距 '+distance.toFixed(2)+' mm，请实测板上发热偏差。')
    if(spec.alarmC!=null)check('temperature-indicator','温度提示与指示灯',spec.led&&!spec.ambient&&
      spec.alarmC>=-10&&spec.alarmC<=85&&parts[0].pads.some(p=>p.net==='LED_OUT'),
      'U2 读数'+(spec.alarmStrict?'超过':'达到')+' '+spec.alarmC+' ℃ 时 D1 点亮，降到 '+ +(spec.alarmC-1).toFixed(2)+' ℃ 时熄灭。仅供提示，未校准，不适用于安全保护。')
  }
  check('cost','单板物料预算',bom.unit<=spec.budgetCny,'估算 ¥'+bom.unit.toFixed(2)+'，上限 ¥'+spec.budgetCny+'，未含板费、加工、运费。')
  const inside=parts.every(({body:b},i)=>b.x>=0&&b.y>=0&&b.x+b.width<=board.widthMm&&b.y+b.height<=board.heightMm&&
    board.holes.every(p=>Math.hypot(Math.max(0,b.x-p.x,p.x-b.x-b.width),Math.max(0,b.y-p.y,p.y-b.y-b.height))>=2.849)&&
    parts.slice(i+1).every(({body:r})=>b.x+b.width+1.649<=r.x||r.x+r.width+1.649<=b.x||
      b.y+b.height+1.649<=r.y||r.y+r.height+1.649<=b.y))
  check('body','器件外形',inside,inside?'载板器件均在板框内，I²C 模块通过线束外接。':'器件超出板框')
  const kept=geometry(board,spec,before)
  check('locks','约束保护',kept,kept?'保护板框、四个安装孔、已锁定器件和既有分支。':'锁定对象或既有走线被改动')
  if(board.artwork){
    check('zones','安装与射频净空',same(fabricationZones(board),board.ground)&&clearZones(board),
      '四处安装孔周围禁铺铜。'+(spec.controller==='esp32c3'?'天线投影内两层避线且底层禁铺，需用实物复核天线位置、近场环境和外壳遮挡。':''))
  }
  return [...checks,...checkFab(board)]
}

function candidates(spec,base,modern){
  const platforms=spec.controller?[spec.controller]:['esp32c3','xiao']
  const results=[]
  for(const controller of platforms){
    if(spec.wifi&&!controllers[controller].wifi)continue
    if(controller==='passive'&&(spec.led||spec.button||spec.ambient||spec.thermometer))continue
    for(const names of combinations(spec,base?.board)){
      const functions=names.flatMap(s=>modules[s].functions)
      if(functions.length!==new Set(functions).size)continue
      const next={...spec,controller}
      const components=materialize(next,names,base?.board,{modern})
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
  if(c.feature==='pullups')return {R6:'SDA 经 4.7 kΩ 上拉至 3.3 V',R7:'SCL 经 4.7 kΩ 上拉至 3.3 V',C3:'排针电源旁路，不能替代模块侧去耦'}[c.ref]
  if(c.feature==='thermometer')return {U2:'三线供电的板载数字测温，1-Wire 通信',R5:'将 DQ 通过 4.7 kΩ 上拉至 3.3 V',C2:'就近旁路温度计的电源与地'}[c.ref]
  if(c.feature==='ambient')return {R2:'光照越强阻值越小，采样电压上升',R3:'限制强光端的输入电压',R4:'下拉分压，设定感应范围',C1:'对 ADC 输入做低通滤波'}[c.ref]
  return {led:'低电流红色指示',button:'常开按键，按下接地',resistor:'按 '+ledDesign(spec.ledMaxMa).maxMa+' mA 上限选取 E24 阻值'}[c.kind]
}

class LayoutConflict extends Conflict {}

// v4 起，所有板型共用一条板框约束。旧版未记录半径的工程沿用直角，
// 只有明确指定圆角 / 直角时才改变轮廓，不改变板框尺寸或安装孔。
export function plan(intent,base=null,{schema=designSchema}={}){
  if(schema<4||!intent||typeof intent!=='object'||Array.isArray(intent))
    return planCircuit(intent,base,schema,{})
  const explicit=Object.hasOwn(intent,'cornerRadiusMm')
  const {cornerRadiusMm,...electrical}=intent
  const radius=explicit?cornerRadiusMm:base?radiusOf(base.board):defaultRadius
  if(!validRadius(radius))throw new Conflict('板框圆角半径须为非负毫米数，最多三位小数。')
  const profile={cornerRadiusMm:radius}
  const change=base&&radius!==radiusOf(base.board)
  const detail=change?'板框从'+outlineLabel(base.board)+'改为'+outlineLabel(profile)+'，外形尺寸和安装孔不变。':''
  // 纯机械改版不重新选型或布线，完整保留元件和走线标识。地铜另按新轮廓重铺。
  if(base&&explicit&&Object.entries(electrical).every(([k,v])=>k==='lockRefs'||k==='lockRoutes'||
    k==='auto'&&v===true&&base.spec.auto||k==='hub'&&v===true&&base.spec.hub||k==='meter'&&v===true&&base.spec.meter||k==='capture'&&v===true&&base.spec.capture||k==='surface'&&v===true&&base.spec.surface||k==='stm32'&&v===true&&base.spec.stm32||k==='instrument'&&v===true&&base.spec.instrument||['moveHoles','moveUsb'].includes(k)&&v===false)){
    const changes=[]
    const parent=applyLocks(electrical,base,changes)
    if(!change&&!changes.length)throw new Conflict('当前板框已是'+outlineLabel(profile)+'，无需重复改版。')
    const board={...structuredClone(parent.board),...profile},spec={...structuredClone(parent.spec),...profile}
    const checks=checkDesign(board,spec,parent.board)
    const failed=checks.find(c=>!c.ok)
    if(failed)throw new Conflict(failed.label+'未通过。'+failed.detail,checks)
    if(change)changes.unshift(detail+'所有器件、焊盘和走线位置保持不变。')
    const {title,selection,bom}=parent
    return {title,spec,board,bom,selection,checks,changes,removed:null,delta:0}
  }
  const design=planCircuit(electrical,base,schema,profile)
  if(design.board.cornerRadiusMm!==radius||design.spec.cornerRadiusMm!==radius)throw new Conflict('板框圆角未正确传递到 PCB。')
  if(change)design.changes.unshift(detail)
  return design
}

// 一个明确指定的轴就能固定该轴。全尺寸、已锁定工程和旧记录始终只求解一次。
// 仅对几何失败尝试其他板框，预算、功能、电气和锁定错误照常返回。
function planCircuit(intent,base,schema,profile) {
  if(!intent||Array.isArray(intent)||typeof intent!=='object'||schema<3)return fixedPlan(intent,base,schema)
  if(intent.auto||base?.spec?.auto){
    if(schema<5)throw new Conflict('请使用新版工作台进行跨架构选型。')
    const changes=[],parent=applyLocks(intent,base,changes)
    if(parent?.spec.hub&&!intent.hub)intent={...intent,auto:true,hub:true}
    if(parent?.spec.meter&&!intent.meter)intent={...intent,auto:true,meter:true}
    if(parent?.spec.capture&&!intent.capture)intent={...intent,auto:true,capture:true}
    if(parent?.spec.surface&&intent.refine===true&&!intent.surface)intent={...intent,auto:true,surface:true}
    try{return (intent.hub||parent?.spec.hub?hubPlan:intent.meter||parent?.spec.meter?meterPlan:intent.capture||parent?.spec.capture?capturePlan:intent.surface||parent?.spec.surface?surfacePlan:intent.drive||parent?.spec.drive?drivePlan:autoPlan)(intent,parent,changes,profile)}catch(e){throw new Conflict(e.message)}
  }
  if(intent.stm32||base?.spec?.stm32){
    if(schema<5)throw new Conflict('此工作台版本不支持 STM32，请升级到新版。')
    const changes=[],parent=applyLocks(intent,base,changes)
    try{return stm32Plan(intent,parent,changes,profile)}catch(e){throw new Conflict(e.message)}
  }
  if(intent.instrument||base?.spec?.instrument){
    const changes=[],parent=applyLocks(intent,base,changes)
    try{return instrumentPlan(intent,parent,changes,profile)}catch(e){throw new Conflict(e.message)}
  }
  const {compact,...requested}=intent
  if(Object.hasOwn(intent,'compact')&&compact!==true)throw new Conflict('请明确是否需要紧凑板框。')
  if(base&&compact)throw new Conflict('现有板框和安装孔已锁定。紧凑选型请新建设计。')
  const fixedWidth=Object.hasOwn(requested,'widthMm'),fixedHeight=Object.hasOwn(requested,'heightMm')
  if(base||fixedWidth&&fixedHeight||requested.refine||requested.unsupported?.length)
    return fixedPlan(requested,base,schema,profile)
  const analog=requested.controller==='lm393'||Object.hasOwn(requested,'trigger')
  const timer=requested.controller==='tlc555'||Object.hasOwn(requested,'blinkHz')
  const small=analog?[[50,35],[52,36],[54,36],[55,38]]:timer?[[44,30],[46,32],[48,32]]:
    [[24,18],[26,20],[30,22],[32,26],[32,28],[35,28],[35,30],[38,28],[40,30],[38,32],[42,32],[45,32],[48,32]]
  const normal=[...(analog?[]:[[50,35],[55,38]]),[60,40],[65,45],[72,46],[76,48],[85,55],[100,65],[120,80],[120,100]]
  const sizes=new Map()
  const panel=requested.controller==='panel'||Object.hasOwn(requested,'channels')
  let sizesToTry
  try{sizesToTry=panel?panelSizes(requested,compact):compact?[...small,...normal]:normal}
  catch(e){throw new Conflict(e.message)}
  for(const [w,h] of sizesToTry){
    const widthMm=fixedWidth?requested.widthMm:w
    const heightMm=fixedHeight?requested.heightMm:h
    sizes.set(widthMm+'x'+heightMm,{widthMm,heightMm})
  }
  const trials=[]
  for(const size of [...sizes.values()].sort((a,b)=>a.widthMm*a.heightMm-b.widthMm*b.heightMm)){
    const {widthMm,heightMm}=size
    try{
      const v=fixedPlan({...requested,...size},null,schema,profile)
      if(compact||trials.length){
        const legend=assemblyGraphics(v.board)
        const missing=v.board.components.filter(c=>!legend.get(c.ref)?.label)
        if(missing.length)throw new LayoutConflict('没有足够空间放置位号 '+missing.map(c=>c.ref).join('、'))
        const reason=(compact?'按候选板框面积从小到大试排':'默认尺寸放不下，逐级试排未指定的尺寸')+
          '，在第 '+(trials.length+1)+' 次选用 '+widthMm+' × '+heightMm+' mm。'
        v.selection.sizing={compact:!!compact,fixedWidth,fixedHeight,trials:[...trials,{widthMm,heightMm,ok:true}]}
        v.selection.reason=reason+v.selection.reason
        v.changes.unshift(reason)
      }
      return v
    }catch(e){
      if(!(e instanceof LayoutConflict))throw e
      trials.push({widthMm,heightMm,ok:false,reason:e.message})
    }
  }
  throw new Conflict('已试排 '+trials.length+' 个候选板框，未找到可行布局。'+trials.at(-1).reason)
}

function fixedPlan(intent,base,schema,profile={}) {
  const changes=[]
  const modern=schema>=3
  if(intent?.refine===true){
    if(!base||!modern||Object.keys(intent).length!==1)throw new Conflict('请单独对已有版本执行图纸和布线优化。')
    // 这是一次显式优化。保留所有器件、位置与锁定走线，重新搜索其余分支。
    const before=base.board,held=before.traces.filter(lockedTrace)
    base={...base,board:{...before,traces:held}}
    changes.push('更新功能分区图、装配丝印和底层 GND 铜区。保留 '+held.length+' 条锁定走线，重新布设 '+(before.traces.length-held.length)+' 条未锁定走线')
    intent={}
  }
  base=applyLocks(intent,base,changes)
  if(intent?.controller==='panel'||base?.spec.controller==='panel'||['channels','channelIndex','panelColor'].some(k=>Object.hasOwn(intent??{},k))){
    try{return panelPlan(intent,base,changes,profile)}
    catch(e){throw e instanceof PanelLayoutError?new LayoutConflict(e.message):new Conflict(e.message)}
  }
  if(intent?.controller==='lm393'||base?.spec.controller==='lm393'||['trigger','tripC','tripKOhm','releaseC'].some(k=>Object.hasOwn(intent??{},k))){
    try{return comparatorPlan(intent,base,changes,profile)}
    catch(e){throw e instanceof ComparatorLayoutError?new LayoutConflict(e.message):new Conflict(e.message)}
  }
  if(intent?.controller==='tlc555'||base?.spec.controller==='tlc555'||Object.hasOwn(intent??{},'blinkHz')){
    try{return timerPlan(intent,base,changes,profile)}
    catch(e){throw e instanceof TimerLayoutError?new LayoutConflict(e.message):new Conflict(e.message)}
  }
  const requirements={...validate(intent,base,changes.length),...profile}
  const pool=candidates(requirements,base,modern)
  if(!pool.length)throw new Conflict('所选平台、指定型号与功能冲突。无主控板仅支持 I²C，Wi-Fi 需要 ESP32-C3，既有模块不能被隐式替换。')
  let chosen,board,checks
  for(const candidate of pool){
    if(candidate.unit>requirements.budgetCny){candidate.reason='超出单板预算';continue}
    if(chosen){candidate.reason='备选，按模块数、接口偏好及成本排序，未布线';continue}
    try{
      const next=layout({...candidate.spec,components:candidate.components,modern},base?.board)
      const reviewed=checkDesign(next,candidate.spec,base?.board)
      const failed=reviewed.filter(c=>!c.ok)
      if(failed.length){candidate.reason=failed.map(c=>c.label+'未通过。'+c.detail).join(' ');continue}
      chosen=candidate
      board=next
      checks=reviewed
    } catch(e){candidate.reason=e.message;candidate.geometryFailed=true}
  }
  if(!chosen){
    const lowest=Math.min(...pool.map(c=>c.unit))
    if(lowest>requirements.budgetCny)throw new Conflict('单板物料预算不足，最低估算 ¥'+lowest.toFixed(2)+'。')
    const affordable=pool.filter(c=>c.unit<=requirements.budgetCny)
    const fault=affordable.find(c=>!c.geometryFailed)
    if(fault)throw new Conflict(fault.reason)
    throw new LayoutConflict(affordable[0].reason)
  }
  const {spec,bom}=chosen
  const title=meanings(flags.filter(k=>spec[k]))+(spec.controller==='passive'?'扩展板':'板')
  if(!base)changes.push('建立 '+spec.widthMm+' × '+spec.heightMm+' mm 双层板与四个安装孔')
  const old=base?.board.components??[]
  const removed=old.filter(c=>!board.components.some(n=>n.ref===c.ref))
  for(const c of board.components.filter(n=>!old.some(o=>o.ref===n.ref)))changes.push('新增 '+c.ref+' '+c.value)
  for(const c of removed)changes.push('移除 '+c.ref+' '+c.value)
  if(spec.alarmC!==base?.spec.alarmC||spec.alarmStrict!==base?.spec.alarmStrict)
    changes.push(spec.alarmC==null?'取消高温提示，恢复自检模式':'固件设置 U2 读数'+(spec.alarmStrict?'超过':'达到')+' '+spec.alarmC+' ℃ 时点亮 D1')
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
