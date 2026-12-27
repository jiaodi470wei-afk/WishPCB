// 从用途、动作、物理量和单位提取约束。不把未明确提出的芯片、容量或阈值写入用户意图。
import {isDeepStrictEqual as same} from 'node:util'
import {wireRequest,readWire} from './rs485-intent.mjs'
import {fullScales,isCurrent} from './input-channels.mjs'

const observes=/温湿度|温度|室温|气温|湿度|测温|温控|采温|冷热|电压|模拟(?:量|输入|信号)|直流采集|照度|光照|dht20|ds18b20|bh1750|adc/i
const storage=/记录(?:仪|器|板|采样|温度|湿度|电压|数据|一次|一条|每|历史|曲线|环境)|(?:采集|测量|测温|监测|保存|存储|留存|记录|导出).{0,10}(?:记录|历史|曲线|数据)|历史数据|断电(?:保存|保留|不丢)|(?:保留|留存|保存|存储|连续记录|能存|存满|存下|记录)(?:至少|最近|约|时长|时间|改为|改成|到|为|达|近|过去|的)*[\d一二三四五六七八九十两半.]+(?:天|日|小时|分钟|h|min)|EEPROM|24LC\d+|数据日志|csv/i
const airflow=/风扇|温控散热|散热风机|自动散热/
const activeCurrent=/(?:\d+(?:\.\d+)?(?:ma|毫安)?[-~—–至到]\d+(?:\.\d+)?(?:ma|毫安)|电流(?:表|计|采集|测量|输入|信号|环|变送器)|测电流|毫安表)/i
const analog=/电压|模拟(?:量|信号|输入|采集)|直流(?:采集|输入|检测)|adc(?![a-z])|[0０](?:[-~—–至到])[\d.]+(?:v|伏)/i

// 未实现的功能按类别维护。合成同一个表达式，使错误信息按原文顺序指出第一个不支持的要求。
const outOfScope=new RegExp([
  /市电|高压|家用插座|泵|电池|充电|锂电|太阳能|继电器|电机|蜂鸣|按键|按钮|(?<!o)led|灯/,
  /蓝牙|红外|摄像|音频|麦克风|雷达|GPS|气压|海拔|姿态|土壤|空气质量|气体|甲醛|甲烷|浓度|烟雾|颗粒物|PM2|二氧化碳|co2/,
  /lora|zigbee|ble\b|nfc|sim卡|can总线|rs[-_]?485|以太网|485总线/,
  /sd卡|sd存储|tf卡|液晶|彩屏|墨水屏|lcd|tft|触摸|oled板载|板载(?:oled|显示|时钟|屏|光照)/,
  /加热|水冷|保护器|消防|医疗|报警|告警|报警器|安全联锁/,
  /pwm|[三四34]线|转速|调速|手动|反转|调光/,
  /可调电压|恒流|防反|防水|防尘|防爆|过压|欠压|电源管理|降压|升压|稳压芯片|滤波频率|量程可调/,
  /(?<!串口)协议|mqtt|上云|云端|云平台|小程序|手机app|远程控制|推送|上传|网页控制|同步到|服务器|数据加密/,
  /图像|画曲线|绘制|按时间查询|小时平均|均值|定时开关|休眠/,
  /精度|误差|有效位|ENOB|分辨率|[0-9]+位(?:adc|采集|精度)|温度范围|湿度范围/,
  /防护|防雷|隔离|差分|负压|双电源|(?:无|没有|无需|不要|不用|不需要|不带)(?:板载)?(?:主控|单片机|MCU)|纯硬件|寄生供电/,
  /板厚|多层板|四层|单层|异形|单面板|圆形板|小于\d+mm/,
  /美元|总预算|批量预算|总共|总价|整批|合计/,
  /同步采样|同时采样|同步测量|波形/,
  /rp2040(?:plus|\+)|stm32|arduino|esp8266|esp32(?!-?c3)|超级迷你|supermini|树莓派|pico/,
  /dht(?:11|22)|aht\d|sht\d|bme\d|bmp\d|ads1\d+|i2s|spi(?:屏|接口|总线)|热电偶|热敏电阻|串口屏|esp32-?c3(?:mini|裸片)/,
].map(p=>p.source).join('|'),'i')

export function instrumentRequest(text,prior){
  if(prior?.instrument||wireRequest(text))return true
  if(/(?:NTC|LM393|热敏电阻)/i.test(text))return false
  // 既有高温亮灯和闪灯功能有自己的采样约束，不把它们误判成温控风扇。
  if(/灯|(?<!o)led/i.test(text)&&!activeCurrent.test(text)&&!airflow.test(text)&&!analog.test(text)&&!storage.test(text)&&
    !/DHT20|记录|板载温湿度/i.test(text))return false
  return activeCurrent.test(text)||/MCP32\d{2}|模数转换|板载(?:的)?(?:温湿度|湿度|温度和湿度)|DHT20|24LC\d+|EEPROM|数据记录仪|记录器|记录仪|XIAOESP32-?C3/i.test(text)||
    airflow.test(text)||analog.test(text)&&/采集|直流|采样|检测|测量|测电压|模拟|量程|adc|路|通道|电压表|伏表|[v伏]表|输出|信号源|输入/i.test(text)||
    (observes.test(text)&&(storage.test(text)||/记录|留存|保留至少|保存至|采集日志|(?:秒|小时|分钟)(?:钟)?(?:采集|采样|记|读|测|存|保存|记录)?(?:一次|一条|1次|1条)|无线照度采集|每(?:隔)?[\d一二两三四五六七八九十.]+(?:秒|分钟|小时).{0,5}(?:采样|采集)|采样周期|采样间隔|(?:无线|数字)?照度计/.test(text)))
}

