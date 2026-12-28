// Port position and cable impedance select the fitted *option*. Even at
// the receiving end, a jumper is initially open. No fixed bus loading.
import {numbered,peerNames} from './lab-terms.mjs'
import {balanced} from './catalog.mjs'

const typeOf=name=>name==='CAN'||name==='经典CAN'?'can':name.replace(/^RS/,'')
const one='(?:P[0-9]+|J[0-9]+|第[0-9]+(?:口|路)|(?:RS)?(?:485|422|232)|经典CAN|CAN|TTL|UART|'+numbered+'|'+peerNames.join('|')+')'
const targets=new RegExp('^(?:把|将|给|让)?(全部|所有|各路|每路)?('+one+'(?:[、与和及]'+one+'){0,3})(?:的)?(?:接口|端口|口)?')
const position=/(?:中间节点|旁接点|中间站|总线中间|非末端|中间接入|不在(?:总线)?末端|两端已有端接|两端已有终端)/
const mention=/端接|终端|终接|特性阻抗|末端|中间节点|旁接点|中间站|总线中间|中间接入|[\d.]Ω/
const prefix=/^(?:、|的|均|都|也|需|要|是|在|作为|接在|位于|改成|改为|设为|设置为|用|保留|采用|接(?!收)|使用|选用|选择|增加|安装|配|可选|可跳选|跳选|用跳帽选|跳帽选){0,8}/
const resistance=/(\d+(?:\.\d+)?)Ω/g
const omit=/^(?:不装|不接|无|去掉|取消|不要|不用|无需|不需要|去除|移除|没有|禁用|外部已有|外接已有)(?:板载|跳帽|可选|120Ω|100Ω)*(?:端接|终接|终端)(?:电阻|跳帽)?$/
const midpoint=/^(?:总线|线缆|电缆)?(?:中间|中间节点|中间站|中间接入|非末端|旁接点|不在末端|不在总线末端|两端已有端接|两端已有终端)(?:接入)?$/
const select=/^(?:接收端|接收侧|接收线|接收|RX|输入端|在|为|是|配|的|仅|末端|最末端|终点|位置|用|使用|采用|选用|选择|装|增加|换成|换为|改成|改为|改用|按|可选|可跳选|跳选|跳帽选|跳帽|跳线帽|端接|终接|终端|电阻|板载|Ω|接|线缆|线|双绞线|电缆|特性阻抗|阻抗|到|匹配|总线|:|=)+$/
const error='请按口说明端接，例如“P1 在总线中间，P2 接收端在 100 Ω 双绞线末端，P3 可选 120 Ω 终端”。'
// Templates used by previously issued firmware and offline cards must
// still render byte-for-byte for boards with uniform 120 ohm options.
export function fillOhms(t,template){
  if(template.split('/*END_OHMS*/').length!==2)throw Error('端接模板缺少唯一阻值标记。')
  const scoped=t.io.some(e=>e.terminationOhm!=null)
  return template.replace('/*END_OHMS*/',scoped?"'+e.terminationOhm+'":"120")
    .replace('/*NO_END*/',scoped?"e.terminationOhm===0?'<p>无板载端接</p>':":'')
    .replace('/*NO_JUMP*/',scoped?"e.terminationOhm===0?'无板载端接':":'')
}
export function termText(e){
  return e.terminationOhm==null?'':e.terminationOhm===0?'无板载端接':
    (e.type==='422'?'接收侧':'末端')+e.terminationOhm+' Ω 跳帽端接'
}
export function termTerms(raw,issues){
  if(!mention.test(raw))return {text:raw}
  const rules=[]
  // Join an explicit socket role and its trailing short clarification only.
  const text=raw.replace(/(中间节点|中间站|总线中间|旁接点|非末端|不在末端),(?=(?:不装|不接|去掉|取消|不要|不用|无需|不需要)(?:板载)?(?:终端|端接|终接))/g,'$1')
    .split(/([,;。])/).map(chunk=>{
      if(!mention.test(chunk))return chunk
      // For a stand-alone cable description accept an implicit subject
      // only if there is exactly one balanced interface on the entire board.
      const implicit=!/RS\d|P\d|TTL|UART|CAN|USB|J1\d/.test(chunk)&&
        (position.test(chunk)||/100Ω|接收端|接收侧|末端|特性阻抗|双绞线/.test(chunk))
      const tag=chunk.match(targets)??(implicit?['','','unique']:null)
      if(!tag){
        if(position.test(chunk)||/特性阻抗|[\d.]Ω(?:双绞线|电缆|线缆)/.test(chunk))issues.add(error)
        return chunk
      }
      const name=tag[2],rest=chunk.slice(tag[0].length)
      const signal=rest.match(/^(RS(?:485|422|232)|CAN|TTL|UART)(?:接口|端口|口|的)?/)
      const body=rest.slice(signal?.[0].length??0).replace(prefix,'')
      const values=[...body.matchAll(resistance)].map(m=>+m[1])
      const absent=omit.test(body)||midpoint.test(body.replace(/(?:不装|不接|去掉|取消|不要|不用|无需|不需要)(?:板载)?(?:终端|端接|终接)(?:电阻)?$/,''))
      const normalized=body.replace(resistance,'Ω')
      const positive=!body.replace(resistance,'').includes('Ω')&&select.test(normalized)&&/终端|终接|端接|末端|特性阻抗|Ω(?:双绞线|电缆|线缆)|^(?:接收端|接收侧|RX)(?:改为|改成|用|设为|选用|采用)Ω$/.test(normalized)
      if(!positive&&!absent||values.length>1||values.some(v=>![100,120].includes(v))){
        // Preserve old clauses that declare a serial port, its speed and
        // a board-wide option. A misplaced local condition may not become global.
        if(implicit||/^(?:P\d+|J\d+|第\d+[口路])/.test(name)||position.test(chunk)||/Ω|焊死|固定|发射|发送|TX/.test(body))
          issues.add(error)
        return chunk
      }
      const value=absent?0:values[0]??120
      for(const target of name.split(/[、与和及]/)){
        rules.push({target,value,every:!!tag[1]||/^(?:都|均)/.test(rest),bus:signal?.[1],
          rx:/接收|RX/.test(body)})
      }
      return ''
    }).join('')
  if(!rules.length)return {text}
  return {text,apply(out,prior,aliases){
    if(out.termination!=null)issues.add('逐口端接不能和整板统一端接同时指定。')
    const list=structuredClone(out.links??prior?.links??[])
    const selected=new Map()
    for(const r of rules){
      const n=r.target.match(/^(?:P|J1|第)([1-9])(?:口|路)?$/)
      const indices=r.target==='unique'?list.flatMap((e,i)=>balanced(e)?[i]:[]):
        n?[Number(n[1])-1]:aliases.has(r.target)?[aliases.get(r.target)]:
        list.flatMap((e,i)=>e.peer===r.target||typeOf(r.target)===e.type?[i]:[])
      if(!indices.length||indices.length>1&&!r.every){
        issues.add('端接要求未对应唯一端口，请写 P 编号或指定所有同类口。')
        continue
      }
      for(const i of indices){
        const e=list[i]
        if(!e||!balanced(e)||r.bus&&typeOf(r.bus)!==e.type){
          issues.add(r.target+' 不是指定的 RS-485、RS-422 或经典 CAN 接口。')
          continue
        }
        if((r.rx||r.value===100)&&e.type!=='422')issues.add('仅 RS-422 接收端支持单向的 100 Ω 端接，485 和经典 CAN 可跳选 120 Ω。')
        if(selected.has(i)&&selected.get(i)!==r.value)issues.add('P'+(i+1)+' 的端接要求相互冲突。')
        selected.set(i,r.value)
        e.terminationOhm=r.value
      }
    }
    out.links=list
  }}
}
