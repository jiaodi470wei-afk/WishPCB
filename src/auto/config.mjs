import {linkSize} from './link-layout.mjs'
import {updateRules} from './multi-alarm.mjs'
import {chooseLayers} from '../stack.mjs'
import {mountingDrills,drillMessage} from '../stm32/mechanics.mjs'
import {byEeprom,instruments} from '../stm32/peripherals.mjs'
import {families} from './catalog.mjs'
import {sizeFor} from './layout.mjs'
import {candidates} from '../stm32/config.mjs'
import {bankHeight,bankWidth,pwmBank} from './pwm.mjs'
import {selectHumidity,humidityParts,humidityPart} from './climate.mjs'
import {accelerometers,tiltConfig} from './tilt.mjs'
import {sensorRows} from './sensors.mjs'

const flags=['usbLink','tidy','keepPlacement','economy','compact','bare','uart1','uart2','uart3','uartAny','powerLed','statusLed','userKey','i2c','thermometer','eeprom','logging',
  'light','humidity','tilt','zeroKey','buzzer','nativeNvm','keepParameters','strict','releaseStrict','tmp75','spiAny','alarmEnabled','avoidSt','precise','nativePwm','serialPwm','pca9685']
const numbers=['humidityHeight','typicalRh','typicalTemperature','clockMHz','clockMinMHz','clockMaxMHz','flashKB','ramKB','widthMm','heightMm','budgetCny','quantity',
  'storageKB','intervalS','historyHours','sampleSeconds','parameterBytes','nvmBytes','adcBits','pwmBits','pwmHz']
const counts={gpio:12,adc:10,pwm:16,spi:2}
const options={layerCount:[2,4,'auto'],humidityModel:humidityParts.map(p=>p.model),humidityMount:['tht','smd'],family:['F030','F103'],architecture:['wch','avr','st'],oscillator:['hsi','hse'],inputV:[3.3,5],logicV:[3.3,5],
  accelerometer:accelerometers.map(p=>p.model),metric:['light','humidity','temperature','tilt'],direction:['low','high']}
