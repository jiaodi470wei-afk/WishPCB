// Sample clock, bus clock, waiting time and storage are different quantities.
// Parse them in context. Keep unmatched units in the remaining text so that
// a constraint outside the model cannot be silently dropped.
const mul={'':1,K:1e3,M:1e6,G:1e9,千:1e3,万:1e4,兆:1e6}
export const scale=(n,u)=>Number(n)*mul[u||'']
export const change='(?:至少|不低于|改成|改为|设为|增加到|延长到|加长到|扩大到|翻到|提高至|调整到|调整为|提高到|为|各|分别|要|=|:|保留|留|存|记录|保存|抓取|采集|采样|有){0,5}'
const protocolSpeed=(name,unit='HZ')=>new RegExp(
  '(?:'+name+')(?:总线|协议|时钟|接口|的|波特率|速度|速率|频率|不超过|不高于|最高|上限|最大|≤|<=){0,5}'+change+'(\\d+(?:\\.\\d+)?)([KMG]?)'+unit,'g')

// A bus bit clock is not the sample clock, and transactions per second
// do not identify a bit clock. Reject ambiguous transaction rates early.
function rates(rest,out,put,issues){
  rest=rest.replace(/(SPI|I2C|SCL|SCK)(?:时钟|时钟频率)?每秒(\d+(?:\.\d+)?)([万千兆KMG]?)(?:个)?(时钟脉冲|位|比特|次|字节|个包|包|帧)/g,
    (match,name,n,u,unit)=>{
      if(!/时钟脉冲|位|比特/.test(unit)&&!(unit==='次'&&/时钟|SCK|SCL/.test(match))){
        issues.add('总线每秒传输次数不能确定时钟，请给出最高 SCK 或 SCL 频率。')
        return ''
      }
      return put(name==='SPI'||name==='SCK'?'spiHz':'i2cHz',scale(n,u))
    })
  if(/(?:合计|总共|总计|共享|总采样率|总带宽).{0,7}\d(?:[KMG万千兆]?(?:SA?\/S|SA?PS|HZ))/.test(rest))
    issues.add('请给出每路同步采样率，不能用各路相加的速率替代。')
  rest=rest.replace(/8N1·?/g,'').replace(/(\d+(?:\.\d+)?)([KMG万千兆]?)(?:SA?\/S|SA?PS|采样点\/秒|点\/秒|次\/秒|样本\/秒)/g,(_,n,u)=>put('sampleHz',scale(n,u)))
    .replace(/每秒(?:采集|采样|记录|抓取)?(\d+(?:\.\d+)?)([万千兆KMG]?)(?:个)?(?:点|次|样本)/g,(_,n,u)=>put('sampleHz',scale(n,u)))
    .replace(/(?:采样率|采样频率|采样速度|采集频率|同步采样|采样)(?:设置|改为|改成|设为|至少|达到|提升到|为|=|:)*(\d+(?:\.\d+)?)([KMG]?)HZ/g,(_,n,u)=>put('sampleHz',scale(n,u)))
    .replace(/(?:采样率|采样频率|采样速度|采集频率)(?:调整到|改为|改成|为|设为|=|:)?(\d+(?:\.\d+)?)([KMG万千兆])(?=[,。;]|$|每路|左右|以上)/g,
      (_,n,u)=>put('sampleHz',scale(n,u)))
    .replace(/(\d+(?:\.\d+)?)([KMG万千兆])(?:同步)?采样(?!点|深度|样本|周期|窗口)/g,(_,n,u)=>put('sampleHz',scale(n,u)))
    .replace(/(\d+(?:\.\d+)?)([KMG]?)HZ(?:同步)?采样/g,(_,n,u)=>put('sampleHz',scale(n,u)))
    .replace(/(?:SPI|串行接口)(?:的|总线)?(?:模式|MODE)(?:设为|改为|为|:|=)?(\d+)/g,(_,n)=>put('spiMode',+n))
  if(/低位(?:在)?先|LSB(?:FIRST|先)/.test(rest))put('lsbFirst',true)
  if(/高位(?:在)?先|MSB(?:FIRST|先)/.test(rest))put('lsbFirst',false)
  for(const [name,key] of [['SPI|SCK','spiHz'],['I2C|SCL','i2cHz']]){
    rest=rest.replace(protocolSpeed(name),(_,n,u)=>put(key,scale(n,u)))
      .replace(new RegExp('(\\d+(?:\\.\\d+)?)([KMG]?)HZ(?:的)?(?:'+name+')','g'),(_,n,u)=>put(key,scale(n,u)))
  }
  rest=rest.replace(/(?:UART|(?:监听|解码|观察|抓取)(?:TTL)?串口|TTL串口|串口(?=波特率|[1-9]\d{2}))(?:的|信号|波特率|速度|速率|为|改为|:|=){0,4}(\d+(?:\.\d+)?)(K?)(?:BPS|BAUD|波特)?(?![\d.路通V层]|N\d|[KMG]?HZ)/g,
    (_,n,u)=>put('uartBaud',scale(n,u)))
    .replace(/(?<![\d.D]|CH)(\d+(?:\.\d+)?)(K?)(?:BPS|BAUD|波特)?(?:的)?(?:UART|TTL串口|串口信号|串口(?!桥|输出|传输|连接))/g,(_,n,u)=>put('uartBaud',scale(n,u)))
    .replace(/(?:被测|目标)?波特率(?:为|设为|设成|改为|改成|设置为|:|=)?(\d+(?:\.\d+)?)(K?)(?:BPS|BAUD|波特)?/g,(_,n,u)=>put('uartBaud',scale(n,u)))
  if(/UART|串口/.test(rest))rest=rest.replace(/(\d+(?:\.\d+)?)(K?)(?:BPS|BAUD|波特)/g,(_,n,u)=>put('uartBaud',scale(n,u)))
  return rest
}

