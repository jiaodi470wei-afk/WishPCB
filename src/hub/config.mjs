import {clockFor} from '../stm32/config.mjs'
import {mountingDrills,cornerInset,mounting} from '../stm32/mechanics.mjs'
import {label,linkDefaults} from './catalog.mjs'
import {allocate} from './resources.mjs'

export const fields={idleMs:['许可超时 ms',500,30000],bufferBytes:['接收缓存 B',128,4096],
  flashKB:['Flash KiB',0,128],ramKB:['SRAM KiB',0,20],quantity:['数量',1,10000],
  widthMm:['板宽 mm',82,180],heightMm:['板高 mm',69,140],budgetCny:['物料预算 元',1,10000]}
const flags=['txHiZ','ordered','silent','activity','indicator','armKey','termination','tidy']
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
  for(const k of flags)if(!(k==='txHiZ'&&!Object.hasOwn(r,k))&&typeof r[k]!=='boolean')throw Error('请明确是否启用 '+k+'。')
  if(intent.refine)r.tidy=true
  for(const [k,[title,lo,hi]] of Object.entries(fields)){
    if(!(k in r))continue
    if(!Number.isFinite(r[k])||k!=='budgetCny'&&!Number.isInteger(r[k])||r[k]<lo||r[k]>hi)
      throw Error(title+' 范围为 '+lo+' 至 '+hi+'。')
  }
  if(![2,4,'auto'].includes(r.layerCount)||!mountingDrills.includes(r.drillMm))throw Error('请核对叠层与安装孔。')
  if(!Array.isArray(r.links)||!r.links.length||r.links.length>4)throw Error('请给出 1 至 4 个通信端口及对应速率。')
  r.links=r.links.map((e,i)=>{
    if(!e||typeof e.type!=='string'||!Object.hasOwn(label,e.type)||Object.keys(e).some(k=>!['type','rate','format','level'].includes(k)))
      throw Error('第 '+(i+1)+' 口类型或参数不支持。')
    e=linkDefaults(e)
    const {type,rate}=e
    if(type==='can'){
      if('format'in e||'level'in e||![10000,20000,50000,100000,125000,250000,500000,800000,1000000].includes(rate))
        throw Error('请给经典 CAN 标准位速率，如 500 kbit/s。不支持 CAN FD。')
      return {type,rate}
    }
    if(![2400,4800,9600,14400,19200,38400,57600,115200,230400,460800,576000,921600].includes(rate))
      throw Error('P'+(i+1)+' 请给出 2400 至 921600 的受支持串口速率。')
    if(!['8N1','8E1','8O1','8N2'].includes(e.format??'8N1'))throw Error('仅支持 8N1、8E1、8O1 或 8N2。')
    if(type==='uart'?![1.8,2.5,3.3,5,'ref'].includes(e.level):'level'in e)
      throw Error('仅 TTL 口需要给出电平，支持 1.8、2.5、3.3、5 V 或跟随外部参考。')
    return {type,rate,format:e.format??'8N1',...(type==='uart'?{level:e.level}:{})}
  })
  const serial=r.links.filter(e=>e.type!=='can')
  if(serial.length>3||r.links.length-serial.length>1)throw Error('组合上限为 1 路经典 CAN 和 3 路独立异步串口。')
  if(r.txHiZ&&!r.links.some(e=>e.type==='uart'))throw Error('独立发送高阻需要至少一个 TTL 逻辑串口。')
  if(serial.filter(e=>e.rate>230400).length>1)throw Error('最多一口设为 230400 以上，仅支持短帧调试。')
  if(base){
    if(['widthMm','heightMm','drillMm'].some(k=>intent[k]!=null&&r[k]!==base.spec[k]))throw Error('改版保留板框与孔位。')
    if(r.layerCount!=='auto'&&r.layerCount!==base.spec.layerCount)throw Error('改版保留原叠层。')
  }
  return r
}
const poseSet=[[0,0,0,0,0],[0,0,1,0,0],[3,0,1,1,0],[-3,0,1,1,1],[0,1,1,0,1],[2,2,1,1,0],[-4,2,1,0,0],[4,0,1,0,1],
  [-2,0,1,2,1],[3,0,1,2,0],[0,0,1,3,0],[2,2,1,3,1],[0,0,1,4,0],[3,0,1,4,1],[-2,2,1,3,0],[5,2,1,3,1],[0,2,1,3,0],[3,2,1,2,1],
  [8,2,1,5,1],[5,2,1,5,1],[2,0,1,5,0],[0,1,1,5,1],[8,0,1,5,1],[8,2,1,6,1]]
  .map(([offset,assign,sort,fan,depth])=>({offset,assign,sort,fan,depth}))
export const validPose=p=>p&&Object.keys(p).length===5&&poseSet.some(a=>Object.keys(a).every(k=>a[k]===p[k]))
export function poses(r,base,refine){
  if(base&&(!refine||base.board.traces.some(t=>t.locked)))return [base.spec.placement]
  if(!r.tidy)return [poseSet[0]]
  // The short list retains the direct input order as a baseline. Also
  // compare UART channel permutations and both LED placement strategies.
  const slots=r.links.length===1?[0,1,2,10]:r.links.length===2?[0,1,2,4,8,10,12]:
    [0,1,2,4,5,8,10,11,12,15,17]
  // A contiguous north-side GPIO bank reduces crossovers to the port LEDs.
  // Only the four-port F072 needs PB4. Leave F1 JTAG pins unassigned.
  if(r.activity)slots.push(...(r.links.length===1?[20]:r.links.length===2?[20,21]:[18,19,20,21,22,23]))
  return slots.map(i=>poseSet[i])
}
export function hubSpec(r,d,layerCount,profile,placement,base){
  const hub={...r,...allocate(r,d,placement)}
  const minW=Math.max(86,16+25*hub.io.length)
  const minH=72
  const widthMm=base?.spec.widthMm??r.widthMm??minW
  const heightMm=base?.spec.heightMm??r.heightMm??minH
  if(widthMm<minW||heightMm<minH)throw Error('端口和跳帽操作空间至少需 '+minW+' × '+minH+' mm。')
  const inset=base?mounting(base.spec).inset:cornerInset(r.drillMm,profile.cornerRadiusMm)
  if(inset<cornerInset(r.drillMm,profile.cornerRadiusMm)||inset>cornerInset(r.drillMm,6)||!Number.isInteger(8*inset))
    throw Error('圆角与安装孔冲突。')
  const requested={oscillator:'hse',clockMHz:d.maxMHz}
  return {auto:true,stm32:true,controller:'stm32',application:true,usbLink:true,mcu:d.model,requested,clock:clockFor(d,requested),
    logicV:3.3,inputV:5,rail:'3V3',baud:921600,uart1:true,uart2:false,i2c:false,spi:0,adc:0,pwm:0,gpio:0,
    buzzer:false,userKey:false,statusLed:false,powerLed:false,light:false,humidity:false,alarm:null,
    widthMm,heightMm,drillMm:r.drillMm,flashKB:r.flashKB,ramKB:r.ramKB,
    ...(layerCount===2?{usbProtector:'TPD2E2U06QDBZRQ1'}:{}),
    quantity:r.quantity,budgetCny:r.budgetCny,layerCount,...profile,tidy:r.tidy,hub,placement,requirements:r,mountingInsetMm:inset}
}
