// Supply topology is separate from the nominal logic voltage. A 3.3-V
// peer can still require its own VCCB, two RX/TX buffers and a fourth pin.
import {numbered,peerNames} from './lab-terms.mjs'

const port='(?:P[0-9]+|J[0-9]+|第[0-9]+(?:口|路)|'+numbered+'|'+peerNames.join('|')+')'
const scoped=new RegExp('^(?:把|将|给|让)?('+port+'(?:[、和与及]'+port+'){0,3})(?:的)?(?:TTL|UART|逻辑)?(?:接口|串口|端口|口)?')
const group=/^(?:(全部|所有|每路|各路)|([1-9][0-9]*)(?:路|个|块))?(?:TTL|UART|逻辑串口)?(?:口|端口|接口)?/
const prefix=/^(?:的|都|均|也|要|需|要求|需要|采用|用|使用|改用|换成|改成|改为|改回|恢复成|恢复|换回|选用|设置为|通过|由){0,6}/
const peer='(?:目标板|对端|外板|设备端|被测板)'
const supplyState='(?:供电|电源|上下电|上掉电|上电|掉电|断电|开关机)'
const independent='(?:分别|分开|分时|异步|独立|单独|各自)'
const relationship='(?:'+peer+'(?:(?:和|与|跟)本板)?|(?:本板)?(?:和|与|跟)'+peer+'|(?:与|跟|和)?本板|两端|双方)'
const separate=relationship+'?(?:可|可以|能|可能|需要|会|要|是|有)?'+independent+supplyState
const sequence=relationship+'(?:可能|可以|可|会)?(?:先|后|先行|提前|延后)(?:上电|掉电|断电)'
const unpowered=peer+'(?:要求|需要)?(?:可|可以|能|可能|允许|会|有时)?(?:单独|独立)?(?:关闭电源|关闭供电|切断供电|断电|掉电|不供电|不上电|无电)'
const external=peer+'(?:的)?(?:参考电源|参考供电|逻辑电源|提供REF|提供参考电源|为REF供电)'
const reference='REF(?:接|来自|由)'+peer+'(?:供电|提供|逻辑电源)?'
const remote=new RegExp('^(?:'+[separate,sequence,unpowered,external,reference,'(?:使用)?外部独立电源'].join('|')+')$')
const direct=/^(?:(?:3[.]3V)?(?:逻辑|串口|TTL)?直连(?:主控)?|(?:无需|不带|不接|不要|不用|无|不提供|不能提供|不允许接|不引出|不加)(?:外部)?(?:V?REF|参考电源)(?:脚|引脚)?)$/
const supply=new RegExp([independent+supplyState,sequence,unpowered,external,reference,
  peer+'(?:由|使用|从|接|用|是|不|未|无)?(?:本板|本机|USB|外部)?'+supplyState].join('|'))
const unsafe=new RegExp('(?:给|为|向)'+peer+'(?:提供|输出|送)(?:电源|电压|电|[0-9.]+V)|(?:给|为|向)'+peer+'供电|'+
  peer+'(?:电源)?(?:由|使用|用|从|接)(?:USB|本板|本机|调试板|联调板|此板|这块板)(?:供电|取电|输出|送电|提供|[0-9.]+V)|'+
  '带电插拔|热插拔|反向供电|反灌|倒灌|零漏电|反向截止|反向阻断')
// Keep the bus and speed for readLinks when a single logic port and its
// power constraint appear in one clause. An ambiguous group still fails.
const attached=new RegExp('((?:TTL|UART)(?:[0-9.]+V)?(?:[0-9]{4,6})?(?:8[NEO][12])?)(?='+peer+'(?:可|会|能|独立|先|后|异步|单独))','g')
const invalid='请单独写清逻辑口的供电关系，例如“P2 目标板独立供电”。本板不能给外设供电。'
export function domainTerms(raw,issues){
  if(unsafe.test(raw))issues.add('不能从本板给外设供电，未保证热插拔或任何上下电瞬态下的反灌保护。')
  const rules=[]
  const text=raw.replace(attached,'$1,').split(/([,;。])/).map(chunk=>{
    const noRef=/(?:无需|不带|不接|不要|不用|无|不提供|不能提供|不允许接|不引出|不加)(?:外部)?(?:V?REF|参考电源)/.test(chunk)
    if(!supply.test(chunk)&&!chunk.includes('直连')&&!noRef)return chunk
    const tag=chunk.match(scoped),all=tag?null:chunk.match(group)
    const rest=chunk.slice((tag??all)[0].length).replace(prefix,'')
    const ref=remote.test(rest)
    if(!ref&&!direct.test(rest)){
      if(noRef||supply.test(chunk)||tag&&/直连(?:主控)?$/.test(chunk))issues.add(invalid)
      return chunk
    }
    rules.push({names:tag?.[1].split(/[、和与及]/),all:!!all?.[1],count:Number(all?.[2]??0),ref})
    return ''
  }).join('')
  if(!rules.length)return {text}
  return {text,apply(out,prior,aliases){
    const list=structuredClone(out.links??prior?.links??[])
    const used=new Map()
    for(const rule of rules){
      const indices=rule.names?rule.names.map(name=>{
        const n=name.match(/^(?:P|J1|第)([1-9])(?:口|路)?$/)
        return n?+n[1]-1:aliases.get(name)??list.findIndex(e=>e.peer===name)
      }):list.flatMap((e,i)=>e.type==='uart'?[i]:[])
      if(!indices.length||!rule.names&&!rule.all&&indices.length!==(rule.count||1)){
        issues.add('供电方式无法对应逻辑口，请逐口指定 P 编号。')
        continue
      }
      for(const i of indices){
        const e=list[i]
        if(e?.type!=='uart'){issues.add('目标板参考电源只适用于已经声明的 TTL 口。');continue}
        if(used.has(i)&&used.get(i)!==rule.ref)issues.add('P'+(i+1)+' 的直连和独立供电要求冲突。')
        used.set(i,rule.ref)
        if(e.level!==3.3){
          if(!rule.ref)issues.add('直连仅适用于已明确 3.3 V 的共地 TTL 口。')
          continue
        }
        if(rule.ref)e.targetRef=true
        else delete e.targetRef
      }
    }
    out.links=list
  }}
}
