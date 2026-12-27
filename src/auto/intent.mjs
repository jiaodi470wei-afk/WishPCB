import {readRules} from './multi-alarm.mjs'
import {parseStm32,stm32Request,readRoutingStyle} from '../stm32/intent.mjs'
import {tiltRequest,readTilt} from './tilt-intent.mjs'
import {functionalWords,functionOnly} from './language.mjs'
import {climateRequest,readClimate} from './climate.mjs'
import {readPwm} from './pwm-intent.mjs'
import {micros} from './catalog.mjs'

// Leave calibrated field inputs, module carriers, radio and existing analogue
// circuits with their respective planners. An incremental edit keeps its parent.
const dedicated=/CH32|ATMEGA|ATMEG[A]?|AVR|RISC-?V|VEML|PCA9685|脉宽调制|跨架构|(?:断电|掉电).{0,9}(?:校准|标定|参数|设置|配置)|(?:校准|标定).{0,6}KB|KB(?:的)?(?:校准|标定|参数)|自动选型|自主选型|自选主控|自己选(?:择)?(?:芯片|主控)|主控自选|不指定(?:芯片|主控)|(?:片内|内部|内置|原生)(?:非易失|EEPROM)|(?:字节|BYTES?).{0,6}(?:校准|标定|参数|EEPROM)|(?:校准|标定|参数).{0,10}(?:字节|BYTES?)|最小系统|开发板|核心板|单片机板/i
const environment=/光照|照度|太亮|太暗|亮度|天黑|光线|环境光|温湿|湿度|温度|高温|低温|超温|过热|测温|冷库|LUX|LX|DHT20|TMP75|黑暗|光感/i
const legacy=/XIAO|ESP[- ]?32|RP2040|无线|WIFI|WI-?FI|联网|(?:RS-?)?485|MODBUS|风扇|风机|OLED|屏幕|显示屏|显示器|显示(?:温度|湿度|光照)|光敏小夜灯|小夜灯|实时时钟|RTC|DS3231|24LC|DS18B|BH1750|SHT|AHT|MPU|BMP|GL5528|NTC|热敏|光敏电阻|LM393|(?:TLC)?555|纯硬件|(?:不(?:用|需要)|没有|无需|无)(?:主控|单片机)|按键灯板|按键灯面板|电流环|毫安|电流采集|电流信号|电压采集|电压记录|电压测量|测电压|直流采集|直流电压|外置ADC|ADC外置|MCP32|ADS1|4.{1,2}20MA/i
// A power-only USB request is not sufficient evidence for a serial bridge.
function usbData(text){
  if(/(?:只用|共用|只需|用)?[一1](?:根|条)(?:数据)?线|单线|一线/.test(text)&&
    /电脑|PC(?:机|端)|上位机/i.test(text)&&/供电|取电/.test(text)&&/读取|读数|查看|传(?:送|回|输)|数据|上报|上传|发(?:给|到)/.test(text)&&
    !/网线|以太网|POE|P[DS]2|ONEWIRE|RS-?232|CAN|RS-?485|单总线|485|网口/i.test(text))return true
  if(!/USB/i.test(text))return false
  return /USB(?:-?[BC])?(?:接口|口)?(?:数据线|线|转串口|串口|连(?:接)?电脑|通信|通讯|读(?:数|取)|传(?:输|回|到)|发(?:给|送)|上报)/i.test(text)||
    /USB(?:-?[BC])?(?:接口|口)?供电.{0,24}(?:电脑|读数|读取|传输|读数据|数据线|传数据|通信|通讯)/i.test(text)||
    /(?:数据|供电|电源|读数).{0,12}(?:同一|同一个|共用|走一|使用一|只用一)(?:根|个|条)?USB/i.test(text)||
    /USB(?:-?[BC])?(?:接口|口)?.{0,12}(?:供电.{0,6}数据|数据.{0,6}供电)/i.test(text)
}

