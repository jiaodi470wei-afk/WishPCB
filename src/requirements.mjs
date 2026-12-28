import {termText} from './hub/termination.mjs'
import {parseWish} from './intent.mjs'
import {estimateSurface} from './console/plan.mjs'
import {priorities} from './rail/resources.mjs'
import {socketName} from './hub/connection.mjs'
import {requestedText} from './hub/electrical.mjs'
import {estimateHub} from './hub/plan.mjs'
import {label as protocol,rateText,levelText,inferred,linkDefaults} from './hub/catalog.mjs'
import {estimateMeter} from './rail/plan.mjs'
import {estimateCapture} from './capture/plan.mjs'
import {validRadius} from './outline.mjs'

const modeNames={toggle:'切换',momentary:'按住有效',first:'先按锁定',radio:'互斥选择',pulse:'定时脉冲'}
const direct={knobs:'旋钮',keys:'按键',indicators:'状态灯',scenes:'场景',analogInputs:'电压输入',
  analogOutputs:'电压设定',logicOutputs:'逻辑输出',contacts:'触点',adc:'ADC',pwm:'PWM',gpio:'GPIO',inputs:'输入',axes:'控制轴'}
const options={independent:'电脑独立控制逻辑输出',humidity:'湿度',thermometer:'温度',light:'照度',uart1:'串口 1',uart2:'串口 2',uart3:'串口 3',spi:'SPI',
  i2c:'I²C',usbLink:'USB 通信',tilt:'倾角',wifi:'无线连接',logging:'数据记录',display:'显示',button:'按键',
  air:'温湿度',fan:'风扇',buzzer:'蜂鸣器',master:'总音量',crossfade:'交叉淡化',pickup:'等待接管',din:'外部乐器'}
