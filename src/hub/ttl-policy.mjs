// The ARM command permission is shared. The physical TX path, in contrast,
// is chosen separately per logic port. A manual link is not an OE gate.
import {usesReference} from './catalog.mjs'
import {peerNames,numbered} from './lab-terms.mjs'

export const explicitTx=t=>t.links.some(e=>Object.hasOwn(e,'txHiZ'))
export function localPolicy(t){
  if(!explicitTx(t))return ''
  const names=gated=>t.io.filter(e=>e.type==='uart'&&!!e.txHiZ===gated).map(e=>'P'+(e.i+1)).join('、')
  const a=names(true),b=names(false)
  return (a?a+' 未许可时 TX 自动高阻，RX 常开。':'')+
    (b?b+' 只靠拔掉 TX 跳帽物理断开发送，短接时仍可能驱动。':'')+
    '各口共用发送许可。'+(t.io.some(usesReference)?'REF 由目标板供电。':'')
}

const endpoint='(?:P[0-9]+|J[0-9]+|第[0-9]+(?:口|路)|'+numbered+'|'+peerNames.join('|')+')'
const scope=new RegExp('^(?:把|将|给|让)?('+endpoint+'(?:[、和与及]'+endpoint+'){0,3})(?:的)?(?:TTL|UART|逻辑)?(?:串口|口)?')
const action=/高阻|三态|浮空|悬空|(?:断开|关断|切断|释放)(?:TX|发送)|(?:TX|发送)(?:端|线|脚)?(?:手动|自动)?(?:断开|关断|切断)|(?:TX|发送)跳(?:线)?帽/
const wrongState=/(?<!未|没|无|取消|失去|撤销|收回|没有|尚未|解除|(?:未|无|取消|失去|撤销|收回|没有|尚未|解除)发送)(?:许可|授权|使能)(?:生效)?(?:时|后|期间)(?:让|将|保持|自动|要求|默认|必须|要|应|使|TX|发送线|发送脚|发送端|发送|为|进入){0,5}(?:高阻|三态|浮空|悬空)/
const prefix=/^(?:(?:的|也|就|仅需|要|需|需要|请|应|改为|改成|改用|换成|设置为|设为|保持|保留|采用|使用|都|均)){0,5}/
const release=String.raw`(?:在)?(?:上电|复位|启动|未许可|未授权|没授权|禁用|禁止发送|禁发|失联|断联|无许可|撤销(?:发送)?许可|撤销(?:发送)?授权|超时|断连|掉线)(?:(?:、|或|和|及)(?:上电|复位|启动|未许可|未授权|没授权|禁用|禁止发送|禁发|失联|断联|无许可|撤销(?:发送)?许可|撤销(?:发送)?授权|超时|断连|掉线)){0,5}(?:时|后|期间)?`
const tx='(?:TX|发送端|发送脚|发送线|发送)'
const high=new RegExp('^(?:'+release+tx+'|'+tx+'(?:'+release+')?)(?:自动|必须|保持|为|进入|要|需|默认|应|立即){0,4}(?:高阻|三态)$')
const disconnect=new RegExp('^(?:'+release+')?(?:自动)?(?:释放|关断)'+tx+'$')
const manual=new RegExp('^(?:'+tx+')?(?:只|仅|仍|仍然)?(?:靠|通过|用|由|使用|采用)?(?:手动|人工|物理)?(?:拔掉|拔下|拔除)?(?:TX|发送)?跳(?:线)?帽(?:手动|物理)?(?:断开|控制|切断|隔开|断开控制|控制断开)(?:'+tx+')?$')
const cancel=new RegExp('^(?:(?:取消|关闭|去掉|不用|不需要|不要)(?:'+tx+')?|'+tx+'(?:不需|不需要|不要|不用))(?:自动)?(?:高阻|三态)$')
const token=/(?:TX|发送|跳帽|高阻|三态|浮空|释放)/
export function txTerms(raw,issues){
  const rules=[],ambiguous=[]
  if(wrongState.test(raw))issues.add('TTL 发送在许可后启用，不能在获准发送时自动高阻。')
  if(/(?:开关|按钮|按键)(?:来|直接|物理|单独|控制)*(?:断开|关断|切断)(?:TX|发送)|(?:TX|发送)(?:由|用|通过)(?:拨码|拨动)?开关/.test(raw))
    issues.add('TTL 口支持 TX 跳帽和电平转换器使能，未提供物理断线开关。')
  // Multi-port commands use complete clauses so word order cannot redirect
  // "P2" intended for a baud rate to a different pin or to the whole board.
  const text=raw.split(/([,;。])/).map(part=>{
    if(!token.test(part))return part
    const match=part.match(scope)
    if(!match)return part
    const body=part.slice(match[0].length).replace(prefix,'')
    const value=high.test(body)||disconnect.test(body)?true:cancel.test(body)||manual.test(body)&&/TX|发送/.test(body)?false:null
    if(value===null){
      if(action.test(body))ambiguous.push(match[1])
      return part
    }
    for(const target of match[1].split(/[、和与及]/))rules.push({target,value})
    return ''
  }).join('')
  if(!rules.length&&!ambiguous.length)return {text}
  return {text,apply(out,prior,aliases){
    const list=structuredClone(out.links??prior?.links??[])
    const locate=target=>{
      const num=target.match(/^(?:P|J1|第)([1-9])(?:口|路)?$/)
      return num?Number(num[1])-1:aliases.get(target)??list.findIndex(e=>e.peer===target)
    }
    for(const x of ambiguous){
      if(rules.length||list[locate(x)]?.type!=='uart'||list.filter(e=>e.type==='uart').length!==1||out.txHiZ==null)
        issues.add('无法确定 '+x+' 的断开方式，请用完整分句指定未许可时 TX 高阻或只用跳帽断开 TX。')
    }
    if(!rules.length){
      if(out.txHiZ!=null&&out.links&&prior)for(const e of out.links)delete e.txHiZ
      return
    }
    if(out.txHiZ!=null)issues.add('不能同时要求全部 TTL 同一策略和逐口指定，请分别说明各口。')
    if(/常驱动|一直驱动|强驱动|永久只听|全程高阻|只收不发|永久高阻/.test(text))
      issues.add('不能保证持续驱动或永久只听，请明确使用 TX 跳帽或未许可时高阻。')
    const requested=new Map()
    for(const {target,value}of rules){
      const i=locate(target)
      if(list[i]?.type!=='uart'){
        issues.add(target+' 不是已定义的 TTL 口，不能指定发送断开方式。')
        continue
      }
      if(requested.has(i)&&requested.get(i)!==value)issues.add('P'+(i+1)+' 的 TX 跳帽与自动高阻要求冲突。')
      requested.set(i,value)
      list[i].txHiZ=value
    }
    for(const e of list){
      if(e.type==='uart'&&e.txHiZ==null&&prior?.txHiZ!=null)e.txHiZ=prior.txHiZ
    }
    out.links=list
  }}
}
