import {matchesOutline} from '../outline.mjs'
import {supplyFields} from '../sourcing.mjs'
import { id } from './records.mjs'

const ensure=(condition,reason)=>{if(!condition)throw new Error('图纸连通性检查失败。'+reason)}
const byKind=(rows,kind)=>rows.filter(r=>r.kind===kind)
const indexed=rows=>new Map(rows.map(r=>[r.id,r]))

// 读取写入 EDA 工程的实际坐标与网络，不使用绘图时的临时端点列表。
export function records(bytes){
  const docs=new Map()
  let doc
  for(const row of bytes.toString().trim().split(/\r?\n/)){
    const [meta,data]=row.slice(0,-1).split('||').map(p=>JSON.parse(p))
    if(meta.type==='DOCHEAD'){
      ensure(!docs.has(data.uuid),'重复的文档标识')
      doc=[]
      docs.set(data.uuid,doc)
    }else doc.push({...data,kind:meta.type,id:meta.id})
  }
  return docs
}

function links(page){
  const wires=indexed(byKind(page,'WIRE'))
  const labels=new Map(),nodes=new Map(),occupied=new Map()
  for(const a of byKind(page,'ATTR').filter(a=>a.key==='NET')){
    ensure(wires.has(a.parentId)&&a.value&&!labels.has(a.parentId),'连线缺少唯一的网络名')
    labels.set(a.parentId,a.value)
  }
  const groups=new Set()
  for(const {lineGroup,startX:x,startY:y,endX:u,endY:v} of byKind(page,'LINE')){
    const net=labels.get(lineGroup)
    ensure(net&&[x,y,u,v].every(n=>Number.isSafeInteger(n)&&n%5===0)&&((x===u)!==(y===v)),
      '存在无名、零长、非正交或偏离网格的连线')
    groups.add(lineGroup)
    const steps=(Math.abs(x-u)+Math.abs(y-v))/5
    ensure(steps<=4096,'线段超出图纸范围')
    for(let i=0;i<=steps;i++){
      const k=(x+i*Math.sign(u-x)*5)+','+(y+i*Math.sign(v-y)*5)
      const end=i===0||i===steps
      if(!occupied.has(k))occupied.set(k,new Set())
      const nets=occupied.get(k)
      nets.add(net)
      // 允许两条线在各自中段无节点交叉。异网接头落在另一根线上必须拦截。
      if(end)nodes.set(k,net)
      ensure(!nodes.has(k)||nets.size===1,'异网在 '+k+' 处相接')
    }
  }
  ensure(groups.size===wires.size,'存在无导线的网络组')
  return {nodes,occupied}
}

// Lines and symbol pins in our generated sheets are orthogonal. Use the
// actual pin endpoints and drawn body, excluding the crosses on NC pins.
// It is legal to meet a pin on the perimeter, never to run through a body.
function checkSymbolClearance(ref,at,rows,wires){
  const points=[]
  for(const r of rows){
    if(r.kind==='PIN')points.push([r.x,r.y])
    if(r.kind==='POLY')for(const p of r.points)points.push([p.x,p.y])
    if(r.kind==='RECT')points.push([r.dotX1,r.dotY1],[r.dotX2,r.dotY2])
  }
  if(!points.length)return
  const xs=points.map(p=>at.x+p[0]),ys=points.map(p=>at.y+p[1])
  const left=Math.min(...xs),right=Math.max(...xs),top=Math.max(...ys),bottom=Math.min(...ys)
  for(const {startX:x,startY:y,endX:a,endY:b} of wires){
    ensure(Math.max(x,a)<=left||Math.min(x,a)>=right||Math.max(y,b)<=bottom||Math.min(y,b)>=top,
      ref+' 的原理图符号被连线穿过，请分开符号和连线')
  }
}

export function auditTerminals(board,sch,pcb){
  const page=sch.get(id('sheet')),layout=pcb.get(id('pcb'))
  ensure(page&&layout,'缺少 P1 或 PCB1')
  if(board.cornerRadiusMm!==undefined)
    ensure(matchesOutline(board,layout.filter(r=>r.polyType==='BOARD_OUTLINE'||r.kind==='POLY'&&r.layerId===11)),'板框层尺寸、锁定状态或圆角与设计不符')
  const {nodes,occupied}=links(page)
  const wires=board.stm32?.hub?byKind(page,'LINE'):null
  const symbols=indexed(page),parts=indexed(layout)
  const refs=new Set(),nets=new Set(),locations=new Set()
  let nc=0,pins=0
  for(const c of board.components){
    const sym=id('symbol',c.ref),foot=id('footprint',c.ref)
    const a=id('schematic',c.ref),b=id('component',c.ref)
    const at=symbols.get(a),body=parts.get(b)
    ensure(!refs.has(c.ref)&&at?.kind==='COMPONENT'&&body?.kind==='COMPONENT'&&
      at.rotation===0&&!at.isMirror&&body.angle===0&&sch.has(sym)&&pcb.has(foot)&&
      body.attrs['Unique ID']&&body.attrs['Unique ID']===symbols.get(id(a,'Unique ID'))?.value,
      c.ref+' 位号或跨图标识不匹配')
    const field=(rows,parent,key)=>rows.find(r=>r.kind==='ATTR'&&r.parentId===parent&&r.key===key)?.value
    ensure(field(page,a,'Designator')===c.ref&&field(layout,b,'Designator')===c.ref&&
      field(page,a,'Symbol')===sym&&field(page,a,'Footprint')===foot&&field(layout,b,'Footprint')===foot&&
      field(page,a,'Value')===c.value&&field(page,a,'Device')===field(layout,b,'Device'),
      c.ref+' 的位号、器件值、符号或封装引用不匹配')
    for(const [key,value] of Object.entries(supplyFields(c)))ensure(field(page,a,key)===value&&field(layout,b,key)===value,c.ref+' 的选型字段 '+key+' 不一致')
    refs.add(c.ref)
    if(wires)checkSymbolClearance(c.ref,at,sch.get(sym),wires)
    const lib=indexed(sch.get(sym)),pads=indexed(pcb.get(foot))
    ensure(byKind(sch.get(sym),'PIN').length===c.pads.length&&byKind(pcb.get(foot),'PAD').length===c.pads.length,
      c.ref+' 引脚或焊盘数不匹配')
    for(const p of c.pads){
      const key=c.ref+'.'+p.number
      const pinId=id(sym,p.number),padId=id(foot,p.number)
      const pin=lib.get(pinId),pad=pads.get(padId)
      const net=parts.get(JSON.stringify(['PAD_NET',b,p.number,padId]))?.padNet
      ensure(pin?.kind==='PIN'&&lib.get(id(pinId,'Pin Number'))?.value===p.number&&
        pad?.kind==='PAD'&&pad.num===p.number&&net===(p.net??''),key+' 引脚号、焊盘号或网络不一致')
      const k=(at.x+pin.x)+','+(at.y+pin.y)
      const mark=lib.get(id(pinId,'NO_CONNECT'))
      ensure(!locations.has(k)&&(!net?mark?.value==='yes'&&!occupied.has(k):!mark&&nodes.get(k)===net),
        key+' 的图页端点或未连接标记不符，预期 '+(net||'NC'))
      locations.add(k)
      pins++
      if(net)nets.add(net)
      else nc++
    }
  }
  ensure(byKind(layout,'PAD_NET').length===pins&&byKind(page,'COMPONENT').length===refs.size&&
    byKind(layout,'COMPONENT').length===refs.size,'存在额外的器件或焊盘网络')
  return {pins,nc,nets:nets.size}
}