const fromParent=['lockRefs','lockRoutes','refine','auto','unsupported']
const decimal=['humidityHeight','typicalRh','typicalTemperature','budgetCny','widthMm','heightMm']
const fields=['rules','mcu','memoryPart','drillMm','trip','release','holdMs',...Object.keys(options),...Object.keys(counts),...flags,...numbers]
const fail=s=>{throw new Error(s)}
export function requirements(intent,base){
  if(intent.unsupported?.length)fail(intent.unsupported.join(' '))
  if(intent.auto!==true&&!base?.spec.auto)fail('自动选型需要功能需求。')
  if(base&&!base.spec.auto)fail('请新建自动选型设计，原工程保留其器件约束。')
  const r={...base?.spec.requirements}
  intent=updateRules(r,intent)
  if(intent.clockMinMHz||intent.clockMaxMHz)delete r.clockMHz
  if(intent.clockMHz){delete r.clockMinMHz;delete r.clockMaxMHz}
  if(intent.mcu){delete r.architecture;delete r.family}
  if(intent.architecture){delete r.mcu;delete r.family}
  if(intent.family)delete r.mcu
  if(intent.avoidSt){if(r.architecture==='st')delete r.architecture;delete r.family;if(r.mcu?.startsWith('STM'))delete r.mcu}
  if(intent.pwm===0)for(const k of ['pwmHz','pwmBits','pca9685','nativePwm','serialPwm'])delete r[k]
  if(intent.humidity===false)for(const k of ['humidityMount','humidityModel','humidityHeight','typicalRh','typicalTemperature','precise'])delete r[k]
  if(intent.spi!==undefined)delete r.spiAny
  if(intent.logging===false){delete r.intervalS;delete r.historyHours}
  if(intent.eeprom===false){delete r.storageKB;delete r.memoryPart}
  if(intent.memoryPart)delete r.storageKB
  if(intent.storageKB)delete r.memoryPart
  if(intent.alarmEnabled===false||intent.metric&&intent.metric!=='tilt')delete r.holdMs
  if(intent.release!==undefined)delete r.releaseStrict
  if(intent.metric&&intent.metric!==r.metric||intent.alarmEnabled===false){
    for(const k of ['metric','direction','trip','release','strict','releaseStrict'])delete r[k]
  }
  for(const [k,v] of Object.entries(intent)){
    if(fromParent.includes(k))continue
    if(!fields.includes(k))fail('未实现自动选型参数 '+k+'，请检查单位和接线需求。')
    if(flags.includes(k)&&typeof v!=='boolean')fail('请明确 '+k+' 是否需要。')
    if(numbers.includes(k)&&(!Number.isFinite(v)||v<=0||v>1e6||(!decimal.includes(k)&&!Number.isSafeInteger(v))))fail('请检查 '+k+' 的数值和单位。')
    if(Object.hasOwn(counts,k)&&(!Number.isInteger(v)||v<0||v>counts[k]))
      fail(k.toUpperCase()+' 当前支持 0 至 '+counts[k]+'，不能省略其余通道。')
    if(Object.hasOwn(options,k)&&!options[k].includes(v))fail(k+' 仅支持 '+options[k].join('、')+'。')
    if(k==='mcu'&&!families.some(d=>d.model===v))fail('未校核主控 '+v)
    if(k==='memoryPart'&&!byEeprom(v))fail('未校核存储芯片 '+v)
    if(k==='holdMs'&&(!Number.isInteger(v)||v<0||v>60000||v%100))fail('超限时间支持 0 至 60 秒，步进 0.1 秒。')
    if(k==='drillMm'&&!mountingDrills.includes(v))fail(drillMessage)
    if((k==='trip'||k==='release')&&(!Number.isFinite(v)||Math.abs(v*10-Math.round(v*10))>1e-6))fail('报警阈值请保留一位小数以内。')
    r[k]=v
  }
  if(r.rules&&(r.tilt||r.alarmEnabled===false))fail('多条件报警仅用于环境测量。')
  if(r.usbLink&&(r.inputV===3.3||r.logicV===5||r.uart1===false))fail('板载 USB 需要使用 5 V 总线供电、3.3 V 逻辑和第一路串口。')
  if(intent.refine)r.tidy=true
  if(base&&r.tidy&&!base.board.core?.row)r.keepPlacement=true
  if(base&&r.drillMm!==undefined&&r.drillMm!==base.board.holes[0].drill)fail('安装孔已锁定，请新建工程更改孔径。')
  if(r.parameterBytes>65536)fail('参数区最多分配 65536 字节。')
  if(!r.humidity&&(r.humidityModel||r.humidityMount||r.humidityHeight||r.typicalRh||r.typicalTemperature||r.precise))fail('请明确需要温湿度传感器。')
  if(r.tmp75&&(r.typicalTemperature||r.precise))fail('同时指定 TMP75 和高精度温湿度芯片时，温度来源存在歧义。')
  if(!r.tilt&&(r.zeroKey||r.accelerometer||r.holdMs!==undefined))fail('请说明倾角测量需求。')
  if(r.tilt){
    if(r.logging)fail('现有记录格式不存储角度，请改用串口发送读数。')
    if(r.zeroKey&&r.buzzer&&r.alarmEnabled===false)fail('校零键已用于设置基准，蜂鸣器还需要报警条件。')
    if(r.zeroKey&&r.userKey===false)fail('校零需要保留用户按键。')
    if(r.holdMs&&(r.alarmEnabled===false||r.metric&&r.metric!=='tilt'||!r.alarmEnabled&&!r.buzzer&&!r.metric))
      fail('持续超限时间需要倾角报警条件。')
  }
  if(r.sampleSeconds>3600)fail('串口采样间隔支持 1 至 3600 秒。')
  if(r.sampleSeconds&&r.logging&&(r.intervalS??300)%r.sampleSeconds)fail('记录间隔须为读数周期的整数倍。')
  if(r.pwmBits&&r.pwmBits!==12)fail('可指定 12 位扩展 PWM，其他分辨率暂未建模。')
  if((r.pwmHz||r.pwmBits||r.serialPwm||r.pca9685)&&!r.pwm)fail('请指定 PWM 输出路数。')
  if(r.nativePwm&&(r.pwmHz||r.pwmBits||r.serialPwm||r.pca9685))fail('指定频率、12 位或串口控制的 PWM 使用 PCA9685，不能要求只用片内定时器。')
  if(r.serialPwm&&r.uart1===false&&!r.uart2&&!r.uart3)fail('串口控制 PWM 需要保留串口。')
  if(r.logicV===5&&r.inputV===3.3)fail('3.3 V 输入无法直接提供 5 V 逻辑，还缺升压或电平转换电路。')
  if(r.buzzer&&r.inputV===3.3)fail('板载有源蜂鸣器按 5 V 额定值设计，请提供稳压 5 V 输入。')
  if(r.logicV===5&&(r.tilt||r.light||r.humidity||r.thermometer||r.eeprom||r.logging))
    fail('所选板载总线器件按 3.3 V 设计，禁止直接接 5 V 上拉。可用 5 V 输入、3.3 V 逻辑。')
  if(r.i2c===false&&(r.tilt||r.light||r.humidity||r.thermometer||r.eeprom||r.logging))fail('测量或存储器件需要 I²C 总线和上拉电阻。')
  if(r.logging&&!(r.light||r.humidity||r.thermometer))fail('记录需要明确测量对象，目前可选光照、温度、湿度。')
  if(r.eeprom===false&&(r.logging||r.storageKB||r.memoryPart))fail('环境记录需要外部 EEPROM。')
  if(r.logging===false&&(r.intervalS||r.historyHours))fail('已取消记录，不能同时指定记录间隔或保留时间。')
  if(r.tmp75&&r.thermometer===false)fail('已指定 TMP75，不能同时取消测温。')
  return r
}
export const quantities={
  tilt:{label:'倾角',unit:'°',low:0,high:180,default:20,margin:5,direction:'high'},
  light:{label:'照度',unit:'lx',low:0,high:3500,default:100,margin:20,direction:'low'},
  humidity:{label:'相对湿度',unit:'%RH',low:0,high:100,default:75,margin:5,direction:'high'},
  temperature:{label:'温度',unit:'°C',low:-40,high:80,default:35,margin:2,direction:'high'}
}
export function alarmText(a){
  if(!a)return ''
  if(a.others){const {others,...first}=a;return [first,...others].map(alarmText).join('')+'任一项触发，全部恢复后消警。'}
  const q=quantities[a.metric],low=a.direction==='low'
  return q.label+(low?(a.strict?'低于':'不高于'):(a.strict?'高于':'不低于'))+' '+a.trip+' '+q.unit+
    (a.holdMs?' 持续 '+a.holdMs/1000+' 秒':'')+' 报警，'+(a.releaseStrict?(low?'高于':'低于'):(low?'回升到':'回落到'))+' '+a.release+' '+q.unit+' 复位。'
}
export function alarmFor(r){
  if(r.rules){
    const {rules,...rest}=r
    const [first,...others]=rules.map(rule=>alarmFor({...rest,...rule,alarmEnabled:true}))
    return {...first,others}
  }
  if(r.alarmEnabled===false)return null
  const metrics=[r.tilt&&'tilt',r.light&&'light',r.humidity&&'humidity',r.thermometer&&'temperature'].filter(Boolean)
  if(!r.alarmEnabled&&!r.metric&&!(r.buzzer&&metrics.length))return null
  if(!r.metric&&metrics.length!==1)fail('请指定由倾角、光照、温度或湿度中的哪一项触发报警。')
  const metric=r.metric??metrics[0],q=quantities[metric]
  if(!metrics.includes(metric)&&!(r.humidity&&metric==='temperature'))fail('未安装对应的'+q.label+'传感器。')
  const direction=r.direction??q.direction
  const trip=r.trip??(direction===q.direction?q.default:({temperature:5,humidity:35,light:600,tilt:5})[metric])
  const release=r.release??Number((trip+(direction==='low'?q.margin:-q.margin)).toFixed(1))
  if([trip,release].some(v=>v<q.low||v>q.high))fail(q.label+'报警与恢复值应在 '+q.low+' 至 '+q.high+' '+q.unit+' 之间。')
  if(direction==='low'?trip>=release:trip<=release)fail('报警和恢复阈值需要留出正确方向的回差。')
  if((r.strict??true)&&trip===(direction==='low'?q.low:q.high)||r.releaseStrict&&release===(direction==='low'?q.high:q.low))
    fail('严格比较的触发或恢复条件在测量范围内无法达到。')
  if(!r.buzzer&&!r.statusLed&&!r.uart1&&!r.uart2&&!r.uart3)fail('报警至少需要蜂鸣器、状态灯或串口。')
  return {metric,direction,trip,release,...(r.holdMs?{holdMs:r.holdMs}:{}),strict:r.strict??true,...(r.releaseStrict?{releaseStrict:true}:{})}
}