export async function understand(prompt,previous){
  const {intent:f}=await parseWish(prompt,{provider:'local',prior:previous?.spec,isRevision:!!previous})
  if(f.unsupported?.length)return {issue:f.unsupported.join(' ')}
  const labels=[]
  for(const [k,n]of Object.entries(direct))if(typeof f[k]==='number')labels.push(n+' × '+f[k])
  for(const [k,n]of Object.entries(options))if(f[k])labels.push(n)
  if(f.host)labels.push(({serial:'电脑串口',midi:'USB MIDI',none:'独立运行'})[f.host])
  if(f.keyMode)labels.push(modeNames[f.keyMode])
  if(f.noteBase!==undefined)labels.push('首音符 '+f.noteBase)
  if(f.windowLowMv!==undefined)labels.push(f.windowLowMv+'–'+f.windowHighMv+' mV')
  if(f.midiChannel)labels.push('音乐通道 '+f.midiChannel)
  if(f.layerCount)labels.push(f.layerCount==='auto'?'自动选层':f.layerCount+' 层')
  if(f.widthMm&&f.heightMm)labels.push(f.widthMm+' × '+f.heightMm+' mm')
  if(f.cornerRadiusMm!==undefined){
    if(!validRadius(f.cornerRadiusMm))return {issue:'请核对板框圆角半径。'}
    labels.push('R'+f.cornerRadiusMm+' mm')
  }
  if(f.budgetCny)labels.push('预算 ¥'+f.budgetCny)
  if(f.lockRoutes)labels.push('锁定布线')
  if(f.lockRefs?.length)labels.push('锁定 '+f.lockRefs.join('、'))
  for(const [k,n]of [['idleMs',f.hub?'断联撤销许可':'断联清零'],['pulseMs','脉宽'],['reportMs','上报'],['holdMs','长按']])if(f[k])labels.push(n+' '+f[k]+' ms')
  if(f.hub){
    if(f.external5V!=null)labels.push(f.external5V?'主板独立 5 V，USB 仅供通信桥':'主板与通信桥由 USB 统一供电')
    if(f.supportMm)labels.push('圆形绝缘支承 Ø'+f.supportMm+' mm'+(f.supportMarginMm!=null?'，单侧预留 '+f.supportMarginMm+' mm':''))
    if(f.compact)labels.push('优先缩小板框')
    if(f.maxWidthMm)labels.push('板宽 ≤ '+f.maxWidthMm+' mm')
    if(f.maxHeightMm)labels.push('板高 ≤ '+f.maxHeightMm+' mm')
    for(const [i,entry] of (f.links??[]).entries()){
      const e=linkDefaults(entry)
      labels.push('P'+(i+1)+(e.peer?' · '+e.peer:'')+' · '+protocol[e.type]+' '+rateText(e)+' '+levelText(e)+(e.connector?' · '+socketName(e):'')+(requestedText(e)?' · '+requestedText(e):'')+(termText(e)?' · '+termText(e):'')+(e.txHiZ==null?'':e.txHiZ?' · 未许可时 TX 高阻':' · TX 手动跳帽')+(inferred(entry,i)?' · 含自动配置':''))
    }
    for(const [key,name] of [['txHiZ','TTL 发送高阻'],['armKey','许可键'],['activity','活动灯'],['termination','120 Ω 端接'],['indicator','状态灯']])
      if(f[key]!==undefined)labels.push((f[key]?'带':'无')+name)
    if(!previous){
      try{return {labels,layout:estimateHub(f)}}
      catch(e){return {labels,issue:e.message}}
    }
  }
  if(f.meter){
    if(f.priority)labels.push(priorities[f.priority])
    if(f.pathMv)labels.push('分流 + 铜线 ≤ '+f.pathMv+' mV')
    if(f.pathPct)labels.push('分流 + 铜线 ≤ 各路标称的 '+f.pathPct+'%')
    if(f.dropPct)labels.push('分流 ≤ 各路标称的 '+f.dropPct+'%')
    if(f.maxShuntMw)labels.push('每路分流热耗 ≤ '+f.maxShuntMw+' mW')
    if(f.offsetUa)labels.push('失调折算 ≤ '+f.offsetUa+' µA')
    if(f.rails)labels.push(f.rails.length+' 路共地功耗')
    if(f.rate)labels.push(f.rate+' 组/秒')
    if(f.dropMv)labels.push('分流 ≤ '+f.dropMv+' mV')
    if(f.stepUa)labels.push('步进 ≤ '+f.stepUa+' µA')
    if(f.preMs!==undefined)labels.push('触发前 '+f.preMs+' ms')
    if(f.postMs!==undefined)labels.push('触发后 '+f.postMs+' ms')
    if(f.busStepUv)labels.push('电压步进 ≤ '+f.busStepUv+' µV')
    if(f.underPct)labels.push('欠压 < '+f.underPct+'% 标称')
    if(f.overPct)labels.push('电流 ≥ '+f.overPct+'% 量程')
    if(f.record)labels.push('双槽掉电记录')
    if(f.record===false)labels.push('仅实时监测')
    for(const [flag,name] of [['armKey','启动键'],['indicator','状态灯'],['faultLeds','每路故障灯']])
      if(f[flag]!==undefined)labels.push((f[flag]?'带':'无')+name)
    if(!previous){
      try{return {labels,layout:estimateMeter(f)}}
      catch(e){return {labels,issue:e.message}}
    }
  }
  if(f.capture){
    if(f.channels)labels.push(f.channels+' 路同步')
    if(f.lowChannels)labels.push('前 '+f.lowChannels+' 路低阈值')
    if(f.sampleHz)labels.push(f.sampleHz+' S/s')
    if(f.pre!==undefined)labels.push('前置 '+f.pre+' 点')
    if(f.post!==undefined)labels.push('后置 '+f.post+' 点')
    if(f.timeoutMs)labels.push('触发超时 '+f.timeoutMs+' ms')
    if(f.testHz)labels.push('自检 '+f.testHz+' Hz')
    if(f.uartBaud)labels.push('被测串口 '+f.uartBaud)
    if(f.spiHz)labels.push('被测 SCK '+f.spiHz+' Hz')
    if(f.i2cHz)labels.push('被测 SCL '+f.i2cHz+' Hz')
    if(f.spiMode!==undefined)labels.push('SPI 模式 '+f.spiMode)
    if(f.protocols?.length)labels.push(f.protocols.join(' / ').toUpperCase())
    if(!previous){
      try{
        const layout=estimateCapture(f)
        if(!f.channels)labels.unshift('推算 '+layout.capture.channels+' 路同步')
        return {labels,layout}
      }
      catch(e){return {labels,issue:e.message}}
    }
  }
  if(!previous&&f.surface){
    try{return {labels,layout:estimateSurface(f)}}
    catch(e){return {labels,issue:e.message}}
  }
  return {labels}
}
