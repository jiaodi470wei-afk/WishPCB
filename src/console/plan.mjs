import {isDeepStrictEqual as same} from 'node:util'
import {families} from '../auto/catalog.mjs'
import {routeQuality,routeScore,routeSummary} from '../auto/quality.mjs'
import {stackSelection} from '../stack.mjs'
import {place} from '../stm32/layout.mjs'
import {checkMixed,costing} from '../stm32/check.mjs'
import {routeBoard} from '../stm32/route.mjs'
import {parameters,surfaceSpec,options,fields,titleFor} from './config.mjs'
import {checkSurface} from './check.mjs'

const pinChanges=b=>b.vias.filter(p=>/^A?IN\d+$/.test(p.net)).length
export const surfaceScore=(q,crossings)=>routeScore(q)+crossings*30
function candidatesFor(r,base,count,profile){
  const rows=[]
  for(const chip of families){
    const choices=[]
    const row={chip,poses:choices}
    rows.push(row)
    const centers=new Set()
    for(const pose of options(r,base)){
      try{
        const spec=surfaceSpec(r,chip,count,profile,pose,base)
        const board=place(spec)
        const x=board.components[0].x+'|'+JSON.stringify(spec.surface.io)
        if(centers.has(x))continue
        centers.add(x)
        row.unit=costing(board,spec).unit
        if(row.unit>r.budgetCny){row.reason='整板估价 ¥'+row.unit+' 超出预算 ¥'+r.budgetCny;break}
        const bad=checkMixed(board,true)[0]
        if(bad){row.issue=bad.detail;continue}
        choices.push({spec,board})
      }catch(e){row.issue=e.message;break}
    }
    if(!choices.length&&!row.reason)row.reason=row.issue
  }
  const keep=({chip})=>Number(chip.model===base?.spec.mcu)
  return rows.sort((a,b)=>Number(!!a.reason)-Number(!!b.reason)||keep(b)-keep(a)||(a.unit??0)-(b.unit??0))
}

function layout(row,base,refine){
  const old=base?.board
  const variants=[]
  const stats={attempts:0,complete:0,placements:row.poses.length,routed:0,variants}
  let best
  for(const {board,spec}of row.poses){
    const item={offset:spec.placement.offset,center:board.components[0].x,ordered:!!spec.placement.ordered,edge:!!spec.placement.edge}
    variants.push(item)
    try{
      const report={}
      if(old)for(const c of board.components)if(old.components.some(t=>t.ref===c.ref&&t.locked))c.locked=true
      if(old&&!refine&&same(old.components,board.components)){
        board.traces=structuredClone(old.traces)
        board.vias=structuredClone(old.vias)
        stats.reused=true
      }else{
        try{routeBoard(board,old,0,report,refine)}
        finally{stats.attempts+=report.attempts??1;stats.complete+=report.complete??0}
      }
      const checks=checkSurface(board,spec,old)
      const fail=checks.find(c=>!c.ok)
      if(fail)throw Error(fail.label+'失败。'+fail.detail)
      const metrics=routeQuality(board)
      const analogVias=pinChanges(board)
      const score=surfaceScore(metrics,analogVias)
      Object.assign(item,{score:+score.toFixed(3),length:metrics.length,bottom:metrics.bottom,
        bends:metrics.bends,changes:metrics.changes,analogVias})
      stats.routed++
      if(!best||score<best.score)best={spec,board,checks,metrics,score,analogVias,item}
    }catch(e){item.failed=true;item.reason=e.message}
  }
  if(!best){row.reason=variants[0]?.reason||'没有可用布线';return}
  best.item.selected=true
  const {spec,board,checks,metrics,analogVias}=best
  return {spec,board,checks,bom:costing(board,spec),routing:{...stats,...metrics,analogVias}}
}

