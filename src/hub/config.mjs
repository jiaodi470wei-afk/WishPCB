import {clockFor} from '../stm32/config.mjs'
import {supportPlan} from './support.mjs'
import {mountingDrills} from '../stm32/mechanics.mjs'
import {criteria,electricalParams,qualified} from './electrical.mjs'
import {label,linkDefaults,alternatives,balanced} from './catalog.mjs'
import {peerTag} from './lab-terms.mjs'
import {allocate} from './resources.mjs'
import {shiftRows,usesBlocks} from './connection.mjs'
import {frameFor,fitting} from './frame.mjs'

export const fields={idleMs:['许可超时 ms',500,30000],bufferBytes:['接收缓存 B',128,4096],
  flashKB:['Flash KiB',0,128],ramKB:['SRAM KiB',0,20],quantity:['数量',1,10000],
  supportMm:['绝缘支承外径 mm',3.5,8],supportMarginMm:['支承单侧预留 mm',0,1],
  widthMm:['板宽 mm',82,180],heightMm:['板高 mm',68,140],
  maxWidthMm:['板宽上限 mm',82,300],maxHeightMm:['板高上限 mm',68,300],budgetCny:['物料预算 元',1,10000]}
const flags=['external5V','compact','txHiZ','ordered','silent','activity','indicator','armKey','termination','tidy']
export function parameters(intent,base){
  if(intent.unsupported?.length)throw Error(intent.unsupported.join(' '))
  if(base&&!base.spec.hub)throw Error('请从通信调试台改版。')
  if(intent.auto!==true||intent.hub!==true||'refine'in intent&&typeof intent.refine!=='boolean')
    throw Error('请明确通信调试台的端口需求。')
  const r={activity:true,indicator:true,armKey:true,termination:true,silent:true,tidy:true,ordered:false,
    flashKB:0,ramKB:0,idleMs:2000,bufferBytes:512,quantity:1,budgetCny:160,layerCount:'auto',drillMm:2.7,...base?.spec.requirements}
  for(const [k,v] of Object.entries(intent)){
    if(['auto','hub','lockRefs','lockRoutes','unsupported','refine'].includes(k))continue
    if(!Object.hasOwn(fields,k)&&![...flags,'links','layerCount','drillMm'].includes(k))throw Error('通信调试台不支持 '+k+'。')
    r[k]=v
  }
  for(const k of flags)if(!(['external5V','compact','txHiZ'].includes(k)&&!Object.hasOwn(r,k))&&typeof r[k]!=='boolean')throw Error('请明确是否启用 '+k+'。')
  if(intent.refine)r.tidy=true
  for(const [k,[title,lo,hi]] of Object.entries(fields)){
    if(!(k in r))continue
    const hundredths=['supportMm','supportMarginMm'].includes(k)
    if(!Number.isFinite(r[k])||k!=='budgetCny'&&(hundredths?+r[k].toFixed(2)!==r[k]:!Number.isInteger(r[k]))||r[k]<lo||r[k]>hi)
      throw Error(title+' 范围为 '+lo+' 至 '+hi+'。')
  }
  if('supportMarginMm' in r&&!r.supportMm)throw Error('支承余量需要同时给出垫圈或螺钉头外径。')
  if(r.supportMm)r.supportMarginMm??=.2
  if(![2,4,'auto'].includes(r.layerCount)||!mountingDrills.includes(r.drillMm))throw Error('请核对叠层与安装孔。')
  if(!Array.isArray(r.links)||!r.links.length||r.links.length>4)throw Error('请给出 1 至 4 个通信端口及对应速率。')
  r.links=r.links.map((e,i)=>{
    if(!e||typeof e.type!=='string'||!Object.hasOwn(label,e.type)||Object.keys(e).some(k=>!['type','rate','format','level','peer','connector','txHiZ','terminationOhm','targetRef',...criteria].includes(k)))
      throw Error('第 '+(i+1)+' 口类型或参数不支持。')
    e=linkDefaults(e)
    const {type,rate}=e
    const driver=electricalParams(e)
    if(Object.hasOwn(e,'peer')&&(typeof e.peer!=='string'||!peerTag(e)||r.links.some((p,k)=>k!==i&&p?.peer===e.peer)))
      throw Error('各口的设备名必须可识别且唯一。')
    const peer=e.peer?{peer:e.peer}:{}
    if('connector' in e){
      if(!['screw','header'].includes(e.connector))throw Error('信号口请选 3.5 mm 螺钉端子或 2.54 mm 直排针。')
      peer.connector=e.connector
    }
    if('terminationOhm' in e){
      if(!balanced(e)||![0,120,...(type==='422'?[100]:[])].includes(e.terminationOhm))
        throw Error('RS-485 和经典 CAN 支持 0 或 120 Ω，RS-422 接收端还可用 100 Ω。')
      if('termination' in intent&&intent.links)throw Error('不能同时指定全局和逐口端接。')
      if(!('termination' in intent))peer.terminationOhm=e.terminationOhm
    }
    if('targetRef' in e){
      if(type!=='uart'||e.level!==3.3||e.targetRef!==true)
        throw Error('targetRef 只用于明确 3.3 V 的独立供电 TTL 口，其他电平已由目标板提供参考。')
      peer.targetRef=true
    }
    if('txHiZ' in e){
      if(type!=='uart'||typeof e.txHiZ!=='boolean')throw Error('只有 TTL 发送线支持按口指定高阻或手动跳帽。')
      if('txHiZ' in intent&&intent.links)throw Error('不能同时指定全局和逐口 TX 高阻。')
      if(!('txHiZ' in intent))peer.txHiZ=e.txHiZ
    }
    if(type==='can'){
      if('format'in e||'level'in e||![10000,20000,50000,100000,125000,250000,500000,800000,1000000].includes(rate))
        throw Error('请给经典 CAN 标准位速率，如 500 kbit/s。不支持 CAN FD。')
      return {type,rate,...peer}
    }
    if(![2400,4800,9600,14400,19200,38400,57600,115200,230400,460800,576000,921600].includes(rate))
      throw Error('P'+(i+1)+' 请给出 2400 至 921600 的受支持串口速率。')
    if(!['8N1','8E1','8O1','8N2'].includes(e.format??'8N1'))throw Error('仅支持 8N1、8E1、8O1 或 8N2。')
    if(type==='uart'?![1.8,2.5,3.3,5,'ref'].includes(e.level):'level'in e)
      throw Error('仅 TTL 口需要给出电平，支持 1.8、2.5、3.3、5 V 或跟随外部参考。')
    if(qualified(e)&&alternatives(e,r.silent).every(q=>q.reason))
      throw Error('P'+(i+1)+' 找不到同时满足速率、共模输入与差分边沿要求的 '+label[type]+' 收发器。')
    return {type,rate,format:e.format??'8N1',...(type==='uart'?{level:e.level}:{}),...peer,...driver}
  })
  if(r.links.some(e=>'terminationOhm' in e)){
    for(const e of r.links)if(balanced(e))e.terminationOhm??=r.termination?120:0
    delete r.termination
  }
  if(r.links.some(e=>'txHiZ' in e)){
    for(const e of r.links)if(e.type==='uart'&&r.txHiZ!=null)e.txHiZ??=r.txHiZ
    delete r.txHiZ
  }
  const serial=r.links.filter(e=>e.type!=='can')
  if(serial.length>3||r.links.length-serial.length>1)throw Error('组合上限为 1 路经典 CAN 和 3 路独立异步串口。')
  if(r.txHiZ&&!r.links.some(e=>e.type==='uart'))throw Error('独立发送高阻需要至少一个 TTL 逻辑串口。')
  if(serial.filter(e=>e.rate>230400).length>1)throw Error('最多一口设为 230400 以上，仅支持短帧调试。')
  if(base){
    if(intent.compact&&!base.spec.requirements.compact)throw Error('改版保留原板框。需要缩小外形时请另建紧凑工程。')
    if(['widthMm','heightMm','drillMm'].some(k=>intent[k]!=null&&r[k]!==base.spec[k]))throw Error('改版保留板框与孔位。')
    if(r.layerCount!=='auto'&&r.layerCount!==base.spec.layerCount)throw Error('改版保留原叠层。')
  }
  const {widthMm,heightMm}=frameFor(r,base)
  if(base&&r.supportMm)supportPlan(r,base.spec.cornerRadiusMm,widthMm,heightMm,base)
  return r
}
const poseSet=[[0,0,0,0,0],[0,0,1,0,0],[3,0,1,1,0],[-3,0,1,1,1],[0,1,1,0,1],[2,2,1,1,0],[-4,2,1,0,0],[4,0,1,0,1],
  [-2,0,1,2,1],[3,0,1,2,0],[0,0,1,3,0],[2,2,1,3,1],[0,0,1,4,0],[3,0,1,4,1],[-2,2,1,3,0],[5,2,1,3,1],[0,2,1,3,0],[3,2,1,2,1],
  [8,2,1,5,1],[5,2,1,5,1],[2,0,1,5,0],[0,1,1,5,1],[8,0,1,5,1],[8,2,1,6,1]]
  .map(([offset,assign,sort,fan,depth])=>({offset,assign,sort,fan,depth}))
