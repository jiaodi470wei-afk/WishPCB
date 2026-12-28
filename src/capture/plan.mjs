import {isDeepStrictEqual as same} from 'node:util'
import {captureFamilies as families} from '../auto/catalog.mjs'
import {routeScore,routeSummary} from '../auto/quality.mjs'
import {stackSelection} from '../stack.mjs'
import {benchSearch} from '../auto/bench-plan.mjs'
import {parameters,poses,captureSpec,fields} from './config.mjs'
import {receiverOptions,titleFor} from './resources.mjs'
import {assemblyDelta} from '../../web/capture.js'
import {gates} from './catalog.mjs'
import {checkCapture,pathQuality} from './check.mjs'

export const scoreCapture=q=>routeScore(q)+q.probeVias*55+q.longest*3+q.crystal*3

const {estimate:estimateCapture,choose}=benchSearch({key:'capture',parameters,poses,makeSpec:captureSpec,
  compatible:(a,b)=>same(a.banks,b.banks),titleFor,check:checkCapture,pathQuality,scoreBoard:scoreCapture})
export {estimateCapture}

function notes(base,spec,board){
  if(!base)return [board.components.length+' 个元件，'+spec.widthMm+' × '+spec.heightMm+' mm。']
  const result=[]
  if(base.spec.mcu!==spec.mcu)result.push('主控 '+base.spec.mcu+' → '+spec.mcu)
  result.push(...assemblyDelta(board,base.board))
  const names={dutyCycle:'占空比统计',lsbFirst:'SPI 低位在先',bindings:'协议通道',testHz:'自检输出 Hz',armKey:'采集键',indicator:'指示灯',protocols:'协议',tidy:'优化布线',hysteresis:'施密特输入'}
  for(const [k,v] of Object.entries(spec.requirements)){
    const old=base.spec.requirements[k]
    const show=x=>x===undefined?'自动':typeof x==='object'?JSON.stringify(x):String(x)
    if(!same(old,v))result.push((fields[k]?.[0]??names[k]??k)+' '+show(old)+' → '+show(v))
  }
  const kept=k=>base.board[k].filter(t=>board[k].some(a=>same(a,t))).length+' / '+base.board[k].length
  return [...result,'保留 '+kept('traces')+' 条走线、'+kept('vias')+' 个过孔。']
}

function describe(plan,base,changes,trials){
  const {spec,board,bom,checks,routing,rows,selected}=plan
  const t=spec.capture
  const candidates=families.map(c=>{
    const v=rows.find(a=>a.d===c)
    return {model:c.model,architecture:c.family==='st'?'Cortex-'+c.core:c.core,expander:null,
      flashKB:c.flashKB,ramKB:c.ramKB,nvmBytes:c.nvm,adcBits:c.bits,unit:v.unit??null,
      state:v===selected?'selected':v.reason?'rejected':'eligible',
      reason:v===selected?'时钟、端口、内存和实布通过':v.reason??'资源和装配满足，按成本和父版兼容性保留为备选'}
  })
  const alternatives=candidates.filter(c=>c.state!=='selected').map(c=>({models:c.model,unit:c.unit,reason:c.reason}))
  const choices=[]
  const add=(ref,reason)=>choices.push({ref,model:board.components.find(c=>c.ref===ref).source.mpn,reason})
  add('U1',checks.find(a=>a.id==='capture').detail)
  add('U9','单线供电及采后导出，隔离采样时序与电脑收包速度。')
  add('D10','每路接口旁放置一只低电容双向静电抑制器。')
  for(const g of t.banks)add(g.ref,'D'+g.start+(g.count>1?' 至 D'+(g.start+g.count-1):'')+'，'+
    (gates[g.type].low?'低阈值快沿输入，可接合格的 1.8 / 2.5 V 推挽信号。':
      gates[g.type].schmitt?'带迟滞的 3.3 / 5 V 输入，允许慢边沿。':'多路快沿缓冲，保持通道顺序并减少封装。'))
  const stack=stackSelection(spec,base?spec.layerCount:t.layerCount)
  if(trials.length){
    stack.trials=trials
    stack.comparison='双层与四层独立布线。'+(trials.every(a=>a.q)?'比较采样网换层、最长通道、显式线长与转折，低速稀疏板优先双层。':'另一种叠层未通过本轮全部检查。')+'选用 '+spec.layerCount+' 层。'
  }
  const receivers=receiverOptions(t)
  const reason=(base?'优先保留兼容父版。':'')+'比较 '+candidates.length+' 款主控，'+receivers.length+' 种合格的输入分组。'+
    '每个定时请求读取完整端口，环形区和运行空间至少 '+t.bytes+' B，选用 '+spec.mcu+'。'+
    (stack.comparison??'')+stack.reason
  const changeset=[...changes,...notes(base,spec,board)]
  if(!routing.reused)changeset.push('试排 '+routing.placements+' 组，'+routing.routed+' 组布通并通过本地检查。'+routeSummary(routing))
  return {title:titleFor(t),spec,board,bom,checks,changes:changeset,delta:base?+(bom.unit-base.bom.unit).toFixed(2):0,
    removed:null,selection:{reason,candidates,alternatives,choices,stack,routing,receivers:receivers.map((o,i)=>({
      models:o.parts.map(g=>g.mpn),unit:o.unit,selected:spec.placement.pack===i}))}}
}

export function capturePlan(intent,base,changes,profile){
  const r=parameters(intent,base)
  if(base&&!changes.length&&!intent.refine&&same(r,base.spec.requirements)&&profile.cornerRadiusMm===base.spec.cornerRadiusMm)
    throw Error('父版已符合这些要求，无变化。')
  if(base||r.layerCount!=='auto')return describe(choose(r,base,base?.spec.layerCount??r.layerCount,profile,intent.refine),base,changes,[])
  const trials=[],plans=[]
  for(const count of [2,4]){
    try{
      const p=choose(r,null,count,profile,false)
      trials.push({count,mcu:p.spec.mcu,width:p.spec.widthMm,height:p.spec.heightMm,unit:p.bom.unit,q:p.q,variants:p.routing.variants})
      plans.push(p)
    }catch(e){trials.push({count,reason:e.message})}
  }
  if(!plans.length)throw Error([...new Set(trials.map(o=>o.reason))].join(' '))
  const [a,b]=plans
  const simple=b&&a.bom.unit<=b.bom.unit&&r.channels<=4&&r.sampleHz<=1000000&&a.q.probeVias<=b.q.probeVias&&
    a.q.changes<=b.q.changes+4&&scoreCapture(a.q)<=1.65*scoreCapture(b.q)
  const top=simple?a:plans.sort((a,b)=>a.bom.unit-b.bom.unit||a.pose.score-b.pose.score)[0]
  return describe(top,null,changes,trials)
}