function versionNotes(spec,board,base){
  if(!base)return ['根据功能生成 '+board.components.length+' 个器件，板框 '+spec.widthMm+' × '+spec.heightMm+' mm。']
  const notes=[]
  if(spec.mcu!==base.spec.mcu)notes.push('主控从 '+base.spec.mcu+' 改为 '+spec.mcu+'。')
  const names={independent:'独立控制逻辑输出',keyMode:'按键行为',host:'主机连接',pickup:'等待接管',master:'总量',crossfade:'交叉淡化',din:'外部乐器输出',tidy:'优化布局'}
  for(const [k,v] of Object.entries(spec.requirements)){
    const before=base.spec.requirements[k]
    if(v!==before)notes.push((fields[k]?.[0]??names[k]??k)+' '+(before??'自动')+' → '+v)
  }
  const kept=k=>base.board[k].filter(t=>board[k].some(n=>same(n,t))).length+' / '+base.board[k].length
  notes.push('保留 '+kept('traces')+' 条走线、'+kept('vias')+' 个过孔。')
  return notes
}
function describe({spec,board,checks,bom,routing},row,rows,changes,base){
  const t=spec.surface
  const candidates=families.map(c=>{
    const v=rows.find(a=>a.chip===c)
    return {model:c.model,architecture:c.family==='st'?'Cortex-'+c.core:c.core,expander:null,
      flashKB:c.flashKB,ramKB:c.ramKB,nvmBytes:c.nvm,adcBits:c.bits,unit:v.unit??null,
      state:v===row?'selected':v.reason?'rejected':'eligible',
      reason:v===row?'端口、封装、成本和实布检查通过':v.reason??'满足资源和摆放要求，按成本和改版兼容性保留为备选'}
  })
  const alternatives=candidates.filter(c=>c.state!=='selected').map(c=>({models:c.model,unit:c.unit,reason:c.reason}))
  const choices=[]
  const reasonFor=(ref,id,reason=checks.find(v=>v.id===id)?.detail)=>{
    const c=board.components.find(c=>c.ref===ref)
    if(c)choices.push({ref,reason,model:c.source.mpn})
  }
  reasonFor('U1','io')
  reasonFor('U9','usb')
  reasonFor('RV1','analog')
  reasonFor('U4','scene')
  for(const b of t.banks)reasonFor(b.ref,'bus','0x'+b.address.toString(16)+' 承担 '+b.signals.filter(Boolean).length+' 个端点，缩短并行线束。')
  reasonFor('U15','outputs')
  reasonFor('J11','instrument')
  const stack=stackSelection(spec,t.layerCount)
  const reason='按 '+t.adc+' 路直连模拟量、'+t.io.length+' 个数字端点和 '+
    (Number(spec.usbLink)+Number(t.din))+' 个独立收发或发送口比较 '+candidates.length+' 款主控。'+
    (base?'优先保留兼容父版。':'先排除资源冲突、缺少固件或不满足装配条件的器件，再比较整板估价。')+
    '选用 '+spec.mcu+'。'+stack.reason
  const notes=[...changes,...versionNotes(spec,board,base)]
  if(!routing.reused)notes.push('比较 '+routing.placements+' 组布局，'+routing.routed+' 组布通并通过本地检查。'+routeSummary(routing))
  return {title:titleFor(t),spec,board,bom,checks,changes:notes,delta:base?+(bom.unit-base.bom.unit).toFixed(2):0,removed:null,
    selection:{reason,candidates,alternatives,choices,stack,routing}}
}
function solve(r,base,count,profile,changes,refine){
  const rows=candidatesFor(r,base,count,profile)
  const geometry=new Map()
  for(const row of rows){
    if(row.reason)continue
    // The two Flash densities with an identical escape pattern cannot
    // cure the same routing failure. Avoid charging for duplicate trials.
    const k=row.chip.series
    if(geometry.has(k)){row.reason=geometry.get(k);continue}
    const plan=layout(row,base,refine)
    if(plan)return describe(plan,row,rows,changes,base)
    geometry.set(k,row.reason)
  }
  throw Error([...new Set(rows.filter(r=>r.chip.family==='st').map(r=>r.reason?.replace(/。+$/,'')))].join('。'))
}
export function surfacePlan(intent,base,changes,profile){
  const r=parameters(intent,base)
  if(base&&!changes.length&&!intent.refine&&same(r,base.spec.requirements)&&profile.cornerRadiusMm===base.spec.cornerRadiusMm)
    throw Error('父版已满足这些条件，请说明本次功能变化。')
  if(base||r.layerCount!=='auto')return solve(r,base,base?.spec.layerCount??r.layerCount,profile,changes,intent.refine)
  const trials=[],plans=[]
  for(const count of [2,4]){
    try{
      const p=solve(r,null,count,profile,changes,false)
      const rt=p.selection.routing
      trials.push({count,mcu:p.spec.mcu,width:p.spec.widthMm,height:p.spec.heightMm,unit:p.bom.unit,q:routeQuality(p.board),
        analogVias:rt.analogVias,variants:rt.variants})
      plans.push(p)
    }catch(e){trials.push({count,reason:e.message})}
  }
  if(!plans.length)throw Error([...new Set(trials.map(c=>c.reason))].join(' '))
  const score=p=>surfaceScore(p.selection.routing,p.selection.routing.analogVias)
  const [lean,dense]=plans
  // Quality scores penalize supply tracks but inner-plane copper does not
  // appear in route length. Permit a bounded increase for sparse designs
  // with an intact return and no extra ADC transitions. This is a policy,
  // not an estimate of fabrication cost.
  const sparse=!!dense&&lean.spec.layerCount===2&&lean.bom.unit<=dense.bom.unit&&r.host!=='midi'&&!r.din&&
    lean.spec.adc<=4&&lean.spec.surface.io.length<=12&&lean.selection.routing.analogVias<=dense.selection.routing.analogVias&&
    lean.selection.routing.changes<=dense.selection.routing.changes+6&&score(lean)<=1.65*score(dense)
  const best=sparse?lean:plans.sort((a,b)=>a.bom.unit-b.bom.unit||score(a)-score(b))[0]
  const comparison='实际试布双层和四层，选择 '+best.spec.layerCount+' 层。'+(plans.length<2?'另一叠层在本轮搜索中未能同时满足约束。':sparse?'低密度、地铜连续，双层未增加模拟信号换层，优先简化制板。':
    '按器件估价、走线长度、弯折和换层评价，额外考虑模拟线的换层次数。PCB 价格另计。')
  Object.assign(best.selection.stack,{trials,comparison})
  best.selection.reason+=comparison
  best.changes.push(comparison)
  return best
}