// Place RUN on the far side of ARM on the compact panel. Try all six
// independent permutations where three external USARTs are available.
const compactPoses=[0,1,2,3,4,5].flatMap(assign=>[8,9].map(offset=>({offset,assign,sort:1,fan:7,depth:1})))
// With the extra connector depth, keep RESET close to its RC network
// and compare inward positions of the ARM key and its run indicator.
const terminalPoses=[[6,0,9,0],[7,0,9,1],[7,0,8,1],[6,0,8,0],[8,4,9,1],[8,1,8,1],[5,2,9,1],[7,4,8,0]]
  .map(([offset,assign,fan,depth])=>({offset,assign,sort:1,fan,depth}))
poseSet.push(...compactPoses,...terminalPoses)
export const validPose=p=>p&&Object.keys(p).length===5&&poseSet.some(a=>Object.keys(a).every(k=>a[k]===p[k]))
export function poses(r,base,refine){
  if(base&&(!refine||base.board.traces.some(t=>t.locked)))return [base.spec.placement]
  const top=r.activity&&frameFor(r,base).heightMm<70+shiftRows(r)
  const fit=fitting(r),pump=fit&&r.links.some(e=>e.type==='232')
  // Do not put a pump capacitor or port LED under a reference label on short boards.
  if(!r.tidy){
    if(fit&&r.activity)return [r.links.length>=3?poseSet[22]:compactPoses[0]]
    return [poseSet[top?9:pump?3:0]]
  }
  // The short list retains the direct input order as a baseline. Also
  // compare UART channel permutations and both LED placement strategies.
  const slots=r.links.length===1?[0,1,2,10]:r.links.length===2?[0,1,2,4,8,10,12]:
    [0,1,2,4,5,8,10,11,12,15,17]
  // A contiguous north-side GPIO bank reduces crossovers to the port LEDs.
  // Only the four-port F072 needs PB4. Leave F1 JTAG pins unassigned.
  if(r.activity)slots.push(...(r.links.length===1?[20]:r.links.length===2?[20,21]:[18,19,20,21,22,23]))
  const list=slots.map(i=>poseSet[i]).filter(p=>!top||p.fan===2||p.fan===3||p.fan>=5)
  if(fit&&r.activity){
    const n=r.links.filter(e=>e.type!=='can').length
    if(usesBlocks(r))list.push(...terminalPoses.filter(p=>p.assign<(n===3?6:n===2?2:1)))
    list.push(...compactPoses.filter(p=>p.assign<(n===3?6:n===2?2:1)))
  }
  // With a short board, leave a full row of silk above C1+ and DIN.
  return list.filter(p=>!pump||p.depth>0)
}
export function hubSpec(r,d,layerCount,profile,placement,base){
  const hub={...r,...allocate(r,d,placement)}
  const {widthMm,heightMm}=frameFor(r,base)
  const mounting=supportPlan(r,profile.cornerRadiusMm,widthMm,heightMm,base)
  const requested={oscillator:'hse',clockMHz:d.maxMHz}
  return {auto:true,stm32:true,controller:'stm32',application:true,usbLink:true,mcu:d.model,requested,clock:clockFor(d,requested),
    logicV:3.3,inputV:5,rail:'3V3',baud:921600,uart1:true,uart2:false,i2c:false,spi:0,adc:0,pwm:0,gpio:0,
    buzzer:false,userKey:false,statusLed:false,powerLed:false,light:false,humidity:false,alarm:null,
    widthMm,heightMm,drillMm:r.drillMm,flashKB:r.flashKB,ramKB:r.ramKB,
    ...(layerCount===2?{usbProtector:'TPD2E2U06QDBZRQ1'}:{}),
    quantity:r.quantity,budgetCny:r.budgetCny,layerCount,...profile,tidy:r.tidy,hub,placement,requirements:r,...mounting}
}
