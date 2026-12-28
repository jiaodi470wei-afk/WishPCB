import {supplyChoices} from './supply.mjs'
import {termText} from './termination.mjs'
import {isDeepStrictEqual as same} from 'node:util'
import {benchSearch} from '../auto/bench-plan.mjs'
import {routeScore,routeSummary} from '../auto/quality.mjs'
import {defaultRadius,validRadius} from '../outline.mjs'
import {jobCount,withRoutes} from '../auto/parallel-route.mjs'
import {stackSelection} from '../stack.mjs'
import {assemblyDelta} from '../../web/capture.js'
import {screw,socketName} from './connection.mjs'
import {conditions,requestedText} from './electrical.mjs'
import {parameters,poses,hubSpec,fields} from './config.mjs'
import {checkHub,pathQuality} from './check.mjs'
import {families,titleFor,label,ids,rateText,levelText,inferred,alternatives as frontEnds} from './catalog.mjs'

export const scoreHub=q=>routeScore(q)+q.changes*26+q.data*.33+q.crystal*2+q.skew*20+q.short*2+q.sharp*100
const {estimate:estimateHub,choose,firstBoards}=benchSearch({key:'hub',families,parameters,poses,makeSpec:hubSpec,
  compatible:(a,b)=>same(a.io.map(p=>[p.controller,p.en,p.led]),b.io.map(p=>[p.controller,p.en,p.led])),
  titleFor,check:checkHub,pathQuality,scoreBoard:scoreHub})
export {estimateHub}

// Preparation can fail on an incomplete or impossible request. The normal
// planner alone owns all input checks and error messages.
export async function freshHubJob(intent,run){
  const jobs=jobCount()
  if(jobs<2||!intent?.hub||intent.refine||intent.lockRefs||intent.lockRoutes)return run()
  let boards
  try{
    const {cornerRadiusMm=defaultRadius,...rest}=intent,r=parameters(rest)
    if(r.tidy&&validRadius(cornerRadiusMm)&&r.links.length>=2){
      const counts=r.layerCount==='auto'?[2,4]:[r.layerCount]
      boards=counts.flatMap(l=>firstBoards(r,l,{cornerRadiusMm}))
    }
  }catch{}
  return boards?.length?withRoutes(boards,run,jobs):run()
}

function notes(base,spec,board){
  if(!base)return [board.components.length+' 个元件，'+spec.widthMm+' × '+spec.heightMm+' mm。']
  const result=assemblyDelta(board,base.board)
  const a=base.spec.requirements,b=spec.requirements
  const method={external5V:'独立 5 V 供电',compact:'紧凑尺寸',txHiZ:'TTL 发送独立高阻',idleMs:'失联撤销许可 ms',ordered:'保持端口顺序',armKey:'发送许可键',indicator:'许可指示灯',
    activity:'活动灯',termination:'差分端接',silent:'CAN 硬件静默',tidy:'优化布线'}
  for(const [k,v] of Object.entries(b)){
    if(k==='links'||same(v,a[k]))continue
    const show=x=>x===undefined?'自动':typeof x==='boolean'?x?'开':'关':x
    result.push((fields[k]?.[0]??method[k]??k)+' '+show(a[k])+' → '+show(v))
  }
  const detail=e=>e?[label[e.type],e.peer,rateText(e),levelText(e),requestedText(e),termText(e),e.connector&&socketName(e),e.txHiZ==null?'':e.txHiZ?'未许可时 TX 高阻':'TX 手动跳帽'].filter(Boolean).join(' '):'空'
  for(let i=0;i<Math.max(a.links.length,b.links.length);i++)if(!same(a.links[i],b.links[i]))
    result.push('P'+(i+1)+' '+detail(a.links[i])+' → '+detail(b.links[i]))
  const kept=k=>base.board[k].filter(t=>board[k].some(n=>same(n,t))).length+' / '+base.board[k].length
  return [...result,'保留 '+kept('traces')+' 条走线、'+kept('vias')+' 个过孔。']
}

