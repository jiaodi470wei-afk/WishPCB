import {parseWish} from './intent.mjs'
import {estimateSurface} from './console/plan.mjs'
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
  for(const [k,n]of [['idleMs','断联清零'],['pulseMs','脉宽'],['reportMs','上报'],['holdMs','长按']])if(f[k])labels.push(n+' '+f[k]+' ms')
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
