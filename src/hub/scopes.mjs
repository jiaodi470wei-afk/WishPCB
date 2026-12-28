// Expand relative selectors to P numbers on the immutable parent. A suffix
// shared by several ports must never become a global option by accident.
import {removalVerb} from './constraints.mjs'
import {balanced} from './catalog.mjs'

const bus='(?:RS(?:485|422|232)|(?:485|422|232)(?![0-9])|TTL|UART|经典CAN|CAN|异步口|串口)'
const ordinal=new RegExp('(?:第([0-9]+)(?:个|路|口)|([0-9]+)号)('+bus+')|('+bus+')(?:中|里)?(?:的)?第([0-9]+)(?:路|个|口)','g')
const kind=s=>/串口|异步口/.test(s)?'serial':/TTL|UART/.test(s)?'uart':/CAN/.test(s)?'can':s.replace(/^RS/,'')
const head='(?:P[0-9]+|J1[1-9]|'+bus+')'
const list=head+'(?:[、与和及]'+head+'){0,3}'
const exempt=new RegExp('^(?:(?:除(?:了|去)?|排除)('+list+')(?:以外|之外|外)?|('+list+')(?:除外|(?:都|均)?(?:不动|保持不动|不变|保持不变|保持原样))|(?:保留|别动)('+list+'))$')
const other='(?:其他|其它|其余|剩下|剩余|余下)(?:的)?'
const group=new RegExp('^'+other+'(?:所有|全部)?(?:([1-9])(?:个|路)?)?(?:的)?(通信接口|信号口|差分口|接口|端口|口|'+bus+')?(?:的)?(?:都|均|一律|全都|全部|统一)?(.+)$')
const port=/^(?:请|把|将|给|让|只改|只调)?(P[1-9])(?:口)?(?:的)?(.+)$/
const rate=/^(?:串口)?(?:速率|波特率|帧格式|字符格式)?(?:都|均|统一)?(?:改为|改成|改到|改|调整到|调整为|换成|设为|设成|用|为|采用|设置为|:|=)?([0-9]{4,6}(?:、?8[NEO][12])?|8[NEO][12]|偶校验|奇校验|无校验)$/
const like=new RegExp('^(?:(P[0-9]+)|另(?:外)?1(?:路|个)('+bus+')?)(?:口)?(?:也|都)?(?:一样|同上|相同|照做|照此办理|这么改|同样(?:处理|操作|修改|设置)?)$')
const keep=/^(?:的?位置)?(?:都|均|全部)?(?:别动|不动|不要动|保持不动|保持不变|不变|保持原样|锁住|锁定|固定)$/
const attribute=s=>rate.test(s)?'rate':/终端|终接|端接/.test(s)?'load':/排针|螺(?:钉|丝)/.test(s)?'connector':null
const problem='无法唯一确定改动范围。请按父版 P 编号分别写明要改的端口和参数。'

export function scopeChanges(text,old,issues){
  if(!old?.links)return text
  const names=old.links.map((_,i)=>'P'+(i+1))
  const link=name=>old.links[Number(name.slice(1))-1]
  const select=(scope)=>{
    if(!scope||/^(?:通信接口|信号口|接口|端口|口)$/.test(scope))return names
    if(scope==='差分口')return names.filter(n=>balanced(link(n)))
    if(/^P|^J1/.test(scope)){
      const name=scope.replace(/^J1/,'P')
      return names.includes(name)?[name]:[]
    }
    const type=kind(scope)
    return names.filter(n=>type==='serial'?link(n).type!=='can':link(n).type===type)
  }
  // "把 P3 换成第二路 485" declares a replacement, not a selector.
  const expanded=text.replace(ordinal,(raw,n,no,after,before,index,offset)=>{
    const left=text.slice(0,offset)
    if(/(?:换成|换为|改成|改为|替换为|替换成|变成|增加|新增|追加|再加|加上)$/.test(left))return raw
    const ports=select(after??before)
    const last=left.split(/[,;。]/).at(-1)
    const following=text.slice(offset+raw.length).split(/[,;。]/)[0]
    if(ports.length>1&&removalVerb.test(last+following)&&!attribute(following)&&!attribute(last))
      issues.add('同类接口有多个，请按父版 P 编号删除。')
    const name=ports[Number(n??no??index)-1]
    if(!name){issues.add('父版找不到“'+raw+'”，请核对原有端口。');return raw}
    return name
  }).replace(new RegExp('(^|[,;。])((?:除(?:了|去)?|排除)'+list+'(?:以外|之外|外)?)(?='+other+')','g'),'$1$2,')
  const chunks=expanded.split(/([,;。])/)
  let previous,except
  const out=[]
  for(let i=0;i<chunks.length;i+=2){
    let line=chunks[i]
    const sep=chunks[i+1]||'',next=chunks[i+2]||''
    if(!line){out.push(sep);continue}
    const ex=line.match(exempt)
    if(ex&&group.test(next)){
      const targets=(ex[1]??ex[2]??ex[3]).split(/[、和与及]/).map(select)
      except=targets.flat()
      if(targets.some(g=>!g.length)||new Set(except).size!==except.length)issues.add(problem)
      previous=null
      continue
    }
    if(/^(?:除(?:了|去)?|排除)(?=P|J1|RS|CAN|TTL|UART|[0-9])|(?:P\d+|J1\d+)除外/.test(line))issues.add(problem)
    const repeat=line.match(like)
    if(repeat){
      const candidates=repeat[1]?select(repeat[1]):select(repeat[2]).filter(n=>!previous?.targets.includes(n))
      if(!previous||candidates.length!==1||previous.targets.includes(candidates[0]))issues.add(problem)
      else{
        const target=candidates[0]
        if(previous.kind==='rate'&&previous.targets.some(n=>(link(n).type==='can')!==(link(target).type==='can')))issues.add(problem)
        line=target+previous.suffix
      }
    }else if(/P\d+.*(?:一样|同上|照做|同样处理|相同|也这么改)/.test(line))issues.add(problem)
    const g=line.match(group)
    if(except||g&&!keep.test(g[3])&&attribute(g[3])){
      const skip=except??previous?.targets
      const suffix=g?.[3]??'',type=attribute(suffix)
      if(!g||!skip?.length||!type||/P\d+|J1\d+|RS\d|UART|TTL|CAN|分别|依次|其他|其它|其余/.test(suffix)){
        issues.add(problem)
      }else{
        let targets=select(g[2]).filter(p=>!skip.includes(p))
        if(type==='load'&&/(?:不要|取消|不装|去掉|不接|不需要|无需)/.test(suffix))targets=targets.filter(n=>balanced(link(n)))
        if(!targets.length||g[1]&&Number(g[1])!==targets.length||
          type==='rate'&&targets.some(n=>link(n).type==='can')&&targets.length>1)issues.add(problem)
        const change=type==='rate'?'改为'+suffix.match(rate)[1]:suffix
        line=targets.map(p=>p+change).join(',')
      }
    }
    const m=line.match(port)
    const category=m&&attribute(m[2])
    previous=category&&link(m[1])?{targets:[m[1]],kind:category,suffix:m[2]}:null
    except=null
    out.push(line+sep)
  }
  if(except)issues.add(problem)
  return out.join('')
}