export function defaults(r){
  const measured=!!(r.tilt||r.thermometer||r.humidity||r.light)
  const uart1=r.uart1??(r.serialPwm&&!r.uart2&&!r.uart3||!r.bare&&!r.uart2&&!r.uart3&&(measured||!r.i2c&&!r.spi&&!r.gpio&&!r.pwm||!!r.adc))
  const statusLed=r.statusLed??(!r.bare&&!r.compact&&!r.economy||!!r.alarmEnabled&&!r.buzzer)
  if(measured&&!uart1&&!r.uart2&&!r.uart3&&!r.logging&&!r.buzzer&&!r.alarmEnabled)
    fail('未提供测量读数出口，请保留串口、启用记录或指定报警。')
  const userKey=r.userKey??!!(r.zeroKey||r.buzzer&&!measured)
  if(r.buzzer&&!userKey&&(!measured||r.alarmEnabled===false))fail('蜂鸣器需要测量报警条件或用户键触发。')
  return {...(r.i2c===false?{busForbidden:true}:{}),inputV:5,logicV:3.3,baud:9600,adc:0,gpio:0,pwm:0,spi:0,uart2:false,userKey,powerLed:false,
    i2c:false,light:false,humidity:false,buzzer:false,quantity:1,budgetCny:r.tilt?100:60,...r,...(r.layerCount||r.usbLink?{layerCount:chooseLayers(r),tidy:r.tidy??true}:r.tilt?{tidy:r.tidy??true}:{}),...tiltConfig(r),...selectHumidity(r),uart1,statusLed}
}
export function reasons(d,s){
  const out=[]
  if(s.mcu&&s.mcu!==d.model||s.architecture&&d.family!==s.architecture||s.avoidSt&&d.family==='st'||s.family&&d.series!==s.family)out.push('指定型号或架构不符')
  if(s.ramKB>d.ramKB||s.flashKB>d.flashKB)out.push('片内资源仅 '+d.flashKB+' KB Flash / '+d.ramKB+' KB SRAM')
  if(s.usbLink&&d.family!=='st')out.push('当前板载 USB 串口布线已适配 LQFP48')
  if(s.adcBits>d.bits)out.push('ADC 仅 '+d.bits+' 位')
  if((s.nvmBytes||s.nativeNvm)&&d.nvm<(s.nvmBytes??1))out.push('原生 EEPROM '+d.nvm+' 字节')
  if(s.logicV===5&&d.family!=='avr')out.push('当前方案只提供 3.3 V 逻辑和调试接口')
  if(s.expander&&s.nativePwm)out.push('要求片内 PWM')
  if(s.uart3&&d.series!=='F103')out.push('未提供 USART3')
  if(d.family!=='st'){
    if(s.uart2)out.push('只有一组硬件串口')
    if(s.spi===2&&!s.spiAny)out.push('未提供 SPI2')
    if(s.oscillator==='hse'||!clockFor(d,s))out.push('片内时钟支持 '+d.clocks.join(' / ')+' MHz')
  }else{
    if(!s.expander&&s.pwm>4)out.push('此系列直连 PWM 暂限 4 路，可选 I²C 扩展')
  }
  return out
}
function clockFor(d,s){
  const sysMHz=d.clocks.find(n=>n>=(s.clockMinMHz??0)&&n<=(s.clockMaxMHz??Infinity)&&(!s.clockMHz||n===s.clockMHz))
  if(sysMHz)return {sysMHz,frequencyMHz:d.clocks[0],source:'HSI',pll:sysMHz===48}
}
export function sensorAccessories(s){
  // The logger has one fixed-length record for all measured quantities. One
  // DHT20 covers temperature and humidity unless a separate TMP75 is required.
  const a=instruments({...s,i2c:true,thermometer:s.logging||s.thermometer})
  if(a)a.thermometer=!!(s.thermometer&&(!s.humidity||s.tmp75))
  const accessories=a?.thermometer||a?.memory?a:null
  if(s.humidity&&s.logging&&accessories.intervalS<humidityPart(s).period)fail('记录周期短于传感器读取间隔。')
  return accessories
}
export function coreSpec(d,s,base,profile){
  const accessories=sensorAccessories(s)
  const spec={...s,...profile,auto:true,controller:d.family,mcu:d.model,clock:clockFor(d,s),rail:s.logicV===5?'5V':'3V3',
    spi:s.spi?1:0,i2c:!!(s.tilt||s.i2c||s.expander||s.humidity||s.light||accessories),alarm:alarmFor(s),accessories}
  return {...spec,...sizeFor(spec,d,base)}
}
export function stIntent(d,s){
  const copy={stm32:true,mcu:d.model}
  for(const k of ['clockMHz','clockMinMHz','clockMaxMHz','oscillator','inputV','flashKB','ramKB','widthMm','heightMm',
    'drillMm','budgetCny','quantity','memoryPart','storageKB','intervalS','historyHours','economy','compact','bare','uart1',
    'uart2','powerLed','statusLed','userKey','thermometer','eeprom','logging','adc','pwm','gpio','spi'])if(k in s)copy[k]=s[k]
  if(s.i2c)copy.i2c=true
  return copy
}