// Cheap local preview for the sentence editor. Do not run the router,
// persist a version or contact EDA until the user requests a build.
export function estimateSurface(intent){
  const {cornerRadiusMm=2,...functions}=intent
  const r=parameters(functions)
  const rows=candidatesFor(r,null,r.layerCount===2?2:4,{cornerRadiusMm})
  const candidate=rows.find(row=>!row.reason&&row.poses.length)
  if(!candidate)throw Error([...new Set(rows.filter(o=>o.chip.family==='st').map(o=>o.reason))].join(' '))
  const {board,spec}=candidate.poses[0]
  const t=spec.surface
  return {title:titleFor(t),model:spec.mcu,price:candidate.unit,budget:spec.budgetCny,
    layers:r.layerCount,alternatives:rows.filter(o=>!o.reason).length,requirements:r,direct:t.direct,
    choices:rows.map(o=>({model:o.chip.model,unit:o.unit,reason:o.reason??null})),
    adc:t.adc,digital:t.io.length,banks:t.banks.length,pitch:t.knobs>1?t.size.pitch:null,
    width:board.widthMm,height:board.heightMm,radius:cornerRadiusMm,
    holes:board.holes.map(({x,y,drill})=>({x,y,drill})),
    parts:board.components.map(({ref,kind,x,y,value,body})=>({ref,kind,x,y,value,body}))}
}
