import {stackSelection} from '../stack.mjs'
import {isDeepStrictEqual as same} from 'node:util'
import {describeInstruments} from './peripherals.mjs'
import {place} from './layout.mjs'
import {candidates} from './config.mjs'
import {routeQuality,routeSummary} from '../auto/quality.mjs'
import {routeBoard} from './route.mjs'
import {checkStm,costing,sameLocks} from './check.mjs'

function solve(spec,old,refine){
  let failure
  const strategies=[...new Set([spec.pinStrategy,undefined,'perimeter','timer'])]
  const tried=new Set()
  for(const [index,pinStrategy] of strategies.entries()){
    if(pinStrategy)spec.pinStrategy=pinStrategy
    else delete spec.pinStrategy
    const board=place(spec)
    const signature=JSON.stringify(board.stm32.pinout)
    if(tried.has(signature))continue
    tried.add(signature)
    const bom=costing(board,spec)
    if(bom.unit>spec.budgetCny)throw new Error(spec.mcu+' 的物料估算 ¥'+bom.unit.toFixed(2)+' 超出预算 ¥'+spec.budgetCny+'。')
    if(old){
      for(const c of board.components)if(old.components.some(p=>p.ref===c.ref&&p.locked))c.locked=true
      if(old.components.some(p=>p.locked&&!board.components.some(c=>c.ref===p.ref&&c.value===p.value&&
        c.footprint===p.footprint&&p.x===c.x&&p.y===c.y)))throw new Error('本次改版会更换、移动或拆除已锁定器件。')
    }
    try{
      const routing={}
      routeBoard(board,old,0,routing,refine)
      if(old&&!sameLocks(old,board))throw new Error('改版将改变已锁定的位置、器件或铜线。')
      return {board,bom,routing}
    }catch(e){
      failure??=e
      if(!spec.gpio&&!spec.pwm||e.message.includes('锁'))break
      const {pinout,ports}=board.stm32
      if(!pinStrategy&&pinout[e.failed]?.role==='GPIO'&&pinout[e.failed].number>=33&&
        ports.some(p=>p.ref==='J11')&&ports.some(p=>p.ref==='J10'&&p.signals.includes(e.failed))){
        const retry='north:'+e.failed
        if(!strategies.includes(retry))strategies.splice(index+1,0,retry)
      }
    }
  }
  throw failure
}

