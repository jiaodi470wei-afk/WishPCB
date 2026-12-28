// A driver constraint must refer to an actual endpoint. Strip only a
// complete, recognised clause before parsing ordinary supply and TTL values.
import {peerNames} from './lab-terms.mjs'
import {criteria} from './electrical.mjs'

const attribute=/(?:共模|边沿|上升|下降|摆率|斜率|低EMI|\d(?:NS|纳秒)|SLEW|RISETIME|FALLTIME|降低(?:总线|线缆)?(?:干扰|EMI))/
const subject=new RegExp('^(所有|全部|每路|各路|每个|各个)?((?:RS)?(?:485|422)|P[1-4]|J1[1-4]|'+peerNames.join('|')+')(?:总线|接口|端口|这路|这口|口|路)?(?:的)?')
const prefix=/^(?:(?:全部|均|都|也)?(?:应|需要|要求|使用|选择|选用|采用|换成|希望|必须|选|需|用|要|改用|改为|改成|设为|为|的|:|=)|收发器|接收器|接收端|驱动器|发送端|型号|芯片|器件){0,7}/
const cm=/^(?:接收)?(?:输入)?共模(?:输入|工作|电压|范围|电压范围){0,4}(?:至少|不小于|不低于|须|需要|需|要求|要|能|可|是|为|支持|达到|覆盖|包括|到|改到|改为|:|=|≥|>=){0,5}(?:±|\+\/-|正负)(\d+(?:\.\d+)?)V$/
const edge=/^(?:差分)?(?:输出)?(?:边沿时间|上升(?:时间|沿)?(?:和|与|及|、|\/)?下降(?:时间|沿(?:时间)?))(?:的|最小值|均|都|要求|应|为|是|要|:|=){0,4}(?:不短于|不少于|不低于|至少|下限|≥|>=)(\d+)(?:NS|纳秒)$/
const slow=/^(?:缓边沿|慢边沿|低摆率|低斜率|受控边沿|缓变边沿)(?:型号|芯片|收发器|驱动器|器件)?(?:以?降低(?:线缆|总线)?(?:干扰|EMI))?$/
const no=/^(?:取消|去掉|移除|解除|不要求|无需|不用|不需要)/
const inline=/^(.*?(?:RS)?(485|422)(?:、?(?:速率|波特率|为|用|跑)?(?:\d{4,6}|\d+(?:\.\d+)?[KM])(?:、?8[ENO][12])?)?)(?=.{0,22}(?:共模|边沿|摆率|斜率|上升))/
const bad='请另起一句写清收发器条件，如“P1 收发器共模范围至少 ±20 V，P2 采用缓边沿”。'
export function driverTerms(text,issues,prior){
  if(!attribute.test(text))return {text}
  const rules=[]
  const rest=text.split(/([,;。])/).map(chunk=>{
    if(!attribute.test(chunk))return chunk
    // An inline "USB 转 485 115200，..." may introduce the port right
    // before its constraint. Keep the protocol and rate for readLinks.
    const match=chunk.match(inline)
    const lead=match&&(!/^(?:RS)?(?:485|422)$/.test(match[1]))&&
      (/(?:USB|接|转|走|路|采用|半双工|全双工|联调)/.test(match[1])||/[\d.]{4,}|[0-9][KM]$/.test(match[1]))?match[1]:''
    let term=lead?match[2]+chunk.slice(lead.length):chunk.replace(/^(?:把|将|给|对)/,'')
    const global=no.test(term)
    if(global)term=term.replace(no,'')
    const tag=term.match(subject)
    term=term.slice(tag?.[0].length??0)
    const every=!!tag?.[1]||/^(?:全部|均|都)/.test(term)
    const remove=global||no.test(term)
    term=term.replace(no,'').replace(prefix,'')
    let key,value
    if(remove){
      if(!prior){issues.add('取消收发器条件需要给父版。');return chunk}
      if(/^(?:共模(?:输入|电压|范围){0,3})(?:要求|限制|条件)?$/.test(term))key='cmV'
      else if(/^(?:缓边沿|慢边沿|低摆率|低斜率|受控边沿)(?:选型|要求|限制|条件)?$/.test(term))key='slowEdge'
      else if(/^边沿时间(?:要求|下限|限制|条件)?$/.test(term))key='edgeNs'
    }else{
      // Only fold a signed pair when the endpoints are symmetric.
      // Reject unsupported asymmetric voltage windows in the normal path.
      const range=term.replace(/-(\d+(?:\.\d+)?)V?(?:至|到|~|…|\.\.)\+?(\d+(?:\.\d+)?)V$/,
        (s,lo,hi)=>Number(lo)===Number(hi)?'±'+lo+'V':s)
      const c=range.match(cm),t=term.match(edge)
      if(c){key='cmV';value=Number(c[1])}
      else if(t){key='edgeNs';value=Number(t[1])}
      else if(slow.test(term)){key='slowEdge';value=true}
    }
    if(!key){issues.add(bad);return chunk}
    rules.push({tag:tag?.[2]?.replace(/^RS/,''),every,key,value})
    return lead
  }).join('')
  if(!rules.length)return {text}
  return {text:rest,apply(ports){
    if(!ports?.length){issues.add('请先列出端口及速率，再按端口说明收发器条件。');return}
    const edited=structuredClone(ports),values=new Map()
    for(const {tag,every,key,value} of rules){
      const indices=[]
      for(const [i,e]of edited.entries()){
        if(tag?e.type===tag||tag==='P'+(i+1)||tag==='J'+(11+i)||e.peer===tag:
          e.type==='485'||key!=='cmV'&&e.type==='422')indices.push(i)
      }
      if(!indices.length||indices.length>1&&!every){
        issues.add('收发器条件未对应唯一的接口，请指定 P 编号、设备名或同类的所有端口。')
        continue
      }
      for(const i of indices){
        const id=i+'.'+key
        if(values.has(id)&&values.get(id)!==value)issues.add('P'+(i+1)+' 的收发器条件相互矛盾。')
        values.set(id,value)
        if(value===undefined){
          if(!(key in edited[i]))issues.add('P'+(i+1)+' 没有该收发器条件。')
          delete edited[i][key]
        }else edited[i][key]=value
      }
    }
    return edited
  }}
}
export function carryCriteria(previous,next){
  if(previous?.type===next.type)for(const k of criteria)if(k in previous)next[k]=previous[k]
}