export function autoRequest(text,prior){
  if(prior)return !!prior.auto
  const s=functionalWords(text.normalize('NFKC').replace(/\s/g,''))
  // Existing passive/module carriers expose an external IMU header.
  // A standalone angle instrument instead needs a processor and firmware.
  if(tiltRequest(s)&&!/(?:无|不带|没有|不要|不需要|不用)(?:主控|单片机)|(?:ESP[- ]?32|XIAO|RP2040).{0,12}(?:扩展板|载板)/i.test(s))return true
  if(climateRequest(s)&&!/XIAO|ESP[- ]?32|RP2040|RS-?485|MODBUS|WIFI|无线/i.test(s))return true
  if(usbData(s)&&
    !/ESP[- ]?32|XIAO|RP2040|OLED|显示屏|风扇|无线|RS-?485|MODBUS/i.test(s))return true
  if(environment.test(s)&&/(?:\d|[单双两一二三四五六七八九十多])(?:铜)?层|层数|自动选层/.test(s)&&
    !/ESP[- ]?32|XIAO|RP2040|OLED|显示屏|风扇|无线|RS-?485|MODBUS|纯硬件|无主控|不需要主控|扩展板|载板|USB-?C|TYPE-?C|光敏电阻|热敏电阻|小夜灯/i.test(s))return true
  if(stm32Request(s))return /PCA9685|(?:三|3)(?:路|个|组)?(?:串口|USART|UART)|(?:USART|UART|串口)3(?![\d.])|温湿|湿度|板载光照|VEML|DHT20|照度|(?:声光|蜂鸣|超温|过热)|(?:ADC|PWM).{0,6}\d+位|\d+位(?:ADC|PWM)|(?:[5-9五六七八九十]|1\d)(?:路|个|通道)(?:独立)?(?:PWM|ADC|模拟)|自主选型|自动选型|(?:不用|不要|排除|避免)STM32/i.test(s)
  if(/(?:PCA9685|CH32|ATMEGA|RISC-?V|AVR|VEML)/i.test(s))return true
  if(/XIAO|ESP[- ]?32|RP2040|MCP32|RS-?485|MODBUS|485从|用485|WI-?FI|无线/i.test(s))return false
  if(functionOnly(s))return true
  if(/(?:串口|UART|USART|ADC|PWM)/i.test(s)&&/(?:0V?[-~—–至到]+(?:3[.]3|5)V.{0,10}(?:模拟|电压)|[5-8五六七八]路(?:模拟)?电压)/i.test(s)&&!/RS-?485|USB|MCP3|电流|OLED|WIFI/i.test(s))return true
  if(legacy.test(s)&&!/声光|蜂鸣|PWM|(?:片内|原生)(?:EEPROM|ADC)|\d+位ADC/i.test(s))return false
  if(dedicated.test(s))return true
  if(legacy.test(s)||/高温报警阈值/.test(s)&&!/声光|蜂鸣|UART|串口/i.test(s))return false
  if(/(?:UART|USART|串口|GPIO|PWM|SPI|ADC|模拟量?输入|模数转换|通用IO|原生5V|逻辑电平|5V电平|I[2I]C(?:接口|排针)|串行通信|AD采集|AD转换|模数采集|通用输入输出|主频|FLASH|SRAM|CORTEX|MCU|板载光照|板载照度|板载蜂鸣|蜂鸣器|声音报警|声光|照度计|LUX|LX|勒克斯)/i.test(s))return true
  if(/^(?:一组|1个|一个|带|要)?I[2I]C(?:总线)?[。!]?$/i.test(s))return true
  if(environment.test(s)&&/电脑|上位机|板载.*(?:状态灯|指示灯|按键)|状态灯|叫一声|太暗|不要声音|静音|禁止发声|不能有声音/.test(s))return true
  if(environment.test(s)&&/报警|警报|告警|蜂鸣|鸣叫|鸣笛|响铃|太暗|太亮|光线不足|预警|超限|超标|亮度不足|光照不足|声响|明暗提醒/i.test(s))return true
  return /(?:温湿度|湿度).{0,12}(?:和|与|、|及|\+|同时)?(?:光照|照度)|(?:照度|光照).{0,12}(?:温湿度|湿度)/i.test(s)&&/板载|本地测量|环境采集/.test(s)
}
const off=/(?:不要|不需要|无需|不加|取消|移除|去掉|去除|删除|关闭|不带|不装|不接|不用|禁用|无)(?:再|板载|的|额外|外置|任何|所有|安装|加装|增加)*$/
const unitMetric=unit=>unit==='DEG'?'tilt':/LX|LUX|勒克斯/.test(unit)?'light':/%|湿度/.test(unit)?'humidity':'temperature'
const light=/照度|光照|明暗|光线|天黑|太暗|太亮|亮度|环境光|VEML|感光|光感|光强|黑暗|LX|LUX|勒克斯/
const temp=/测温|温度|室温|气温|高温|低温|超温|过热|TMP75|°C|摄氏/
const hum=/湿度|温湿|太湿|潮湿|DHT20|%RH/
const high=/高于|超过|超出|太高|过高|太亮|强光|高湿度|超温|高温|过热|大于|不少于|不低于|>=|≥|>/
const low=/低于|不足|低过|小于|低湿度|过暗|太暗|暗光|光照不足|光线不足|天黑|暗时|低温|偏低|不超过|不高于|<=|≤|</
function parseAlarms(s,out,put,issues,prior){
  const was=prior?.requirements??{}
  const sound=s.replace(/(?:不要|不需要|不用|不带|无需|不加|移除|取消|去掉|删除|不接|不装|无)(?:板载|有源|电磁)*(?:蜂鸣器?|声音|声光|声响)/g,'')
  let active=!!(sound.match(/(?:报警|警报|预警|告警|超限|超标|提醒|提示|阈值|蜂鸣|鸣叫|响铃|声光|亮灯|灯亮|鸣笛|发声|响一声|亮红灯|红灯亮)/)&&
    (out.tilt||was.tilt||environment.test(s)||was.metric||was.light||was.humidity||was.thermometer))
  const thresholds=[]
  const limits=/(恢复(?:值|点|阈值|亮度|温度)?|解除(?:报警)?|回落|回升|停止(?:报警)?|复位值|阈值|报警点)?(?:设为|设置为|改成|改为|为|至|到|:|=)?(不高于|不低于|不超过|不少于|低于|高于|超过|大于|小于|达到|>=|<=|≥|≤|>|<)?(-?\d+(?:\.\d+)?)(DEG|LUX|LX|勒克斯|%RH|%|摄氏度|°C|度(?!电|角|的?板))/g
  s=s.replace(limits,(m,hint,op,n,unit,at,whole)=>{
    const left=whole.slice(0,at).split(/[,、。!;和]/).at(-1)
    const right=whole.slice(at+m.length).split(/[,、。!;和]/)[0]
    const recover=/恢复|解除|回落|回升|复位|停止|关闭|取消|消警|熄灯|止鸣|静音|关灯/.test((hint||'')+left.slice(-4)+right.slice(0,5))
    const metric=unitMetric(unit)
    if(metric==='humidity'&&!hum.test(whole)&&!was.humidity)issues.add('百分比阈值仅用于湿度，不能代替占空比、精度或电池电量。')
    const postfix=right.match(/^(以上|以下)/)?.[0]
    thresholds.push({metric,recover,op:op??(postfix==='以上'?'不低于':postfix==='以下'?'不高于':null),n:Number(n)})
    return ' '
  })
  if(thresholds.length)active=true
  if(/(?:取消|移除|去掉|关闭|不要|不用|不带|无需|不需要)(?:阈值|温度|湿度|光照|超限|倾角|角度|声光)?(?:报警|告警|警报)(?:功能)?(?!阈值)/.test(s)){
    active=false
    put('alarmEnabled',false)
  }
  if(active){
    put('alarmEnabled',true)
    if(!readRules(s,thresholds,put,issues)){
      const trigger=thresholds.find(t=>!t.recover)
      const reset=thresholds.find(t=>t.recover)??thresholds[1]
      if(thresholds.length>2||new Set(thresholds.map(t=>t.metric)).size>1)issues.add('当前支持一项触发量和一个恢复阈值，不会忽略第二项报警。')
      if(thresholds.length===2&&thresholds.every(t=>!t.recover))issues.add('存在两个触发值。请用“恢复”“解除”或“停止”指定其中一个为恢复阈值。')
      const single=Object.entries({tilt:out.tilt,light:out.light,humidity:out.humidity,temperature:out.thermometer}).filter(([,v])=>v)
      const metric=thresholds[0]?.metric??(out.tilt&&/倾角|角度|倾斜|倾倒/.test(s)?'tilt':/高温|低温|过热|超温/.test(s)?'temperature':/潮湿|太湿|低湿度|高湿度/.test(s)?'humidity':
        /光线不足|太暗|天黑|太亮|过暗|强光|光照不足/.test(s)?'light':single.length===1?single[0][0]:was.metric)
      if(metric){
        put('metric',metric)
        put(metric==='temperature'?'thermometer':metric,true)
      }
      const sense=trigger?.op??(reset&&!trigger&&was.direction?'':s)
      if(/不高于|不超过/.test(sense)||low.test(sense)&&!/不低于/.test(sense))put('direction','low')
      else if(high.test(sense))put('direction','high')
      if(trigger){
        put('trip',trigger.n)
        if(trigger.op)put('strict',!/≥|≤|=|达到|不/.test(trigger.op))
      }
      if(reset){
        const op=reset.op??''
        const direction=out.direction??was.direction??(metric==='light'?'low':'high')
        if((/^(低于|小于|<|<=|≤|不高于|不超过)$/.test(op)&&direction==='low')||
          (/^(高于|超过|大于|>|>=|≥|不低于|不少于)$/.test(op)&&direction==='high'))
          issues.add('恢复条件的比较方向与触发条件冲突。')
        put('release',reset.n)
        if(/^(低于|小于|<|高于|超过|大于|>)$/.test(op))put('releaseStrict',true)
      }
    }
    if(out.buzzer===undefined&&was.buzzer===undefined&&!/亮灯|灯亮|灯光|指示灯|LED|红灯|无声|禁止发声|不要声音|不能有声音|串口报警/.test(s))put('buzzer',true)
    if(/亮灯|灯亮|指示灯|灯光|LED|红灯|声光/.test(s)&&!/不要(?:指示灯|LED)/.test(s))put('statusLed',true)
  }
  return s.replace(/(?:取消|移除|去掉|关闭|不要|不用|不带|无需|不需要)?(?:报警|预警|警报|告警|阈值|超限|超标|亮灯|灯光|低温|高温|超温|过热)/g,' ')
}

