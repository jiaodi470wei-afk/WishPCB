// Match entire voltages. A trailing "5V" in 2.5 V is not a second rail.
// Supply qualifiers do not allocate probe channels.
const low=/(?<![\d.])(?:1\.8|2\.5)V/
const high=/(?<![\d.])(?:3\.3|5(?:\.0)?)V/
const countWord=/(\d+)(?:路|通道|位并行|条数字线|CH(?![A-Z]))/g
function distribution(text){
  const values=[]
  for(const m of text.matchAll(countWord)){
    const left=text.slice(0,m.index),right=text.slice(m.index+m[0].length)
    if(left.endsWith('.')||/第$/.test(left))continue
    const context=right.split(/[,;。]|(?:前|另|后|余下|剩下)?\d+(?:路|通道)/)[0]
    const role=/(?:前|最前|起始|开头|其中)$/.test(left)?'front':
      /(?:后|最后|余下|剩下|其余|另外|另|再加)$/.test(left)?'back':'count'
    values.push({n:+m[1],role,context,start:m.index,end:m.index+m[0].length})
  }
  return values
}

// Accept D0-D3, CH0 to CH3 and consecutive lists such as D0、D1、D2 和 D3.
// Do not silently include intermediate pins from a nonconsecutive list.
function findRanges(text,issues){
  const lanes=text.replace(/(?<![A-Z])CH(?=\d)/g,'D')
    .replace(/(?<!LED|GND|[~至到—–-])D\d+(?:(?:和|与|及|、|\+|,|\/)D\d+(?![\d~至到—–-]))+/g,list=>{
      const ids=list.match(/\d+/g).map(Number)
      if(ids.some((v,i)=>ids[0]+i!==v))issues.add('同一组的探头应按 D0、D1 的方式连续排列。')
      return 'D'+ids[0]+'-D'+ids.at(-1)
    })
  const starts=[...lanes.matchAll(/(?<!LED|GND)D(\d+)(?:(?:~|至|到|—|–|-|TO|\.\.)D?(\d+))?/g)]
  return starts.map((m,i)=>{
    const end=starts[i+1]?.index
    const context=lanes.slice(m.index+m[0].length,end).split(/[,;。]/)[0]
    return [m[0],m[1],m[2]??m[1],context]
  })
}

// Resolve the electrical domain per observed bus when a user names signals
// rather than a probe map. The result feeds the ordinary binding validator.
// Never guess the split for a shared voltage list or a bus with no voltage.
function inferBuses(t,protocols,total,issues){
  const levels=new Map()
  const bus='(SPI|I2C|UART|串口|正交编码器|AB相|PWM|脉宽|脉冲)'
  const voltage='(?<![\\d.])(1\\.8|2\\.5|3\\.3|5(?:\\.0)?)V'
  const sep='(?:逻辑|推挽|电平|快沿|信号|接口|总线|的|为|是|用|接|工作在|电压|:|=|\\d+(?:\\.\\d+)?K?HZ|\\d{3,6}(?:BPS|波特)?){0,5}'
  const kind={SPI:'spi',I2C:'i2c',UART:'uart','串口':'uart','正交编码器':'ab','AB相':'ab',PWM:'pulse','脉宽':'pulse','脉冲':'pulse'}
  function note(name,v){
    const k=kind[name],isLow=+v<3
    if(levels.has(k)&&levels.get(k)!==isLow)issues.add('同一协议的电平要求有冲突，请分别说明各组探头。')
    levels.set(k,isLow)
  }
  for(const [,v,name] of t.matchAll(new RegExp(voltage+sep+bus,'g')))note(name,v)
  for(const [,name,v] of t.matchAll(new RegExp(bus+sep+voltage,'g')))note(name,v)
  if(!protocols.length||protocols.some(k=>!levels.has(k))||
    !protocols.some(k=>levels.get(k))||!protocols.some(k=>!levels.get(k)))return
  if(levels.get('i2c'))issues.add('I²C 仅能使用 3.3 / 5 V 施密特输入。')
  const widths={spi:4,i2c:2,uart:1,ab:2,pulse:1}
  const needed=protocols.reduce((n,k)=>n+widths[k],0)
  const n=total??needed+Number(protocols.includes('uart'))
  if(n<needed)issues.add('没有足够的通道同时观察这些总线。')
  if(n>needed)widths.uart=2
  const groups=[]
  let next=0,threshold
  for(const isLow of [true,false]){
    for(const k of protocols){
      if(levels.get(k)!==isLow)continue
      groups.push([next,widths[k],({ab:'AB相',pulse:'脉宽',uart:'UART'})[k]??k.toUpperCase()])
      next+=widths[k]
    }
    if(isLow)threshold=next
  }
  if(n>next){
    issues.add('额外的探头电平未说明，请给出前几路使用低阈值。')
    return
  }
  return {groups,threshold}
}

