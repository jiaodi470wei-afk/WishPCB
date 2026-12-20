import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { markContact } from '../web/keys.js'
import { loadDesign, readFiles, root } from './store.mjs'
import { checkPanel, panelFiles, panelMetrics } from './panel.mjs'
import { nativeReport } from './bundle.mjs'
import { projectView } from './eda/view.mjs'
import { pcb, schematic } from '../web/board.js'

const sha=(s,encoding='hex')=>createHash('sha256').update(s).digest(encoding)

// 只带展示需要的字段。无需求原文、主机路径、完整快照或模型通信记录。
function delta(v,parent){
  if(!parent)return ''
  const b=v.board,old=parent.board
  const previous=new Map(old.components.map(c=>[c.ref,c]))
  const added=b.components.filter(c=>!previous.has(c.ref))
  const changed=b.components.filter(c=>previous.has(c.ref)&&c.value!==previous.get(c.ref).value)
  const locked=b.components.filter(c=>c.locked&&previous.get(c.ref)?.locked===false)
  const traces=new Map(b.traces.map(t=>[t.id,t]))
  const kept=old.traces.filter(t=>{
    const p=traces.get(t.id)
    return p&&same({...t,locked:p.locked},p)
  })
  const froze=kept.filter(t=>!t.locked&&traces.get(t.id).locked)
  const list=a=>a.map(c=>c.ref).join('、')
  return [
    added.length&&'新增 '+list(added),
    ...changed.map(c=>c.ref+' 从 '+previous.get(c.ref).value+' 改为 '+c.value),
    locked.length&&'锁定 '+list(locked),froze.length&&'新锁定 '+froze.length+' 条走线',
    '保留父版 '+kept.length+' / '+old.traces.length+' 条走线'
  ].filter(Boolean).join('，')
}

async function preview(v,dir,parent){
  const {board,spec,id,revision}=v
  if(spec.controller!=='panel')throw new Error(id+' 不是按键灯板。')
  const files=await readFiles(v,dir)
  const bad=checkPanel(board,spec).find(c=>!c.ok)
  if(bad)throw new Error(id+' '+bad.label+'未通过。')
  const truth=panelFiles(v)['truth-table.csv']
  if(!files['truth-table.csv']?.equals(Buffer.from(truth)))throw new Error('按键状态表与实际焊盘不符。')
  const view=projectView(board,files),proof=await nativeReport(v,dir)
  const checked=proof?.ok&&proof.manufacturing?.ok
  const {rows,peakMa,switches}=panelMetrics(board,spec)
  const networks={}
  for(const c of board.components)for(const p of c.pads){
    if(!/^[A-Z0-9_]+$/.test(p.net))throw new Error('按键灯板网络名异常。')
    networks[p.net]??=[]
    networks[p.net].push(c.ref+'.'+p.number)
  }
  if(Object.keys(networks).length!==view.terminals.nets)throw new Error('网络数量不匹配。')
  const front=pcb(board,'all','',null,'',view),sheet=schematic(board,'','',view)
  for(const svg of [front,sheet])if(!svg.startsWith('<svg ')||/<(?:script|foreignObject|image|iframe|use|style)\b|\s(?:on[a-z]+|href|src|xlink:href)\s*=/i.test(svg)||/NaN|undefined/.test(svg))
    throw new Error('工程图含有未识别的标记。')
  return {id,revision,front,sheet,networks,truth:truth.trim(),keys:switches,
    width:board.widthMm,height:board.heightMm,pins:view.terminals.pins,routes:board.traces.length,
    lanes:rows.map(({keys,name,id,color,r,limit,upper,mode})=>({keys,name,id,color,r,limit,upper,mode})),
    markers:board.components.filter(c=>['button','led'].includes(c.kind)).map(({ref,x,y})=>[ref,x,y]),
    peak:peakMa.toFixed(3),unit:v.bom.unit,delta:delta(v,parent),
    plane:checked?proof.manufacturing.plane:null}
}

export async function panelPreview(ids,{dir=root}={}){
  if(!Array.isArray(ids)||!ids.length||ids.length>24||new Set(ids).size!==ids.length)
    throw new Error('请指定 1 至 24 个不同的按键灯板版本号。')
  const versions=new Map()
  for(const id of ids)versions.set(id,await loadDesign(id,dir))
  const designs=[]
  for(const v of versions.values())designs.push(await preview(v,dir,versions.get(v.parent)))
  const template=(await readFile(new URL('../web/panel-preview.html',import.meta.url),'utf8')).replace('/*@@CONTACT@@*/',()=>markContact.toString()).replace(/\r\n?/g,'\n')
  const payload=JSON.stringify(designs).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026')
  const code=template.match(/<script>([\s\S]*?)<\/script>/)?.[1]
  if(!code||!template.includes('@@BOARDS@@')||!template.includes('@@SCRIPT@@'))throw new Error('试按页模板不完整。')
  return template.replace('@@SCRIPT@@',sha(code,'base64')).replace('@@BOARDS@@',()=>payload)
}