export function stm32Plan(intent,base,changes,profile,expanded=false){
  const {choices,rows}=candidates(intent,base,profile,expanded)
  const old=base?.board
  let failure
  for(const row of choices){
    const {spec,d}=row
    try{
      if(base?.spec.pinStrategy)spec.pinStrategy=base.spec.pinStrategy
      if(old&&!changes.length&&!intent.refine&&same(spec,base.spec))throw new Error('当前 STM32 板已满足本次要求，请说明要改变的接口、资源或供电。')
      const {board,bom,routing}=solve(spec,old,intent.refine)
      const checks=checkStm(board,spec,old)
      const problem=checks.find(c=>!c.ok)
      if(problem)throw new Error(problem.label+'未通过。'+problem.detail)
      const {clock,ports}=board.stm32
      const power=spec.inputV===5?'5 V 输入经 AP2112K 降至 3.3 V':'3.3 V 直接输入，无稳压器'
      const osc=clock.source==='HSE'?'8 MHz 石英晶体':'片内 8 MHz RC'
      const list=ports.filter(p=>!['J1','J2','J3'].includes(p.ref)).map(p=>p.label)
      const a=spec.accessories
      const title=d.model+(a?.records?' 温度记录板':a?.thermometer?' 板载测温开发板':a?.memory?' 存储扩展板':' 最小系统板')
      const lock=spec.requested.mcu?'按指定型号，':spec.requested.family?'在指定系列中':spec.economy?'按物料成本优先':
        base&&base.spec.mcu===d.model?'沿用父版主控，':spec.requested.flashKB||spec.requested.ramKB||spec.requested.clockMHz||spec.requested.clockMinMHz||spec.requested.clockMaxMHz?'根据资源需求':'采用默认性能配置，'
      const timing=osc+(clock.pll?' ÷ '+clock.predivider+' × '+clock.multiplier:'')+'，目标主频 '+clock.sysMHz+' MHz。'
      const selection={
        reason:lock+'选择 '+d.model+'，提供 '+d.flashKB+' KB Flash 和 '+d.ramKB+' KB SRAM。'+power+'。'+timing+
          '保留 SWD、BOOT0 跳帽及复位按钮。'+(list.length?'另引出 '+list.join('、')+'。':'')+
          describeInstruments(spec).map(p=>p.model+'，'+p.reason).join(''),
        choices:[
          {ref:'U1',model:d.model,reason:'Cortex-'+d.core+'，LQFP48，使用实际芯片及外围电路。'},
          {ref:spec.inputV===5?'U2':'J1',model:spec.inputV===5?'AP2112K-3.3TRG1':'3V3 IN',reason:power+'。'},
          {ref:clock.source==='HSE'?'Y1':'U1',model:clock.source==='HSE'?'X32258MOB4SI':'HSI',reason:timing},
          ...describeInstruments(spec),
          ...ports.filter(p=>p.ref!=='J1').map(p=>({ref:p.ref,model:p.label,reason:'从 1 脚起 '+p.signals.join('、')+'。'}))
        ],
        alternatives:rows.filter(r=>r.d!==d).map(r=>{
          let candidate
          try{candidate=place({...spec,mcu:r.d.model,clock:r.spec.clock??spec.clock})}
          catch(e){return {models:r.d.model,unit:null,reason:[...new Set([...r.reasons,e.message])].join('、')}}
          return {models:r.d.model,unit:costing(candidate,spec).unit,reason:r.reasons.join('、')||
            (r.d.price>d.price?'资源有余量，物料估价较高。':'可选较低配置，保留本次优先级。')}
        })
      }
      const summary=[]
      if(spec.layerCount&&!expanded){
        selection.stack=stackSelection(spec,spec.requested.layerCount)
        selection.reason+=selection.stack.reason
      }
      if(spec.tidy){
        selection.routing={...routing,...routeQuality(board)}
        summary.push(routeSummary(selection.routing))
      }
      if(old){
        const added=board.components.filter(c=>!old.components.some(p=>p.ref===c.ref))
        const removed=old.components.filter(c=>!board.components.some(p=>p.ref===c.ref))
        const edited=board.components.filter(c=>old.components.some(p=>p.ref===c.ref&&!same(p,c)))
        if(added.length)summary.push('新增 '+added.map(c=>c.ref+' '+c.value).join('、'))
        if(removed.length)summary.push('移除 '+removed.map(c=>c.ref+' '+c.value).join('、'))
        if(edited.length)summary.push('按新需求更新 '+edited.map(c=>c.ref==='U1'&&d.model===base.spec.mcu?'U1 的引脚分配':c.ref).join('、'))
        if(a?.records&&(a.intervalS!==base.spec.accessories?.intervalS||a.records!==base.spec.accessories?.records))
          summary.push('按 '+a.intervalS+' 秒间隔保留 '+a.historyHours+' 小时温度记录，需 '+a.records+' 条，容量 '+a.slots+' 条。')
        const kept=old.traces.filter(t=>board.traces.some(b=>same(t,b))).length
        summary.push('保留 '+kept+' / '+old.traces.length+' 条父版铜线和全部安装孔，复核修改后的各层网络。')
      }else{
        summary.push('生成 '+board.components.length+' 个器件和 '+board.vias.length+' 个过孔。'+timing)
        summary.push(power+'，所有信号接口使用 3.3 V 电平。')
      }
      return {spec,board,bom,title,selection,checks,changes:[...changes,...summary],removed:null,
        delta:base?+(bom.unit-base.bom.unit).toFixed(2):0}
    }catch(e){
      if(e.message.startsWith('当前 STM32 板'))throw e
      row.reasons.push(e.message)
      if(!failure||e.message.includes('超出预算'))failure=e
    }
  }
  throw failure??new Error('找不到可布通的 STM32 组合。')
}