const pieces={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10,半:.5}
function chinese(n){
  if(Object.hasOwn(pieces,n))return pieces[n]
  const [a,b]=n.split('十')
  return (a?pieces[a]:1)*10+(b?pieces[b]:0)
}
function quantities(text){
  return text.replace(/[一二两三四五六七八九十半]{1,3}(?=(?:个)?(?:分钟|小时|秒|天|日|周|星期|月|年|路|通道|伏|毫安|摄氏度|度|次|条))/g,n=>String(chinese(n)))
    .replace(/(\d)个(?=小时|分钟|通道|月|星期)/g,'$1').replace(/(?:双通道|双路)/g,'2路').replace(/(?:单通道|单路)/g,'1路')
}
// 按最长自然月和闰年预留容量，避免依赖生成板图时的日期。
const durationUnit=u=>/年/.test(u)?366*86400:/月/.test(u)?31*86400:/周|星期/.test(u)?7*86400:/天|日|^d$/i.test(u)?86400:/小时|^h$/i.test(u)?3600:/分|min/i.test(u)?60:1

function durations(text,add,issues,prior){
  const clean=text.replace(/每(?:隔)?(?=分钟|小时|秒)/g,'每1').replace(/每隔/g,'每')
  const mask=clean.replace(/(\d+(?:\.\d+)?)(秒钟?|分钟|小时|天|日|星期|周|月|年|min|h(?!z)|s(?![a-z])|d(?![a-z]))/gi,(match,n,unit,index)=>{
    const head=clean.slice(0,index).split(/[,。;、!?]/).at(-1)
    const tail=clean.slice(index+match.length).split(/[,。;、!?]/)[0]
    const dt=Number(n)*durationUnit(unit)
    const sample=/(?:每|间隔|周期|频次|频率)(?:改为|改到|调整到|改成|调整为|设为|缩短至|延长至|为|:)?$/.test(head)||
      /^(?:(?:记|写|读|测|存|传|采样|采集|记录|保存|读取|测量|存储|更新|输出|刷新|发送|写入)?(?:1次|1条))/.test(tail)
    const keep=/保存|存储|保留|留存|时长|时间|最近|连续|记录|存下|能存|存满|存够|可存|至少留|留$|存$|缓存/.test(head)||
      /记录|数据|历史|容量/.test(tail)||prior?.logging&&dt>=3600
    if(sample)add('intervalS',dt)
    else if(keep){add('historyHours',dt/3600);add('logging',true)}
    else issues.add('请说明 '+match+' 是采样间隔还是保存时长。')
    // 留下分隔符，避免“每5分钟1次”在移除时间后看似只指定了次数。
    return ' '
  })
  if(/(?:每|间隔|周期)(?:\d+)?(?:秒钟?|分钟|小时|天|次)|\d+(?:次|条)\/(?:分钟|小时|秒|天|s)|\d+(?:毫秒|ms|[km]?hz|赫兹)|每.{0,12}(?:[2-9]|\d{2,})次|(?<!\d)\d{2,}条|(?:一|1|两|2|几)周/i.test(mask))
    issues.add('请给出单条记录的时间间隔和要保留的时长，不支持指定频率或总条数。')
  return mask.replaceAll(' ','')
}

// 将成组输入分解成有编号的通道。先确认总路数，再展开，避免“前两路、后两路”被当成同一对。
function expandChannelGroups(text,oldSize,mismatch){
  const unit=String.raw`(?:[04]-20ma|(?:-?\d+(?:\.\d+)?(?:v|伏)?[-~—–至到])?-?\d+(?:\.\d+)?(?:v|伏)(?![a-z]))`
  const item=String.raw`(前|后|另(?:外)?)?(\d+)(?:路|通道)(?:直流)?(?:电压|电流|模拟)?(?:输入|信号|量程)?(?:为|是|接|测量|测|改为|改成|改到|设为|都是|均为|:)?(${unit})(?:的)?(?:直流)?(?:电流|电压|模拟)?(?:信号|输入|采集|变送器(?:采集)?)?`
  const sequence=new RegExp(String.raw`${item}(?:(?:[,、和与及加+]|还有|再加)?${item}){1,3}`,'gi')
  const join=(start,n,v)=>Array.from({length:n},(_,i)=>'第'+(start+i)+'路'+v).join(',')
  // “0–10 V 与 4–20 mA 各两路”和“0–10 V 两路，4–20 mA 一路”都按出现顺序编号。
  const tail=String.raw`(?:的)?(?:直流)?(?:电压|电流|模拟)?(?:输入|采集|信号)?`
  const group=String.raw`((?:${unit}${tail}(?:[,、和与及+]|还有)){1,3}${unit}${tail})`
  const list=new RegExp(String.raw`${group}[,、]?(?:分别各?|各)(\d+)(?:路|通道)`,'gi')
  const prefix=new RegExp(String.raw`各(\d+)(?:路|通道)(?:的)?${group}`,'gi')
  const suffix=new RegExp(String.raw`(${unit})${tail}(\d+)(?:路|通道)(?!${unit})`,'gi')
  const repeat=(items,n)=>items.match(new RegExp(unit,'gi')).map(v=>n+'路'+v).join(',')
  const counted=text.replace(new RegExp(String.raw`(?:电压|电流)(?:输入|量程|信号)?(?:为|是|:)?(?=${unit})`,'gi'),'')
    .replace(prefix,(_,n,items)=>repeat(items,n)).replace(list,(_,items,n)=>repeat(items,n))
    .replace(suffix,(_,v,n)=>n+'路'+v)
  if(/各(?:[2-9]|\d{2,})(?:路|通道)/.test(counted))mismatch()
  const expanded=counted.replace(sequence,(group,...args)=>{
    const head=counted.slice(0,args.at(-2))
    if(/(?:第|再加|新增|增加|追加|加上|扩为|补充)$/.test(head))return group
    const parts=[...group.matchAll(new RegExp(item,'gi'))].map(([,direction,n,v])=>({direction,n:Number(n),v}))
    const total=parts.reduce((t,p)=>t+p.n,0)
    if(total>4||parts.some(({n,direction},i)=>n<1||direction==='前'&&i!==0||direction==='后'&&i!==parts.length-1)){
      mismatch();return ''
    }
    let next=1
    return parts.map(({direction,n,v})=>{
      const start=direction==='后'&&oldSize>total?oldSize-n+1:next
      next+=n
      return join(start,n,v)
    }).join(',')
  })
  return expanded.replace(new RegExp(item,'gi'),(m,dir,n,v)=>{
    if(!['前','后'].includes(dir))return m
    n=Number(n)
    if(n<1||n>4||dir==='后'&&oldSize<n){mismatch();return ''}
    return join(dir==='前'?1:oldSize-n+1,n,v)
  })
}