function describe(plan,base,changes,trials){
  const {spec,board,bom,checks,routing,rows,selected}=plan
  const t=spec.hub
  const candidates=families.map(d=>{
    const a=rows.find(r=>r.d===d)
    return {model:d.model,architecture:d.family==='st'?'Cortex-'+d.core:d.core,expander:null,
      flashKB:d.flashKB,ramKB:d.ramKB,nvmBytes:d.nvm,adcBits:d.bits,unit:a.unit??null,
      state:a===selected?'selected':a.reason?'rejected':'eligible',
      reason:a===selected?'时钟、并发端口、缓存、装配与实际布线通过':a.reason??'资源与装配满足，按成本和父版兼容性保留备选'}
  })
  const alternatives=candidates.filter(c=>c.state!=='selected').map(c=>({models:c.model,unit:c.unit,reason:c.reason}))
  const choices=[{ref:'U1',model:spec.mcu,reason:checks.find(c=>c.id==='hub-resources').detail},
    {ref:'U9',model:'CH340N',reason:'电脑独占 USART1，所有口共用 921600 8N1 主机链路，非满载无损记录。'}]
  if(t.external5V)choices.push(...supplyChoices)
  if(spec.usbProtector)choices.push({ref:'D4',model:spec.usbProtector,reason:'两层板只钳位 USB 数据线，去掉 D4 的 VBUS 支路，为底层回流留连续地铜。'})
  const fronts=t.io.map(e=>{
    const ref=ids(e.i)
    choices.push({ref:e.part==='3V3'?ref.j:ref.u,model:e.part,reason:'P'+(e.i+1)+(e.peer?' · '+e.peer:'')+' · '+label[e.type]+' '+rateText(e)+' '+
      (e.txHiZ?levelText(e)+'，TX 由独立 OE 门控，接收常开':levelText(e)||(e.hwSilent?'硬件静默与控制器只听双重限制':e.term?'终端电阻可跳选':'独立收发'))+(conditions(e)?'。'+conditions(e):'')})
    if(e.term&&e.terminationOhm!=null){
      const resistor=board.components.find(c=>c.ref===ref.term)
      choices.push({ref:ref.term,model:resistor.source.mpn,reason:'P'+(e.i+1)+' · '+termText(e)+'，默认断开。'})
    }
    if(screw(e)){
      const c=board.components.find(c=>c.ref===ref.j)
      choices.push({ref:ref.j,model:c.source.mpn,reason:'P'+(e.i+1)+' · '+c.source.fit})
    }
    return frontEnds(e,t.silent).map(o=>({...o,selected:e.part===o.part}))
  })
  const stack=stackSelection(spec,base?spec.layerCount:t.layerCount)
  if(trials.length){
    stack.trials=trials
    stack.comparison='按双层与四层实布结果比较，考察差分对、收发线、转角和信号过孔。选择 '+spec.layerCount+' 层。'
  }
  const reason=(base?'优先保留兼容父版。':'')+'比较 '+candidates.length+' 款主控。保留电脑串口和 SWD 后，分配 '+
    t.need+' 路外部串口'+(t.hasCan?'和一路独立 CAN':'')+'。逐口按电平、双工方向、速率和启动状态筛选，选用 '+spec.mcu+'。'+(stack.comparison??'')+stack.reason
  const changeset=[...changes,...notes(base,spec,board)]
  if(!routing.reused)changeset.push('试排 '+routing.placements+' 组，'+routing.routed+' 组布通并通过本地检查。'+routeSummary(routing))
  return {title:titleFor(t),spec,board,bom,checks,changes:changeset,delta:base?+(bom.unit-base.bom.unit).toFixed(2):0,
    removed:null,selection:{reason,candidates,alternatives,choices,stack,routing,fronts}}
}

export function hubPlan(intent,base,changes,profile){
  const r=parameters(intent,base)
  if(base&&!changes.length&&!intent.refine&&same(r,base.spec.requirements)&&profile.cornerRadiusMm===base.spec.cornerRadiusMm)
    throw Error('父版已符合这些要求，无变化。')
  const finish=(...args)=>{
    const result=describe(...args)
    const assumptions=(intent.links??[]).map(inferred).filter(Boolean)
    if(assumptions.length){
      result.selection.defaults=assumptions
      result.selection.reason+=assumptions.join('')
    }
    return result
  }
  if(base||r.layerCount!=='auto')return finish(choose(r,base,base?.spec.layerCount??r.layerCount,profile,intent.refine),base,changes,[])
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
  const economy=b&&r.links.length===1&&a.q.changes<=b.q.changes+4&&scoreHub(a.q)<=1.6*scoreHub(b.q)
  const top=economy?a:plans.sort((a,b)=>a.bom.unit-b.bom.unit||a.pose.score-b.pose.score)[0]
  return finish(top,null,changes,trials)
}