export function parseAuto(raw,ctx){
  let s=functionalWords(raw.toUpperCase()).replace(/3V3/g,'3.3V').replace(/伏特?/g,'V')
  const issues=new Set(),out={auto:true}
  function put(k,v){
    if(Object.hasOwn(out,k)&&out[k]!==v)issues.add('请核对冲突的 '+k+' 要求。')
    out[k]=v
    return ''
  }
  s=s.replace(/(?:AD采集|AD转换|模数采集|A\/D(?:采集|转换)?)/g,'ADC')
    .replace(/(串口|UART|USART)显示(?!屏)/g,'$1输出')
    .replace(/ADC模拟(?:量|信号)?(?:输入|采集)|模拟(?:量|信号)?(?:输入|采集)ADC/g,'ADC')
  if(usbData(s)&&
     !/(?:不接|不带|取消|不要|不用|无需|不需要)(?:板载)?USB/.test(s)){
    if(/USB(?:-?C|3|高速|下载|主机|转TTL模块)|TYPE-?C|USBPD|原生USB|CDC|HID|U盘|免驱|直接烧录|USB烧录|虚拟键盘/.test(s))
      issues.add('板载 USB 采用全速 USB-B 转异步串口，不能替代指定类型、下载或主机协议。')
    put('usbLink',true)
    put('uart1',true)
    s=s.replace(/USB(?:-?B)?(?:接口|口)?(?:数据线|线|转串口|串口|连接电脑|连电脑|通信|通讯|供电)?/g,'串口')
  }
  if(/(?:记录|保留|存储|存满|保存|连续|日志|留存)/.test(s)||ctx.prior?.logging){
    // A rolling month must accommodate any calendar month. The logger has
    // no RTC, so expose the conservative duration explicitly in the plan.
    s=s.replace(/(?<![一二两三四五六七八九十\d.])(\d+|[一二两三四五六七八九十])个?月/g,(_,n)=>{
      const count=/^\d+$/.test(n)?Number(n):'零一二三四五六七八九十'.indexOf(n.replace('两','二'))
      if(count<1)issues.add('请明确记录需要保留几天。')
      return '保存'+(31*count)+'天'
    })
    if(/个月|半年|整年|[0-9一二三四五六七八九十两]年/.test(s))issues.add('请用正整数天、周或月指定保存时长。')
  }
  if(/便宜|省钱|省成本|成本越低越好/.test(s)&&!/(?:不|无)(?:需|要|需要|用|必|图|追求|选)*(?:便宜|省钱|省成本)/.test(s))put('economy',true)
  if(/(?:[一二两三四五六七八九十\d]+)(?:路|个|通道)(?:模拟量?|模拟信号|ADC|采集板|采集卡|电压)/.test(s)){
    // A standalone bit count is meaningful for ADC-only acquisition.
    // With PWM present keep unqualified counts ambiguous for readPwm.
    if(!/PWM|PCA9685|脉宽调制/.test(s)&&!ctx.prior?.pwm){
      s=s.replace(/(?:精度|分辨率)(?:要求|至少|达到|为|是|:|=)?(\d+)(?:位|-?BITS?)/g,(_,n)=>put('adcBits',+n))
        .replace(/(?:^|[,。、;])(?:每路|至少|需要|要求|采用)*(\d+)(?:位|-?BITS?)(?:的?(?:精度|分辨率))?(?=[,。、;!?]|$)/g,(_,n)=>{put('adcBits',+n);return ','})
    }else{
      s=s.replace(/(ADC|模拟量?|模拟信号)(?:输入|采集)?(?:的)?(?:精度|分辨率)(?:要求|至少|达到|为|是|:|=)?(\d+)(?:位|-?BITS?)/g,(_,a,n)=>{put('adcBits',+n);return a})
        .replace(/(ADC|模拟量?|模拟信号)(?:输入|采集)?(?:板|卡)?[,、;]?(\d+)(?:位|-?BITS?)的?(?:精度|分辨率)(?=[,。、;!?]|$)/g,(_,a,n)=>{put('adcBits',+n);return a})
    }
    s=s.replace(/([一二两三四五六七八九十\d]+)(?:路|通道)(?:采集板|采集卡)/g,(m,n)=>out.adcBits?n+'路ADC':m)
  }
  // A request for two serial channels does not lock USART2 to PA2/PA3.
  const serialCount=/(?:双路?|[两二2](?:个|组|路))(?:串口|USART|UART)/.test(s)
  const explicitSecond=/(?:UART|USART|串口)2(?![\d.]|路|个|组|通道)/.test(s)
  if(serialCount&&!explicitSecond)put('uartAny',true)
  if(explicitSecond&&ctx.prior?.requirements?.uartAny)put('uartAny',false)
  s=s.replace(/(?:[三3](?:路|个|组)?)(?:硬件|独立)?(?:串口|USART|UART)(?![1-9])/g,(_,at,whole)=>{
      if(off.test(whole.slice(0,at)))issues.add('请明确要保留的串口。')
      put('uart3',true)
      return '2路串口'
    })
    .replace(/(?:USART|UART|串口)3(?![\d.]|路|组|个|通道)/g,(_,at,whole)=>put('uart3',!off.test(whole.slice(0,at))))
  if(ctx.prior?.uart1&&ctx.prior?.uart2&&!ctx.prior.uart3)
    s=s.replace(/(?:再加|追加|多加|增加|新增)(?:[1一](?:路|个|组))?(?:串口|UART|USART)(?!\d)/g,()=>put('uart3',true))
  s=readRoutingStyle(s,put,ctx.prior)
  s=readTilt(s,put,issues,ctx.prior)
  if(!out.tilt&&!ctx.prior?.tilt&&/(?:持续|延时|保持|延迟|连续)\d+(?:\.\d+)?(?:毫秒|秒钟?|MS|S)(?:才|再|后|就|才会|后再)?(?:声光|报警|蜂鸣|响|亮灯|提醒)/.test(s))
    issues.add('触发前的连续计时目前只支持倾角报警。')
  s=readClimate(s,put,issues,ctx.prior)
  s=readPwm(s,put,issues,ctx.prior)
  s=s.replace(/(?:在|发给|给|用|接入|连接|通过|传到|传给|使用)?(?:电脑端?|上位机)(?:查看|看|显示|读取|接收)?(?:数值|数据|读数|测量值)?/g,()=>{put('uart1',true);return '串口'})
    .replace(/波特率(?:为|设为|=|:)?(\d+)(?:BPS)?/g,(_,n)=>{
      if(Number(n)!==9600)issues.add('配套串口为 9600 8N1，其他速率还未验证。')
      return '串口'
    })
    .replace(/(?:模拟量?|ADC)(?:电压)?(?:输入|采集|通道)?(?:的)?(?:分辨率|精度|为|达到|至少|是)*(\d+)(?:位|-?BITS?)/g,(_,n)=>{put('adcBits',Number(n));return 'ADC'})
  if(/(?:串口|UART|USART|每(?:隔?\d+)?秒上报)/.test(s)||ctx.prior?.auto&&ctx.prior.uart1||out.tilt){
    const logged=/(?:记录|保存|存储|写入|日志)/.test(s)
    const seconds={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10}
    if(/每秒(?:\d+|多|[二两三四五六七八九十])次|赫兹|\d+HZ|\d+毫秒/.test(s))issues.add('轮询和串口输出目前按正整数秒设置。')
    s=s.replace(/每隔?(\d+|[一两二三四五六七八九十])?(秒钟?|分钟)(?!\d+次|多次)/g,(match,n,u,at,whole)=>{
      const before=whole.slice(0,at),after=whole.slice(at+match.length)
      const serial=/^(?:通过|由|从|向|用)?(?:串口|UART|USART|输出|发送|上报|打印)/.test(after)||
        /(?:串口|UART|USART)(?:输出|发送|上报|打印)?$/.test(before)&&!/^(?:记录|存储|写入|保存)/.test(after)
      const read=/^(?:采集|读取|测量|采样)/.test(after)&&/每隔?(?:\d+|[一两二三四五六七八九十])?(?:秒钟?|分钟|小时)(?:自动)?(?:记录|写入|保存|存储)/.test(whole)
      if(logged&&!serial&&!read)return match
      return put('sampleSeconds',(n?(seconds[n]??Number(n)):1)*(u==='分钟'?60:1))
    })
  }
  s=s.replace(/(?:无需|不要|不接|不用|不需要|不带|不加|取消)(?:板载)?(?:无线|蓝牙|WIFI|电池|显示屏|屏幕|触摸|USB(?:-?C)?|TYPE-?C)(?:功能|支持|供电|模块|接口|通信)?/g,' ')
    .replace(/(?:不用|不要|排除|避免)(?:使用|采用)?(?:STM32|ARM)(?:系列|架构)?/g,()=>put('avoidSt',true))
    .replace(/(?:UART)?串行通信/g,'串口')
  if(/硬件片选|自动片选|硬件NSS|NSS输出/.test(s))issues.add('SPI 接口使用 GPIO 片选，暂不支持指定硬件 NSS。')
  if(/按钮触发报警|自动控制|定时启动|门磁|叫一声|只响一声|电池|太阳能|锂电|市电|医疗|救生|消防|安全联锁|气体|烟雾|燃气|水泵|水位|土壤|红外|运动检测|雨滴|雨水|(?<!ADC)精度|误差|防水|差分|保护器|防雷|隔离|继电器|高压|风机|同步采样|同时采样|波形|负压|大电流|电机|马达|驱动负载|舵机|调速|调光|电压表|电流环|电流信号|无源蜂鸣|变调|音乐|播报|语音|(?:无|没有|不要|不用|不带|不需要|无需)(?:板载)?(?:主控|单片机|MCU)|纯硬件|无线联网|上传|上云|蓝牙|显示|液晶|触摸|自动开灯|路灯|灯带|存储卡|实时时间|时间戳|日历|断电计时|抗干扰/.test(s))
    issues.add('含未实现的测量、负载、通信或防护功能，不能只生成主控和排针。')
  if(/(?:[2-9]|[一二两三四五六七八九]十?)(?:颗|只|个|路|组)(?:独立|板载)?(?:光照|照度|湿度|温湿度|光感|蜂鸣器|有源蜂鸣器|温度传感)/.test(s.replace(/一(?=个|路|颗|只|组)/g,'1')))
    issues.add('光照、温湿度和蜂鸣器目前各支持一颗板载器件。')
  if(/(?:外接|外置|引出|接口式)(?:的|数字|I2C)?(?:光照|温湿度|湿度|温度|蜂鸣器)/.test(s))issues.add('此组合使用板载器件，不能用它替代指定的外接模块。')
  if(/(?:不要|拒绝|不用|排除|禁止)(?:AVR|CH32|RISC|ATMEGA|单片机)/.test(s))issues.add('请直接指定要采用的架构或功能要求。')
  s=s.replace(/CH32V003(?:F4P6)?(?![A-Z0-9])|ATMEGA(?:168PA|328P)(?:-?AU)?(?![A-Z0-9])/g,code=>{
    const d=micros.find(c=>c.model.toUpperCase().replace('-','').startsWith(code.replace('-','')))
    return put('mcu',d.model)
  }).replace(/RISC-?V|WCH|AVR(?:单片机)?|ATMEGA(?!\d)|CH32(?![A-Z\d])/g,code=>put('architecture',/AVR|ATMEGA/.test(code)?'avr':'wch'))
    .replace(/(?:ARM|CORTEX-M)(?![A-Z0-9])/g,()=>put('architecture','st'))
  if(/(?:CH32|ATMEGA)/.test(s))issues.add('该型号或封装尚未校核，不能替换为同系列其他型号。')
  s=s.replace(/(?<![.0-9]|供电|输入|电源|电压|供电为|供电用)(3\.3|5)V(?:的)?(?=串口|UART|USART)/g,(_,v)=>put('logicV',Number(v)))
  s=s.replace(/(?:逻辑(?:电平)?|信号电平|IO电平|电平|串口电平|接口电平|原生)(?:为|是|要|用|改为|改成)?([\d.]+)V(?:的)?(?:逻辑|电平|信号|TTL)?/g,(_,v)=>put('logicV',Number(v)))
    .replace(/([\d.]+)V(?:的)?(?:逻辑(?:电平)?|电平|信号电平|原生(?:电平|逻辑)?|TTL|IO电平|数字接口)/g,(_,v)=>put('logicV',Number(v)))
    .replace(/(?<![\d.])0V?[-~—–至到]+([\d.]+)V/g,(_,v)=>put('logicV',Number(v)))
    .replace(/(\d+)(?:位|-?BITS?)(?=的?(?:片内|内置)?(?:ADC|模拟|模数))/g,(_,n)=>put('adcBits',Number(n)))
    .replace(/(ADC|模数转换)(?:分辨率|至少|精度|为|需要|要求)*(\d+)(?:位|-?BITS?)/g,(_,word,n)=>{put('adcBits',Number(n));return word})
  const mem=(n,u)=>Number(n)*(/^KI?B$/.test(u)?1024:1)
  s=s.replace(/(?:片内|内置|原生|内部)(\d+)(字节|BYTES?|KIB|KB|B)(?:的)?(?:EEPROM|非易失存储)/g,'片内EEPROM$1$2')
    .replace(/(\d+)(字节|BYTES?|KIB|KB|B)(?:的)?(?:片内|内置|原生|内部)(?:EEPROM|非易失存储)/g,'片内EEPROM$1$2')
    .replace(/(?:片内|内置|原生|内部)(?:的)?(?:EEPROM|非易失存储)(?:容量|至少|要求|为|=|≥|达到|不少于)*(\d+)?(字节|BYTES?|KIB|KB|B)?/g,(_,n,u)=>{
      if(n)put('nvmBytes',mem(n,u))
      return put('nativeNvm',true)
    })
  const payload=(_,n,u)=>put('parameterBytes',mem(n,u))
  const fixed=/(?:片内|内置|原生|内部)(?:存储|参数|保存|储存|放|存|保留|校准|标定)/.test(s)
  s=s.replace(/(\d+)(字节|BYTES?|KIB|KB|B)(?:的)?(?:片内|内置|原生|内部)?(?:校准(?:数据|参数)?|标定(?:数据|参数)?|参数|配置数据|设置值)/g,payload)
    .replace(/(?:校准(?:数据|参数)?|标定(?:数据|参数)?|参数|配置数据|设置值)(?:占用|保存|共|至少|,?容量|大小|为|需要|改为|=|≥)*(\d+)(字节|BYTES?|KIB|KB|B)/g,payload)
    .replace(/(\d+)(字节|BYTES?|B)(?:的)?(?:EEPROM|非易失存储)/g,payload)
  if(fixed&&(out.parameterBytes||/参数|校准|标定/.test(s)))put('nativeNvm',true)
  if(out.parameterBytes&&/超过\d+(?:字节|BYTES?|B|KB)(?:校准|标定|参数|设置)/.test(raw.toUpperCase()))out.parameterBytes++
  if(/(?:字节|BYTES?)(?![A-Z])/.test(s))issues.add('未识别这项字节容量，请在数字前后注明校准参数、片内 EEPROM 或存储类型。')
  if(!out.parameterBytes&&!out.nvmBytes&&/(?:断电|掉电)(?:后)?(?:需要|要|能)?(?:也能|也要|不)?(?:保存|保留|存储|不丢失|不丢|丢失)(?:校准|标定|设置|参数|配置)/.test(s))put('keepParameters',true)
  if(out.nativeNvm||out.parameterBytes||out.keepParameters)s=s.replace(/(?:断电|掉电)(?:后)?(?:需要|要|能)?(?:也能|也要|不)?(?:保存|保留|存储|不丢失|不丢|丢失)(?:参数|设置|数据|配置)?/g,'')
  const toggle=(re,key)=>{
    for(const m of s.matchAll(re))put(key,!off.test(s.slice(0,m.index)))
  }
  if(/静音模式|无声|不要声音|不能有声音|禁止发声/.test(s))put('buzzer',false)
  toggle(/(?:有源|电磁|板载)?(?:蜂鸣器?|声光|声音报警|声响|鸣叫|鸣笛|响铃|发声|响一声)/g,'buzzer')
  toggle(/(?:板载|数字)?(?:VEML7700(?:-TR)?(?![A-Z0-9])|光照度?|照度|环境光|光线|天黑|光感|光强|感光|明暗|黑暗|亮度|太暗|太亮)(?:传感器|检测|测量|采集|计)?/g,'light')
  toggle(/(?:板载|数字)?(?:温湿度?|湿度|太湿|潮湿|DHT20)(?:传感器|计|芯片)?/g,'humidity')
  toggle(/(?:板载|数字)?(?:TMP75(?:AIDR)?|温度(?!补偿)|室温(?!湿)|气温|测温(?!湿)|低温|高温|超温|过热)(?:传感器|计|芯片)?/g,'thermometer')
  if(/TMP75/.test(s))put('tmp75',out.thermometer)
  if(/(?:光照|温湿度|湿度|温度|照度)(?:传感器)?(?:都)?(?:不要|去掉|移除|取消)/.test(s))issues.add('请用“去掉光照”或“去掉温湿度”指定要删除的器件。')
  s=parseAlarms(s,out,put,issues,ctx.prior)
  s=s.replace(/(?:板载|数字)?(?:VEML7700(?:-TR)?|TMP75(?:AIDR)?|DHT20|温湿度?|测温湿度?|湿度|温度|测温|室温|气温|光照度?|照度|光线|天黑|环境光|光感|感光|明暗|黑暗|亮度|光强)(?:传感器|采集|测量|检测|计|芯片)?/g,' ')
    .replace(/(?:有源|电磁|板载)?(?:蜂鸣器?|声光|声音报警|鸣叫|鸣笛|响铃|发声|声响)/g,' ')
    .replace(/(?:测量|采集|检测|读取|监控|监测)(?:一次)?(?:环境)?(?:的)?(?=每|记录|每隔|保存)/g,'')
    .replace(/(?:SPI|I2C)(?:总线)?(?:接口|排针)/g,m=>m.slice(0,3))
    .replace(/(?:数字|普通|通用)?(?:输入输出|数字IO)(?:口|引脚|接口)?/g,'GPIO')
    .replace(/ADC(?:读数|采样值|数据)?输出(?:到|至|给)(?=串口|UART)/g,'ADC,')
    .replace(/(?:原始|原生|普通|直接|片内)?(?:模拟量?|模拟信号)?电压(?:采集|输入|通道|检测|读取|测量)?/g,(q,at,whole)=>
      out.logicV&&/(?:ADC|[一二两三四五六七八九十\d]路|串口|UART)/.test(whole)&&!/(?:电源|供电|输出|工作|输入)$/.test(whole.slice(0,at))?'ADC':q)
    .replace(/(?:原始|原生|普通|直接)?模拟(?:量|信号)?(?:采集|输入|通道|接口)/g,'ADC')
    .replace(/(?:个|路|组|通道)(?:的|普通|独立|原始|低阻|共地|直连|输入|外部|片内|单端)+(?=ADC|PWM|GPIO)/g,'路')
    .replace(/(?:串口|UART|USART)(?:波特率)?(?:输出|打印|发送|上报|读数)?(?:数据|结果|测量值)?(?:为|设为|=|:)?(\d{4,})(?:BPS)?/g,(_,rate)=>{
      if(+rate!==9600)issues.add('配套固件串口为 9600 波特，请勿用其他速率代替。')
      return 'UART'
    })
  s=s.replace(/(?:模拟量|模拟信号)[,、;]?(?:要|共|需要|有|需)?(?:采集|读取)(\d+路)(?=[,。;]|$)/g,'$1ADC')
    .replace(/(?:模拟量|模拟信号)(?=[,。;]|$)/g,'ADC')
  if(/(?:升压|降压|稳压到|稳压至|转为|转换成)[\d.]+V/.test(s)&&!/(?:5V.{0,8})(?:降压|稳压到|稳压至|转为|转换成)3\.3V/.test(s))issues.add('仅支持 5 V 输入转 3.3 V 或同电压直供。')
  if(out.adcBits&&/(?:\d|[一二两三四五六七八九十])路ADC/.test(s))s=s.replace(/([,。、;])(?:至少|需要|采用|要求)?ADC(?!\d)/g,'$1')
  const prior={...ctx.prior,stm32:true,accessories:{thermometer:!!(out.light||out.humidity||out.thermometer||ctx.prior?.light||ctx.prior?.humidity||ctx.prior?.thermometer)}}
  const parsed=parseStm32(s,{...ctx,prior})
  for(const [k,v] of Object.entries(parsed))if(k!=='stm32'&&k!=='unsupported')put(k,v)
  if(stm32Request(s)&&!parsed.mcu&&!parsed.family)put('architecture','st')
  if(out.uart3===undefined&&ctx.prior?.uart3&&out.uart1===false&&out.uart2===false)put('uart3',false)
  if(parsed.family)put('architecture','st')
  if(out.spi&&!/SPI[12](?!\d*路)/.test(s))put('spiAny',true)
  for(const issue of parsed.unsupported??[])issues.add(issue.replace('最多可引出两路独立串口','当前最多三组串口').replace('仅支持 USART1、USART2、','只支持 USART1、USART2、USART3、').replace('STM32 方案','自动选型').replace('STM32 参数','功能参数').replace('STM32 记录板当前支持板载温度数据','记录需要板载测量对象'))
  if(out.pwm&&out.pwm>7&&!out.nativePwm&&out.pca9685!==false&&out.i2c===false)issues.add('8 路以上 PWM 需要 I²C 扩展控制器。')
  if(issues.size)out.unsupported=[...issues]
  return out
}