function voltages(text,add,issues,prior,fan){
  const old=prior?.inputs?fullScales(prior):[]
  const source=text.replace(/(?:风扇|额定|工作|供电|驱动|电源)电压/g,'')
  const adc=analog.test(source)||activeCurrent.test(source)||!!(old.length&&/(?:量程|通道|第\d路|CH\d|IN\d|J1\d)/i.test(source))
  if(/[±负双极]|交流|差分|毫伏|\d+mv/i.test(source)&&adc)
    issues.add('只支持共地非负直流信号。电压源需低阻，电流源需有源限流。')
  if(!adc&& !/(?:\d|\.)[v伏]/i.test(text))return text

  // 先把带序号的通道与「共 N 路」分开。不可把「只改第二路」误解为「两路都改」。
  const mismatch=()=>issues.add('通道编号、路数或量程无法逐一对应，请按「第一路 0–5 V，第二路 0–3.3 V」说明。')
  const normalized=text.replace(/每1路/g,'各路').replace(/通道([一二三四两])/g,(_,n)=>'通道'+chinese(n))
    .replace(/(?:^|从|原来|把)0(?:v|伏)?[-~—–至到][\d.]+(?:v|伏)(?=改|换|调)/gi,'')
    // 量程列表可在最后一项统一写 V。只接受带范围标识或明确「分别」的列表。
    .replace(/(?:0(?:v|伏)?[-~—–至到]\d+(?:\.\d+)?[,、和与及]){1,3}0(?:v|伏)?[-~—–至到]\d+(?:\.\d+)?(?:v|伏)/gi,
      list=>list.replace(/(\d)(?=[,、和与及])/g,'$1V'))
    .replace(/((?:分别|依次|直流输入|模拟输入|量程|电压|采集|通道|路)(?:为|是|测|测量|采集|接)?[:：]?)((?:\d+(?:\.\d+)?[,、和与及]){1,3}\d+(?:\.\d+)?(?:v|伏))/gi,
      (_,head,list)=>head+list.replace(/(\d)(?=[,、和与及])/g,'$1V'))
  const local=expandChannelGroups(normalized,old.length,mismatch)
  const counts=[],values=[],named=new Map(),kept=new Set(),pending=[]
  let numbered=false,partial=false
  function assign(v){
    if(!pending.length)values.push(v)
    else{
      const n=pending.shift()
      if(n<1||n>4||named.has(n))mismatch()
      else named.set(n,v)
    }
  }
  const token=/(?:第(\d+)(?:路|通道)|(?:通道|CH|ADC|VIN|IN|J1)([0-9])(?=[04](?:v|伏)?[-~—–至到]|[^\d]|$))|(\d+)(?:路|通道)|(-?\d+(?:\.\d+)?)(?:v|伏)?[-~—–至到](-?\d+(?:\.\d+)?)(?:v|伏)(?![a-z])|(-?\d+(?:\.\d+)?)(?:v|伏)(?![\da-z])|([04])-20ma(?![a-z])/gi
  const rest=local.replace(token,(m,ord,ch,total,low,high,volt,ma,i)=>{
    const head=local.slice(0,i).split(/[,。;、]/).at(-1)
    const tail=local.slice(i+m.length).split(/[,。;、]/)[0]
    if(ord||ch){
      if(!adc)return m
      const n=Number(ord||ch)
      if(/(?:保留|保持|锁定|别动|不动)$/.test(head)||/^(?:的)?(?:量程)?(?:保持(?:不变)?|不改|不动|不变|照旧|沿用)/.test(tail)){
        if(n<1||n>old.length)mismatch()
        else kept.add(n)
        return ''
      }
      if(pending.length&&!/分别|依次/.test(tail))mismatch()
      pending.push(n)
      numbered=true
    }else if(total){
      if(!adc)return m
      if(/(?:前|后)$/.test(head))mismatch()
      const extra=/(?:再加|再增|增加|追加|新增|再来|加上?|补充|扩展)$/.test(head)
      if(extra&&old.length)partial=true
      counts.push(Number(total)+(extra?old.length:0))
    }else if(ma!==undefined){
      assign(ma+'-20mA')
    }else if(low!==undefined){
      if(/^(?:的)?(?:电压|模拟)?(?:输出|可调电源)/.test(tail)||/(?:产生|输出)(?:电压|信号)?$/.test(head))issues.add('只支持电压采集，不能产生输出电压。')
      if(Number(low)!==0||!adc)issues.add('量程必须从 0 V 起。')
      else assign(Number(high))
    }else{
      const supply=/风扇|稳压|供电|电源|外供|usb|两线/i.test(head+tail)
      if(Number(volt)===3.3&&/^(?:OLED|SSD1306|I2C|时钟|DS3231|BH1750|逻辑)/i.test(tail))return ''
      if(adc&&(!supply||/量程|满量程|测量|上限|采集$|测$/.test(head)||/^(?:信号|直流输入|量程|电压采集|模拟)/.test(tail)))assign(Number(volt))
      else if(Number(volt)!==5||!fan&&!/usb|type-c/i.test(head+tail))
        issues.add('主控用 USB-C 供电，风扇另接稳压 5 V，信号电压请明确写出量程。')
    }
    return ''
  })
  if(!adc)return rest
  if(pending.length)mismatch()
  // 「保留」约束这一次改版。跨版本持久锁定由 lockInputs 处理。
  if(!numbered&&kept.size&&values.length===1&&/(?:其余|其他|剩下)/.test(local)){
    if(partial||counts.some(n=>n!==old.length)||kept.size===old.length)mismatch()
    else{
      add('inputs',old.length)
      add('rangesV',old.map((v,i)=>kept.has(i+1)?v:values[0]))
    }
    return rest
  }
  for(const n of kept){
    const after=numbered?named.get(n):partial?undefined:values.length===1?values[0]:values[n-1]
    if(after!==undefined&&old[n-1]!==after)issues.add('第 '+n+' 路要求保留，不能同时修改量程。')
  }
  if(numbered){
    if(values.length||new Set(counts).size>1||!named.size)mismatch()
    const size=counts[0]??Math.max(old.length,...named.keys())
    if(!Number.isInteger(size)||size<1||size>4||size<old.length||[...named.keys()].some(n=>n>size)){mismatch();return rest}
    if(size>old.length&&old.length&&!/(?:再加|新增|增加|加上|追加|扩展|扩到|扩为|补充|加第)/.test(text)){mismatch();return rest}
    if(size===old.length&&named.size===1){
      const [channel,value]=named.entries().next().value
      add('channel',channel);add('rangeV',value)
      if(counts.length)add('inputs',size)
    }else{
      const ranges=Array.from({length:size},(_,i)=>named.get(i+1)??old[i])
      if(ranges.some(v=>v===undefined))mismatch()
      else{add('inputs',size);add('rangesV',ranges)}
    }
  }else if(values.length>1){
    const each=/各1路|另1路|各1通道|另1通道/.test(local)
    const size=values.length+(partial?old.length:0)
    if(counts.some(c=>c!==size&&!(each&&c===1))||!partial&&old.length&&old.length!==size||
      !counts.length&&!each&&!/分别|依次|各为|各是|按顺序/.test(local))mismatch()
    else{add('inputs',size);add('rangesV',partial?[...old,...values]:values)}
  }else{
    if(counts.length)for(const n of counts)add('inputs',n)
    else if(!old.length)add('inputs',1)
    if(values.length){
      if(old.length&&!partial&&(prior.rangesV||prior.signals&&new Set(prior.signals).size>1)&&!counts.length&&!/全部|所有|统一|各路|都改/.test(local))
        issues.add('父版各路量程不同，请说明要改哪一路，或明确「所有通道统一改为」。')
      add('rangeV',values[0])
    }
  }
  return rest
}

