import {isDeepStrictEqual as same} from 'node:util'
import {captureFamilies as families} from '../auto/catalog.mjs'
import {benchSearch} from '../auto/bench-plan.mjs'
import {routeScore,routeSummary} from '../auto/quality.mjs'
import {stackSelection} from '../stack.mjs'
import {assemblyDelta} from '../../web/capture.js'
import {parameters,poses,meterSpec,fields,railText} from './config.mjs'
import {combinations,titleFor,budgetFor,priorities,preference} from './resources.mjs'
import {ids,stores} from './catalog.mjs'
import {checkMeter,pathQuality} from './check.mjs'

export const scoreMeter=q=>routeScore(q)+q.changes*24+q.busLength*.65+q.longest*4+q.crystal*3
const {estimate:estimateMeter,choose}=benchSearch({key:'meter',parameters,poses,makeSpec:meterSpec,budgetFor,preference,
  compatible:(a,b)=>same(a.buses,b.buses)&&same(a.ledPins,b.ledPins),titleFor,check:checkMeter,pathQuality,scoreBoard:scoreMeter})
export {estimateMeter}

function notes(base,spec,board){
  if(!base)return [board.components.length+' 个元件，'+spec.widthMm+' × '+spec.heightMm+' mm。']
  const a=base.spec.requirements,b=spec.requirements
  const result=assemblyDelta(board,base.board)
  if(base.spec.mcu!==spec.mcu)result.unshift('主控 '+base.spec.mcu+' → '+spec.mcu)
  const names={priority:'选型偏好',pathMv:'分流与铜线压降',offsetUa:'失调折算',faultLeds:'各路故障灯',armKey:'启动键',indicator:'状态灯',tidy:'优化布线',record:'掉电记录'}
  const show=v=>v===undefined?'自动':typeof v==='boolean'?v?'开':'关':String(v)
  for(const [k,v] of Object.entries(b)){
    if(k==='rails'||same(v,a[k]))continue
    if(k==='priority'){result.push(names[k]+' '+priorities[a[k]]+' → '+priorities[v]);continue}
    result.push((fields[k]?.[0]??names[k]??k)+' '+show(a[k])+' → '+show(v))
  }
  for(let i=0;i<Math.max(a.rails.length,b.rails.length);i++){
    if(same(a.rails[i],b.rails[i]))continue
    const info=rail=>rail?railText(rail):'无'
    result.push('CH'+(i+1)+' '+info(a.rails[i])+' → '+info(b.rails[i]))
  }
  const kept=k=>base.board[k].filter(t=>board[k].some(n=>same(n,t))).length+' / '+base.board[k].length
  return [...result,'保留 '+kept('traces')+' 条走线、'+kept('vias')+' 个过孔。']
}