export function channelCounts(text,put,issues,old,protocols){
  const t=text.replace(/(?:USB|电脑)(?:接口|输入|供电|提供)?5V|5V(?:USB|供电|电源)/g,'')
    .replace(/(?:\d+(?:\.\d+)?[\/、和与或]){1,5}\d+(?:\.\d+)?V/g,
      s=>s.replace(/(\d)(?=[\/、和与或])/g,'$1V'))
  const grouped=distribution(t)
  const both=low.test(t)&&high.test(t)
  const front=grouped.filter(g=>g.role==='front')
  const back=grouped.filter(g=>g.role==='back')
  let counts=grouped.filter(g=>g.role==='count')
  if(!front.length&&back.length===1&&counts.length&&both){
    const first=counts.at(-1)
    if(low.test(first.context)&&!high.test(first.context)&&high.test(back[0].context)){
      front.push(counts.pop())
    }else if(high.test(first.context)&&low.test(back[0].context)&&/(?:另外|另|再加)$/.test(t.slice(0,back[0].start))){
      // An extra group does not imply connector order.
      front.push(back.pop())
      back.push(counts.pop())
    }
  }
  if(front.length>1||back.length>1)issues.add('请给出总路数和连续的前、后两个电平组。')
  if(!front.length&&counts.length>=2&&both){
    const [first,second]=counts.slice(-2)
    if(low.test(first.context)&&!high.test(first.context)&&high.test(second.context)){
      front.push(first)
      back.push(second)
      counts=counts.slice(0,-2)
    }else if(high.test(first.context)&&!low.test(first.context)&&low.test(second.context)&&!high.test(second.context)){
      front.push(second)
      back.push(first)
      counts=counts.slice(0,-2)
    }
  }
  let total=counts[0]?.n
  for(const m of counts)put('channels',m.n)
  if(front.length&&back.length)total=front[0].n+back[0].n
  if(total!==undefined)put('channels',total)

  const allowed=[1.8,2.5,3.3,5]
  for(const m of t.matchAll(/(\d+(?:\.\d+)?)V(?!CD)/g)){
    if(!allowed.includes(+m[1]))issues.add('仅支持 1.8 / 2.5 V 快沿推挽或 3.3 / 5 V 共地逻辑信号。')
  }
  if(/低压|低电压|低阈值/.test(t)&&!low.test(t)&&!high.test(t))
    issues.add('请明确低压探头的信号电平和路数。')
  const rangeMatches=findRanges(t,issues)
  const last=Math.max(...rangeMatches.map(a=>+a[2]))
  if(total==null&&!old&&rangeMatches.length&&rangeMatches[0][1]==='0'&&
     rangeMatches.every((a,i)=>!i||+a[1]===+rangeMatches[i-1][2]+1)){
    total=last+1
    put('channels',total)
  }
  for(const [,a,b] of rangeMatches)if(+a>+b||+b>=(total??old?.channels??8))issues.add('指定的 D 通道范围与总路数不符。')
  if(!old&&both&&!front.length&&!back.length&&!rangeMatches.length){
    const proposal=inferBuses(t,protocols,total,issues)
    if(proposal){
      put('lowChannels',proposal.threshold)
      return {groups:proposal.groups}
    }
  }
  const segment=rangeMatches.find(m=>+m[1]===0&&low.test(m[3]))
  if(low.test(t)){
    if(back.some(m=>low.test(m.context))||rangeMatches.some(m=>+m[1]!==0&&low.test(m[3])))
      issues.add('低阈值快沿探头须从 D0 连续排列，请明确前几路需要低压。')
    const n=front.find(a=>low.test(a.context))?.n
    if(n!==undefined)put('lowChannels',n)
    if(segment)put('lowChannels',+segment[2]+1)
    if(n===undefined&&!segment){
      if(both)issues.add('请说明前几路用低阈值、其余几路用常规电平。')
      else if(total!==undefined||old)put('lowChannels',total??old.channels)
      else return {allLow:true}
    }
    if(/(?:1\.8|2\.5)V(?:的|电平|逻辑)?(?:I2C|开漏|慢边沿)|I2C(?:电平|为|是|信号|接)?(?:1\.8|2\.5)V/.test(t))
      issues.add('低阈值通道只接快沿推挽，I²C 需要 3.3 / 5 V 施密特输入。')
  }else if(old&&/(?:全部|所有通道|都|统一)(?:换成|改为|改用|用|兼容|接|为|是)*(?:3\.3|5)V/.test(t))put('lowChannels',0)
  const groups=[]
  if(front.length&&back.length){
    groups.push([0,front[0].n,front[0].context])
    groups.push([front[0].n,back[0].n,back[0].context])
  }
  for(const [,a,b,context] of rangeMatches)groups.push([+a,+b-+a+1,context])
  return {groups}
}