function thresholds(text,add,issues,fan){
  let seen=false
  const rest=text.replace(/(-?\d+(?:\.\d+)?)(?:°c|°|摄氏度|度)/gi,(match,v,index)=>{
    const before=text.slice(0,index).split(/[,。;、!/或]/).at(-1)
    const after=text.slice(index+match.length).split(/[,。;、!/或]/)[0].split(/(?:降到|升到|达到|降至|升至|低于|高于|超过|当|再|\d)/)[0]
    const tail=after.replace(/(?:时|则|就|自动|后|风扇|开始|小风扇)/g,'')
    const rise=/达到$|升到$|升至$|高于$|大于$|超过?$|[≥>]$|不低于$|>=?$/.test(before)
    const fall=/回落到$|降到$|降至$|低于$|小于$|[≤<]$|不高于$|<=?$/.test(before)
    const on=/^(?:以上)?(?:开启|开|启动|起转|打开|运转|转动|转起来|运行|工作|散热)/.test(tail)||
      /(?:开启|开机|启动|开)(?:阈值|温度|门限|点)?(?:改成|改为|设为|调到|调至|为|:)?$/.test(before)
    const off=/^(?:以下)?(?:关|停止|停|关闭|断开|熄)/.test(tail)||/(?:停机|关闭|关机|停止|关)(?:阈值|温度|门限|点)?(?:改成|改为|设为|调到|调至|为|:)?$/.test(before)
    const open=on||rise&&!off,close=off||fall&&!on
    if(!fan){issues.add('请明确采样量和周期。此仪表未提供独立温度阈值动作。');return ''}
    if(open===close||fall&&on&&!before.endsWith('不低于')||rise&&off&&!before.endsWith('不高于')){
      issues.add('请明确升温开启、降温关闭的两线风扇阈值，例如 35 ℃ 开、30 ℃ 关。')
    }else{
      add(open?'fanOnC':'fanOffC',Number(v))
      if(/(?:超过?|高于|大于|低于|小于|>|<)$/.test(before)&&!/(?:不低于|不高于)$/.test(before))
        add(open?'onStrict':'offStrict',true)
      seen=true
    }
    return ''
  })
  if(fan&&(!seen&&/阈值|度开|度停|温度开关|温度设为/.test(text)||/\d+(?:开|关|停)|温差|回差(?:为|设为)?\d/.test(rest)))
    issues.add('请用摄氏度分别指定开、关阈值。')
  return rest
}

