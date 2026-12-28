import {isDeepStrictEqual as same} from 'node:util'
import {clockFor} from '../stm32/config.mjs'
import {mountingDrills,cornerInset,mounting} from '../stm32/mechanics.mjs'
import {protocols,allocate,protocolMap,suggestedCount,receiverOptions} from './resources.mjs'

export const fields={
  channels:['采样路数',1,8],sampleHz:['同步采样率 S/s',10000,2000000],pre:['触发前点数',0,16384],
  post:['触发后点数',0,16384],lowChannels:['前端低压路数',0,8],timeoutMs:['等待触发 ms',100,60000],
  quantity:['制作数量',1,10000],budgetCny:['物料预算 元',.01,10000],flashKB:['Flash KB',0,256],ramKB:['SRAM KB',0,40],
  uartBaud:['被测 UART 波特率',1200,230400],spiMode:['SPI 模式',0,3],spiHz:['被测 SPI 时钟 Hz',1,250000],
  i2cHz:['被测 I²C 时钟 Hz',1,250000],
  widthMm:['板宽 mm',72,160],heightMm:['板高 mm',54,120]
}
const flags=['dutyCycle','hysteresis','indicator','armKey','tidy','lsbFirst']
export function parameters(intent,base){
  if(intent.unsupported?.length)throw Error(intent.unsupported.join(' '))
  if(base&&!base.spec.capture)throw Error('需从逻辑采样工程改版。')
  if(intent.auto!==true||intent.capture!==true||'refine'in intent&&typeof intent.refine!=='boolean')throw Error('需要明确数字时序采样。')
  const r={channels:suggestedCount(Array.isArray(intent.protocols)?intent.protocols:[]),lowChannels:0,sampleHz:1000000,pre:1024,post:1024,timeoutMs:5000,testHz:0,
    protocols:[],lsbFirst:false,hysteresis:false,indicator:true,armKey:true,layerCount:'auto',quantity:1,budgetCny:150,
    tidy:true,drillMm:2.7,flashKB:0,ramKB:0,...base?.spec.requirements}
  for(const [k,v] of Object.entries(intent)){
    if(['auto','capture','refine','lockRefs','lockRoutes','unsupported'].includes(k))continue
    if(!Object.hasOwn(fields,k)&&![...flags,'layerCount','drillMm','protocols','testHz','bindings'].includes(k))throw Error('数字采样器暂不支持 '+k+'。')
    r[k]=v
  }
  if(intent.refine)r.tidy=true
  if(base&&Array.isArray(intent.protocols)){
    for(const [name,protocol] of [['uartBaud','uart'],['spiHz','spi'],['i2cHz','i2c'],['spiMode','spi'],['lsbFirst','spi']]){
      if(!r.protocols.includes(protocol)&&!Object.hasOwn(intent,name)){
        if(name==='lsbFirst')r.lsbFirst=false
        else delete r[name]
      }
    }
    if(r.bindings&&!Object.hasOwn(intent,'bindings'))r.bindings=Object.fromEntries(Object.entries(r.bindings).filter(([k])=>r.protocols.includes(k)))
  }
  for(const k of flags)if(Object.hasOwn(r,k)&&typeof r[k]!=='boolean')throw Error('请明确是否启用 '+k+'。')
  for(const [k,[label,min,max]] of Object.entries(fields)){
    const n=r[k]
    if(n===undefined&&!Object.hasOwn(r,k))continue
    if(!Number.isFinite(n)||n<min||n>max||!Number.isInteger(n)&&k!=='budgetCny')
      throw Error(label+' 应在 '+min+' 到 '+max+' 之间。')
  }
  if(!Array.isArray(r.protocols)||!r.protocols.every(p=>protocols.includes(p))||new Set(r.protocols).size!==r.protocols.length)
    throw Error('解码可用 SPI、I²C、UART、AB 相、脉宽、并行字，协议不可重复。')
  for(const [key,kind]of [['uartBaud','uart'],['i2cHz','i2c'],['spiHz','spi'],['spiMode','spi'],['lsbFirst','spi']]){
    if(r[key]!==undefined&&r[key]!==false&&!r.protocols.includes(kind))throw Error('请说明 '+kind.toUpperCase()+' 监听需求。')
  }
  if(r.uartBaud&&![1200,2400,4800,9600,19200,38400,57600,115200,230400].includes(r.uartBaud))
    throw Error('被测 UART 仅支持 1200 到 230400 的常用波特率。')
  if(8*Math.max(r.uartBaud??0,r.spiHz??0,r.i2cHz??0)>r.sampleHz)throw Error('采样率不足，每位至少需要 8 个采样点。')
  if(r.lowChannels>r.channels)throw Error('低压快沿输入超出采样总路数。')
  if(r.hysteresis&&r.lowChannels)throw Error('不能保证 1.8 / 2.5 V 输入带施密特迟滞。')
  if(![0,100,500,1000,2000,5000,10000].includes(r.testHz)||r.testHz*8>r.sampleHz)
    throw Error('自检方波支持 100、500、1000、2000、5000、10000 Hz，采样率至少为其八倍。')
  if(r.pre+r.post<15)throw Error('一帧至少需 16 个采样点。')
  if(![2,4,'auto'].includes(r.layerCount))throw Error('请选择双层、四层或自动选层。')
  if(!mountingDrills.includes(r.drillMm))throw Error('请选择支持的安装孔径。')
  protocolMap(r)
  if(base){
    if(['widthMm','heightMm','drillMm'].some(k=>intent[k]!==undefined&&intent[k]!==base.spec[k]))throw Error('改版保留板框和孔位。')
    if(r.layerCount!=='auto'&&r.layerCount!==base.spec.layerCount)throw Error('改版保留叠层，变更层数请新建。')
  }
  return r
}

