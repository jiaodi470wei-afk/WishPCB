import {isDeepStrictEqual as same} from 'node:util'
import {readLayers} from '../stack.mjs'
import {readMounting} from '../stm32/mechanics.mjs'
import {canon} from '../rail/quantities.mjs'
import {lockText,preserveSlots} from './locks.mjs'
import {parameters} from './config.mjs'
import {phrasing,applySettings} from './phrases.mjs'
import {scopeChanges} from './scopes.mjs'
import {clauses,validateModes,collectRemoval,removalVerb,badRemoval} from './constraints.mjs'
import {termTerms} from './termination.mjs'
import {domainTerms} from './domain.mjs'
import {supplyTerms} from './supply-terms.mjs'
import {txTerms} from './ttl-policy.mjs'
import {connectorTerms} from './connector-terms.mjs'
import {driverTerms,carryCriteria} from './driver-terms.mjs'
import {readSupport} from './support.mjs'
import {interfaceTerms,beforeCounts,byEndpoint,namedRevision,edgeOrder,hardLimits,explicitGating,detachedLevel} from './lab-terms.mjs'
import {labNotes,frameWords,benchWords,portWords} from './notes.mjs'

// Separate a port number from a consecutive baud value before removing
// spaces, including the "RS-485 115200" form common in bench requests.
const tidy=s=>interfaceTerms(benchWords(frameWords(labNotes(phrasing(beforeCounts(canon(s).replace(/[‐‑−–—]/g,'-').replace(/RS-?(232|422|485)/g,'RS$1')))))))
  .replace(/(?<![\d.])([123])V([835])(?!\d)/g,'$1.$2V').replace(/伏特?/g,'V')
  .replace(/(?<=\d)欧(?:姆)?/g,'Ω').replace(/串行通信/g,'串口通信').replace(/TTL(?:电平)?(?:串口|UART)|UART(?:TTL|串口)/g,'TTL')
  .replace(/(UART|TTL)(\d+(?:\.\d+)?V)(?:电平)?串口/g,'TTL$2')
  .replace(/(\d+(?:\.\d+)?V)(?:电平)?串口(?!调试)/g,'$1TTL')
  .replace(/((?:\d+(?:\.\d+)?V)?(?:TTL|UART|RS485|RS232|RS422))(2400|4800|9600|14400|19200|38400|57600|115200|230400|460800|576000|921600)([2-9])路(?=[,;。、]|$)/g,'$3路$1$2')
  .replace(/(RS485|RS422|RS232|TTL|CAN|UART)[×*X]([1-9])(?!\d)/g,'$2路$1')
  .replace(/(\d+)(?:条|组)(?=独立|经典CAN|RS|UART|TTL|CAN)/g,'$1路')
