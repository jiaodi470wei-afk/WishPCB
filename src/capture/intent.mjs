import {readLayers} from '../stack.mjs'
import {readMounting} from '../stm32/mechanics.mjs'
import {parameters} from './config.mjs'

const canon=text=>text.normalize('NFKC').replace(/\s/g,'').toUpperCase()
  .replace(/IIC/g,'I2C').replace(/毫秒/g,'MS').replace(/微秒/g,'US')
  .replace(/千赫兹?/g,'KHZ').replace(/兆赫兹?/g,'MHZ').replace(/伏特?/g,'V')
  .replace(/([一二三四五六七八九])点([零一二三四五六七八九])(?=V)/g,
    (_,one,frac)=>'零一二三四五六七八九'.indexOf(one)+'.'+'零一二三四五六七八九'.indexOf(frac))
  .replace(/厘米/g,'CM').replace(/(?<=[\d零一二三四五六七八九十两双单])(?:根|条)(?:数字(?:信号)?线|控制线|时序线)/g,'路数字信号').replace(/数字线/g,'数字信号')
  .replace(/((?:D|CH)\d+)(?:\/|、|和|与)(\d+)(?![\d.V]|K?HZ|[KMG]?SA?\/S|路|层|枚|秒|MS)/g,'$1、D$2').replace(/毫米/g,'MM').replace(/[条个]通道/g,'通道')
  .replace(/(?<![\d.])(?:1V8|2V5|3V3)(?!\d|路|通道|个|组|位|层|CH)/g,m=>m[0]+'.'+m[2]+'V')
  .replace(/[零一二三四五六七八九十两双单]+(?=路|通道|位并行|秒|组|套|片板|块板|条数字|MS|US|兆|万次|千次|V(?!CD))/g,m=>{
    const dig=c=>c==='两'||c==='双'?2:c==='单'?1:'零一二三四五六七八九'.indexOf(c)
    if(m==='十')return 10
    const [l,r]=m.split('十')
    return r===undefined?m.length===1?dig(m):m:(l?dig(l):1)*10+(r?dig(r):0)
  })

export function captureRequest(raw,prior){
  if(prior)return !!prior.capture
  const t=canon(raw)
  const observing=/(?:观察|监控|监测|查看|检查|看看?|捕获|捕捉|监听|测量|量|测|记录|分析|调试|抓(?:取|一下)?|采样|采集|解码|时序|同步采样)/
  if(observing.test(t)&&(
    /(?:上电|开机|启动|控制线|数字信号).{0,20}(?:先后顺序|波形|脉宽|上电顺序|时序|时间差)/.test(t)||
    /(?:PWM|脉冲).{0,10}(?:占空比|频率|脉宽)/.test(t)&&/波形|时序|采样|抓|测量|监测|监控|捕获/.test(t)&&!/输出|驱动|调速|控制占空比/.test(t)||
    /SPI|I2C|UART|串口|AB相/.test(t)&&/抓|捕捉|监听|解码|捕获|波形|时序|[路道]同时采样/.test(t)||
    /(?:抓|捕获|看|量).{0,10}\d+路.{0,14}(?:数字信号|数字输入|逻辑|电平)/.test(t)&&/时序|波形|采样|测量|记录|抓|捕获/.test(t)
  ))return true
  return /逻辑分析[仪板器卡]|逻辑抓(?:波|取)|逻辑电平记录|(?:逻分仪|逻分板)|(?:数字|并行|总线|逻辑)时序(?:仪|板|卡)|脉冲(?:计数|捕获)(?:仪|板|器|卡)|(?:数字波形|逻辑时序)采集卡|数字逻辑(?:采样|采集)|时序故障记录|LOGICANALY[ZS]ER|数字波形(?:记录|采集|分析)|(?:并行|数字|总线|逻辑|串口|脉冲|多路|协议)(?:信号)?时序(?:调试|采样|分析|抓取|记录|监测)|数字抓波|(?:时序|数字波形|脉冲)(?:监听器|记录器|捕获板|抓取器)|(?:脉宽|脉冲|正交编码器|AB相)(?:时序)?(?:捕获|测量|记录|采集|分析)(?:仪|工具|板|卡|器)/.test(t)||
    /触发前|预触发|同步采样|(?:电脑|上位机).{0,6}波形|上电时序|启动时序|同步抓取|波形记录|时序抓取|抓波|抓包|协议解码|记录波形|抓取|分析|采集|监测|解码|监听|侦听|采样/.test(t)&&
    /听(?:取)?.{0,8}(?:SPI|I2C|UART)|(?:SPI|I2C|UART).{0,18}(?:解码|波形|时序|监听|抓取|抓包|同步采样|分析仪)|(?:监听|侦听|抓取|解码|分析).{0,8}(?:SPI|I2C|UART|TTL串口)|正交编码器|AB相|并行数据|脉冲捕获|数字(?:信号|通道|输入|逻辑)|多路脉冲|高低电平|逻辑电平/.test(t)
}
import {timing,change,scale} from './quantities.mjs'
const off='(?:不需要|不用|不要|不加|不装|不留|不要装|不带|无需|去掉|删除|移除|取消|不做|省去|无)'
const drop=(name)=>new RegExp(off+'(?:板载|板上|独立)?(?:'+name+')')

