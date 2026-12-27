import {isDeepStrictEqual as same} from 'node:util'
import {readLayers} from '../stack.mjs'
import {readMounting} from './mechanics.mjs'
import {readInstruments} from './accessory-intent.mjs'
import {devices} from './catalog.mjs'
export const stm32Request=(s,prior)=>!!prior?.stm32||/STM[- ]?32|(?:^|[^A-Z0-9])F(?:103|030)(?:C[8B](?:T6)?)?/i.test(s)

// Preserve boundaries before the generic parser removes spaces. Input such as
// "2 路串口 1 个 SPI 4 路 ADC" contains three counts and no explicit port numbers.
export function normalizeStm32(text){
  return text.normalize('NFKC')
    .replace(/STM[\s-]+32/ig,'STM32')
    .replace(/(?<=\d)\s+(?=\d)/g,',')
    // Preserve postfix counts in "ADC 4 路 PWM 2 路 GPIO 6 个" before stripping spaces.
    .replace(/((?:ADC|PWM|GPIO|串口|UART|USART|SPI|I2C)(?:输入|输出)?\s*\d+\s*(?:路|个|组|根|通道))\s+(?=(?:ADC|PWM|GPIO|串口|UART|USART|SPI|I2C)(?:输入|输出)?\s*\d+\s*(?:路|个|组|根|通道))/ig,'$1,')
    .replace(/((?:ADC|PWM|GPIO)\d+)\s+(?=ADC|PWM|GPIO|串口|UART|USART|SPI|I2C)/ig,'$1,')
    .replace(/(V|低成本)\s+(?=\d)/ig,'$1,')
    .replace(/(I2C|IIC|SPI|UART|USART|串口|ADC|PWM|GPIO|LED|按键)\s+(?=\d+\s*(?:路|组|个|根|颗|通道)?\s*(?:I2C|IIC|SPI|UART|USART|串口|ADC|PWM|GPIO|LED|按键|通用IO|MHZ|[.V]))/ig,'$1,')
    .replace(/(?<![A-Z0-9.口])(\d+)\s+(?=GPIO|PWM|ADC|I2C|IIC|USART|UART|SPI|LED)/ig,'$1路')
}
const negative=/(?:不要|不需要|不用|无需|不加|取消|去掉|移除|删除|去除|不带|不接|去掉板载|不装|禁用|不含|别加|没有|无)(?:再|引出|外接|板载|额外|用户|的|所有|任何|预留|使用|外部|加装|增加|添加)*$/i
// A shared verb applies to a list, but stops at the next clause or a new verb.
const removable=/(?:用户|板载|电源|运行|状态)?(?:指示灯|LED灯?|红灯|灯|按钮|按键|键|I2C1?|SPI[12]?|串口[12]?|UART[12]?|USART[12]?|ADC|PWM|GPIO|通用IO|IO口)/
const removeList=new RegExp('(?:不要|不需要|不用|无需|取消|去掉|移除|不带|不加)('+removable.source+'(?:(?:、|和|与|及|以及)'+removable.source+')+)','g')
const numerals={'零':0,'一':1,'两':2,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10,'十一':11,'十二':12,'十六':16}

export function readRoutingStyle(s,put,prior){
  s=s.replace(/(?:不要|不需要|不用)(?:自动)?优化(?:排版|布局|布线)(?:和布线)?|使用常规布局|标准布局|常规布局/g,()=>put('tidy',false))
  s=s.replace(/(?:请|帮我)?(?:优化|美化|整理|改进)(?:一下)?(?:元器件|器件|PCB)?(?:排版|布局|布线|走线)(?:(?:和|与|、|及|跟)(?:PCB)?(?:排版|布局|布线|走线))?(?:设计)?/g,()=>{
    put('tidy',true)
    if(prior)put('refine',true)
    return ''
  })
  return s
}