// Integer dividers at 72 MHz also cover all achievable rates up to 2 MS/s
// for the F1 and F3 choices. F0 support is checked separately at 48 MHz.
// A requested rate, prior timebase or depth is never reduced to fit SRAM.
const exactClocks=Array.from({length:7200-36+1},(_,i)=>72e6/(36+i)).filter(Number.isInteger)
export function timing(text,out,put,issues,old){
  const rest=rates(text,out,put,issues)
  const minimum=8*Math.max(0,out.uartBaud||0,out.spiHz||0,out.i2cHz||0,out.testHz||0)
  const preferred=minimum>1e6?2e6:1e6
  if(minimum>2e6)issues.add('按每位至少 8 个样点，所需采样率超过 2 MS/s。')
  if(old){
    if(minimum>old.sampleHz&&out.sampleHz==null)issues.add('父版的采样率不足，请明确新的每路采样率。')
  }else if(out.sampleHz==null&&issues.size===0){
    let chosen=preferred
    if(/(?:NS|US|ΜS|MS|秒|\dS)/.test(rest)){
      // Preview the complete time-to-points conversion before committing
      // any fields. Different candidates may need different SRAM sizes.
      const clocks=[preferred,...exactClocks.filter(f=>f!==preferred)]
      for(const hz of clocks){
        if(hz<minimum)continue
        const trial={sampleHz:hz},bad=new Set()
        windows(rest,trial,(key,value)=>{
          if(key in trial&&trial[key]!==value)bad.add(key)
          trial[key]=value
          return ''
        },bad)
        const {pre=1024,post=1024}=trial
        if(!bad.size&&pre>=0&&post>=0&&pre<=16384&&post<=16384&&pre+post>=15){
          chosen=hz
          break
        }
      }
    }
    if(chosen!==1e6)put('sampleHz',chosen)
  }
  return windows(rest,out,put,issues,old)
}

