import {memories} from './peripherals.mjs'

const digit=c=>'零一二三四五六七八九'.indexOf(c.replace('两','二'))
function int(n){
  if(/^\d+$/.test(n))return Number(n)
  if(n.includes('十')){
    const [a,b]=n.split('十')
    return 10*(a?digit(a):1)+(b?digit(b):0)
  }
  return n.length===1?digit(n):NaN
}

export function readInstruments(s,prior,put,issues,negative){
  if(/温湿度|湿度|湿温度|热敏|体温|红外测温|防水|热电偶|外接测温|外置(?:温度|测温)|温度探头|报警|告警|温控|加热|温度补偿|温度开关|阈值|°C|摄氏|精度|板载RTC|实时时钟|实时时间|时间戳|日历|断电计时/.test(s))
    issues.add('测温扩展仅支持板载 TMP75 轮询和相对时间记录，不能满足指定的量测、控制或实时时钟要求。')
  if(/(?:[2-9]|1\d)(?:路|个|组|颗)(?:板载)?(?:测温|温度|EEPROM|TMP75|AT24C)/.test(s))
    issues.add('目前每块 STM32 板上最多各一颗 TMP75 和 AT24C 系列 EEPROM。')
  if(/(?:EEPROM|非易失存储|掉电存储).{0,4}\d+M(?:B|BIT)?(?!HZ)|\d+M(?:B|BIT)?(?:EEPROM|非易失存储|掉电存储)/.test(s))
    issues.add('单片 EEPROM 最大 64 KB。')
  const hasSave=/(?:掉电|断电)(?:保存|保留)(?:数据)?/.test(s)
  let measured=false,logging=false,timed=false
  s=s.replace(/(?<!每|隔|[\d十])([零一二三四五六七八九十两\d]+(?:秒|分钟|小时))(?=(?:采集|采样|记录|读取)?一次)/g,'每$1').replace(/每(?=小时|分钟|秒)/g,'每1').replace(/(断电|掉电)(保存|保留)(?=(?:至少|最近)?[一两二三四五六七八九十\d])/g,'$1保存数据$2')
  s=s.replace(/(?:取消|移除|停止|不要|去掉|关闭)(?:温度|自动|数据)?(?:记录|日志)(?:功能)?/g,()=>put('logging',false))
    .replace(/(?:取消|移除|删除|不要|去掉|不需要)(?:板载)?(?:EEPROM|非易失存储|掉电存储)(?:芯片)?/g,()=>put('eeprom',false))
    .replace(/(?:板载|板上)?(?:数字)?(?:TMP75(?:AIDR)?(?![A-Z0-9])(?:温度传感器|测温芯片)?|温度传感器|温度采集|温度监测|温度检测|温度测量|温度计|测温(?:芯片|传感器)?|温度(?!补偿|报警|告警|探头))/g,(word,index,whole)=>{
      const active=!negative.test(whole.slice(0,index))
      measured||=active
      return put('thermometer',active)
    })
  // EEPROM capacities are byte counts. Convert kbit explicitly, never count them as MCU Flash.
  const memory=(n,u)=>{
    const k=Number(n)/(u==='KBIT'||u==='KBITS'?8:1)
    if(!Number.isInteger(k)||k<1)issues.add('请用整 KB 或相应 Kbit 指定 EEPROM 容量。')
    put('storageKB',k)
    return put('eeprom',true)
  }
  s=s.replace(/(\d+)(KIB|KBITS?|KB)(?:的)?(?:板载|外部)?(?:EEPROM|非易失存储|掉电存储)/g,(_,n,u)=>memory(n,u))
    .replace(/(?:EEPROM|非易失存储|掉电存储)(?:芯片|容量|至少|扩到|扩容到|为|改成|改为|=|≥|:)*(\d+)(KIB|KBITS?|KB)/g,(_,n,u)=>memory(n,u))
    .replace(/AT24C(?:64D?|256C?|512C?)(?:-SS(?:HM|HL)-T)?(?![A-Z0-9-])/g,word=>{
      const m=memories.find(c=>c.name.startsWith(word))
      if(!m)issues.add('该 EEPROM 料号或封装未建模。')
      else put('memoryPart',m.name)
      return put('eeprom',true)
    })
    .replace(/(?:板载|外接|外部)?(?:EEPROM|非易失存储|掉电存储)(?:芯片)?|(?:掉电|断电)(?:不丢(?:失)?|保存|保留)(?:数据|参数)?/g,()=>put('eeprom',true))
  if(/(?:AT)?24(?:AA|LC|FC|C)\d+|TMP\d+|LM75|DS18|SHT\d+/.test(s))
    issues.add('该型号还未验证，请使用 TMP75AIDR 或已建模的 AT24C64D、AT24C256C、AT24C512C。')
  s=s.replace(/(?<!每|隔|[\d十])([零一二三四五六七八九十两\d]+)(周|星期|天|日)(?:的)?(?:保留|保存|记录|留存)(?!一次)/g,'保存$1$2')
  s=s.replace(/(?:每(?:隔)?|采样周期|采样间隔|记录周期|记录间隔|间隔)(?:为|是|改为|改成)?([零一二三四五六七八九十两\d]+)(小时|时|分钟|分|秒钟|秒|MIN|S|H)/g,(_,n,u)=>{
    timed=true
    const value=int(n)*(/小时|时|H/.test(u)?3600:/分钟|分|MIN/.test(u)?60:1)
    if(!Number.isSafeInteger(value)||value<1)issues.add('请用正整数秒、分钟或小时指定记录间隔。')
    return put('intervalS',value)
  }).replace(/(?:保留|保存|连续|记录|留存|存储|历史|存满|存|延长到|改为|改成)(?:最近|至少|满|约|到|时长|时间|为|记录|的|数据)*([零一二三四五六七八九十两\d]+)(周|星期|天|日|小时|时|H)/g,(_,n,u)=>{
    timed=true
    const hours=int(n)*(/周|星期/.test(u)?168:/天|日/.test(u)?24:1)
    if(!Number.isSafeInteger(hours)||hours<1)issues.add('请用正整数小时、天或周指定保存时长。')
    return put('historyHours',hours)
  })
  if(/[\d一二三四五六七八九十两]+(?:周|星期|天|小时|分钟|毫秒)(?!线)|(?:采样|记录|保存|保留|存储|写入|每隔?).{0,6}(?:\d+|半|几)(?:周|星期|天|小时|分钟|秒|毫秒|月|年|条|次每秒)/.test(s))
    issues.add('请明确记录间隔与保存时长，例如每 5 分钟记录一次，保留 7 天。')
  if(/记录(?:仪|器|板|数据|一次|日志)?|写入(?:数据)?|日志/.test(s)||timed||measured&&(hasSave||/(?:保存|存储)(?:数据|读数|采样值)/.test(s))){
    logging=true
    if(!measured&&!prior?.accessories?.thermometer)issues.add('STM32 记录板当前支持板载温度数据，请明确写“测温”或“温度记录”。')
  }
  if(logging)put('logging',true)
  return s
}
