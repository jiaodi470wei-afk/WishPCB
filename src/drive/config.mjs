import {byName} from '../stm32/catalog.mjs'
import {clockFor} from '../stm32/config.mjs'

// These are the load envelopes used by this board generator. They include
// design margin. Do not use the absolute maximum ratings as a selection rule.
export const bridges=[
  {model:'DRV8833PWR',pkg:'TSSOP16 PW',rated:200,stall:400,price:6.6,interface:'IN / IN',fault:true},
  {model:'TB6612FNG',pkg:'SSOP24',rated:350,stall:750,price:8.2,interface:'IN1 / IN2 / PWM',fault:false}
]
export const limits={
  axes:[1,2],motorV:[5,6],ratedMa:[1,350],stallMa:[1,750],maxRpm:[30,600],ppr:[16,1024],pwmHz:[10000,25000],
  reportMs:[50,1000],timeoutMs:[150,1500],feedbackMs:[150,1000],budgetCny:[.01,10000],quantity:[1,10000],
  widthMm:[76,104],heightMm:[68,90]
}
const labels={axes:'轴数',motorV:'动力电压 V',ratedMa:'每轴额定电流 mA',stallMa:'每轴堵转电流 mA',maxRpm:'转速上限 rpm',
  ppr:'每相每转脉冲数 PPR',pwmHz:'调制频率 Hz',reportMs:'回传周期 ms',timeoutMs:'断联时间 ms',feedbackMs:'无反馈时间 ms',
  budgetCny:'物料预算 元',quantity:'数量',widthMm:'板宽 mm',heightMm:'板高 mm'}

export function parameters(intent,base){
  if(intent.unsupported?.length)throw Error(intent.unsupported.join(' '))
  if(base&&!base.spec.drive)throw Error('请从调速板父版起步，或新建运动控制工程。')
  if(intent.auto!==true||intent.drive!==true||'refine' in intent&&typeof intent.refine!=='boolean')throw Error('需要明确运动控制需求。')
  const params={layerCount:'auto',budgetCny:120,quantity:1,pwmHz:20000,timeoutMs:300,
    feedbackMs:400,reportMs:100,tidy:true,...base?.spec.requirements}
  for(const [key,x]of Object.entries(intent)){
    if(['auto','drive','refine','lockRefs','lockRoutes'].includes(key))continue
    if(!(Object.hasOwn(limits,key)||key==='tidy'||key==='layerCount'))throw Error('运动控制尚未支持 '+key+'。')
    params[key]=x
  }
  if(intent.refine)params.tidy=true
  if(![2,4,'auto'].includes(params.layerCount)||typeof params.tidy!=='boolean')throw Error('需要双层、四层或自动选层。')
  for(const [k,[lo,hi]] of Object.entries(limits)){
    const x=params[k]
    if(['widthMm','heightMm'].includes(k)&&x===undefined)continue
    if(!Number.isFinite(x)||k!=='budgetCny'&&!Number.isInteger(x)||x<lo||x>hi)
      throw Error('请核对 '+labels[k]+'，当前运动板范围 '+lo+' 至 '+hi+'。')
  }
  if(params.ratedMa>params.stallMa)throw Error('每轴额定电流不能高于堵转电流。')
  if([params.reportMs,params.feedbackMs,params.timeoutMs].some(n=>n%10))throw Error('电机控制的时间参数需为 10 ms 的整数倍。')
  if(params.maxRpm*params.ppr*4>600000)throw Error('每轴四倍频计数率超过当前输入滤波设计上限 10 kHz。')
  if(4*params.ppr*params.maxRpm*params.feedbackMs<120000)throw Error('无反馈超时窗口不足两个计数，请提高脉冲数或放宽无反馈超时。')
  if(base){
    if(['widthMm','heightMm'].some(k=>intent[k]!==undefined&&intent[k]!==base.spec[k]))throw Error('改版保留板框尺寸，请新建工程改变尺寸。')
    if(intent.layerCount!==undefined&&intent.layerCount!=='auto'&&intent.layerCount!==base.spec.layerCount)throw Error('改版不能直接更换叠层。')
  }
  return params
}
export function bridgeOptions(r){
  return bridges.map(b=>{
    const reasons=[]
    if(r.ratedMa>b.rated)reasons.push('额定超过 '+b.rated+' mA')
    if(r.stallMa>b.stall)reasons.push('堵转超过 '+b.stall+' mA')
    return {...b,eligible:!reasons.length,reason:reasons.join('，')}
  })
}

export function deviceFit(d,r){
  if(!d||d.family!=='st')return '当前正交计数、串口和失联关断固件尚未适配此架构'
  if(d.series==='F030'&&r.axes>1)return '保留 USART1 的已适配引脚方案只支持一组正交计数和独立调制'
  if(![48000000,64000000].some(h=>h===d.hsiMaxMHz*1e6&&h%r.pwmHz===0))return '当前内部时钟无法整分频得到请求的 PWM 频率'
}
export function driveSpec(r,d,bridge,layers,profile,placement,base){
  const chip=byName(d.model)
  const clock=clockFor(chip,{oscillator:'hsi'})
  const dual=r.axes===2,small=chip.series==='F030'
  const countRate=4*r.ppr*r.maxRpm/60
  const drive={axes:r.axes,motorV:r.motorV,ratedMa:r.ratedMa,stallMa:r.stallMa,driver:bridge.model,
    ppr:r.ppr,cpr:4*r.ppr,maxRpm:r.maxRpm,pwmHz:r.pwmHz,top:clock.sysMHz*1000000/r.pwmHz-1,
    pwmTimer:small?1:3,encoderTimers:dual?[2,4]:[small?3:2],maxEdgesPerS:+countRate.toFixed(3),
    timeoutMs:r.timeoutMs,feedbackMs:r.feedbackMs,reportMs:r.reportMs}
  return {auto:true,stm32:true,controller:'stm32',application:true,usbLink:true,mcu:chip.model,
    requested:{oscillator:'hsi'},clock,logicV:3.3,inputV:5,rail:'3V3',baud:115200,uart1:true,uart2:false,i2c:false,spi:0,adc:0,pwm:0,gpio:0,
    buzzer:false,userKey:true,statusLed:true,powerLed:false,light:false,humidity:false,alarm:null,
    widthMm:base?.spec.widthMm??r.widthMm??(dual?82:78),heightMm:base?.spec.heightMm??r.heightMm??(dual?72:70),
    budgetCny:r.budgetCny,quantity:r.quantity,layerCount:layers,...profile,tidy:r.tidy,drive,
    placement:placement??{boot:true,keyNorth:4},requirements:r}
}