function windows(rest,out,put,issues,old){
  const hz=out.sampleHz??old?.sampleHz??1000000
  const units='(NS|US|ΜS|MS|秒|S|K|M|G|万|千)?(?:个)?(?:点|样本|采样点|帧|SAMPLES?)?'
  const amount='(\\d+(?:\\.\\d+)?)'+units+'(?![\\d.路通%KMG])'
  function points(n,u){
    const seconds=({NS:1e-9,US:1e-6,'ΜS':1e-6,MS:.001,'秒':1,S:1})[u]
    // kS/s is decimal. K points is conventional binary capture memory.
    const x=seconds?+n*seconds*hz:u==='K'?+n*1024:scale(n,u)
    if(!Number.isFinite(x)||Math.abs(x-Math.round(x))>1e-7)issues.add('时间窗口必须能换算成整数个采样周期。')
    return Math.round(x)
  }
  // Only invert a point count followed by an explicit depth label.
  // Keep 2 MS/s, 2 ms windows and 2 M points separate.
  rest=rest.replace(/(\d+(?:\.\d+)?)([KMG万千]?)(?:个)?(?:点|样本)?(?:的)?(?:采样|存储|记录|捕获|缓存)?深度/g,'总深度$1$2点')
    .replace(/(^|[,;。])(?:每路)?深度(?=[=:为\d])/g,'$1总深度')
  let depth,percent
  rest=rest.replace(new RegExp('(?:采样深度|存储深度|总深度|每帧长度|每路深度|总计|总共)'+change+amount,'g'),(_,n,u)=>{
    const x=points(n,u)
    if(depth!==undefined&&depth!==x)issues.add('采样深度有冲突。')
    depth=x
    return ''
  }).replace(/(?:预触发|触发前)(?:比例|占比|占|为|:|=|保留){0,3}(\d+(?:\.\d+)?)%/g,(_,v)=>{
    if(percent!==undefined&&percent!==+v)issues.add('预触发比例有冲突。')
    percent=+v
    return ''
  })
  rest=rest.replace(new RegExp('(?:触发前后|触发点前后|触发前和(?:触发)?后|往前往后各|前后各)'+change+amount,'g'),(_,n,u)=>{
    const count=points(n,u)
    put('pre',count)
    return put('post',count)
  })
  const left='触发前|预触发|前置|触发之前',right='触发后|后触发|后置|触发之后'
  rest=rest.replace(new RegExp('(?:'+left+')'+change+amount+'[,、和]?(?:'+right+'|后)'+change+amount,'g'),(_,l,u,r,v)=>{
    put('pre',points(l,u))
    return put('post',points(r,v))
  })
  for(const [key,name]of [['pre',left],['post',right]]){
    rest=rest.replace(new RegExp('(?:'+name+')'+change+amount,'g'),(_,n,u)=>put(key,points(n,u)))
  }
  // A duration denotes first-to-last sample time. Point count includes
  // the starting sample. Explicit depth, if also supplied, must agree.
  const span='(\\d+(?:\\.\\d+)?)(NS|US|ΜS|MS|秒|S)(?![A-Z/])'
  function duration(_,n,u){
    const x=points(n,u)+1
    if(depth!==undefined&&depth!==x)issues.add('首末样点的时长和总点数不相符。')
    depth=x
    return ''
  }
  rest=rest.replace(new RegExp('(?:采样时长|记录时长|采集时长|窗口时长|首末点间隔|(?:一共|总共|单次|每次|共)?(?:记录|截取|采集|抓取|抓下|采样|保留|保存|抓|捕获)(?:波形|数据)?)'+change+span,'g'),duration)
    .replace(new RegExp(span+'(?:的)?(?:时序波形|数字波形|波形|采样窗口|时间窗|捕获窗口)','g'),duration)
  if(percent!==undefined){
    if(depth===undefined||percent<0||percent>=100)issues.add('预触发比例需配合总深度给出，范围为 0% 到小于 100%。')
    else put('pre',Math.floor(depth*percent/100))
  }
  if(depth!==undefined){
    const result=out.pre??(out.post===undefined?Math.floor(depth/2):depth-out.post-1)
    put('pre',result)
    put('post',depth-result-1)
  }
  return rest
}