export function stSpec(d,s,base,profile){
  const substitute=d.series==='F103'&&s.uartAny&&s.uart2&&!s.uart3&&s.adc+(s.spi===1?4:0)>8
  if(substitute)s={...s,uart2:false,uart3:true}
  const req=stIntent(d,s)
  const app=!!(s.usbLink||s.tilt||s.parameters||s.uart3||s.expander||s.light||s.humidity||s.buzzer||s.alarmEnabled)
  if(s.layerCount){req.layerCount=s.layerCount;req.tidy=s.tidy}
  if(!app&&s.tidy)req.tidy=true
  let extra={}
  if(app){
    const accessories=sensorAccessories(s)
    // The STM32 base circuit supplies power, clock and SWD. The application
    // supplies its own sensor population, including the combined DHT20 device.
    const rows=sensorRows({...s,accessories})
    const minW=Math.max(s.buzzer?65:62,s.expander?bankWidth(s):0,s.usbLink?linkSize(s).width:0)
    const minH=bankHeight({...s,accessories})+Math.max(s.usbLink?linkSize(s).height:0,s.uart3?Math.ceil(26+s.adc*2.54):0,46,s.usbLink?0:6+10*rows+(s.buzzer?20:7),!s.expander&&s.uart1&&s.pwm?Math.ceil(37.05+s.pwm*2.54):0)
    const w=s.widthMm??base?.spec.widthMm??Math.max(s.compact?0:66,minW)
    const h=s.heightMm??base?.spec.heightMm??Math.max(s.compact?0:50,minH)
    if(w<minW||h<minH)fail('板载器件和排针需要至少 '+minW+' × '+minH+' mm。')
    Object.assign(req,{widthMm:w,heightMm:h})
    for(const k of ['logging','thermometer','storageKB','memoryPart','eeprom','intervalS','historyHours'])delete req[k]
    if(rows||s.expander)req.i2c=true
    if(s.expander)req.pwm=0
    extra={application:true,...(s.usbLink?{usbLink:true}:{}),...(s.tidy?{tidy:true}:{}),...tiltConfig(s),...(s.parameters?{parameters:s.parameters}:{}),...(s.uart3?{uart3:true,serialRemap:!!substitute}:{}),...(s.expander?{pwm:s.pwm,expander:s.expander,serialPwm:!!s.serialPwm}:{}),logicV:3.3,rail:'3V3',light:s.light,humidity:s.humidity,...(s.humidity?{humidityPart:s.humidityPart}:{}),thermometer:!!s.thermometer,
      buzzer:s.buzzer,alarm:alarmFor(s),accessories,baud:9600}
  }
  if(base)Object.assign(req,{widthMm:base.spec.widthMm,heightMm:base.spec.heightMm})
  return {req,spec:{...candidates(req,null,profile,true).choices[0].spec,...(s.sampleSeconds?{sampleSeconds:s.sampleSeconds}:{}),...extra}}
}

