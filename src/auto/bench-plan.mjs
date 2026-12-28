import {isDeepStrictEqual as same} from 'node:util'
import {captureFamilies} from '../auto/catalog.mjs'
import {routeQuality} from '../auto/quality.mjs'
import {place} from '../stm32/layout.mjs'
import {checkMixed,costing,sameLocks} from '../stm32/check.mjs'
import {evaluateRoute} from './parallel-route.mjs'

// Shared placement → clearance → budget → routing → post-route checks
// for bench instruments. A compatible locked parent always wins over a
// cheaper clean-sheet solution. The domain supplies electrical checks,
// placement variants and additional terms for route scoring.
export function benchSearch({key,families=captureFamilies,parameters,poses,makeSpec,budgetFor,preference,compatible,titleFor,check,pathQuality,scoreBoard}){
  function candidates(r,base,count,profile,refine){
    return families.map(d=>{
      const row={d,layouts:[]}
      const failures=[]
      for(const p of poses(r,base,refine)){
        try{
          let spec=makeSpec(r,d,count,profile,p,base)
          let board=place(spec)
          let unit=costing(board,spec).unit
          if(budgetFor&&unit>r.budgetCny){
            spec=makeSpec(r,d,count,profile,p,base,budgetFor(board,r))
            board=place(spec)
            unit=costing(board,spec).unit
          }
          if(unit>r.budgetCny)throw Error('单板物料 ¥'+unit+' 超出预算 ¥'+r.budgetCny+'。')
          const bad=checkMixed(board,true)[0]
          if(bad)throw Error(bad.detail)
          row.layouts.push({spec,board,unit,keep:!!base&&compatible(base.spec[key],spec[key])})
        }catch(e){failures.push(e.message)}
      }
      row.layouts.sort((a,b)=>Number(b.keep)-Number(a.keep)||a.unit-b.unit)
      if(!row.layouts.length)row.reason=failures[0]
      else{
        row.unit=row.layouts[0].unit
        if(preference)row.loss=preference(row.layouts[0].spec[key])
      }
      return row
    }).sort((a,b)=>Number(!!a.reason)-Number(!!b.reason)||Number(b.d.model===base?.spec.mcu)-Number(a.d.model===base?.spec.mcu)||
      (a.loss??0)-(b.loss??0)||(a.unit??0)-(b.unit??0))
  }

  function fail(rows){
    throw Error([...new Set(rows.filter(a=>a.d.family==='st').map(a=>a.reason))].join(' '))
  }
  function estimate(intent){
    const {cornerRadiusMm=2,...f}=intent
    const r=parameters(f)
    const rows=candidates(r,null,r.layerCount===2?2:4,{cornerRadiusMm})
    const first=rows.find(a=>!a.reason)
    if(!first)fail(rows)
    const {spec,board}=first.layouts[0],t=spec[key]
    return {title:titleFor(t),model:spec.mcu,price:first.unit,budget:spec.budgetCny,
      width:board.widthMm,height:board.heightMm,radius:cornerRadiusMm,layers:r.layerCount,
      choices:rows.map(a=>({model:a.d.model,unit:a.unit,reason:a.reason??null,...(preference?{loss:a.loss}:{})})),
      holes:board.holes.map(({x,y,drill})=>({x,y,drill})),
      parts:board.components.map(({ref,kind,x,y,value,body})=>({ref,kind,x,y,value,body})),[key]:t}
  }
  function trial(row,base,refine){
    const old=base?.board
    const variants=[]
    const stats={attempts:0,complete:0,placements:0,routed:0,variants}
    const valid=[]
    for(const {spec,board,unit,keep} of row.layouts){
      if(valid.length&&(valid[0].keep!==keep||valid[0].bom.unit<unit))break
      stats.placements++
      const pose={...spec.placement,unit,center:board.components[0].x}
      variants.push(pose)
      try{
        if(old)for(const c of board.components)if(old.components.some(t=>t.ref===c.ref&&t.locked))c.locked=true
        // Check component locks before routing, with the same geometry rules
        // as the final comparison. Copper is checked after the actual route.
        if(old&&spec.hub&&!sameLocks({...old,traces:[],vias:[]},board))
          throw Error('试排会改动已锁定的器件位置、封装或焊盘。')
        if(old&&!refine&&same(board.components,old.components)){
          board.traces=structuredClone(old.traces)
          board.vias=structuredClone(old.vias)
          stats.reused=true
        }else{
          const report={}
          try{evaluateRoute(board,old,report,refine)}
          finally{stats.attempts+=report.attempts??1;stats.complete+=report.complete??0}
        }
        const checks=check(board,spec,old)
        const bad=checks.find(a=>!a.ok)
        if(bad)throw Error(bad.label+'失败。'+bad.detail)
        const q={...routeQuality(board),...pathQuality(board)}
        Object.assign(pose,q,{score:+scoreBoard(q).toFixed(3)})
        valid.push({spec,board,checks,keep,bom:costing(board,spec),pose,q})
        stats.routed++
      }catch(e){pose.reason=e.message;pose.failed=true}
    }
    const first=valid.sort((a,b)=>a.pose.score-b.pose.score)[0]
    if(!first){row.reason=variants[0].reason;return}
    row.unit=first.bom.unit
    first.pose.selected=true
    return {...first,routing:{...stats,...first.q}}
  }

  function choose(r,base,count,profile,refine){
    const rows=candidates(r,base,count,profile,refine)
    const failed=new Map()
    for(const row of rows){
      if(row.reason)continue
      if(failed.has(row.d.series)){row.reason=failed.get(row.d.series);continue}
      const answer=trial(row,base,refine)
      if(answer)return {...answer,rows,selected:row}
      failed.set(row.d.series,row.reason)
    }
    fail(rows)
  }
  function firstBoards(r,count,profile){
    const row=candidates(r,null,count,profile,false).find(a=>!a.reason)
    return row?.layouts.filter(p=>p.unit===row.unit).map(p=>p.board)??[]
  }
  return {estimate,choose,firstBoards}
}