export function hubRequest(raw,prior){
  if(prior)return !!prior.hub
  const s=tidy(raw)
  if(/波形|测时序|抓时序|测脉宽|占空比|逻辑采样/.test(s)&&!/USB转|通信调试台|多协议通信|串口调试台|RS232|RS422|CAN总线/.test(s))return false
  if(/逻辑分析|时序分析|电机|马达|温湿|温度|电流|风扇|记录仪|采集板|传感器/.test(s)&&!/通信调试台|多协议通信|串口调试台/.test(s))return false
  if(/USB/.test(s)&&new Set(s.match(/RS(?:485|232|422)|CAN|TTL|UART/g)).size>=2)return true
  if(/USB/.test(s)&&/TTL|UART|RS485|CAN/.test(s)&&/(?:同时接|同时调试|用电脑|USB调|收发调试|通信台|通讯台|通信板|通讯板|调试口|接口联调|一边看)/.test(s))return true
  if(/USB(?:[-_]?B)?(?:[1-9](?:路|个|条)|双|多路)?(?:独立|经典)?(?:RS485|UART|TTL|CAN)/.test(s))return true
  if(/USB(?:[-_]?C|[-_]?B)?(?:转|到|接|连|调试|隔离转?)|TYPE-?C转/.test(s)&&/RS485|TTL|UART|CAN|RS422|RS232/.test(s))return true
  return /(?:经典)?CAN(?:总线|FD|接口|收发|转|调试|报文|帧|联调|[0-9]|、|口|卡)|RS(?:232|422)|通讯调试|通信调试|串口(?:调试|转换|转接)|多协议(?:板|调试|通信|接口)|USB(?:转|接|连接)(?:\d+路|双|单)?(?:TTL|UART|CAN|RS485)|(?:TTL|UART|RS485|CAN)转USB/.test(s)||
    /RS485|TTL|UART|CAN/.test(s)&&/转接|收发|调试器|调试板|调试台|适配器|转换器|调试工具|联调|串口板/.test(s)
}
const baud=/(\d+(?:\.\d+)?)([KM])?(?:BIT\/S|BPS|B\/S|波特|BAUD)?/g
const protocol=/RS(?:485|232|422)|CAN|UART|TTL/g
function rates(s){
  const text=s.replace(/8[ENO][12]|\d+(?:\.\d+)?(?:V|MS|秒|元|Ω|路|MM|KI?B(?!IT|PS)|个|毫秒)|(?:^|[^0-9])P\d\b/g,' ')
  return [...text.matchAll(baud)].filter(m=>m[2]||Number(m[1])>=1200)
    .map(m=>Math.round(Number(m[1])*(m[2]==='K'?1000:m[2]==='M'?1e6:1)))
}
function readLinks(text,old,put,issues,bound,removed){
  const ports=old?structuredClone(old.links):[]
  let touched=false
  const requested=new Map()
  const edit=(n,e,changes)=>{
    if(n<0||n>=ports.length)return issues.add('找不到要修改的端口 P'+(n+1)+'。')
    if(old&&changes){
      const prior=requested.get(n)??{}
      for(const [field,value] of Object.entries(changes)){
        if(value==null)continue
        if(prior[field]!=null&&prior[field]!==value)issues.add('P'+(n+1)+' 的改版要求相互矛盾，请逐口核对。')
        prior[field]=value
      }
      requested.set(n,prior)
    }
    ports[n]=e;touched=true
  }
  const totals=[],settings=[],detached=[],levelsOutside=[]
  text=text.replace(/(?:不需要|不装|不用|不要|无需|取消|去掉|移除)(?:隔离|指示灯|灯|按键|按钮|硬件流控|活动灯|许可键|终端电阻|终端|硬件静默)/g,',')
  text=text.replace(/(\d+)(?:个口|路|个接口)(?:的)?(?:速率|波特率)?分别(?:跑|使用|用|设为|设成|需要|要)?(?=\d{4,6}[、,和及与])/g,(_,v)=>{
    totals.push({count:+v,serial:false});return '分别为'
  })
  if(/(?:[2-9]|\d{2,})台(?:独立)?RS485/.test(text)&&!/\d+路(?:独立)?RS485/.test(text))
    issues.add('多台 RS-485 设备可以共用一条总线，请明确需要几路独立 RS-485 接口。')
  text=text.replace(/(\d+)(?:个|路|口)(?:独立)?(?:串口|异步口|接口|端口)?(?:分别(?:为|是)|包括|包含|依次(?:是|为)|从左到右(?:是|为)|:)/g,(raw,count)=>{
    totals.push({count:Number(count),serial:/串口|异步口/.test(raw)})
    return ','
  })
  const parts=[]
  // Apply a list of rates to the preceding named ports, not just the last
  // token. "两路 485 分别为 …" is expanded by the per-port logic below.
  let distributed
  if(!old)text=text.replace(/(?:[,;]?(?:各路|各口|串口)?(?:速率|波特率)?分别(?:为|是|设为)?)(\d{4,6}(?:[、,和及与]\d{4,6}){1,3})(?!\d)/g,(all,numbers,i)=>{
    if([...text.slice(0,i).matchAll(protocol)].length<2)return all
    const last=text.slice(0,i).match(/([23])(?:路|个|口)(?:独立)?(?:RS(?:485|422|232)|TTL|UART)(?:口|接口)?$/)
    if(last&&numbers.split(/[、,和及与]/).length===+last[1]&&!/各路|各口/.test(all))return all
    if(distributed)issues.add('多个速率列表，请分别写在对应端口之后。')
    distributed={rates:rates(numbers),serial:/串口|波特率/.test(all)}
    return ','
  })
  const unscoped=text.split(/[,;。]/).filter(z=>!/(?:P\d|第\d+(?:路|口))/.test(z)).join(',')
  const globalText=unscoped.replace(/(?:RS(?:485|232|422)|TTL|UART|CAN)(?:口)?(?:都|均)(?:是|为|设为|用|要)?\d{4,6}/g,'')
  const shared=globalText.match(/(?:所有|全部|各|每)(?:路)?(?:串口|异步口)(?:波特率)?(?:都|均|统一)?(?:改成|改为|为|用)?(\d{4,6})|(?:串口)?(?:波特率)?(?:都|均|统一|共用|全部)(?:是|为|设为|使用|改为|用)?(\d{4,6})/)
  const globalRate=Number(shared?.[1]??shared?.[2])
  const common=unscoped.match(/(?:各(?:路|口)|每(?:路|口)|全部|所有)(?:串口|异步口)?(?:均|使用|采用|都|用|改为|为)?(8[NEO][12]|偶校验|奇校验|无校验)|(?:都|均|统一|共用)(?:是|为|设为|采用|使用|用)?(?:\d{4,6}[、,]?)?(8[NEO][12]|偶校验|奇校验|无校验)/)
  const commonFormat=common?.[1]??common?.[2]
  for(const group of text.split(/[,;。\n]+/)){
    if(!group)continue
    if(parts.length&&/RS(?:485|232|422)|CAN|UART|TTL|P[1-9]/.test(parts.at(-1))&&
      !/RS(?:485|232|422)|CAN|UART|TTL|P[1-9]/.test(group)&&
      /^(?:每路|各路|分别|配置|电平|逻辑电平|(?:串口)?波特率|速率|奇校验|偶校验|8[NEO][12]|[\d.]+V|\d{3}|\d+(?:\.\d+)?[KM](?!M)|跟随|VREF)/.test(group)){
      parts[parts.length-1]+='、'+group
    }else parts.push(group)
  }
  if(old&&globalRate&&!/RS(?:485|232|422)|UART|TTL/.test(text)){
    for(const [k,e]of ports.entries())if(e.type!=='can')edit(k,{...e,rate:globalRate})
  }
  const levelOf=value=>{
    value=value.replace(/(?:USB)?5V(?:直流)?供电/g,'')
    if(/跟随|外部参考|目标板参考|VREF|自适应/.test(value))return 'ref'
    const volts=[...value.matchAll(/(\d+(?:\.\d+)?)V/g)].map(m=>+m[1])
    if(new Set(volts).size>1||/\d[\/~至-]+\d+(?:\.\d+)?V/.test(value))issues.add('TTL 电平有多种取值，请指定各口电平或跟随外部参考。')
    return volts[0]
  }
  const formatOf=value=>{
    const list=[...value.matchAll(/8[NEO][12]|偶校验|奇校验|无校验/g)].map(m=>({偶校验:'8E1',奇校验:'8O1',无校验:'8N1'})[m[0]]||m[0])
    if(new Set(list).size>1)issues.add('一个串口指定了不同的字符格式，请分口描述。')
    return list[0]
  }
  for(const line of parts){
    if(old&&collectRemoval(line,old,removed,issues))continue
    if(old&&[...line.replace(/(?:换成|改成|改为|更换为|替换为)第\d+路(?=RS|UART|TTL|CAN)/g,'').matchAll(/P\d+|第\d+(?:路|口)/g)].length>1&&/改|移除|删|设|\d{4,}|8[NEO][12]/.test(line)){
      issues.add('多口改版请按 P 编号分别写明速率、格式或删除操作。');continue
    }
    const items=[...line.matchAll(protocol)]
    const target=line.match(/(?:P(\d+)|第(\d+)(?:路|口))/)
    const index=target?Number(target[1]??target[2])-1:null
    if(old&&target&&(index<0||index>=ports.length)){issues.add('找不到要修改的端口 P'+(index+1)+'。');continue}
    if(!items.length&&/\d+路(?:独立)?(?:串口|异步口)/.test(line)&&rates(line).length&&!globalRate)issues.add('还需明确各路串口的物理接口和电平。')
    if(!items.length&&!target&&!globalRate&&!commonFormat&&!distributed){
      const numbers=rates(line),format=formatOf(line)
      if(numbers.length||format){
        if(numbers.length>1)issues.add('有未标明端口的多个速率。')
        else detached.push({rate:numbers[0],format})
      }
      if(/(?:速率|波特率)(?:改为|设为|为|是|用)?\d/.test(line)&&!numbers.length)
        issues.add('请明确端口速率和单位。')
    }
    if(!items.length&&!old&&!target)detachedLevel(line,levelsOutside)
    if(!items.length&&!old&&target){
      const rate=rates(line),format=formatOf(line),level=levelOf(line)
      if(rate.length>1)issues.add('同一端口给出了多个速率。')
      if(rate.length||format||level!=null)settings.push({index,rate:rate[0],format,level})
      else if(/速率|波特率|校验|电平|\d{2,}/.test(line))issues.add('请明确端口速率和单位。')
    }
    if(!items.length&&old&&target){
      const rate=rates(line),format=formatOf(line),level=levelOf(line)
      const other=line.replace(/P\d+|第\d+(?:路|口)|8[NEO][12]|\d+(?:\.\d+)?V|120Ω/g,'')
      if(!rate.length&&/\d{2,}|\d(?:BPS|BAUD|波特|BIT)/.test(other))issues.add('请明确端口速率和单位。')
      if(rate.length>1)issues.add('同一端口给出了多个速率。')
      if(rate.length===1||format||level!=null)edit(index,{...ports[index],...(rate.length?{rate:rate[0]}:{}),...(format?{format}:{}),...(level!=null?{level}: {})},{rate:rate[0],format,level})
      else if(removalVerb.test(line))issues.add(badRemoval)
    }
    for(const [i,token] of items.entries()){
      const type=token[0]==='CAN'?'can':token[0].startsWith('RS')?token[0].slice(2):'uart'
      const prefix=line.slice(i?items[i-1].index+items[i-1][0].length:0,token.index)
      const rawAfter=line.slice(token.index+token[0].length,items[i+1]?.index)
      const after=items[i+1]?rawAfter.replace(/[、和与及+](?:另|还|再|加|要|一路|\d+(?:个|路|条)|独立|固定|跟随|外部|参考|电平|目标板|VREF|电源|[\d.V\/])*$/,''):rawAfter
      const prev=i?prefix.split(/[、和与及+]/).at(-1):prefix
      const quantity=prev.replace(/第\d+(?:路|口)/g,'').match(/(\d+)(?:个|路|口)(?!.*(?:口|路))/)?.[1]
      const number=quantity??(prev.endsWith('双')?2:1)
      if(old&&removalVerb.test(prev)){issues.add(badRemoval);continue}
      if(/不要|不需要|无需|不用/.test(prev))continue
      const fmt=formatOf(after),list=rates(after)
      const voltsText=prev.replace(/(?:USB)?5V供电/g,'')+' '+after
      const levels=type==='uart'&&+number>1&&/分别|依次/.test(voltsText)&&!/跟随|外部参考|VREF|自适应/.test(voltsText)?
        [...voltsText.matchAll(/(\d+(?:\.\d+)?)V/g)].map(m=>+m[1]):[]
      if(levels.length>1&&levels.length!==+number)issues.add('请核对 TTL 口数量及各口的电平。')
      const level=type==='uart'&&levels.length<2?levelOf(voltsText):null
      const indices=ports.flatMap((p,j)=>p.type===type?[j]:[])
      const adding=/增加|再加|追加|新增|多加|加上|另加|加\d+(?:个|路|条)/.test(prev)
      const updateNamed=indices.length===1&&ports[indices[0]].rate==null&&!prev&&list.length===1&&
        (type==='can'||new Set(ports.map(e=>e.type)).size>1&&ports.every(e=>e.rate==null))
      if(!old&&indices.length&&(updateNamed||/^(?:口)?(?:用|为|跑|是|改为|设为|都是|都用|均为|波特率|速率|电平|都要)/.test(after))&&
          !adding&&(quantity!=null||!prev||prev==='其中'||prev==='这路')&&(list.length||level!=null||fmt)){
        const all=/^(?:口)?(?:都|均)/.test(after)
        if((!all&&indices.length!==1)||(quantity!=null&&+number!==indices.length)||list.length>1||levels.length>1)
          issues.add('重复提及的同类端口有歧义，请用 P1、P2 等端口号给出参数。')
        else for(const idx of indices)settings.push({index:idx,rate:list[0],format:fmt,level})
        continue
      }
      const assigned=old&&target?index:old&&indices.length===1&&!adding?indices[0]:null
      const current=assigned!=null?ports[assigned]:null
      if(!list.length&&/支持|静默|只听|监听|上电|终端|活动灯|标准帧|扩展帧/.test(after)&&!fmt&&
        (ports.some(p=>p.type===type)||items.some(v=>v!==token&&v[0]===token[0])))continue
      if(!list.length&&globalRate&&type!=='can')list.push(globalRate)
      if(!list.length){
        if(!i&&!prev.match(/路|口/) && ports.some(p=>p.type===type)&&/^(?:支持|终端|只听|跳帽|速率不变)/.test(after))continue
        const residual=after.replace(/(?:USB)?5V(?:直流)?供电|(?:\d+(?:\.\d+)?)V|8[NEO][12]|120Ω|2\.0[AB]|\d+路/g,'')
        if(/(?:\d{2,}|\d*[.]\d+|\d(?:BPS|BAUD|波特|BIT))|(?:波特率|速率)(?:改为|设为|为|是|用)?(?:高|低|中|可调|自选|可配)/.test(residual)){
          issues.add('请明确 '+token[0]+' 的速率及单位。')
          continue
        }
      }
      if(!list.length&&current&&(current.type===type||current.type!=='can'&&type!=='can'))list.push(current.rate)
      if(assigned!==null&&+number>1){issues.add('指定端口后请逐一修改。');continue}
      if(+number>4||+number<1||list.length>1&&list.length!==+number){issues.add('请核对端口数与各口速率。');continue}
      if(old&&assigned===null&&indices.length>1&&!adding){
        issues.add('有多个同类接口，请用 P1、P2 等端口号指定修改对象。');continue
      }
      for(let k=0;k<+number;k++){
        const format=fmt??(type!=='can'&&current?.format)
        const volts=levels[k]??level??current?.level
        const entry={type,...(list.length?{rate:list[k]??list[0]}:{}),...(format?{format}:{}),...(type==='uart'&&volts!=null?{level:volts}:{})}
        carryCriteria(current,entry)
        if(current?.connector)entry.connector=current.connector
        if(current?.type===type&&current?.terminationOhm!=null)entry.terminationOhm=current.terminationOhm
        if(type==='uart'&&volts===3.3&&current?.targetRef)entry.targetRef=true
        if(type==='uart'&&current?.txHiZ!=null)entry.txHiZ=current.txHiZ
        if(current?.peer&&(current.type===type||bound.has(assigned)))entry.peer=current.peer
        if(assigned!==null)edit(assigned,entry,{type,rate:entry.rate,format:fmt,level})
        else{ports.push(entry);touched=true}
      }
    }
  }
  if(distributed){
    const group=ports.filter(e=>!distributed.serial||e.type!=='can')
    const unknown=group.filter(e=>e.rate==null)
    const targets=group.length!==distributed.rates.length&&unknown.length===distributed.rates.length?unknown:group
    if(targets.length!==distributed.rates.length)issues.add('请按端口顺序逐个给出速率。')
    for(const [i,e]of targets.entries()){
      if(e.rate&&e.rate!==distributed.rates[i])issues.add('同一端口存在两个不同的速率。')
      e.rate=distributed.rates[i]
    }
  }
  for(const {rate,format} of detached){
    if(ports.length!==1){issues.add('请把速率或字符格式写在对应端口后面。');continue}
    if(old)edit(0,{...ports[0],...(rate?{rate}:{}),...(format?{format}:{})})
    else settings.push({index:0,rate,format})
  }
  for(const {value,all,count}of levelsOutside){
    const logic=ports.map((e,i)=>e.type==='uart'?i:-1).filter(i=>i>=0)
    if(!logic.length||logic.length>1&&!all||count&&count!==logic.length)
      issues.add('请在每个逻辑串口后分别写明电平。')
    else for(const index of logic)settings.push({index,level:value})
  }
  applySettings(ports,settings,issues)
  if(commonFormat||globalRate){
    const format=formatOf(commonFormat??'')
    for(const [i,e]of ports.entries())if(e.type!=='can'){
      if(!old&&(format&&e.format&&format!==e.format||globalRate&&e.rate&&globalRate!==e.rate))
        issues.add('串口通用设置与个别端口不一致。')
      edit(i,{...e,...(format?{format}:{}),...(globalRate?{rate:globalRate}:{})})
    }
  }
  if(removed.size)touched=true
  for(const i of removed)if(requested.has(i))issues.add('同一口不能同时删除和改参数。')
  for(const {count,serial}of totals){
    if(ports.filter((e,i)=>!removed.has(i)&&(!serial||e.type!=='can')).length!==count)issues.add('声明的端口总数与逐路需求不一致。')
  }
  if(touched)put('links',ports)
}
export function parseHub(raw,{readLocks,isRevision,prior}){
  const out={auto:true,hub:true},issues=new Set(),refs=new Set()
  const bound=new Set()
  const source=clauses(scopeChanges(tidy(raw),prior?.hub,issues),issues,isRevision)
  const supply=supplyTerms(source,issues,{isRevision,prior})
  if(supply.external5V!==undefined)out.external5V=supply.external5V
  const power=domainTerms(supply.text,issues)
  const gates=txTerms(power.text,issues)
  const driver=driverTerms(gates.text,issues,prior?.hub)
  const ends=termTerms(driver.text,issues)
  const socket=connectorTerms(ends.text,issues)
  const t=preserveSlots(namedRevision(socket.text,prior?.hub,issues,bound),prior?.hub,issues)
  const put=(k,v)=>{
    if(Object.hasOwn(out,k)&&!same(out[k],v))issues.add('条件矛盾，请核对 '+k+'。')
    out[k]=v;return ''
  }
  let clean=readMounting(readSupport(readLayers(t,put,issues),put,issues,prior?.hub),put,issues)
  const take=(re,fn)=>{clean=clean.replace(re,(...m)=>{fn(...m);return ','})}
  const mm=(n,u)=>Number((+n*(u==='CM'?10:1)).toFixed(6))
  if(/(?<!不|无需|不要|不必)(?:紧凑|尽可能小|尽量小|越小越好|能小就小|占地最小|最小尺寸|尽量缩小)/.test(t))put('compact',true)
  const cap='(?:不超过|不大于|至多|最多|最大(?:为|是)?|只有|只能有|顶多|上限(?:是|为)?|小于等于|不能超过|≤|<=|限制在|控制在|装进|放进|放入|塞进|装入)'
  take(new RegExp('('+cap+')?(\\d+(?:\\.\\d+)?)(MM|CM)?[X×*乘](\\d+(?:\\.\\d+)?)(MM|CM)((?:范围|的空间|的区域)?(?:以内|之内|内))?','g'),
    (_,before,a,u,b,v,after)=>{
      const max=!!(before||after)
      put(max?'maxWidthMm':'widthMm',mm(a,u??v));put(max?'maxHeightMm':'heightMm',mm(b,v))
    })
  let longest
  take(new RegExp('(板宽|板高|宽度|高度|横向|纵向|长边|短边|宽|高)('+cap+'|设为|做成|是|为|:|=)?(\\d+(?:\\.\\d+)?)(MM|CM)(以内|之内)?','g'),
    (_,axis,verb,n,u,after)=>{
      const max=!!after||new RegExp('^'+cap+'$').test(verb)
      const wide=/宽|横向|长边/.test(axis)
      if(/长边|短边/.test(axis)&&!max){issues.add('精确板框请写作宽 × 高并加单位。');return}
      put(max?(wide?'maxWidthMm':'maxHeightMm'):(wide?'widthMm':'heightMm'),mm(n,u))
      if(axis==='长边')longest=mm(n,u)
    })
  if(longest&&!out.maxHeightMm)put('maxHeightMm',longest)
  if(longest&&out.maxHeightMm>longest)issues.add('短边上限不能大于长边上限。')
  if(/(?:板框|板宽|板高|宽度|高度|长边|短边|板子宽|板子高|宽|高)(?:尺寸|最大|最多|不大于|不超过|至少|为|是|≤|<=|:|=)*\d|(?:长边|短边|宽度|高度|宽|高)(?:大于|小于|必须小于|必须大于)\d/.test(clean.replace(/高(?:阻|速)/g,'')))
    issues.add('请给出明确板框和单位，例如 100 × 70 mm 或宽不超过 10 cm。')
  take(/(?:预算|成本|单板物料)(?:不超过|低于|在|控制在|上限|不高于|最多|改为|改到|为|≤|<=|:)?[¥￥]?(\d+(?:\.\d+)?)(?:元|CNY)?|(\d+(?:\.\d+)?)(?:元|CNY)/g,(_,a,b)=>put('budgetCny',+(a??b)))
  take(/(\d+)(?:片板|套|块板|PCS)/g,(_,a)=>put('quantity',+a))
  take(/(FLASH|SRAM|RAM|接收缓冲|接收缓存|缓存)(?:区|容量|至少|不少于|改为|增至|加到|改成|不低于|为|:|=)*(\d+)(KI?B|K|B|字节)/g,
    (_,type,n,unit)=>{const ram=/RAM|FLASH/.test(type);put(ram?type==='FLASH'?'flashKB':'ramKB':'bufferBytes',+n*(unit[0]==='K'?1024:1)/(ram?1024:1))})
  take(/(?:失联|断联|超时|断开|掉线|无心跳|心跳超时)(?:后|时间|改为|改到|为|超过|设为|:|=)*(\d+(?:\.\d+)?)(MS|S|秒)/g,(_,n,u)=>put('idleMs',+n*(u==='MS'?1:1000)))
  take(/(\d+(?:\.\d+)?)(MS|S|秒)(?:内)?(?:没收到|没有|无|没)(?:收到)?心跳/g,(_,n,u)=>put('idleMs',+n*(u==='MS'?1:1000)))
  const no='(?:不需要|不装|不用|不带|不要|无需|无|取消|移除|去掉|关掉|关闭|不接|禁用)(?:所有|全部|任何)?'
  for(const [k,words] of [['armKey','许可键|按键|按钮'],['indicator','状态灯|许可灯|状态指示灯'],
    ['activity','(?:独立)?活动灯|收发指示灯|每口指示灯|每路指示灯'],['termination','(?:可跳选|可选|跳帽|独立)?(?:120Ω)?终端(?:电阻)?|120Ω端接'],['silent','硬件静默|硬件只听']]){
    for(const m of t.matchAll(new RegExp('('+no+')?(?:每口|每路|各口)?(?:'+words+')','g')))put(k,!m[1])
  }
  if(isRevision&&/(?<!去掉|取消|不要|不用|无需|无)跳帽端接/.test(t))put('termination',true)
  if(/高阻|三态|释放(?:输出|发送脚|TX)|关断(?:TX|发送脚)|自动断开(?:串口|发送|TX)|自动关断(?:串口|发送|TX)|独立(?:门控|禁用|关闭)(?:TX|发送)/.test(t)){
    if(/高阻(?:接收(?!正常|保持|不受|常开|继续|仍|也要)|输入)|(?:RX|接收|输入)(?:口|脚|端)?(?:为|要|需|保持)?高阻|(?:RS(?:485|422|232)|CAN)(?:口|总线)?(?:发送|TX)?(?:要|需|必须)?高阻/.test(t))
      issues.add('独立高阻选项仅针对 TTL 发送脚，接收常开。')
    else put('txHiZ',!/(?:取消|去掉|不要|不需要|不用|关闭)(?:TTL|UART|逻辑串口)?(?:发送|TX)?(?:自动)?(?:高阻|三态|独立门控)/.test(t))
  }
  if(/(?:只要|只留|只装|只需|只用|要|带|有|配|[,、。])(?:一|1)(?:个|颗|盏)(?:状态|指示)?灯(?!每|各)/.test(t)){
    put('indicator',true);put('activity',false)
  }
  if(edgeOrder(t,issues)||/按(?:照)?(?:上述|给定|输入|需求|原文|原有)?顺序|从左(?:到|至)右|(?:顺序|左右)(?:必须|保持|别|不要|不能|不许)(?:不动|不变|换|动|变|改变)/.test(t))put('ordered',true)
  if(new RegExp(no+'(?:指示)?灯').test(t)){put('indicator',false);put('activity',false)}
  if(/常规布局|不优化|普通布线/.test(t))put('tidy',false)
  else if(/优化|美化|整齐|规整|对齐/.test(t)){put('tidy',true);if(isRevision)put('refine',true)}
  const rest=t.replace(new RegExp(no+'(?:隔离|CANFD|屏幕|无线|蓝牙|电池|硬件流控)','g'),'')
  for(const m of rest.matchAll(/(\d+(?:\.\d+)?)V(?:直流)?(?:输入供电|供电|电源输入)|(?:输入电源|电源输入|供电电压|输入电压|电源|供电)(?:是|为|用|改为|改到)?(\d+(?:\.\d+)?)V/g))
    if(+(m[1]??m[2])!==5)issues.add('本板供电仅支持 USB 5 V 或外接稳压限流 5 V。')
  if(/(?:^|[^\d.])(?:[6-9]|[1-9]\d+)(?:\.\d+)?V(?:电源|输入|输出|转|转为|直流|交流|接入|供电|电平|[,。;、]|$)/.test(rest))
    issues.add('本板仅支持 5 V 供电。目标板参考电压为 1.8 至 5 V。')
  if([...rest.matchAll(/(\d+(?:\.\d+)?)V/g)].some(m=>Number(m[1])>5))
    issues.add('通信板的 USB 和外接电源均为 5 V，目标逻辑参考电压不得超过 5 V。')
  if(/(?:逻辑电平|电平转换|电平(?:是|为)?[\d.]+V|[\d.]+V电平)/.test(rest)&&!/TTL|UART/.test(rest)&&!prior?.hub?.io?.some(p=>p.type==='uart'))
    issues.add('请明确需要转换逻辑电平的 TTL 端口。')
  if(/(?:4|四)(?:根)?线(?:制|式)?(?:的)?RS485|RS485(?:为|用|是|要|接口|采用|[,、]){0,3}(?:4|四)(?:根)?线|(?:2|两|二)(?:根)?线(?:制|式)?(?:的)?RS422|RS422(?:为|用|是|要|接口|采用|[,、]){0,3}(?:2|两|二)(?:根)?线/.test(rest))
    issues.add('RS-485 仅支持两线半双工，RS-422 仅支持两对差分线全双工。')
  if(/停止位|(?:奇|偶)校验(?:位)?[,、]?8N|可调速率|速率可调|波特率可切换/.test(rest))
    issues.add('请给出固定速率和受支持的串口格式 8N1、8N2、8O1 或 8E1。')
  if(/ESD保护|静电保护|防静电|瞬态抑制|外置TVS/.test(rest))issues.add('仅 USB 和 CAN 口配置专用外置 ESD 器件，其他接口与系统级防护尚未验证。')
  if(/收发灯(?:分开|独立|各|分别)|分开发送和接收|收发分开(?:的)?(?:灯|指示)|(?:收发|TX和RX|TX、RX)(?:各|分别)(?:有|带|一|1|个|盏|单独|独立|两|2)*(?:灯|指示灯)|只监听不发|监听不发|不允许发送|禁止发送|永不发|[4-9]路(?:独立)?串口|[5679]个?数据位|1\.5个?停止位|双工切换|信号发生|电平自动识别|波特率自适应|波特率可调|动态改速|动态设置|任意波特率|示波器|波形|硬件采样|过流保护|过压保护|限流保护|自动波特率|CAN-?FD|CANXL|CANOPEN|J1939|LIN(?!K)|FLEXRAY|GPIB|ETHERCAT|PROFIBUS|RS449|RS423|RS530|隔离|不共地|非共地|独立地|高压|市电|车载|车规|OBD|汽车|工业现场|浪涌|防雷|保护等级|热插拔|供电输出|给目标板供电|外接电源|电池|USB[-_]?C|TYPE-?C|原生USB|USB主机|USBHID|虚拟串口|免驱|蓝牙|无线|WI-?FI|以太网|MODBUS|转发|路由|网关|互转|自动桥接|透明桥接|自动应答|硬件流控|RTS|CTS|总线互联|菊花链|端口桥接|RS422半双工|半双工RS422|全双工RS485|RS485全双工|RS485四线|四线RS485|总线供电|板载存储|掉电|板载显示|屏幕|SD卡|无损|不丢|满速|满载|自动识别波特率|自动检测波特率|硬件时间戳|纳秒|微秒精度|远程帧|只收不发|永久只读|只接收|[5679][NEO][12]|8[MS][12]|SPI|I2C|ADC|PWM|继电器|逻辑分析仪|电机|传感器/.test(rest))
    issues.add('仅支持共地低压研发台架的 USB-B 分口调试。不能省略未支持的电气、协议或吞吐条件。')
  if(/STM32|ESP32|ATMEGA|CH32|CH34\d|TCAN\d|THVD\d|MAX\d|MCP\d|SP32\d|SN65HVD|ISO\d|TRS\d|TXU\d/.test(t))issues.add('通信台按功能约束自动选型，暂不接受固定芯片。')
  if([...t.matchAll(/(\d+(?:\.\d+)?)Ω/g)].some(m=>+m[1]!==120))issues.add('差分端接支持跳选 120 Ω。RS-422 接收端 100 Ω 请按端口另写一句。')
  if(/(?:无|不要|取消|移除|去掉|不用|不接)(?:USB|电脑|供电|共地)/.test(t))issues.add('需要 USB 连接电脑并给通信桥供电，全板共地。')
  if(/传统串口|普通串口|差分串口(?!RS)|(?:和|加|及|与|另外|还有)(?:\d+(?:个|路))?串口(?:[,;。]|$)/.test(rest)&&
    !/(?:串口)(?:的)?(?:数据|速率|消息|格式)/.test(rest))
    issues.add('请明确额外串口的信号制式，例如 RS-232、两线 RS-485 或 3.3 V TTL。')
  if(/(?:不发送|没发送|未发送|每帧结束|发完|发完一帧|空闲)(?:时|后|就|立即|自动|TX|发送端?){0,6}(?:高阻|三态)/.test(t))
    issues.add('TTL 可在未许可时高阻，许可期间保持输出，不支持按每帧切换。')
  if(/可变电平|可调电平|切换电平|电平可调/.test(t)&&!/跟随|外部参考|VREF/.test(t))
    issues.add('请写明由对端提供逻辑参考电压，或指定固定电平。板上没有电平选择开关。')
  hardLimits(rest,issues)
  const bindings=new Map(),aliases=new Map(),removed=new Set()
  readLinks(byEndpoint(portWords(clean),prior?.hub,issues,bindings,aliases),prior?.hub,put,issues,bound,removed)
  for(const [i,{type,peer}]of bindings){
    if(out.links?.[i]?.type===type)out.links[i].peer=peer
    else issues.add('不能唯一确定 '+peer+' 的端口，请分别写清接口。')
  }
  if(driver.apply){
    const next=driver.apply(out.links??prior?.hub?.links)
    if(next)out.links=next
  }
  if(socket.apply){
    const next=socket.apply(out.links??prior?.hub?.links)
    if(next)out.links=next
  }
  for(const e of out.links??[])if(e.targetRef&&e.level!==3.3)delete e.targetRef
  if(power.apply)power.apply(out,prior?.hub,aliases)
  if(gates.apply)gates.apply(out,prior?.hub,aliases)
  else if(out.txHiZ!=null&&out.links&&prior?.hub)for(const e of out.links)delete e.txHiZ
  if(ends.apply)ends.apply(out,prior?.hub,aliases)
  else if(out.termination!=null&&out.links&&prior?.hub)for(const e of out.links)delete e.terminationOhm
  validateModes(t,out.links??prior?.hub?.links,issues,out)
  explicitGating(t,out.links??prior?.hub?.links,issues)
  // Apply all P-indexed attributes before renumbering the surviving ports.
  for(const i of [...removed].sort((a,b)=>b-a)){
    if(!same(prior.hub.links[i],out.links[i]))issues.add('P'+(i+1)+' 不能同时删口和更改接口参数。')
    out.links.splice(i,1)
  }
  const locks=lockText(t,prior?.hub,out,issues)
  readLocks(locks.replace(/(?:优化|美化|规整)(?:布局(?:和|与|、)?)?(?:布线|走线)/g,''),refs,issues,put,isRevision)
  if(removed.size&&(out.lockRoutes||[...refs].some(ref=>/^J[12][1-4]$/.test(ref)&&Number(ref.at(-1))>Math.min(...removed))))
    issues.add('删除端口会移动或重新编号已锁定的接口或走线。请明确指定原位替换。')
  if(refs.size)out.lockRefs=[...refs].sort()
  if(!issues.size)try{parameters(out,prior?.hub?{spec:prior}:null)}catch(e){issues.add(e.message)}
  if(issues.size)return {unsupported:[...issues]}
  // Preserve the serialized order used by existing host requests and receipts.
  const {auto,hub,lockRoutes,lockRefs,...values}=out
  return {auto,hub,...(lockRoutes?{lockRoutes}:{}),...(lockRefs?{lockRefs}:{}),...values}
}
export function hubPrompt(revision){
  return ['只返回 JSON。USB 串行调试台用 auto:true, hub:true。links 按输入顺序展开为 {type,rate}，type 为 can、485、422、232、uart 字符串。未写速率时不传 rate，明示则换成 bit/s。',
    '串口按原文给 format，8N1、8N2、8E1、8O1。仅明确 TTL 电平时给 level 数字 1.8、2.5、3.3、5 或 ref（外部参考）。不猜器件或默认值。',
    '单口明示的 RS485 收发器共模输入要求 ±X V 写入相应 links 条目的 cmV:X。485 或 422 选缓边沿给 slowEdge:true，差分输出上升和下降时间下限明确给出时写 edgeNs（ns）。',
    '明确信号口需要直接拧线或螺钉端子时在相应 links 条目给 connector:"screw"，明确保留排针时给 connector:"header"。仅支持 3.5 mm 螺钉式或 2.54 mm 直排针。',
    '只在明确指名设备与特定端口时，在对应 links 对象上传 peer，如 PLC、HMI、打印机、控制器。改速率保留原来的 peer。',
    '要求尽量紧凑才传 compact:true。明确上限传 maxWidthMm / maxHeightMm，确切宽高传 widthMm / heightMm。',
    '明确本板逻辑由外部稳压限流 5 V 供电、USB 仅供通信桥时，给顶层 external5V:true。改回 USB 单线供电给 external5V:false。普通初版 USB 供电、目标板独立供电和 TTL 5 V 均不写这个字段。',
    '仅当 3.3 V 逻辑串口的目标板独立供电或可单独断电时，在对应 links 项加 targetRef:true。改回直连要删除该字段。其他 TTL 电平已有目标板参考脚，不重复给出。',
    '所有 TTL 发送统一按许可高阻、接收常开用顶层 txHiZ:true。若单独指定端口，在相应 links 项上给 txHiZ，未许可时高阻为 true，只用跳帽断开 TX 为 false。全局与逐口不能并写。',
    '整板统一的端接用顶层 termination。按口给出时只在对应 links 项写 terminationOhm，0 表示中间节点不装，120 表示跳选 120 Ω，100 仅支持 RS-422 接收端。不能与整板字段并写。',
    '用户明确要求绝缘垫圈或圆形支承外径时给 supportMm，明确单侧或径向余量才给 supportMarginMm，单位 mm。',
    '按需给 ordered、activity、armKey、indicator、termination、silent、idleMs、bufferBytes、flashKB、ramKB、budgetCny、quantity、layerCount、widthMm、heightMm、maxWidthMm、maxHeightMm、compact、drillMm、cornerRadiusMm、tidy、refine、lockRefs、lockRoutes。',
    revision?'只提取改动，改变端口时给出完整端口数组。':'仅给明示字段。','不支持的要求放 unsupported。'].join('\n')
}