export const needsBank=s=>!!(s.pca9685||s.pwmBits||s.pwmHz||s.serialPwm||s.pwm>7)
export function bankOption(s,r){
  if(!s.pwm||r.i2c===false||s.nativePwm||s.pca9685===false)fail('扩展 PWM 需要 PCA9685 和 I²C，上述要求排除了该方案。')
  return {...s,i2c:true,expander:pwmBank(s)}
}

export function parameterOption(d,s){
  if(!s.parameterBytes&&!s.keepParameters&&!s.nvmBytes&&!s.nativeNvm)return s
  const bytes=s.parameterBytes??s.nvmBytes??256
  const implicit=!(s.parameterBytes||s.nvmBytes)
  const internal=d.nvm>=bytes
  if(!internal){
    if(s.nativeNvm||s.nvmBytes)fail('片内 EEPROM '+d.nvm+' 字节，无法预留 '+Math.max(bytes,s.nvmBytes??0)+' 字节。')
    if(s.logging)fail('U4 分配给环境日志，参数另需片内容量 '+bytes+' 字节。')
    if(s.eeprom===false||s.logicV===5||s.i2c===false&&s.busForbidden)fail('片内容量不足，当前约束排除了 3.3 V 外置 EEPROM。')
    s={...s,eeprom:true,i2c:true,storageKB:Math.max(s.storageKB??0,Math.ceil(bytes/1024))}
  }
  return {...s,parameters:{internal,bytes,implicit}}
}