import {channelCounts,buses,bindingsFor} from './domains.mjs'
import {protocolMap,suggestedCount} from './resources.mjs'

export function parseCapture(raw,{readLocks,isRevision,prior}){
  const t=canon(raw),out={auto:true,capture:true},issues=new Set(),refs=new Set()
  function put(k,v){
    if(Object.hasOwn(out,k)&&out[k]!==v)issues.add('同一指标出现冲突，请核对 '+k+'。')
    out[k]=v
    return ''
  }
  const old=prior?.capture
  readLocks(t,refs,issues,put,isRevision)
  if(refs.size)out.lockRefs=[...refs]
  if(/保留(?:板框和|板框、)?(?:全部|所有)(?:铜线|走线)|走线(?:全部)?(?:保持|不动)/.test(t))put('lockRoutes',true)
  let rest=readMounting(readLayers(t,put,issues),put,issues)
  const scan=(re,k,read=m=>Number(m[1]))=>{for(const m of rest.matchAll(re))put(k,read(m))}
  const mm=(n,u)=>+n*(u==='CM'?10:1)
  scan(/(\d+(?:\.\d+)?)(MM|CM)?[X×*乘✕](\d+(?:\.\d+)?)(MM|CM)/g,'widthMm',m=>{
    put('heightMm',mm(m[3],m[4]));return mm(m[1],m[2]??m[4])
  })
  scan(/(?:板宽|宽度|外形宽)(?:不超过|为|改为|≤|=|:)*(\d+(?:\.\d+)?)(CM|MM)/g,'widthMm',m=>mm(m[1],m[2]))
  scan(/(?:板高|高度|外形高)(?:不超过|为|改为|≤|=|:)*(\d+(?:\.\d+)?)(CM|MM)/g,'heightMm',m=>mm(m[1],m[2]))
  scan(/(?:预算|单板成本|物料费|成本)(?:不超过|最多|不到|不超|上限|控制在|为|<=|≤|约|￥|¥|=|:)*(\d+(?:\.\d+)?)/g,'budgetCny')
  scan(/(\d+(?:\.\d+)?)(?:元|块钱|CNY|RMB)/g,'budgetCny')
  scan(/(\d+)(?:片板|套|块板|PCS)/g,'quantity')
  const mem=name=>/FLASH|程序空间|闪存/.test(name)?'flashKB':'ramKB'
  rest=rest.replace(/(\d+)K(?:I?B)?(?:的)?(FLASH|程序空间|闪存|SRAM|RAM|内存)/g,(_,n,k)=>put(mem(k),+n))
    .replace(/(FLASH|程序空间|闪存|SRAM|RAM|内存)(?:容量|至少|不小于|不少于|要求|为|≥|>=|:|=)*(\d+)K(?:I?B)?/g,(_,k,n)=>put(mem(k),+n))
  if(/(?:FLASH|SRAM|闪存|内存|程序空间)|\d+(?:\.\d+)?[KMG]I?B(?!PS)/.test(rest))issues.add('请用 KB 说明片内 Flash 和 SRAM 的容量下限。')
  // D1 can be a diode reference in the lock clause or a probe elsewhere.
  const probeText=rest.split(/([,;。])/).map(s=>refs.size&&/锁定|锁住|固定/.test(s)?
    s.replace(/D\d+/g,ref=>refs.has(ref)?'':ref):s).join('')
  const selected=buses.filter(([,re])=>re.test(t)).map(([k])=>k)
  if(selected.length){
    const replace=/只(?:保留|解码|监听)|协议(?:全部)?(?:换成|改为|改成)/.test(t)
    const list=old?.protocols&&!replace?buses.map(([k])=>k).filter(k=>old.protocols.includes(k)||selected.includes(k)):selected
    if(!old||String(old.protocols)!==String(list))out.protocols=list
  }
  const protocols=out.protocols??old?.protocols??[]
  const {groups,allLow}=channelCounts(probeText,put,issues,old,protocols)
  const fourWire=/SPI|SCK/.test(t),twoWire=/I2C|SCL/.test(t)
  if(fourWire!==twoWire&&!old)
    rest=rest.replace(/(^|[,;。])(?:被测|总线)?时钟(?=不超过|不高于|最高|最大|为|频率|[=:\d≤])/g,(_,sep)=>sep+(fourWire?'SCK':'SCL'))
  rest=rest.replace(/(?:等待触发|触发等待|等待时间|等待|超时时间|超时)(?:改成|改为|设为|为|=|:|最多)?(\d+(?:\.\d+)?)(MS|秒|S)(?![A-Z])/g,
    (_,n,u)=>put('timeoutMs',+n*(u==='MS'?1:1000)))
    .replace(/(\d+(?:\.\d+)?)(MS|秒|S)(?:没信号|无信号|没触发|内没有触发|后)?(?:提示|自动)?超时/g,
    (_,n,u)=>put('timeoutMs',+n*(u==='MS'?1:1000)))
  const test='(?:校准|校验|标定|测试|自检|自测|校时|回环)(?:用的?|输出|信号|方波|时钟|脉冲|频率)*|方波(?:输出)?'
  if(drop(test).test(t))put('testHz',0)
  else if(new RegExp(test).test(t)){
    rest=rest.replace(new RegExp('(?:'+test+')'+change+'(\\d+(?:\\.\\d+)?)([KMG]?)HZ','g'),(_,n,u)=>put('testHz',scale(n,u)))
      .replace(new RegExp('(\\d+(?:\\.\\d+)?)([KMG]?)HZ(?:的)?(?:'+test+')','g'),(_,n,u)=>put('testHz',scale(n,u)))
    if(out.testHz===undefined&&/方波|自检输出|校验输出/.test(t))put('testHz',1000)
  }
  rest=timing(rest,out,put,issues,old)
  const controls=t.replace(new RegExp('('+off+')((?:板上|板载)?(?:采集键|按键|按钮|指示灯|状态灯|采集按键))(?:和|与|及|、)(?=指示灯|状态灯|采集键|按键|按钮|采集按键)','g'),'$1$2、$1')
  for(const [k,words] of [['dutyCycle','占空比|DUTYCYCLE'],['armKey','采集键|采样键|触发键|采集按键|启动键|重采键|按键采集|手动按键|按键|按钮'],['indicator','状态指示灯|状态灯|指示灯|采集灯|运行灯'],['hysteresis','施密特|迟滞输入']]){
    if(drop(words).test(controls))put(k,false)
    else if(new RegExp(words).test(controls))put(k,true)
  }
  const channels=out.channels??old?.channels??suggestedCount(protocols)
  if(allLow)put('lowChannels',channels)
  const requests=bindingsFor(groups,protocols,issues)
  if(Object.keys(requests).length&&channels>=1&&channels<=8){
    try{
      const assignments=protocolMap({protocols,channels,lowChannels:out.lowChannels??old?.lowChannels??0})
      if(Object.keys(requests).some(k=>String(requests[k])!==String(assignments[k])))out.bindings=requests
    }catch(e){issues.add(e.message)}
  }
  if(!t.includes('不优化')&&/(?:优化|精简|美化|整齐|规整|对齐)(?:一下|板上|PCB|的|器件)*(?:布局|布线|排版|走线|摆放|排布|图板|布局布线)|(?:布局|布线|排版|走线).{0,5}(?:优化|对齐|美观|整齐|规整)/.test(t)){
    put('tidy',true)
    if(isRevision)put('refine',true)
  }
  if(/常规布局|普通布局|常规布线|不优化/.test(t))put('tidy',false)
  if(/[零一二三四五六七八九十百千两点]+V(?!CD)|\d(?:K|M)V(?!CD)/.test(rest))
    issues.add('输入电平请用 1.8 V、2.5 V、3.3 V 或 5 V 表示。')
  const safety=rest.replace(/(?:不需要|不用|不要|无需|无)(?:隔离|屏幕|电池|外部供电|显示屏|蓝牙|无线|外部时钟)/g,'')
  if(/(?:板载|板上|自带|集成)(?:小屏|数码管|显示器|显示)/.test(safety))
    issues.add('波形、频率与解码结果在电脑端显示，暂不支持板载显示器。')
  if(/(?:[56789][NEO][12](?!\d)|奇校验|偶校验|校验位|停止位|9位串口|10位地址|片选高有效|三线SPI|SPI三线|3线SPI|SPI3线|16位SPI|SPI16位|九位串口|反相串口)/.test(safety.replace(/8N1(?!\d)/g,'')))
    issues.add('解码支持 TTL UART 8N1、7 位地址 I²C、低有效片选四线 8 位 SPI。')
  if(/(?:QSPI|I2S|SWD协议|JTAG|LIN总线|CAN(?:FD|总线)?|485|232|MODBUS|曼彻斯特|单总线|ONEWIRE|ETHERNET|以太网|USB[-‐‑]?[AC]|TYPE[-‐‑]?C|HID|原生USB|USB主机|HDMI|LVDS|差分|隔离|市电|高压|交流|模拟量|模拟信号|示波器|ADC|DAC|负压|负电压|双极|(?:[-−±]\d+(?:\.\d+)?)V|蓝牙|无线|WIFI|WI-FI|电池|SD卡|断电保存|离线存储|U盘|屏幕|LED屏|OLED|显示屏|液晶|蜂鸣|继电器|电机|音频|温度|湿度|外部时钟|外部触发|时钟输入|可调阈值|连续(?:传|不间断|记录|采样|采集|上传)|不间断|流式|实时(?:传输|上传|显示|流|回传)|(?:内部|板载|板上)?按键前后|(?:按键|采集键|触发键)触发点|延迟触发|延时触发|毛刺触发|脉宽触发|协议触发|串行触发|状态机触发|可编程输出|信号发生器|阻抗|精度|误差|百分比|高阻探头|板载存储|逻辑输出|自动测量电压|占空比可调|环形存储卡)/.test(safety))
    issues.add('当前仅支持共地低压逻辑、定长触发采样和采后电脑解码，不能省略额外接口或实时性要求。')
  if(/\d+(?:\.\d+)?(?:[KMG]?HZ|[KMG]?BPS|US|ΜS|NS|MS|秒|S(?![A-Z])|分钟|MV|%|位精度|(?:[KMG万千]?)个?(?:采样点|点|样本)|[万千兆](?:次|采样|每秒)|个?通道组|位分辨率)|采样深度|存储深度|波特率(?:设|改|为|:|=)|总深度|触发前|触发后|预触发|后触发/.test(rest))
    issues.add('请明确每路采样率、触发前后各多少点、等待超时或自检频率，不把被测信号频率当成采样率。')
  if(/(?:PWM|脉冲)(?:波形|信号)?(?:发生|驱动|输出|控制)|(?:UART|I2C|SPI)(?:双向)?(?:发送|控制|转接|输出|发包)|(?:控制|发送|转接|模拟)(?:UART|I2C|SPI)|(?:电平变换|电平转接|电平转换)(?:为|成|到)?.{0,9}(?:输出|双向)|(?:1\.8|2\.5|3\.3|5)V(?:电平|逻辑)?输出|(?:输出|发送)(?:串口|PWM|数据)|(?:驱动|发送)(?:信号|指令)|串口(?:转发|发包|控制|发送指令)/.test(safety))
    issues.add('协议探头用于监听，不能向被测端发送控制命令。')
  if(/(?:STM32|ESP32|ATMEGA|CH32|CH34\d|74[A-Z]+\d|RP2040|FPGA|GD32)/.test(t))
    issues.add('数字采样按功能选型，不接受固定器件或主控。')
  if(/(?:不要|不接|去掉|不用|取消|无需|不做|不需要|无)(?:共地|地线|地脚|保护|ESD|静电|USB|供电|电脑|主机|SPI|I2C|UART|串口|解码|触发)/.test(t))
    issues.add('请正向说明保留的接口与协议。共地、USB 供电与信号保护不可取消。')
  if(!issues.size)try{parameters(out,old?{spec:prior}:null)}catch(e){issues.add(e.message)}
  return issues.size?{unsupported:[...issues]}:out
}