function describe(plan,base,changes,trials){
  const {spec,board,bom,checks,routing,rows,selected}=plan
  const t=spec.meter
  const candidates=families.map(c=>{
    const a=rows.find(r=>r.d===c)
    return {model:c.model,architecture:c.family==='st'?'Cortex-'+c.core:c.core,expander:null,
      flashKB:c.flashKB,ramKB:c.ramKB,nvmBytes:c.nvm,adcBits:c.bits,unit:a.unit??null,
      state:a===selected?'selected':a.reason?'rejected':'eligible',
      degradation:a.loss??null,
      reason:a===selected?'时基、存储、总线、预算和布线通过':a.reason??(a.loss>selected.loss?
        '主控占用了更多预算，测量组合偏离本次选型偏好':'资源和装配满足，按成本和父版兼容性保留为备选')}
  })
  const alternatives=candidates.filter(c=>c.state!=='selected').map(c=>({models:c.model,unit:c.unit,reason:c.reason}))
  const choices=[]
  const add=(ref,reason)=>choices.push({ref,model:board.components.find(c=>c.ref===ref).source.mpn,reason})
  add('U1',checks.find(c=>c.id==='meter-memory').detail)
  add('U9','USB-B 同时提供仪表电源与 115200 串口，负载电源由外部提供。')
  if(t.record)add('U4','选可容纳两个完整窗口的最小容量，独立总线，校验后提交。')
  const fronts=t.io.map(e=>{
    const prefix='CH'+(e.i+1)+' · ',id=ids(e.i)
    add(id.monitor,prefix+railText(e)+'，电流步进 '+e.stepUa+' µA，电压读数步进 '+e.busUv/1000+' mV。')
    add(id.shunt,prefix+e.mOhm+' mΩ，含 '+(e.tolerance??1)+'% 公差及 45 °C 温度变化的分流压降估算 '+e.maxMv+' mV，发热 '+e.heatMw+' mW。')
    return combinations(e,t).map(({channel:c,reasons})=>({part:c.part,shunt:c.shunt,mOhm:c.mOhm,
      unit:c.unit,stepUa:c.stepUa??null,maxMv:c.maxMv,selected:e.part===c.part&&e.mOhm===c.mOhm,reasons}))
  })
  const storage=t.record?stores.map(d=>({part:d.source.mpn,bytes:d.bytes,selected:t.memoryBytes===d.bytes,
    reason:d.bytes<2*t.slotBytes?'双槽容量不足':t.memoryBytes===d.bytes?'最小合格容量':'更大容量备选'})):[]
  const stack=stackSelection(spec,base?spec.layerCount:t.layerCount)
  if(trials.length){
    stack.trials=trials
    stack.comparison='双层与四层分别实布，比较取样线长、总线长度、信号换层和转角，稀疏小板优先双层。选用 '+spec.layerCount+' 层。'
  }
  const reason=(base?'优先保留兼容父版。':'')+'比较 '+candidates.length+' 款主控，每路评估 '+fronts[0].length+' 种测量组合。'+
    '先筛选分流压降、差分量程、额定功率和步进，再按“'+priorities[t.priority]+'”比较。整板受更新率和预算约束，同规格通道统一备料。'+
    t.channels+' 路 × '+t.rate+' Hz，含运行预留至少 '+t.bytes+' B SRAM，选用 '+spec.mcu+'。'+(stack.comparison??'')+stack.reason
  const changeset=[...changes,...notes(base,spec,board)]
  if(!routing.reused)changeset.push('试排 '+routing.placements+' 组，'+routing.routed+' 组布通并通过本地检查。'+routeSummary(routing))
  return {title:titleFor(t),spec,board,bom,checks,changes:changeset,delta:base?+(bom.unit-base.bom.unit).toFixed(2):0,
    removed:null,selection:{reason,candidates,alternatives,choices,stack,routing,fronts,storage}}
}

export function meterPlan(intent,base,changes,profile){
  const r=parameters(intent,base)
  if(base&&!changes.length&&!intent.refine&&same(r,base.spec.requirements)&&profile.cornerRadiusMm===base.spec.cornerRadiusMm)
    throw Error('父版已符合这些要求，无变化。')
  if(base||r.layerCount!=='auto')
    return describe(choose(r,base,base?.spec.layerCount??r.layerCount,profile,intent.refine),base,changes,[])
  const trials=[],plans=[]
  for(const count of [2,4]){
    try{
      const p=choose(r,null,count,profile,false)
      trials.push({count,mcu:p.spec.mcu,width:p.spec.widthMm,height:p.spec.heightMm,unit:p.bom.unit,q:p.q,
        attempts:p.routing.attempts,complete:p.routing.complete,variants:p.routing.variants})
      plans.push(p)
    }catch(e){trials.push({count,reason:e.message})}
  }
  if(!plans.length)throw Error([...new Set(trials.map(o=>o.reason))].join(' '))
  const [a,b]=plans
  const compact=b&&a.bom.unit<=b.bom.unit&&r.rails.length<=2&&a.q.changes<=b.q.changes+4&&scoreMeter(a.q)<=1.75*scoreMeter(b.q)
  const top=compact&&a.selected.loss<=b.selected.loss?a:plans.sort((a,b)=>a.selected.loss-b.selected.loss||a.bom.unit-b.bom.unit||a.pose.score-b.pose.score)[0]
  return describe(top,null,changes,trials)
}
