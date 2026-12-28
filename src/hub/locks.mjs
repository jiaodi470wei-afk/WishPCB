import {isDeepStrictEqual as same} from 'node:util'
import {ids,jumper,balanced} from './catalog.mjs'

const sockets=ports=>[...ports.map(e=>ids(e.i).j),...ports.filter(jumper).map(e=>ids(e.i).link)]
const others='(?:其他|其它|其余|剩下)(?:的)?(?:所有|全部)?(?:通信)?(?:接口|端口|接插件|口)(?:的?位置)?'
const after='(?:都|均|全都|全部)?(?:保持不动|保持不变|保持原样|不要动|别动|锁定|锁住|固定|不动|不变)'
const before='(?:锁定|锁住|固定|保持|保留)'
const keepOther=new RegExp(before+others+'|'+others+after,'g')
const name='(?:RS(?:485|422|232)|TTL|UART|CAN)'
const bus=s=>s==='CAN'?'can':s.startsWith('RS')?s.slice(2):'uart'
const swap=String.raw`(?:[,;。]?(?:然后|再|另|并|同时)?(?:增加|加上|加|新增|补上|换成|换为|改为|改成|替换成|换)(?:1(?:个|路))?(?:半双工|全双工|经典)?)`
// "去掉 RS-232，再加一个 485，其它口不动" replaces a single slot.
// Deleting first would renumber every following logical interface.
export function preserveSlots(text,old,issues){
  if(!old||!text.match(keepOther))return text
  const source='(?:P\\d+|第\\d+(?:路|口)|'+name+')(?:接口|端口|口)?'
  const remove='(?:去掉|删掉|移除|取消|拆掉)'
  return text.replace(new RegExp('(?:'+remove+'('+source+')|('+source+')'+remove+')'+swap+'('+name+')','g'),
    (full,lead,trail,next)=>{
      const token=lead??trail
      const target=token.match(/^(?:P|第)(\d+)/)
      const prev=token.match(new RegExp(name))?.[0]
      const matches=old.io.filter(e=>target?e.i===+target[1]-1:e.type===bus(prev))
      if(matches.length!==1){
        issues.add('替换接口时找不到唯一的原端口，请用 P1、P2 等编号。')
        return full
      }
      return 'P'+(matches[0].i+1)+'换成'+next
    })
}
const pair='(?:所有|全部)?(?:现有|原有|已有)?(接口|端口|接插件)(?:的?位置)?(?:和|与|、|及|以及)(?:现有|原有|已有)?(?:所有|全部)?(?:现有|原有|已有)?(走线|布线|铜线)'
const both=new RegExp(before+pair+'|'+pair+after,'g')
const portList=String.raw`(?:P\d+|第\d+(?:路|口))(?:(?:和|与|及|、)(?:P\d+|第\d+(?:路|口)))*`
// Convert natural phrases to the existing positive-only lock language.
// A connector means the physical jack, plus its physical jumper if present.
export function lockText(text,old,out,issues){
  let raw=text.replace(/固定(?=[\d.]+V)/g,'')
  if(!old)return raw
  const endpoints=old.io.map(e=>ids(e.i).j)
  const fixed=['J1','J2','J3',...(old.external5V?['J4']:[])],connectors=[...fixed,...sockets(old.io)]
  if(/解锁|解除锁定|撤销锁定|(?:不要|不用|无需|不必|别|不)(?:再)?(?:锁定|锁住|固定)/.test(raw))return raw
  raw=raw.replace(keepOther,()=>{
    const effective=(e,global,end)=>e?.type==='uart'?{...e,txHiZ:e.txHiZ??global??false}:
      e&&balanced(e)?{...e,terminationOhm:e.terminationOhm??(end===false?0:120)}:e
    const edited=new Set(old.io.filter(e=>out.links&&!same(
      effective(old.links[e.i],old.txHiZ,old.termination),effective(out.links[e.i],out.txHiZ??old.txHiZ,out.termination??old.termination))).map(e=>e.i))
    if(out.links?.length<old.links.length&&edited.size>1)issues.add('删口后会改变后续端口号，不能保留其它接口，请指定原位替换。')
    if(!edited.size){
      const targets=[...raw.matchAll(/P(\d+)|第(\d+)(?:路|口)/g)]
      for(const m of targets)edited.add(+(m[1]??m[2])-1)
      if(!edited.size&&out.termination!=null)for(const e of old.io)if(balanced(e))edited.add(e.i)
      if(!edited.size&&out.txHiZ!=null)for(const e of old.io)if(e.type==='uart')edited.add(e.i)
    }
    if(!edited.size&&!(out.links?.length>old.links.length))
      issues.add('请明确要改的端口号，再保留其它接口位置。')
    return '锁定'+[...fixed,...sockets(old.io.filter(e=>!edited.has(e.i)))].join('、')
  })
  raw=raw.replace(both,(_,a,b,c,d)=>'锁定所有'+(a||c)+',锁定所有'+(b||d))
    .replace(new RegExp('(?:所有|全部)?(端口|接插件|接口)(?:的?位置)?'+after,'g'),'锁定所有$1')
    .replace(new RegExp('(?:所有|全部|现有|已有|原有)?(走线|布线|铜线)'+after,'g'),'锁定所有$1')
    .replace(/(?:保留|保持)(?:父版)?(?=(?:全部|所有)(?:原有|已有|现有)?(?:走线|布线|铜线|端口|接插件|接口))/g,'锁定')
    .replace(new RegExp(before+'('+portList+')(?:的?接口)?(?:的?位置)?|('+portList+')(?:的?接口)?(?:的?位置)?'+after,'g'),
      (_,a,b)=>{
        const ports=[...(a??b).matchAll(/\d+/g)].map(m=>old.io[+m[0]-1])
        if(ports.some(e=>!e)){issues.add('要锁定的端口超出父版范围。');return ','}
        return '锁定'+sockets(ports).join('、')
      })
    .replace(/(?:所有|全部|各)?(通信|信号|对外)?(端口|接插件|接口)(?:位置)?/g,(_,specific,what)=>(specific||what==='端口'?endpoints:connectors).join('、'))
    .replace(/(锁定|固定|锁住)主控/g,'$1U1')
  return raw
}
