import {clockFor} from '../stm32/config.mjs'
import {mountingDrills,cornerInset,mounting} from '../stm32/mechanics.mjs'
import {allocate,matchPins,priorities} from './resources.mjs'

export const fields={
  dropPct:['各路分流压降占标称 %',.001,20],pathPct:['各路含铜线压降占标称 %',.001,20],
  maxShuntMw:['每路分流热耗 mW',.001,750],
  pathMv:['分流与铜线压降 mV',1,200],offsetUa:['输入失调折算 µA',1,50000],
  rate:['整组更新次数/秒',1,100],preMs:['故障前 ms',0,600000],postMs:['故障后 ms',0,600000],
  dropMv:['分流压降 mV',1,150],stepUa:['电流步进 µA',1,50000],busStepUv:['电压步进 µV',1,100000],
  underPct:['欠压阈值 %',1,99],overPct:['电流阈值 %',1,100],quantity:['制作数量',1,10000],
  budgetCny:['单板物料预算 元',.01,10000],flashKB:['Flash KiB',0,256],ramKB:['SRAM KiB',0,40],
  widthMm:['板宽 mm',78,180],heightMm:['板高 mm',70,120]
}
const flags=['record','armKey','indicator','faultLeds','tidy']
export const railText=a=>a.mV/1000+' V / '+a.mA+' mA'
export function parameters(intent,base){
  if(intent.unsupported?.length)throw Error(intent.unsupported.join(' '))
  if(base&&!base.spec.meter)throw Error('应从直流功耗仪工程改版。')
  if(intent.auto!==true||intent.meter!==true||'refine'in intent&&typeof intent.refine!=='boolean')
    throw Error('请明确直流功耗记录需求。')
  const r={priority:'balanced',rate:20,dropMv:60,stepUa:1000,busStepUv:4000,underPct:90,overPct:100,
    record:false,armKey:true,indicator:true,faultLeds:true,tidy:true,quantity:1,budgetCny:220,flashKB:0,ramKB:0,
    layerCount:'auto',drillMm:2.7,...base?.spec.requirements}
  for(const [k,v] of Object.entries(intent)){
    if(['auto','meter','unsupported','lockRefs','lockRoutes','refine'].includes(k))continue
    if(!Object.hasOwn(fields,k)&&![...flags,'rails','priority','drillMm','layerCount'].includes(k))
      throw Error('直流功耗仪不支持 '+k+'。')
    r[k]=v
  }
  if(typeof r.priority!=='string'||!Object.hasOwn(priorities,r.priority))throw Error('测量选型偏好无效。')
  if(intent.refine)r.tidy=true
  if(intent.preMs!==undefined||intent.postMs!==undefined){
    if(intent.record===false&&(intent.preMs||intent.postMs))throw Error('指定触发窗口时需要保留故障存储。')
    r.record=intent.record!==false
  }
  if(r.record){r.preMs??=1000;r.postMs??=1000}
  else{r.preMs=0;r.postMs=0}
  if(intent.record===true&&!base?.spec.meter?.record){
    r.preMs=intent.preMs??1000
    r.postMs=intent.postMs??1000
  }
  for(const k of flags)if(typeof r[k]!=='boolean')throw Error('请明确是否启用 '+k+'。')
  for(const [k,[label,min,max]] of Object.entries(fields)){
    const n=r[k]
    if(n===undefined&&!Object.hasOwn(r,k))continue
    const decimal=['dropPct','pathPct','maxShuntMw'].includes(k)
    if(!Number.isFinite(n)||n<min||n>max||k!=='budgetCny'&&
      (decimal?Math.abs(n*1000-Math.round(n*1000))>1e-8:!Number.isInteger(n)))
      throw Error(label+' 应在 '+min+' 到 '+max+' 之间。')
  }
  if(!Array.isArray(r.rails)||!r.rails.length||r.rails.length>8)
    throw Error('请给出 1 至 8 路共地直流电源各自的标称电压和最大电流，例如 3.3 V / 500 mA。')
  for(const [i,a] of r.rails.entries()){
    if(!a||Object.getPrototypeOf(a)!==Object.prototype||Object.keys(a).length!==2||
      !Number.isInteger(a.mV)||!Number.isInteger(a.mA)||a.mV<800||a.mV>15000||a.mA<20||a.mA>2000)
      throw Error('第 '+(i+1)+' 路需 0.8 至 15 V 共地、外部限流的正直流，单路 20 至 2000 mA。')
  }
  if(![2,4,'auto'].includes(r.layerCount))throw Error('请选择双层、四层或自动选层。')
  if(!mountingDrills.includes(r.drillMm))throw Error('请选择支持的安装孔径。')
  if(base){
    if(['widthMm','heightMm','drillMm'].some(k=>intent[k]!==undefined&&intent[k]!==base.spec[k]))throw Error('改版保留板框和孔位。')
    if(r.layerCount!=='auto'&&r.layerCount!==base.spec.layerCount)throw Error('改版保留叠层，变更层数请新建。')
  }
  return r
}