const placements=[[0,0],[0,1],[3,-1],[4,1],[5,1],[-1,0]]
export const validPose=p=>p&&Number.isInteger(p.pack)&&p.pack>=0&&Object.keys(p).length===3&&
  placements.some(([x,y])=>p.offset===x&&p.fan===y)

export function poses(r,base,refine=false){
  const prior=base?.spec.placement
  const options=receiverOptions(r)
  const best=options[0]?.unit
  if(best===undefined)throw Error('没有合格的电平分组。')
  // Compare equally priced positions of an unpaired input. Keep the
  // cheapest other package class in reserve if spacing or routing fails.
  // In particular, a 62 mm board may fit several DBV packages but not a PW.
  const primary=options.map((o,i)=>o.unit===best?i:-1).filter(i=>i>=0)
  const fallback=options.findIndex(o=>o.unit>best)
  const current=prior&&options.findIndex(o=>same(o.parts,base.spec.capture.banks))
  const groups=[...new Set([...(current>=0?[current]:[]),...primary,...(fallback>0?[fallback]:[])])]
  return groups.flatMap((pack,i)=>{
    if(prior&&!refine)return [{...prior,pack}]
    if(!r.tidy)return [{offset:0,fan:0,pack}]
    const choices=i?[[0,0],[4,1]]:placements.filter(([x])=>r.channels<=4?x<5:x>=0)
    return choices.map(([offset,fan])=>({offset,fan,pack}))
  })
}

export function captureSpec(r,d,layerCount,profile,placement,base){
  const logic=allocate(r,d,placement.pack)
  const minimumWidth=Math.max(78,34+6*r.channels)
  const minimumHeight=logic.banks[0].type==='octal'||logic.banks[0].type==='wide'?66:62
  const widthMm=base?.spec.widthMm??r.widthMm??minimumWidth
  const heightMm=base?.spec.heightMm??r.heightMm??minimumHeight
  if(widthMm<minimumWidth||heightMm<minimumHeight)throw Error('本次接线与扇出至少需 '+minimumWidth+' × '+minimumHeight+' mm。')
  const inset=base?mounting(base.spec).inset:cornerInset(r.drillMm,profile.cornerRadiusMm)
  if(inset<cornerInset(r.drillMm,profile.cornerRadiusMm)||!Number.isFinite(inset)||inset>cornerInset(r.drillMm,6)||inset*8!==Math.round(inset*8))
    throw Error('圆角与安装孔空间冲突。')
  const requested={oscillator:'hse',clockMHz:d.maxMHz}
  const clock=clockFor(d,requested)
  return {auto:true,stm32:true,controller:'stm32',application:true,usbLink:true,mcu:d.model,requested,clock,
    logicV:3.3,inputV:5,rail:'3V3',baud:115200,uart1:true,uart2:false,i2c:false,spi:0,adc:0,pwm:0,gpio:0,
    buzzer:false,userKey:false,statusLed:false,powerLed:false,light:false,humidity:false,alarm:null,
    widthMm,heightMm,drillMm:r.drillMm,flashKB:r.flashKB,ramKB:r.ramKB,
    quantity:r.quantity,budgetCny:r.budgetCny,layerCount,...profile,tidy:r.tidy,
    capture:{...r,...logic},placement,requirements:r,mountingInsetMm:inset}
}
