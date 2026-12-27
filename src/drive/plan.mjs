import {isDeepStrictEqual as same} from 'node:util'
import {families} from '../auto/catalog.mjs'
import {routeQuality,routeScore,routeSummary} from '../auto/quality.mjs'
import {stackSelection} from '../stack.mjs'
import {place} from '../stm32/layout.mjs'
import {checkMixed,costing} from '../stm32/check.mjs'
import {routeBoard} from '../stm32/route.mjs'
import {parameters,deviceFit,bridgeOptions,driveSpec} from './config.mjs'
import {drivePlacements} from './layout.mjs'
import {checkDrive} from './check.mjs'

function versionNotes(base,spec,board){
  const d=spec.drive
  if(!base)return ['按 '+d.axes+' 轴闭环分配计数定时器和调制输出，建立 '+board.components.length+' 个器件。']
  const before=base.spec.drive
  const updates=[]
  if(spec.mcu!==base.spec.mcu)updates.push('主控 '+base.spec.mcu+' → '+spec.mcu+'，重新编译对应固件。')
  for(const [key,caption,unit] of [['axes','轴数',''],['driver','电机驱动',''],['motorV','动力',' V'],['ratedMa','额定',' mA'],
    ['stallMa','堵转',' mA'],['ppr','每相脉冲',' PPR'],['maxRpm','限速',' rpm'],['pwmHz','调制',' Hz'],
    ['reportMs','回传',' ms'],['timeoutMs','失联停机',' ms'],['feedbackMs','无反馈停机',' ms']]){
    if(d[key]!==before[key])updates.push(caption+' '+before[key]+' → '+d[key]+unit)
  }
  const note=(k,name)=>base.board[k].filter(t=>board[k].some(n=>same(t,n))).length+' / '+base.board[k].length+' '+name
  updates.push('保留 '+note('traces','条铜线')+'，'+note('vias','个过孔')+'。')
  return updates
}

function options(r,base,profile,layers,drivers){
  const attempts=[]
  const poses=drivePlacements(r,base)
  for(const chip of families){
    const reason=deviceFit(chip,r)
    if(reason){attempts.push({chip,reason});continue}
    for(const bridge of drivers.filter(c=>c.eligible)){
      const v={chip,bridge,poses:[]}
      attempts.push(v)
      for(const pose of poses){
        const spec=driveSpec(r,chip,bridge,layers,profile,pose,base)
        const board=place(spec)
        v.unit=costing(board,spec).unit
        if(v.unit>r.budgetCny){v.reason='整板物料估价 ¥'+v.unit+' 超出预算 ¥'+r.budgetCny;break}
        const bad=checkMixed(board,true)[0]
        if(bad){v.issue=bad.detail;continue}
        v.poses.push({spec,board})
      }
      if(!v.poses.length&&!v.reason)v.reason=v.issue
    }
  }
  // Preserve compatible fitted devices on a revision. A new design ranks
  // feasible pairs by the cost of all parts including the external passives.
  const affinity=o=>Number(o.chip.model===base?.spec.mcu)+Number(o.bridge?.model===base?.spec.drive.driver)
  return attempts.sort((a,b)=>Number(!!a.reason)-Number(!!b.reason)||affinity(b)-affinity(a)||(a.unit??0)-(b.unit??0))
}

function layout(v,base,refine){
  const old=base?.board
  const variants=[]
  const stats={attempts:0,complete:0,placements:v.poses.length,routed:0,variants}
  let best,issue
  for(const {spec,board} of v.poses){
    const item={controls:spec.placement.controls??0,offset:spec.placement.bridge??0,south:spec.placement.south??0}
    variants.push(item)
    try{
      const report={}
      if(old)for(const c of board.components)if(old.components.find(t=>t.ref===c.ref)?.locked)c.locked=true
      if(old&&!refine&&same(old.components,board.components)){
        board.traces=structuredClone(old.traces)
        board.vias=structuredClone(old.vias)
        stats.reused=true
      }else{
        routeBoard(board,old,0,report,refine)
        stats.attempts+=report.attempts??1
        stats.complete+=report.complete??1
      }
      const checks=checkDrive(board,spec,old)
      const failure=checks.find(c=>!c.ok)
      if(failure)throw Error(failure.label+'失败。'+failure.detail)
      stats.routed++
      const metrics=routeQuality(board),score=routeScore(metrics)
      Object.assign(item,{score:+score.toFixed(3),length:metrics.length,bottom:metrics.bottom,bends:metrics.bends,changes:metrics.changes})
      if(!best||score<best.score)best={score,spec,board,checks,metrics,item}
    }catch(e){issue??=e.message; item.failed=true}
  }
  if(!best){v.reason=issue||'没有可布通的布局';return}
  best.item.selected=true
  const {board,spec,checks,metrics}=best
  return {board,spec,checks,bom:costing(board,spec),routing:{...stats,...metrics}}
}

