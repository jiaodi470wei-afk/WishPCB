import {peerNames} from './lab-terms.mjs'

// Only complete clauses about connector hardware are consumed. Keep the
// words describing speed, protocol and supply for the rest of the parser.
const target='(?:(?:RS)?(?:422|485|232)|经典CAN|CAN|TTL|UART|逻辑|差分|P[1-4]|J1[1-4]|信号|外部信号|通信|通讯|'+peerNames.join('|')+')'
const subject=new RegExp('^(?:把|将|给|对)?(全部|所有|每个|各个|每路|各路)?('+target+'(?:(?:、|和|与|及|\\+)'+target+')*)(?:串口|总线|口|接口|端口|通道|线缆|的)?')
const begin=/^(?:(?:的|改成|改为|改用|换成|换为|换用|设置为|要|需|都|均|也|全部|用|采用|使用|配上|配|选|留|保留|还是|保持|选择|现场|直接|允许|可以|支持|把|将|能|可|线缆|电线|线材|导线|裸线|线头|接线|线|接口|端口|端子|:|=)){0,12}/
const screw=/^(?:3\.50?MM(?:的|间距|脚距)?(?:的)?)?(?:(?:螺钉|螺丝)(?:式)?(?:接线|压线|接线式)?端子(?:排)?|拧紧|锁线|螺钉压线|螺丝压线|螺钉固定|螺丝固定)$/
const pins=/^(?:2\.54MM(?:的|间距|脚距)?(?:的)?)?(?:单排|直插|直|单排直)?(?:排针|直针)$/
const names={CAN:'can',经典CAN:'can',TTL:'uart',UART:'uart',逻辑:'uart'}
const all=/^(?:信号|通信|通讯|外部信号)$/
const applies=(name,e,i)=>all.test(name)||name==='差分'&&['485','422','can'].includes(e.type)||
  name==='P'+(i+1)||name==='J'+(11+i)||name===e.peer||(names[name]??name.replace(/^RS/,''))===e.type
export function connectorTerms(text,issues){
  if(!/拧紧|螺钉端子|螺丝端子|螺丝式|螺钉式|螺[丝钉](?:接线|压线|固定)|锁线|排针|直针/.test(text))return {text}
  const rules=[]
  const rest=text.split(/([,;。])/).map(chunk=>{
    if(!/拧紧|螺[钉丝]|锁线|排针|直针/.test(chunk))return chunk
    if(!/端子|拧紧|锁线|排针|直针|压线|螺[丝钉]固定/.test(chunk))return chunk
    if(/^(?:无需|不要|不需要|不用)(?:使用|用|装)?(?:螺丝端子|螺钉端子|接线端子|直角排针)$/.test(chunk))return chunk
    const amount=chunk.match(/^([1-9])(?:个|路)(?=信号|通信口|通讯口|外部信号|差分)/)
    if(amount)chunk=chunk.slice(amount[0].length)
    const tag=chunk.match(subject)
    const raw=chunk.slice(tag?.[0].length??0)
    const clause=raw.replace(begin,'')
    const connector=screw.test(clause)?'screw':pins.test(clause)?'header':null
    if(!connector){
      issues.add('请另起一句指定信号口的接头，例如“差分口用螺钉端子，TTL 保留排针”。目前仅支持 3.5 mm 螺钉式或 2.54 mm 单排直针。')
      return chunk
    }
    const tags=tag?.[2].split(/、|和|与|及|\+/)??[]
    rules.push({tags,connector,count:amount?+amount[1]:null,every:!!amount||!!tag?.[1]||/^(?:全部|都|均)/.test(raw)})
    return ''
  }).join('')
  if(!rules.length)return {text}
  return {text:rest,apply(links){
    if(!links?.length){issues.add('指定接头时需先说明端口类型。');return}
    const chosen=new Map(),result=structuredClone(links)
    for(const {tags,connector,every,count} of rules){
      for(const name of tags.length?tags:['信号']){
        const match=result.map((e,i)=>applies(name,e,i)?i:-1).filter(i=>i!==-1)
        if(count!=null&&count!==match.length)issues.add('接头数量与已定义的信号端口不一致。')
        if(!match.length||match.length>1&&!every&&!all.test(name)&&name!=='差分'){
          issues.add('接头要求未对应唯一的接口。请指定 P 编号、对端设备名，或明确写所有同类口。')
          continue
        }
        for(const i of match){
          if(chosen.has(i)&&chosen.get(i)!==connector)issues.add('P'+(i+1)+' 的接头条件相互冲突。')
          chosen.set(i,connector)
          result[i].connector=connector
        }
      }
    }
    return result
  }}
}