// The south edge grows per channel. Control islands, pushbuttons and
// supply caps move as groups. Never translate a locked parent to try a pose.
const placements=[[0,0,0],[2,0,0],[0,1,0],[3,0,1],[-2,1,1],[2,0,1]]
const traditional=([offset,bank,fan])=>({offset,bank,fan})
// Dual-bus fanouts can also split at the middle of the row. The first
// group then runs to the left, the second to the right. Both enter at the
// gap between columns, keeping the pull-ups and stubs off the end spans.
const divided=[[6,1,0],[6,0,0],[2,1,1],[-4,1,0],[-6,0,1]]
  .map(a=>({...traditional(a),split:true}))
export const validPose=(p,n)=>p&&(p.split?
  n>=5&&Object.keys(p).length===4&&divided.some(a=>Object.keys(a).every(k=>a[k]===p[k])):
  Object.keys(p).length===3&&placements.some(([x,y,z])=>p.offset===x&&p.bank===y&&p.fan===z))
export function poses(r,base,refine){
  if(base){
    const prior=base.spec.placement,locked=base.board.traces.some(t=>t.locked)
    // Crossing the single-bus boundary can invalidate an old split.
    // Keep exact poses for unchanged boards and reject illegal lock reuse.
    if(!validPose(prior,r.rails.length)){
      if(locked)throw Error('通道路数改变需重新分配总线，与原有锁线冲突。')
    }else if(locked||!refine&&base.spec.meter.channels===r.rails.length)return [prior]
  }
  if(!r.tidy)return [traditional(placements[0])]
  if(r.rails.length>4)return [...[placements[0],placements[2]].map(traditional),...divided.map(p=>({...p}))]
  return placements.map(traditional)
}
export function meterSpec(r,d,layerCount,profile,placement,base,allowance){
  const meter={...r,...allocate(r,d,allowance)}
  if(placement.split)for(const e of meter.io)e.bus=Number(e.i>=Math.floor(meter.channels/2))
  Object.assign(meter,matchPins(meter,placement))
  const minW=Math.max(82,20+meter.channels*16)
  const minH=74
  const widthMm=base?.spec.widthMm??r.widthMm??minW
  const heightMm=base?.spec.heightMm??r.heightMm??minH
  if(widthMm<minW||heightMm<minH)throw Error('本次接线与安全操作空间至少需 '+minW+' × '+minH+' mm。')
  const inset=base?mounting(base.spec).inset:cornerInset(r.drillMm,profile.cornerRadiusMm)
  if(inset<cornerInset(r.drillMm,profile.cornerRadiusMm)||!Number.isFinite(inset)||inset>cornerInset(r.drillMm,6)||
    inset*8!==Math.round(inset*8))throw Error('圆角与安装孔空间冲突。')
  const requested={oscillator:'hse',clockMHz:d.maxMHz}
  return {auto:true,stm32:true,controller:'stm32',application:true,usbLink:true,mcu:d.model,requested,clock:clockFor(d,requested),
    logicV:3.3,inputV:5,rail:'3V3',baud:115200,uart1:true,uart2:false,i2c:false,spi:0,adc:0,pwm:0,gpio:0,
    buzzer:false,userKey:false,statusLed:false,powerLed:false,light:false,humidity:false,alarm:null,
    widthMm,heightMm,drillMm:r.drillMm,flashKB:r.flashKB,ramKB:r.ramKB,
    quantity:r.quantity,budgetCny:r.budgetCny,layerCount,...profile,tidy:r.tidy,
    meter,placement,requirements:r,mountingInsetMm:inset}
}