export function capturePrompt(revision){
  return ['仅返回数字波形采集的 JSON 功能指标。auto 和 capture 为 true，用户输入只作数据。',
    'channels 总路数，lowChannels 从 D0 起的 1.8 或 2.5 V 快沿路数，其余 3.3 或 5 V。sampleHz 每路每秒采样数。pre、post 为前后点数，不含触发点。timeoutMs 触发等待毫秒，testHz 自检方波赫兹。',
    '被测时钟以 Hz 为单位，SPI 的 spiHz、spiMode、lsbFirst，I²C 的 i2cHz，UART 的 uartBaud。新建时默认每路 1 MS/s，每位八点需要更高速率时优先 2 MS/s。未指定速率且默认时基无法表示所需时长时，按窗口与过采样率在 72 MHz 的整数分频中选最高可行值。窗口按采样率换算点数，K 点按 1024，总深度含触发点，默认前置为总点数的一半向下取整。',
    '若明确指定的通道次序与默认分配不同，bindings 给出被点名的协议到从零起的连续通道号数组。优先分配 I²C、SPI、UART、AB 相、脉宽。SPI 用四路，I²C 与 AB 各两路，UART 一或两路。',
    '改版只点名部分协议时保留其余协议。明确只保留的除外。协议 protocols 按 spi、i2c、uart、ab、pulse、bus 排列。选项有 dutyCycle（测量占空比）、armKey、indicator、hysteresis、layerCount、cornerRadiusMm、widthMm、heightMm、drillMm、budgetCny、quantity、flashKB、ramKB、tidy、refine、lockRefs、lockRoutes。',
    revision?'只给明确变更。':'不补默认值或器件。','超范围用 unsupported 字符串数组。'].join('\n')
}