const knownFields={
  rs485:'RS-485',station:'站号',stations:'多台站号',baud:'波特率',framing:'串口格式',rsPart:'收发器',termination:'端接方式',idleSafe:'总线空闲保护',
  instrument:'采集仪',cpu:'主控',sensor:'传感器',memory:'存储型号',intervalS:'采样周期',historyHours:'历史时长',fan:'风扇',
  fanOnC:'启动阈值',fanOffC:'关闭阈值',onStrict:'开启比较',offStrict:'停机比较',fanMa:'风扇电流',
  air:'温湿度',temperatureOnly:'温度',display:'显示',clock:'实时时钟',light:'照度',wifi:'Wi-Fi',logging:'记录',
  inputs:'采集路数',externalAdc:'外置 ADC',signals:'逐路电压和电流信号',lockInputs:'通道量程锁定',channel:'输入通道编号',rangesV:'逐路直流量程',rangeV:'直流量程',widthMm:'板宽',heightMm:'板高',budgetCny:'预算',quantity:'板数',compact:'紧凑布局',costFirst:'成本优先',
  lockRefs:'器件锁定',lockRoutes:'走线锁定',refine:'图纸优化',cornerRadiusMm:'板框圆角半径'
}
export function parseInstrument(raw,{intent,issues,readNumbers,readLocks,isRevision,prior}){
  const add=(key,val)=>{
    if(Object.hasOwn(intent,key)&&intent[key]!==val)issues.add(knownFields[key]+' 的要求冲突。')
    else intent[key]=val
    return ''
  }
  add('instrument',true)
  raw=readWire(raw,add,issues,prior)
  const refs=new Set(),locks=new Set()
  // 型号以数字结尾时，先隔开后面的路数，防止 ESP32-C3 四路被读成 34 路。
  const setMethod=external=>{add('externalAdc',external);return '模拟采集'}
  // 单说「12 位 ADC」按标称分辨率选用 U5。位数在型号前后都要核对，不能在移除型号后漏掉 16 位等约束。
  const request=raw.replace(/([一二两三四五六七八九十]{1,3})(?=位|比特)/g,n=>String(chinese(n)))
    .replace(/(\d+)(?:-?bits?|比特)/gi,'$1位')
    .replace(/((?:通道|CH|ADC|VIN|IN|J1)[1-4])(?=[04](?:ma|毫安|v|伏)?[-~—–至到])/gi,'$1:')
  for(const [,bits] of request.matchAll(/(\d+)位/g))if(bits!=='12')issues.add('仅支持标称 12 位的外置 MCP3204，不能保证指定的位数。')
  const method=request.replace(/(ESP32-?C3|XIAO-?C3|RP2040|MCP3204(?:-CI\/P)?|DHT20|DS18B20|BH1750|SSD1306|DS3231|24LC(?:64|256|512))(?=\d+(?:路|个?通道))/gi,'$1,')
    .replace(/(?:不要|不装|不加|不用|禁止|不使用|不需要)(?:(?:外置|独立|外接)(?:的)?(?:ADC|模数转换器)|MCP3204(?:-CI\/P)?(?![-/\da-z]))/gi,()=>setMethod(false))
    .replace(/(?:只用|使用|用)?(?:自带|内置|片内|内建)(?:的)?(?:ADC|模数转换器)/gi,()=>setMethod(false))
    .replace(/(?:12位)?(?:外置|独立|外接)(?:的)?(?:12位)?(?:ADC|模数转换器)|(?:ADC|模数转换器)(?:外置|独立|外接)|(?:SPI(?:接口|总线)的?)?MCP3204(?:-CI\/P)?(?![-/\da-z])|12位(?:的)?(?:ADC|模数转换器)|(?:ADC|模数转换器)12位/gi,()=>setMethod(true))
  if(/MCP\d+|(?:ADS|MAX|LTC)\d{3,}/i.test(method))issues.add('外置 ADC 仅支持 MCP3204-CI/P，无法替换成指定型号。')
  // 连写的中文序号或有分隔符的序号可共用一个量程。不能把“第12路”拆成两路。
  const named=method.replace(/第([一二三四]{2,4}|[1-4一二三四](?:[,、和与及]第?[1-4一二三四]){1,3})(?:路|通道)(?:都|均)?(?:为|是|接|改为|改成|:)?([04](?:mA|毫安|v|伏)?[-~—–至到](?:20(?:ma|毫安)|[\d.]+(?:v|伏)))/gi,
    (_,ord,v)=>ord.match(/[1-4一二三四]/g).map(n=>'第'+n+'路'+v).join(','))
  const lockText=quantities(named).replace(/(?<!解除|撤销|不要|不用|别|不)(?:锁定|锁住)(?:第(\d+)(?:路|通道)|(?:通道|CH|ADC|IN|J1)([1-9]))(?:的)?(?:输入)?(?:量程)?/gi,(_,a,b)=>{
    const n=Number(a||b)
    if(!isRevision||!prior?.inputs||n<1||n>prior.inputs)issues.add('只能锁定父版已有通道的量程。')
    else locks.add(n)
    return ''
  })
  if(locks.size)add('lockInputs',[...locks].sort((a,b)=>a-b))
  for(const phrase of lockText.split(/[,。;!?\n]/))readLocks(phrase,refs,issues,add,isRevision)
  if(refs.size)add('lockRefs',[...refs].sort())
  const costCue=/(?:优先(?:低价|低成本|省钱)|(?:低价|低成本|价格|成本|省钱|便宜)优先|尽量(?:省钱|便宜|降低成本)|最便宜|越便宜越好|成本最低|最低成本|物料费最低|最省钱)/
  const goal=lockText.replace(costCue,()=>{add('costFirst',true);return ''})
  const text=quantities(goal.replace(/(不低于|不少于|大于等于)/g,'≥').replace(/(不高于|小于等于)/g,'≤'))
  const fan=airflow.test(text)||prior?.fan
  const wireless=/wi-?fi|无线|联网|局域网|无线上网/i
  const forbid=/(?:不要|别用|不带|不需要|无需|不用|不含|没有|无|不想要)(?:再加|增加|安装|加装|配|加|装|用|带|外接)?(?:任何)?(wi-?fi|无线|联网|屏幕|显示屏?|oled(?:显示屏?)?|时钟|rtc|记录(?:数据)?|存储|风扇|光照|照度)/gi
  const active=text.replace(forbid,(_,feature)=>{
    const k=wireless.test(feature)?'wifi':/屏|显示|oled/i.test(feature)?'display':/时钟|rtc/i.test(feature)?'clock':
      /记录|存储/.test(feature)?'logging':/风扇/.test(feature)?'fan':'light'
    add(k,false);return ''
  })
  if(/(?:不要|不用|无需|不含|不加|不需要|不使用|移除|删除|去掉|取消|移走|更换|换掉|不带)(?!移动|改动|改变|动|更改|修改|挪|改|调整|碰|重新布|重新画|拆)/.test(active))
    issues.add('不能省略或删除未明确支持的器件，请说明需保留和新增的功能。')
  if(/(?:向[左右上下]|移[动至到]|平移|旋转|重排|挪动?|改动|换到|解锁|删掉|取消锁定)/.test(active.replace(/(?:不|别|勿|不要|不能|无需|不许|不用|不可)(?:再)?(?:移动|改动|调整|挪动?|改变)/g,'')))
    issues.add('已有器件位置、板框和安装孔均保留，不能移动。')
  if(/(?:不超过|最多|大于|小于|高于|低于|[≤<>])\d+(?:\.\d+)?(?:秒钟?|分钟|小时|天)/.test(active))
    issues.add('保存时间与周期请给出一个确定数值。')
  if(/温湿|湿度|湿温|温度.{0,3}湿|湿.{0,3}温度|冷凝监测|环境记录仪/.test(active))add('air',true)
  else if(/温度|测温|采温|冷藏|冰箱|温度计|室温|气温/.test(active)&&!fan)add('temperatureOnly',true)
  if(/dht20/i.test(active))add('sensor','DHT20')
  if(/ds18b20/i.test(active))add('sensor','DS18B20')
  if(/rp2040/i.test(active))add('cpu','rp2040')
  if(/esp32-?c3|xiao-?c3/i.test(active))add('cpu','c3')
  if(wireless.test(active))add('wifi',true)
  if(/oled|ssd1306|屏幕|显示屏|小屏|带屏|配屏|接屏|屏显|(?<!串口|电脑)显示(?!器)/i.test(active))add('display',true)
  if(/ds3231|实时时钟|rtc|日历|日期|年月日|年-月-日|实时时间|真实时间|时钟|断电走时|时间戳|当前时间|实际时间|显示时间/i.test(active))add('clock',true)
  if(/bh1750|日照|光照|照度|光强|亮度传感/i.test(active))add('light',true)
  if(airflow.test(active))add('fan',true)
  if(storage.test(active)||/记录|数据存储|本地存储|存到|(?:分钟|小时|秒)(?:存|记|保存|写)(?:1(?:次|条|下)|一下|数据)/i.test(active))add('logging',true)
  for(const [model] of active.matchAll(/24LC(?:64|256|512)(?!\d)/gi))add('memory',model.toUpperCase())
  if(/24(?:aa|lc|fc)(?!(?:64|256|512)(?!\d))\d/i.test(active))issues.add('存储器支持 24LC64、24LC256 或 24LC512。')
  if(/(?:\d+(?:\.\d+)?(?:英?寸)|\d{2,4}[x×*]\d{2,4}(?:像素|屏|oled))/i.test(active.replace(/128[x×*]64/gi,'')))
    issues.add('只提供外接 128×64 SSD1306 I²C 接口，不能保证指定的显示尺寸。')
  const blocked=active.match(outOfScope)
  if(blocked)issues.add('当前采集仪未实现“'+blocked[0]+'”，已停止生成。')
  if(/(?:[2-9]|多|双|两个|两颗|两只)(?:颗|个|只|路|组|根|套)?(?:独立)?(?:风扇|温度计|测温|温度探头|温度传感器|温湿度|DS18B20|DHT20|OLED|屏幕|照度|时钟|EEPROM)/i.test(active))issues.add('板载传感器、存储器、风扇和各外接模块各支持一套。')
  if(/(?:不开|不要开|不要关|不关|不停机|禁止|一直开|一直转|持续开启|常转|低(?:温|时|温时)(?:开|启动)|高(?:温|时|温时)(?:关|停)|湿度控|停转保护|过热|断电保护|断电继续)/.test(active))issues.add('只支持按温度上限开、下限关的非安全控制。')
  if(/(?:引脚|gpio|[Dd]\d{1,2}(?!\d)).{0,4}(?:接到|接线|设为|改为|输出|输入|改到|用于)|自定义接口|自定义模块|自定义器件|额外模块|[a-z]+\d+(?:模块|芯片|传感器)/i
    .test(active.replace(/(?:ds18b20|dht20|bh1750|ssd1306|ds3231|24lc(?:64|256|512)|rp2040|esp32-?c3)/gi,'')))
    issues.add('该器件或指定的引脚分配尚不支持。')
  if(fan&&/(?:风扇.{0,8}(?:主控|单片机|usb|io口|gpio|XIAO).{0,8}(?:供电|直接|取电|引脚|驱动))|(?:共用|只用|只接|单个|仅用).{0,5}(?:USB|电源)|(?:单片机|主控|GPIO|USB|XIAO).{0,6}(?:直接|给|接|带动|驱动|输出).{0,4}风扇/i.test(active))
    issues.add('风扇必须由 J4 独立供电，禁止从主控或 USB 引脚取电。')
  if(/(?:[2-9]|多|双)(?:个|只|路|套)(?:[0-9.]+(?:v|伏))?(?:小)?风扇/i.test(active))
    issues.add('J5 支持一只两线小风扇。')
  const addrKeys={'23':'light','38':'air','3c':'display','50':'logging','68':'clock'}
  let rest=active.replace(/(?:ESP32-?C3|XIAO-?C3|RP2040|DHT20|DS18B20|BH1750|SSD1306|DS3231|24LC(?:64|256|512))/gi,' ').replace(/(?:128[x×*]64|i2c)/gi,'').replace(/(?<![0-9a-z])0x([\da-f]+)/gi,(_,id)=>{
    const feature=addrKeys[id.toLowerCase()]
    if(!feature||!(intent[feature]||prior?.[feature]||feature==='air'&&intent.sensor==='DHT20'))issues.add('I²C 地址与选定器件不符。')
    return ''
  })
  // 电流量程作为一个整体保留，不让量程的上限落入风扇启动电流。
  if(activeCurrent.test(rest)&&/(?:二线|2线|两线)(?:式|制)?(?:电流|回路|传感器|变送器|[04](?:mA|毫安)?[-~—–至到])|回路供电|环路供电|馈电|24V|24伏|无源电流|输出电流|电流输出|电流驱动/i.test(rest))
    issues.add('只接有源、共地、低压限流的信号源，不能直接接二线制回路、24 V 或用作电流输出。')
  // 先看信号方向与供电，再删去数值。避免把“输出板”或“回路供电”静默简化成被动输入。
  if((activeCurrent.test(rest)||prior?.signals)&&/(?:二|2|两)线(?!小?风扇|风机)|(?:给|为|向)?(?:探头|变送器|传感器)(?:提供|提供回路|接|的)?(?:供电|电源)|(?:回路|环路)(?:电源|取电)|无源(?:探头|变送器|信号|传感器)/i.test(rest.replace(/风扇(?:为|是|用)?(?:二|2|两)线(?:制)?/g,'')))
    issues.add('电流端仅接有源、共地、低压限流信号。不能给探头供电或接两线制回路。')
  if((activeCurrent.test(rest)||analog.test(rest)||prior?.inputs)&&
    /(?:模拟(?:量|信号)?|电压|电流|变送器)(?:信号)?输出|(?:输出|发生|产生)(?:模拟量?|电压|电流|信号)|(?:输出|产生|发生)(?:[1-9]路)?[0-9.]+(?:v|伏|mA|毫安)|(?:v|伏|mA|毫安)(?:的)?(?:模拟量?|信号|电压|电流|变送器|电压信号|电流信号)?(?:输出|可调电源|发生器?|信号源|转(?:换为)?\d)|(?:数模转换|dac(?:模块|输出|芯片|板)?\b)/i.test(rest))
    issues.add('只支持采集模拟输入，无法产生电压或电流输出。')
  if(/变送器/.test(rest)&&!/采集|测量|监测|输入|接收|检测|读(?:取|数)|记录仪/.test(rest))
    issues.add('请明确是否采集变送器信号。本板只接收有源低压限流输入。')
  let currentRanges=0
  rest=rest.replace(/(-?\d+(?:\.\d+)?)(?:ma|毫安)?[-~—–至到](-?\d+(?:\.\d+)?)(?:ma|毫安)|(-?\d+(?:\.\d+)?)(?:ma|毫安)/gi,(m,lo,hi,n,index)=>{
    if(lo!==undefined){
      currentRanges++
      const suffix=rest.slice(index+m.length)
      if(/^(?:的)?(?:电流|模拟|信号)?(?:输出|发生|信号源|变送器输出板)/.test(suffix)||
        /(?:输出|发生|产生)(?:电流|信号)?$/.test(rest.slice(0,index))||/生成$/.test(rest.slice(0,index))&&!/采集|输入|测量|仪|记录|电流表|监测/.test(suffix))issues.add('只支持测量电流输入，不能产生或输出电流信号。')
      if(fan&&!prior?.inputs&&!/输入|采集|测量|电流信号|电流表|测电流|记录仪|通道|量程|\d路[04]-20ma|[04]-20ma(?:各)?\d路|0[-~—–至到][\d.]+(?:V|伏)/i.test(rest))
        issues.add('请区分风扇的启动电流和要测量的输入量程。')
      const head=rest.slice(0,index).split(/[,。;、]/).at(-1)
      if(![0,4].includes(Number(lo))||Number(hi)!==20||/(?:风扇|启动电流|额定电流)(?:为|是|:)?$/.test(head))
        issues.add('电流采集仅支持 0–20 mA、4–20 mA。风扇请给出含启动电流的单一上限。')
      return Number(lo)+'-20mA'
    }
    if(!fan)issues.add('电流约束只适用于风扇，包含启动电流。')
    else add('fanMa',Number(n))
    return ''
  })
  if(/\d+(?:\.\d+)?(?:安培|安|a(?![a-z])|瓦|w(?![a-z]))/i.test(rest))issues.add('请用 mA 指定含启动电流的风扇上限，最大 80 mA。')
  if(!currentRanges&&activeCurrent.test(rest)&&!prior?.signals)
    issues.add('请明确电流输入量程，支持 4–20 mA 或 0–20 mA。')
  if(/电压(?:输入|量程|信号|采集)?(?:为|是|:)?[04]-20mA|电流(?:输入|量程|信号|采集)?(?:为|是|:)?0(?:V|伏)?[-~—–至到][\d.]+(?:v|伏)/i.test(rest))
    issues.add('通道类型与单位不一致。电压量程用 V，电流量程用 mA。')
  if(/(?:端子|排针|接口|连接器|传感器|主控|芯片|螺丝孔|安装孔).{0,9}(?:左侧|右侧|顶部|底部|左边|右边|上方|下方|居中|间距|坐标|靠左|靠右)|(?:左侧|右侧|顶部|底部|左边|右边|居中|靠左|靠右).{0,6}(?:端子|排针|接口|连接器|传感器|主控|芯片|安装孔)/.test(rest))
    issues.add('暂不支持指定器件的相对位置。可先按默认布局试排，再核对坐标。')
  rest=thresholds(rest,add,issues,fan)
  rest=durations(rest,add,issues,prior)
  rest=voltages(rest,add,issues,prior,fan)
  if(/(?:ma(?![a-z])|毫安)/i.test(rest)&&currentRanges)issues.add('电流量程没有与通道对应。')
  if(currentRanges||prior?.signals&&(intent.rangeV!==undefined||intent.rangesV)){
    const old=prior?.inputs?fullScales(prior):[]
    const total=intent.inputs??old.length
    if(!Number.isInteger(total)||total<1||total>4||!intent.rangesV&&intent.rangeV===undefined)
      issues.add('请按路数逐一给出输入类型和量程。')
    else{
      let signals
      if(intent.rangesV)signals=intent.rangesV
      else if(intent.channel){signals=[...old];signals[intent.channel-1]=intent.rangeV}
      else signals=total>old.length?[...old,...Array(total-old.length).fill(intent.rangeV)]:Array(total).fill(intent.rangeV)
      if(!signals.some(isCurrent))issues.add('原有电流端子不能直接换为电压端子。')
      else{
        delete intent.rangeV;delete intent.rangesV;delete intent.channel
        intent.inputs=total
        intent.signals=signals
      }
    }
  }
  rest=readNumbers(rest,add)
  if(/(?:尺寸|长宽|宽度|板宽|板高)(?:改为|改成|为|:)?\d|[\d.]+(?:毫米|mm|厘米|cm|伏特|kω|欧姆|kΩ|kbit|kb|mb|gb|°c|度|元钱|路|通道|%|条记录|字节)|[0-9](?:\.\d+)?v(?!\d)/i
    .test(rest.replace(/(?:\d+)(?:路|通道)/g,'')))issues.add('有未解析的尺寸、容量或电气约束，请逐项说明。')
  if(/(?:预算|成本|单价|物料费)/.test(rest)&&intent.budgetCny===undefined&&!/不变|保持|如旧/.test(rest))issues.add('请用元给出单板物料预算。')
  if(/(?:[0-9]|双|多)(?:路|通道)/.test(rest)&&!intent.inputs&&!/两线/.test(rest))issues.add('请指明每路的采集对象和电压范围。')
  if(!Object.keys(intent).some(k=>k!=='instrument'))issues.add('请说明要采集的量或想修改的参数。')
  if(issues.size)intent.unsupported=[...issues]
  return intent
}

export function verifyInstrumentReply(reply,known,fail){
  const problems=new Set(known.unsupported??[])
  for(const [key,value] of Object.entries(reply)){
    if(key==='unsupported'){
      if(!Array.isArray(value)||value.length>20||value.some(v=>typeof v!=='string'||!v.trim()||v.length>160))fail()
      for(const v of value)problems.add(v)
    }else if(!Object.hasOwn(knownFields,key))fail()
    else if(!same(known[key],value))problems.add(knownFields[key]+'与原话不一致，已停止生成。')
  }
  for(const key of Object.keys(known))if(key!=='unsupported'&&!Object.hasOwn(reply,key))problems.add('模型未保留'+knownFields[key]+'。')
  return problems.size?{...known,unsupported:[...problems]}:known
}