export const buses=[['spi',/SPI/],['i2c',/I2C/],['uart',/UART|串口(?:1\.8|2\.5|3\.3|5)V|(?:解码|观察|监听|抓取|侦听|看|测|捕捉|捕获)(?:\d+[条路个])?(?:TTL)?串口|串口(?:解码|监听|收发|数据|时序|波形|信号)|(?:波特|BPS|BAUD|\d{3,})(?:的)?串口|(?:I2C|SPI)(?:和|与|、|及|,|\/)串口|TTL串口|串口时序|串口和(?:SPI|I2C)|串口(?=波特率|\d{3,})|(?:[、,与和及+]|[0-9]V的?)串口(?=[,。;]|$|和|与|及|[、+]|收发|解码|波形|信号|数据)/],
  ['ab',/正交编码器|AB相/],['pulse',/脉冲(?:抓取|计数|捕获|记录仪)|脉宽(?:测量|记录|分析)|(?:D|CH)\d+(?:看|量|测量|测|检查|记录|观察|读取|检测)*(?:PWM|脉宽|占空比)|PWM(?:的)?(?:波形|脉宽|占空比|测量|频率)|(?:测量|看|监听|监测|捕获|监控)(?:\d+路)?PWM/],['bus',/并行(?:时序|数据|总线|采集)|位并行/]]
export function bindingsFor(groups,protocols,issues){
  const result={}
  for(const [start,n,raw] of groups??[]){
    const keys=buses.filter(([k,re])=>protocols.includes(k)&&k!=='bus'&&(re.test(raw)||k==='uart'&&/串口/.test(raw)||k==='pulse'&&/脉宽|占空比|PWM/.test(raw)))
      .map(([k])=>k)
    if(!keys.length)continue
    let head=start
    const lengths={spi:4,i2c:2,ab:2,pulse:1,uart:1}
    if(keys.reduce((sum,k)=>sum+lengths[k],0)<n)lengths.uart=2
    for(const k of keys){
      if(result[k]||head+lengths[k]>start+n){
        issues.add('协议和指定探头的数量不匹配，请核对电平分组。')
        continue
      }
      result[k]=Array.from({length:lengths[k]},()=>head++)
    }
  }
  return result
}