function solve(r,base,profile,changes,count,refine){
  const drivers=bridgeOptions(r)
  const rows=options(r,base,profile,count,drivers)
  for(const row of rows){
    if(row.reason)continue
    const plan=layout(row,base,refine)
    if(!plan)continue
    const {spec,board,checks,bom,routing}=plan
    const d=spec.drive,chosen=row.bridge
    const candidates=families.map(c=>{
      const v=c===row.chip?row:rows.find(a=>a.chip===c&&!a.reason)??rows.find(a=>a.chip===c)
      return {model:c.model,architecture:c.family==='st'?'Cortex-'+c.core:c.core,expander:null,flashKB:c.flashKB,ramKB:c.ramKB,
        nvmBytes:c.nvm,adcBits:c.bits,unit:v.unit??null,state:v===row?'selected':v.reason?'rejected':'eligible',
        reason:v===row?'正交计数、调速和串口分配完成，已实际布线并检查':v.reason??'资源和布局通过筛选，未作布线验收'}
    })
    const alternatives=candidates.filter(v=>v.state!=='selected').map(v=>({models:v.model,unit:v.unit,reason:v.reason}))
    const bridges=drivers.map(c=>{
      const item=rows.find(o=>o.chip===row.chip&&o.bridge===c)
      return {...c,selected:c===chosen,unit:item?.unit??null,reason:c.reason||item?.reason||
        (c===chosen?'满足该负载的每轴电流约束并完成布线':'符合电流要求，按物料和改版成本备选')}
    })
    const mx=checks.find(c=>c.id==='drive-timers').detail
    const choices=[['U1',mx],['U11',d.axes+' 轴独立正反转。每轴额定 '+d.ratedMa+' mA、堵转 '+d.stallMa+
      ' mA，匹配本方案上限 '+chosen.rated+' / '+chosen.stall+' mA。'],
      ['U9','USB-B 供控制逻辑，独立串口传输带校验的转速命令和状态。'],
      ['U12','异步清零优先。回路恢复后保持停驱，等待人工确认。'],
      ['U13','检测动力在场并串入许可链。两端共地，不提供系统隔离或精密欠压检测。'],
      ['U14','施密特输入把常闭触点的缓慢电平变化整形成逻辑边沿。'],
      ['Q1','外接动力反向阻断，搭配 D5 瞬态钳位和 C45 储能。'],
      ['J11','每轴四针开集电极反馈，逐相上拉、限流和 RC 滤波。']]
      .map(([ref,reason])=>({ref,reason,model:board.components.find(c=>c.ref===ref).source.mpn}))
    const stack=stackSelection(spec,r.layerCount)
    const reason='按 '+d.axes+' 组独立正交计数、'+d.pwmHz+' Hz 调制、USB 串口和每轴电流，筛选 '+
      candidates.length+' 款主控和 '+bridges.length+' 款驱动。'+(base?'优先沿用兼容的父版器件。':'按合格组合的整板物料估价排序。')+
      '选择 '+spec.mcu+' 与 '+d.driver+'。'+stack.reason
    const summary=[...changes,...versionNotes(base,spec,board)]
    if(!routing.reused)summary.push('比较 '+routing.placements+' 组布局，'+routing.routed+' 组布通并完成本地检查。'+routeSummary(routing))
    return {title:(d.axes===2?'双轴':'单轴')+'有刷直流闭环调速板',spec,board,checks,bom,
      selection:{reason,choices,alternatives,candidates,drivers:bridges,stack,routing},changes:summary,removed:null,
      delta:base?+(bom.unit-base.bom.unit).toFixed(2):0}
  }
  const detail=[...new Set(rows.filter(a=>a.chip.family==='st').map(a=>a.reason))]
  throw Error('运动控制方案未通过。'+detail.join('。'))
}

export function drivePlan(intent,base,changes,profile){
  const r=parameters(intent,base)
  if(base&&!changes.length&&!intent.refine&&same(r,base.spec.requirements)&&profile.cornerRadiusMm===base.spec.cornerRadiusMm)
    throw Error('父版已满足这些条件，请说明本次功能变化。')
  if(base||r.layerCount!=='auto')return solve(r,base,profile,changes,base?.spec.layerCount??r.layerCount,intent.refine)
  const trials=[],plans=[]
  for(const count of [2,4]){
    try{
      const v=solve(r,null,profile,changes,count,false)
      trials.push({count,mcu:v.spec.mcu,width:v.spec.widthMm,height:v.spec.heightMm,unit:v.bom.unit,q:routeQuality(v.board),variants:v.selection.routing.variants})
      plans.push(v)
    }catch(e){trials.push({count,reason:e.message})}
  }
  if(!plans.length)throw Error([...new Set(trials.map(c=>c.reason))].join(' '))
  const [best]=plans.sort((a,b)=>a.bom.unit-b.bom.unit||routeScore(a.selection.routing)-routeScore(b.selection.routing))
  const comparison='实布双层与四层后选择 '+best.spec.layerCount+' 层。'+(plans.length===1?'只有该叠层完成布线和检查。':
    plans[0].bom.unit!==plans[1].bom.unit?'整板物料估价较低。':'元件成本相同，按线长、底层走线、转角和换层次数综合评分。制板费另计。')
  Object.assign(best.selection.stack,{trials,comparison})
  best.selection.reason+=comparison
  best.changes.push(comparison)
  return best
}

// Only for side-by-side inspection of a previously solved automatic stack.
// Repeat the winning placement and routing, never accept stored copper or
// attach the selected project's native proof to an unverified alternative.
export function repeatDriveTrial(v,trial){
  const s=v.spec
  const choice=trial.variants?.find(t=>t.selected)
  const pose=drivePlacements(s).find(t=>t.controls===choice?.controls)
  if(!choice||!pose||trial.mcu!==s.mcu||trial.count===s.layerCount)return
  const spec={...s,layerCount:trial.count,placement:pose}
  const board=place(spec)
  routeBoard(board,null,0,{})
  if(!same(routeQuality(board),trial.q))return
  return {spec,board,bom:costing(board,spec)}
}