export function parseStm32(raw,{readNumbers,readLocks,isRevision,prior}){
  const intent={stm32:true},issues=new Set(),refs=new Set()
  if(isRevision&&!prior?.stm32)issues.add('请新建 STM32 设计，不能将现有其他平台的板直接换成 LQFP48。')
  function put(key,v){
    if(Object.hasOwn(intent,key)&&intent[key]!==v)issues.add('同一要求给出了不同数值，请核对 '+key+'。')
    intent[key]=v
    return ''
  }
  let s=readLayers(readRoutingStyle(raw.toUpperCase(),put,prior),put,issues).replace(/STM-32/g,'STM32').replace(/IIC|I²C|I2C总线/g,'I2C')
    .replace(/(STM32|F103(?:C[8B](?:T6)?)?|F030(?:C8(?:T6)?)?)(?=[零一二两三四五六七八九十]+(?:个|路|组|根|颗|处|通道))/g,'$1,')
    .replace(/([一两二三四五六七八九]?十[一二三四五六七八九]?|[零一二两三四五六七八九])(?=个|路|颗|只|组|根|通道|盏|处)/g,a=>{
      if(a in numerals)return numerals[a]
      const [tens,ones]=a.split('十')
      return (numerals[tens]??1)*10+(numerals[ones]??0)
    })
    .replace(/(\d+)(?:X|×|\*)(?=PWM|ADC|GPIO|USART|UART|I2C|SPI|LED)/g,'$1路')
    .replace(/3V3(?!\d)/g,'3.3V')
    .replace(/(?:USB(?:-?C)?|TYPE-?C)(?:供电|接口|口)?(?:都|也)?(?:不需要|不带|不要|不用|取消|去掉)(?=了|$|[,。、;!?])/g,'')
    .replace(/(?:心跳|运行状态|工作状态|用户状态|工作|用户|状态)(?:指示灯|灯|LED)/g,'状态LED')
    .replace(/(ADC|PWM|GPIO)(?:、|和|与|及|\+)(ADC|PWM|GPIO)(?:各|分别各)(\d+)(?:路|个|根|通道)/g,'$3路$1,$3路$2')
    .replace(/(ADC|PWM|GPIO)(?:X|×|\*)(\d+)(?:路|个|根|通道)?/g,'$2路$1')
    .replace(/(?<=\d(?:个|路|颗|盏))独立(?=(?:用户|状态|红色)?(?:灯|按键|LED|指示灯))/g,'')
    .replace(/(?<=\d)(?:路|个|组|根|通道)(?=(?:独立)?(?:ADC|PWM|模拟输入|GPIO|通用IO|IO口|I2C|SPI|UART|USART|串口))/g,'路')
    .replace(/路独立(?=ADC|PWM|模拟输入|GPIO|通用IO|IO口|I2C|SPI|UART|USART|串口)/g,'路')
    .replace(/(ADC|PWM|GPIO|通用IO|IO口|模拟输入|USART|UART|串口|I2C|SPI)(?:的|接口|通道|数量|输入|输出|口|预留|保留|引出|留出|留|需要|要|有|用|支持|为|改成|改为|调整为|设为|共|:|=)+(\d+)(路|个|组|根|通道)(?!ADC|PWM|GPIO|通用IO|IO口|模拟输入|USART|UART|串口|I2C|SPI|LED|按键)/g,'$2路$1')
    .replace(/(\d+)(?:盏|颗|个)灯(?!带)/g,'$1颗LED')
    .replace(/(按键|按钮|用户键|LED|指示灯|串口[12]?|UART[12]?|USART[12]?|I2C1?|SPI[12]?|GPIO|ADC|PWM|外部晶振)(?:就|都|也)?(不要|不用|取消|去掉|不需要)(?=$|[、,。;!?]|了)/g,'$2$1')
    .replace(/(串口[12]?|I2C1?|SPI[12]?|UART[12]?|USART[12]?|PWM|ADC|GPIO|LED|按键)(?=\d+(?:路|个|通道|组|根|颗)(?:PWM|ADC|GPIO|通用IO|串口|I2C|SPI|UART|USART|LED|按键))/g,'$1,')
    .replace(/(?:PCB|板子|尺寸)?长(\d+(?:\.\d+)?)(MM|CM|毫米|厘米)?(?:,|、)?宽(\d+(?:\.\d+)?)(MM|CM|毫米|厘米)?/g,'$1$2×$3$4')
    .replace(/(?:锁定|锁住|固定)(?:主控芯片|主控|MCU|单片机)(?:位置)?/g,'锁定U1')
    .replace(/(?:锁定|锁住|固定)(?:晶振|外部晶振)/g,'锁定Y1')
    .replace(/(\d+(?:\.\d+)?)伏(?:特)?/g,'$1V')
  s=readMounting(s,put,issues)
  s=s.replace(removeList,(_,items)=>items.split(/、|和|与|以及|及/).map(x=>'不要'+x).join(','))
  for(const c of s.split(/[,。;!?\n]/))readLocks(c,refs,issues,put,isRevision)
  if(refs.size)intent.lockRefs=[...refs].sort()
  s=s.replace(/(?:主频|系统频率|CPU频率)?(至少|不低于|不少于|最低|不小于|大于等于|>=|≥|至多|最高|不高于|不大于|不超过|小于等于|<=|≤)(?:主频|系统频率|CPU频率|达到|为)*(\d+(?:\.\d+)?)(?:MHZ|兆赫|M(?![A-Z]))/g,
    (_,op,v)=>put(/至少|不低于|不少于|最低|不小于|大于等于|>=|≥/.test(op)?'clockMinMHz':'clockMaxMHz',Number(v)))
  if(/(?:SPI[12]?|I2C1?|UART[12]?|USART[12]?|串口|PWM|ADC)(?:或者|还是|或|二选一)(?:SPI|I2C|UART|USART|串口|PWM|ADC)/.test(s))
    issues.add('外设存在二选一，请直接说明要引出的接口组合。')
  s=readNumbers(s.replace(/低成本/g,'经济版'),put)
    .replace(/双(?:路)?(串口|UART|USART)|(?:串口|UART|USART)1(?:和|与|、|\+|,)(?:串口|UART|USART)?2(?![0-9.]|路|组|个|通道|MHZ|V|KB)/g,'2路串口')
  if(/所有(?:引脚|接口|IO|GPIO)|(?:全部|全)(?:引出|IO|GPIO)|(?:IO|引脚|GPIO)(?:全部|全)引出/.test(s))
    issues.add('请指定要用的外设和额外 GPIO 数，目前不支持所有引脚同时引出。')
  if(/数字(?:量)?(?:输入|输出)|开关量|模拟(?:量)?输出|ADC输出|PWM输入|脉冲计数/i.test(raw))
    issues.add('请区分逻辑接口和采集驱动。板上支持 3.3 V GPIO、ADC 输入和 PWM 输出，未提供现场输入或输出驱动。')
  if(/双电源|双供电|多路供电|多电源|反接保护|防反接|电源切换|低功耗|休眠电流|睡眠电流|(?:\d|\.)+(?:Μ|U|N|毫|微)?A(?:电流)?(?![A-Z])/i.test(s.replace(/\d+(?:路|通道)?ADC/g,'')))
    issues.add('当前只支持单路稳压输入，不能保证特殊保护、功耗或负载指标。')
  s=s.replace(/(?:不要|不带|不用|不接|无需|不需要|不加)(?:板载|外接)?(?:USB(?:-?C)?|TYPE-?C|蓝牙|WIFI|电池|蜂鸣器|传感器|CAN|RS-?485)(?:供电|接口|口|通讯|通信)?/g,'')
  s=readInstruments(s,prior,put,issues,negative)
  const unknown=s.match(/(?:TYPE-?C|USB|RS[-‐]?(?:232|485)|CAN(?:FD)?|以太网|网口|LAN[0-9]|WIFI|WI-FI|蓝牙|ZIGBEE|无线|加速度|485|232接口|风扇|音频|喇叭|红外|摄像|麦克风|天线|按键矩阵|旋钮|编码器|电压采集|电流采集|蜂鸣器|数码管|陀螺|压力|气压|测温|摇杆|电机|舵机驱动|大功率|马达|电池|升压|充电|防反|隔离|继电器|蜂鸣|运放|温湿度|温度|湿度|测距|电压检测|电流检测|光照|屏幕|显示屏|OLED|LCD|SHT\d+|BMP\d+|MPU\d+|传感器(?!接口|排针)|实时(?:钟|时钟)|RTC|LSE|32\.?768|EEPROM|TF卡|SD卡|外[部置扩接](?:的)?(?:FLASH|存储|RAM)|DAC|JTAG|ST[-]?LINK板载|板载ST[-]?LINK|下载器芯片|开关电源|降压模块|锂电|晶振模块|电平转换|ESP32|无铅焊接|开关稳压|数模转换|液晶|彩屏|放大器|光耦|驱动芯片|驱动模块|自恢复|保险丝|静电保护|过压保护|防静电|反向保护|过流保护)/i)
  if(unknown)issues.add('STM32 方案目前未集成“'+unknown[0]+'”，不能按普通排针代替。')
  if(/(?:不要|不用|取消|去掉|移除|不带|删除|无需)(?:板载|外部|独立)?(?:复位|SWD|下载|启动|BOOT|去耦|安装孔|螺丝孔|上拉)/.test(s))
    issues.add('需保留复位、SWD、启动电路、去耦、安装孔，以及 I2C 总线的上拉。')
  if(/(?:不|无|非|免|没)(?:使用|需要|用|要|带|接|需|有)?(?:外部|外置|外接)?(?:晶振|晶体|HSE)/.test(s)){
    put('oscillator','hsi')
    s=s.replace(/(?:不|无|非|免|没)(?:使用|需要|用|要|带|接|需|有)?(?:外部|外置|外接)?(?:晶振|晶体|HSE)/g,'')
  }
  if(/(?:不要|不带|无需|不用|不需要|不加)(?:任何|板载)?灯(?:光|泡)?(?!带)/.test(s)){put('statusLed',false);put('powerLed',false)}
  if(/(?:双SPI|双I2C|多路串口)/.test(s))issues.add('请指定独立接口数量，I2C 和 SPI 分别限一组，串口最多两路。')
  if(/(?:仅|只)(?:要|带|保留|做|留|有)?(?:最小|基础|核心|SWD|复位|BOOT|下载口|电源和SWD)|精简版?|极简版?/.test(s))intent.bare=true
  if(/低成本|便宜|省钱|最省|低价|经济版|性价比|成本优先|预算优先|(?:价格|成本|单价)越低越好|最低成本/.test(s))intent.economy=true
  if(/紧凑|迷你|小尺寸|尽量小|小型/.test(s))intent.compact=true
  if(/(?:不要|不用|排除|拒绝|不能用)(?:主控|芯片)?(?:STM32|F103|F030)/.test(s))issues.add('请直接指定要采用的主控或最低资源。')
  s=s.replace(/(?:STM32)?F(?:103|030)C[8B](?:T6)?(?![A-Z]\d)/g,code=>{
    const d=devices.find(d=>d.model===('STM32'+code.replace(/^STM32/,'').replace(/T6$/,'')+'T6'))
    if(!d)issues.add('未建模该器件 '+code)
    else put('mcu',d.model)
    return ' '
  }).replace(/(?:STM32)?F(103|030)(?![A-Z\d])/g,(_,series)=>{put('family','F'+series);return ' '})
    .replace(/STM32F([01])(?![0-9A-Z])/g,(_,series)=>{put('family',series==='1'?'F103':'F030');return ' '})
    .replace(/CORTEX[-‐]?M([03])(?!\d)/g,(_,core)=>{put('family',core==='3'?'F103':'F030');return ' '})
  if(/STM32[A-Z]\d|F(?:103|030)[A-Z0-9]|[FGHLU]\d{3}[A-Z]\d|(?:QFN|LQFP(?!-?48)|TSSOP|BGA)/.test(s))
    issues.add('只可选 STM32F030C8T6、STM32F103C8T6、STM32F103CBT6 的 LQFP48 封装。')
  s=s.replace(/(?:LQFP-?48|STM32|AP2112K?(?:-3\.3(?:TRG1)?)?)/g,' ')
  if(/(?:FLASH|ROM|内存|闪存|SRAM|RAM).{0,4}\d+\s*M(?:B|字节)?(?!HZ)|\d+M(?:B)?(?:FLASH|闪存|SRAM|RAM|内存)/.test(s))issues.add('片上 Flash 最大 128 KB，SRAM 最大 20 KB。')
  const mem=(key,v)=>put(/RAM|内存/.test(key)?'ramKB':'flashKB',Number(v))
  s=s.replace(/(\d+(?:\.\d+)?)K(?:IB|B|字节)?(?:的)?(FLASH|闪存|ROM|SRAM|RAM|内存)/g,(_,v,key)=>mem(key,v))
    .replace(/(FLASH|闪存|ROM|SRAM|RAM|内存)(?:容量|至少|最少|为|不低于|大于等于|≥|=|:|改成|改为|需要|要|达到)*(\d+(?:\.\d+)?)K(?:IB|B|字节)?/g,(_,key,v)=>mem(key,v))
  if(/FLASH|SRAM|闪存|内存|\d+K(?:I?B)(?![A-Z])/.test(s))issues.add('请明确片上容量，例如 128 KB Flash、16 KB SRAM。')
  s=s.replace(/(?:内部|内置|片内)(?:RC|高速)?(?:晶振|时钟|振荡器)(?:频率|为|用)?8(?:MHZ|M|兆赫)(?![A-Z])|(?<![\d.])8(?:MHZ|M|兆赫)(?:的)?(?:内部|内置|片内)(?:RC|高速)?(?:晶振|时钟|振荡器)/g,'HSI')
    .replace(/(?:外部|外接|外置|无源)?(?:高速)?(?:晶振|晶体|HSE)(?:频率|为|用|选择)?(\d+(?:\.\d+)?)(?:MHZ|M|兆赫)/g,(_,v)=>{if(+v!==8)issues.add('外部晶振仅支持 8 MHz。');return 'HSE'})
    .replace(/(\d+(?:\.\d+)?)(?:MHZ|M|兆赫)(?:的)?(?:外部|外接|外置|无源)?(?:高速)?(?:晶振|晶体|HSE)/g,(_,v)=>{if(+v!==8)issues.add('外部晶振仅支持 8 MHz。');return 'HSE'})
    .replace(/(?:内部|内置|片内)(?:RC|高速)?(?:晶振|时钟|振荡器)|HSI/g,()=>{put('oscillator','hsi');return ''})
    .replace(/HSE|外部时钟|晶振|石英晶体/g,()=>{put('oscillator','hse');return ''})
    .replace(/(\d+(?:\.\d+)?)(?:MHZ|兆赫|M(?![A-Z]))/g,(_,n)=>put('clockMHz',Number(n)))
  if(/KHZ|GHZ|有源时钟|有源晶振/.test(raw.toUpperCase()))issues.add('请用 MHz 指定主频，外部时钟仅支持板载 8 MHz 无源晶体。')
  s=s.replace(/5V进(?:来)?3\.3V出/g,'5V')
    .replace(/(?:5V(?:输入|供电)?(?:经|用|通过)?(?:LDO|稳压器)?(?:降压|稳压|转|到|降至|变|->|→|输出|降为)+3\.3V)/g,'5V')
    .replace(/3\.3V(?:逻辑|电平|上拉|信号|输出|IO(?!口|排针)|TTL)|(?:电平|上拉至|输出|逻辑)3\.3V/g,'')
    .replace(/(-?\d+(?:\.\d+)?)V/g,(_,v)=>put('inputV',Number(v)))
  if(/5V(?:逻辑|电平|上拉|容忍|串口)|(?:上拉至|上拉到|串口电平)5V|(?:ADC|模拟输入).{0,5}5V|0[-~～至]5V/i.test(raw))issues.add('5 V 仅用于电源输入，信号接口均为 3.3 V，ADC 没有分压或过压保护。')

  // Keep peripheral numbers separate from counts. For example USART2 is one port.
  const feature=(re,key,def,allowNumber=false)=>{
    s=s.replace(re,(token,lead,count,index,whole)=>{
      const before=whole.slice(0,index)
      const off=negative.test(before)
      const n=lead??count
      if(isRevision&&allowNumber&&n&&prior?.[key]&&/(?:追加|再加|另外增加|再增加|多加|增加|新增|减少|减去|去掉|删掉|移除)$/.test(before)){
        const sign=off||/(?:减少|减去|删掉)$/.test(before)?-1:1
        put(key,prior[key]+sign*Number(n))
        return ' '
      }
      if(!allowNumber&&n!==undefined&&+n!==1)issues.add('暂不支持“'+token+'”这样的通道数量。')
      put(key,off?(allowNumber?0:false):allowNumber?Number(n??def):def)
      return ' '
    })
  }
  if(/(?:PA|PB|PC|PD|PF)\d+/.test(s.replace(/PC13(?:的)?(?:指示灯|LED)|PB5(?:的)?(?:按键|按钮)/g,'')))
    issues.add('当前按外设自动分配端口，不能保证指定的引脚号。可直接写接口功能和数量。')
  if(/绿灯|蓝灯|黄灯|RGB|绿色|蓝色|黄色|调光|双色|灯带|呼吸灯|高电平点亮/.test(s))issues.add('暂仅支持红色指示灯和低电平点亮的 PC13 用户灯。')
  s=s.replace(/(I2C|SPI|USART|UART|串口|PWM|ADC|GPIO)(?:接口)?(?:有|要)?(\d+)(路|组|个|根|通道)(?!ADC|PWM|GPIO|通用IO|IO口|模拟输入|USART|UART|串口|I2C|SPI|LED|按键)/g,'$2路$1')
  if(/(?:ADC|PWM|GPIO)\d+(?![\d.路组个根通])/.test(s))
    issues.add('请区分引脚编号和路数，例如“4 路 ADC、2 路 PWM、6 个 GPIO”。')
  if(/(?:SPI[12]|I2C1|(?:USART|UART|串口)[12])(?:接口|口)?(?:要|留|有|支持)?[2-9]\d*(?:路|个|组)/.test(s))
    issues.add('一个指定端口不能作为多组独立接口。请分别指定接口或仅写数量。')
  if(/(?:USART|UART|串口)[3-9]|SPI[3-9]|I2C[2-9]|SPI1(?:和|与|、|\+)SPI2/.test(s))
    issues.add('仅支持 USART1、USART2、I2C1 和一组 SPI1 或 SPI2。')
  for(const m of s.matchAll(/(?:(\d+)(?:路|个|组))?(?:TTL)?(?:USART|UART|串口)([12])?/g)){
    const [,n,num]=m,lead=s.slice(0,m.index),off=negative.test(lead)
    if(isRevision&&!num&&/(?:再加|追加|多加|增加|新增)$/.test(lead)&&prior){
      const available=['uart1','uart2'].filter(k=>!prior[k])
      if(available.length<+(n??1))issues.add('可用串口不足，最多两个独立串口。')
      for(const k of available.slice(0,+(n??1)))put(k,true)
      continue
    }
    if(n&&(+n<1||+n>2||+n>1&&num))issues.add('最多可引出两路独立串口。')
    if(num)put('uart'+num,!off)
    else {
      put('uart1',!off)
      if(off||n)put('uart2',!off&&+n===2)
    }
  }
  for(const m of s.matchAll(/(?:(\d+)(?:路|组|个))?SPI([12])?/g)){
    if(m[1]&&+m[1]!==1)issues.add('当前可引出一组 SPI。')
    put('spi',negative.test(s.slice(0,m.index))?0:Number(m[2]??2))
  }
  feature(/(?:(\d+)(?:个|组|路))?I2C1?(?:(\d+)组)?/g,'i2c',true)
  feature(/(?:(\d+)(?:个|组|路|通道))?(?:ADC|模拟(?:量)?(?:输入|采集)|模数转换)(?:(\d+)路)?/g,'adc',1,true)
  feature(/(?:(\d+)(?:个|组|路|通道))?PWM(?:(\d+)路)?/g,'pwm',1,true)
  feature(/(?:(\d+)(?:个|组|路|根|通道))?(?:GPIO|通用IO|IO口|IO排针|(?<![A-Z])IO(?![A-Z]))(?:(\d+)个)?/g,'gpio',8,true)
  feature(/(?:(\d+)(?:个|路|颗|只))?电源(?:红色?|状态)?(?:指示)?(?:LED|灯)(?:(\d+)颗)?/g,'powerLed',true)
  feature(/(?:(\d+)(?:个|路|颗|只))?(?:用户|状态|PC13的?|板载|红色?|运行)*(?:指示灯|LED灯?|红灯|发光二极管)(?:(\d+)颗)?/g,'statusLed',true)
  s=s.replace(/(?:硬件|手动|独立)?复位(?:按钮|按键|开关)?/g,'')
  feature(/(?:(\d+)(?:个|路|颗|只))?(?:用户|自定义|功能|独立|PB5的?|板载)*(?:按键|按钮|用户键|KEY)(?:(\d+)个)?/g,'userKey',true)
  if(/(?:I2C|上拉).{0,10}(?:\d+(?:\.\d+)?[K千]|[0-9]{3,}欧)/.test(s)&&!/(?:4\.7K|4K7|4700欧|4\.7千)/.test(s))
    issues.add('I2C 上拉电阻暂为 4.7 kΩ。')
  if(/(?:挪|移动|改动|改|取消|去掉|删除)(?:一下)?(?:安装孔|螺丝孔|主控位置)|(?:主控|排针|串口|接口)(?:位置)?(?:朝|靠|放在|移到)/.test(s))issues.add('目前按接口功能自动安排位置，安装孔跟随固定板框。')
  const rest=s.replace(/(?:USART|UART|SPI|I2C|SWD|BOOT[01]?|TTL|NRST|RST|MCU|CPU|PCB|EDA|SWCLK|SWDIO|ST[-]?LINK|JLINK|DEBUG|VDD|VCC|GND|LDO|JUMP|ARM|MINI|LQFP|SMD|SMT|RC|PLL|[UJRCDY]\d+|SW\d+|USB|ADC|LED|CM|MM|KB|GPIO|PWM|[A-D]\d+|4K7)/g,'')
  const token=rest.match(/[A-Z][A-Z0-9_-]{2,}/)
  if(token)issues.add('暂不认识 STM32 参数或器件“'+token[0]+'”，请检查型号。')
  if(issues.size)intent.unsupported=[...issues]
  return intent
}

export function verifyStm32Reply(reply,known,fail){
  const {unsupported,...claimed}=reply
  if(unsupported!==undefined&&(!Array.isArray(unsupported)||unsupported.some(v=>typeof v!=='string'||!v.trim()||v.length>160)))return fail()
  if(known.unsupported?.length)return known
  if(unsupported?.length)return {unsupported}
  // The host may extract constraints, never invent pin mappings or change hardware behind the user.
  if(!same(claimed,known))return fail()
  return known
}
