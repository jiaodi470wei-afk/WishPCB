import {stackSelection,automaticLayers} from '../stack.mjs'
import {isDeepStrictEqual as same} from 'node:util'
import {place} from '../stm32/layout.mjs'
import {stm32Plan} from '../stm32/plan.mjs'
import {describeInstruments} from '../stm32/peripherals.mjs'
import {costing,checkMixed} from '../stm32/check.mjs'
import {linkOptions} from './link-layout.mjs'
import {routeQuality,routeScore,routeSummary} from './quality.mjs'
import {routeBoard} from '../stm32/route.mjs'
import {describeHumidity,compareSensors} from './climate.mjs'
import {describeTilt,accelChoices} from './tilt.mjs'
import {describeBank} from './pwm.mjs'
import {families} from './catalog.mjs'
import {populate} from './layout.mjs'
import {checkAuto} from './check.mjs'
import {alarmText,requirements,defaults,reasons,coreSpec,stSpec,bankOption,needsBank,parameterOption} from './config.mjs'

function trial(d,s,base,profile){
  try{s=parameterOption(d,s)}catch(e){return {d,reason:e.message}}
  const rejected=reasons(d,s)
  if(rejected.length)return {d,reason:rejected.join('，')}
  const st=d.family==='st'
  try{
    const {spec,req}=st?stSpec(d,s,base,profile):{spec:coreSpec(d,s,base,profile)}
    if(spec.usbLink&&base?.spec.placement)spec.placement=base.spec.placement
    const board=st?place(spec):populate(spec)
    const unit=costing(board,spec).unit
    const fail=reason=>({d,reason,unit})
    if(unit>s.budgetCny)return fail('预计 ¥'+unit.toFixed(2)+'，超出预算 ¥'+s.budgetCny)
    for(const c of base?.board.components??[])if(c.locked&&!board.components.some(p=>p.ref===c.ref&&p.value===c.value&&
      p.footprint===c.footprint&&p.x===c.x&&p.y===c.y))return fail('与锁定器件 '+c.ref+' 冲突')
    const error=checkMixed(board,true).find(t=>!t.ok)
    if(error&&!(spec.usbLink&&linkOptions(spec,base).some(placement=>checkMixed(place({...spec,placement}),true).length===0)))return fail(error.detail)
    return {d,spec,req,board,unit}
  }catch(e){
    return {d,reason:e.message.replace(/^没有符合全部约束的 STM32。(.+)。$/,(_,msg)=>msg.split('，').find(p=>p.startsWith(d.model))??msg)}
  }
}

function* strategies(spec,r,base){
  // First preserve the parent's geometry. Try another legal outline only for a
  // new design with at least one free axis. Then revisit multifunction pins.
  const start=base?.spec.mcu===spec.mcu?base.spec.pinStrategy:undefined
  // Dense analogue banks compete for the southern fanout. Prioritise their
  // first pair (or the active UART) before growing an unconstrained outline.
  const dense=spec.adc>=6
  // ATmega ADC0..5 use the same side of the TQFP as RX/TX. Leave
  // room for the two serial traces before fanning out the analogue header.
  if(dense&&!base&&spec.controller==='avr'&&spec.uart1)yield {pinStrategy:start,order:3}
  if(dense&&!base&&spec.uart2&&spec.uart3)yield {pinStrategy:start,order:5}
  yield {pinStrategy:start}
  if(dense){
    yield {pinStrategy:start,order:5}
    if(spec.uart1)yield {pinStrategy:start,order:3}
  }
  if(!base){
    for(const [dw,dh] of [[0,2],[2,0],[2,2],[4,0],[0,4],[2,4]]){
      if(r.widthMm&&dw||r.heightMm&&dh||spec.widthMm+dw>110||spec.heightMm+dh>90)continue
      yield {widthMm:spec.widthMm+dw,heightMm:spec.heightMm+dh}
    }
  }
  for(const pinStrategy of (spec.application?[undefined,'perimeter','timer']:[undefined,'adc','pwm','io']))if(pinStrategy!==start)yield {pinStrategy}
  for(const [i,enabled] of [spec.i2c,spec.i2c,spec.uart1,spec.controller==='wch',spec.adc].entries())
    if(enabled)yield {pinStrategy:start,order:i+1}
}

function resolveLayout(initial,base,order,refine){
  const old=base?.board
  const choices=linkOptions(initial,base)
  const totals={attempts:0,complete:0,placements:choices.length,routed:0}
  let best,failure
  for(const placement of choices){
    const spec=placement?{...initial,placement}:initial
    const board=spec.application?place(spec):populate(spec)
    if(old)for(const c of board.components)if(old.components.some(p=>p.ref===c.ref&&p.locked))c.locked=true
    const routing={}
    try{
      const conflict=spec.usbLink&&checkMixed(board,true)[0]
      if(conflict)throw Error(conflict.detail)
      routeBoard(board,old,order,routing,refine)
      const checks=checkAuto(board,spec,old)
      const error=checks.find(c=>!c.ok)
      if(error)throw Error(error.label+'未通过。'+error.detail)
      if(choices.length===1)return {board,spec,checks,routing}
      totals.routed++
      const q=routeQuality(board),score=routeScore(q)
      if(!best||score<best.score)best={board,spec,checks,routing:totals,score}
    }catch(e){
      if(e.message.includes('锁线'))throw e
      failure??=e
    }
    totals.attempts+=routing.attempts??0
    totals.complete+=routing.complete??0
  }
  if(!best)throw failure
  return best
}

function routeCore(candidate,r,base,changes,refine){
  const old=base?.board,{d}=candidate
  const seen=new Set()
  let failure
  for(const {pinStrategy,order=0,...size} of strategies(candidate.spec,r,base)){
    const initial={...candidate.spec,...size,auto:true,requirements:r,...(pinStrategy?{pinStrategy}:{})}
    const test=initial.application?place(initial):populate(initial)
    const signature=JSON.stringify([test.widthMm,test.heightMm,order,(test.core??test.stm32).pinout])
    if(seen.has(signature))continue
    seen.add(signature)
    try{
      const {board,spec,checks,routing}=resolveLayout(initial,base,order,refine)
      const core=board.core??board.stm32
      const bom=costing(board,spec)
      const title=d.model+' '+(spec.usbLink&&spec.accessories?.records?'USB 环境记录器':spec.tilt?(spec.alarm?.metric==='tilt'?'倾角提醒器':'倾角测量板'):spec.parameters&&!spec.alarm?'参数存储控制板':spec.alarm?'环境报警板':spec.accessories?.records?'环境记录板':spec.humidity||spec.light||spec.thermometer?
        '环境采集板':spec.adc?'多通道采集板':spec.pwm?'PWM 控制板':spec.buzzer?'声响提示板':'核心板')
      const reason=checks.find(c=>c.id==='rails').detail+alarmText(spec.alarm)+describeTilt(spec)+
        (spec.serialRemap?'USART2 占用 PA2、PA3，改用 J13 的 USART3，保留请求的模拟输入。':'')
      const choices=[
        {ref:'U1',model:d.model,reason:(spec.application?'Cortex-'+d.core+'，LQFP48':d.core+'，'+d.package)+'。'+checks[0].detail},
        {ref:spec.rail==='3V3'&&spec.inputV===5?'U2':'J1',model:spec.rail==='3V3'&&spec.inputV===5?'AP2112K-3.3TRG1':'POWER',reason:checks.find(c=>c.id==='rails').detail},
        ...(spec.application?[{ref:spec.clock.source==='HSE'?'Y1':'U1',model:spec.clock.source,reason:checks.find(c=>c.id==='frequency').detail}]:[]),
        ...(spec.expander?[{ref:'U7',model:spec.expander.model,reason:'释放定时器引脚，使用 0x40，OE 上拉。'+describeBank(spec.expander)}]:[]),
        ...describeInstruments(spec),
        ...(spec.parameters?[{ref:spec.parameters.internal?'U1':'U4',model:'校准参数区',reason:checks.find(c=>c.id==='parameters').detail}]:[]),
        ...[['J1',spec.usbLink?'USB-B 插座用一根数据线同时提供 5 V 和串口数据。':''],
          ['U9','串口桥在 3.3 V 电平下工作，内置时钟，保留主控 SWD 接口。'],
          ['D4','两路低电容 ESD 钳位，USB 数据走线贯穿两对 I/O 焊盘。'],
          ['U10','通过 1 nF 电容设定接通斜率，隔离后级的大电容负载。'],
          ['U5','按照度选数字环境光传感器，顶面采光，I²C 地址 0x10。'],
          ['U6',describeHumidity(spec)],
          ['U8',describeTilt(spec)],
          ['R13','10 Ω 串联滤波，C19 就近旁路 I/O 电源，C20 和 C21 旁路测量电源。'],
          ['C20','1 µF / 16 V 钽电容，A 壳，色带为正，焊接时对准 + 号。'],
          ['BZ1','5 V 有源电磁蜂鸣器，可直接通断发声。'],
          ['Q1','逻辑电平 MOS 管分担线圈电流，栅极下拉使复位期间关闭。'],
          ['D3','反向并联在蜂鸣器两端，限制开关瞬态。']]
          .filter(([id,why])=>(id!=='J1'||why)&&board.components.some(c=>c.ref===id))
          .map(([ref,why])=>({ref,model:board.components.find(c=>c.ref===ref).source.mpn,reason:why})),
        ...core.ports.slice(1).map(p=>({ref:p.ref,model:p.label,reason:'从 1 脚起 '+p.signals.join('、')+'。'}))
      ]
      const summary=changes.slice()
      if(spec.tidy){
        const q=routeQuality(board)
        if(routing.placements)summary.push('比较 '+routing.placements+' 组器件布局，'+routing.routed+' 组完成布线与本地检查，保留走线、转角和换层综合评分最佳的方案。')
        summary.push(routeSummary(q))
      }
      if(size.widthMm)summary.push('为保留连续地平面与走线间距，板框自动调整至 '+spec.widthMm+' × '+spec.heightMm+' mm。')
      if(!old)summary.push('按功能选出 '+d.model+'，生成 '+board.components.length+' 个器件和 '+board.vias.length+' 个过孔。')
      else{
        const added=board.components.filter(c=>!old.components.some(p=>p.ref===c.ref))
        const removed=old.components.filter(c=>!board.components.some(p=>p.ref===c.ref))
        const edited=board.components.filter(c=>old.components.some(p=>p.ref===c.ref&&!same(c,p)))
        if(added.length)summary.push('新增 '+added.map(c=>c.ref+' '+c.value).join('、'))
        if(removed.length)summary.push('移除 '+removed.map(c=>c.ref+' '+c.value).join('、'))
        if(edited.length)summary.push('更新 '+edited.map(c=>c.ref).join('、'))
        if(!same(spec.alarm,base.spec.alarm))summary.push(alarmText(spec.alarm)||'取消阈值报警。')
        if(spec.accessories?.records&&!same(base.spec.accessories,spec.accessories))summary.push(checks.find(c=>c.id==='memory').detail)
        summary.push('保留 '+old.traces.filter(t=>board.traces.some(v=>same(v,t))).length+' / '+old.traces.length+' 条父版铜线，复核安装孔和全部锁定对象。')
      }
      return {spec,board,title,checks,bom,selection:{reason,choices,...(spec.tidy?{routing:{...routing,...routeQuality(board)}}:{})},changes:summary,delta:base?+(bom.unit-base.bom.unit).toFixed(2):0,removed:null}
    }catch(e){failure??=e;if(e.message.includes('锁线'))throw e}
  }
  throw failure
}

function routeSt(row,r,base,changes,profile,refine){
  const req={...row.req,...(refine?{refine:true}:{}),...(base?{widthMm:base.spec.widthMm,heightMm:base.spec.heightMm}:{})}
  const parent=base?{...base,spec:{...base.spec,stm32:true,requested:{}}}:null
  const plan=stm32Plan(req,parent,changes,profile,true)
  plan.spec={...plan.spec,...(r.sampleSeconds?{sampleSeconds:r.sampleSeconds}:{}),auto:true,requirements:r,logicV:3.3,rail:'3V3',baud:9600}
  plan.checks=checkAuto(plan.board,plan.spec,base?.board)
  const issue=plan.checks.find(c=>!c.ok)
  if(issue)throw new Error(issue.detail)
  plan.selection.reason=plan.selection.reason.replace('按指定型号，','')
  if(!plan.spec.accessories)plan.title=plan.spec.mcu+(plan.spec.adc?' 多通道采集板':plan.spec.pwm?' PWM 控制板':plan.spec.uart2?' 串口控制板':' 核心板')
  return plan
}

function solve(intent,base,changes,profile,r,count){
  const s=defaults(r)
  if(count)s.layerCount=count
  if(base&&!changes.length&&!intent.refine&&same(base.spec.requirements,r))throw new Error('父版已满足这些条件，请说明本次功能变化。')
  if(base&&(r.widthMm&&r.widthMm!==base.spec.widthMm||r.heightMm&&r.heightMm!==base.spec.heightMm))
    throw new Error('改版不能改变已锁定的外形尺寸。')
  const bank=needsBank(s)||!!(s.pwm&&base?.spec.expander&&!intent.economy&&!s.nativePwm&&r.pca9685!==false)
  const expanded=bank?bankOption(s,r):null
  const rows=families.map(d=>{
    const direct=trial(d,expanded??s,base,profile)
    if(expanded||!direct.reason||!s.pwm||s.nativePwm||r.i2c===false||r.pca9685===false)return direct
    const fallback=trial(d,bankOption(s,r),base,profile)
    if(fallback.reason)return direct
    return fallback
  })
  const area=row=>row.spec.widthMm*row.spec.heightMm
  const prefer=row=>base&&!intent.economy&&base.spec.mcu===row.d.model?1:0
  const choices=rows.filter(row=>!row.reason).sort((a,b)=>prefer(b)-prefer(a)||
    (s.compact&&!s.economy?area(a)-area(b):0)||a.unit-b.unit||area(a)-area(b))
  const failedLayouts=new Map()
  for(const row of choices){
    const key=JSON.stringify([row.board.components[0].footprint,row.board.widthMm,row.board.heightMm,row.board.core?.pinout??row.board.stm32?.pinout])
    if(row.board.core&&failedLayouts.has(key)){row.reason=failedLayouts.get(key);continue}
    try{
      const design=row.req&&!row.spec.application?routeSt(row,r,base,changes,profile,intent.refine):routeCore(row,r,base,changes,intent.refine)
      const {selection}=design
      const why=prefer(row)?'优先保留父版主控':s.compact&&!s.economy?'按可排下的板面积和物料成本排序':'按整板物料估算排序'
      selection.reason='比较 '+rows.length+' 款主控，'+why+'，选用 '+row.d.model+'。'+selection.reason
      selection.alternatives=rows.filter(item=>item!==row).map(item=>({models:item.d.model,unit:item.unit??null,
        reason:item.reason||'通过资源与布局筛选，'+(prefer(row)?'优先沿用父版。':s.compact&&!s.economy?'综合尺寸和估价后备选。':'整板物料估价较高或相同。')}))
      if(s.layerCount){
        selection.stack=stackSelection(design.spec,r.layerCount)
        selection.reason+=selection.stack.reason
      }
      if(s.tilt)selection.accelerometers=accelChoices(s,design.bom.unit)
      if(s.humidity)selection.humidity=compareSensors(s).map(p=>({...p,selected:p.model===s.humidityPart}))
      selection.candidates=rows.map(item=>({model:item.d.model,architecture:item.d.family==='st'?'Cortex-'+item.d.core:item.d.core,expander:item.spec?.expander?.model??null,flashKB:item.d.flashKB,ramKB:item.d.ramKB,
        nvmBytes:item.d.nvm,adcBits:item.d.bits,unit:item.unit??null,state:item===row?'selected':item.reason?'rejected':'eligible',
        reason:item===row?'已完成引脚分配、实际布线和本地检查':item.reason??'资源和布局满足，尚未尝试布线'}))
      if(base&&base.spec.mcu!==row.d.model)design.changes.unshift('主控由 '+base.spec.mcu+' 更换为 '+row.d.model+'，需使用对应下载器及固件。')
      return design
    }catch(e){row.reason=e.message;if(row.board.core)failedLayouts.set(key,e.message)}
  }
  const msg=rows.filter(row=>(!s.mcu||s.mcu===row.d.model)&&(!s.architecture||s.architecture===row.d.family))
  throw new Error('没有满足全部要求的方案。'+(msg.length?msg:rows).map(row=>row.d.model+' '+row.reason.replace(/。$/,'')).join('。')+'。')
}

// Run both real placements and routers for a new automatic stack. Never
// assign an unbuilt alternative a price, a native proof or invented vias.
function stackChoice(two,four,r){
  if(!two||!four)return [four??two,'仅此方案完成布线并通过本地检查。']
  if(two.unit!==four.unit)return two.unit<four.unit?[two,'双层方案可用更低的物料成本满足要求。']:[four,'四层方案可用更低的物料成本满足要求。']
  if(r.usbLink)return [four,'两种层数都能布通，USB 走线优先保留独立参考地。']
  if(r.economy)return [two,'两种层数都能布通，优先简化制板。']
  const quality=q=>routeScore(q)
  const dense=two.q.changes>=8||two.q.bends>=90
  const gains=quality(four.q)<quality(two.q)&&four.q.changes<two.q.changes
  return dense&&gains?[four,'四层同时降低换层次数与综合布线评分。']:[two,'双层走线满足需求，保留较简单的制板工艺。']
}

export function autoPlan(intent,base,changes,profile){
  const r=requirements(intent,base)
  if(!automaticLayers(r))return solve(intent,base,changes,profile,r)
  // A threshold edit must not move a working rail to a different layer.
  if(base&&intent.layerCount===undefined&&base.spec.layerCount)
    return solve(intent,base,changes,profile,r,base.spec.layerCount)
  const trials=[]
  function tryStack(count){
    try{
      const design=solve(intent,base,changes,profile,r,count)
      const q=routeQuality(design.board,{separatePower:true})
      const row={count,mcu:design.spec.mcu,width:design.board.widthMm,height:design.board.heightMm,
        unit:design.bom.unit,q}
      trials.push(row)
      return {...row,design}
    }catch(e){
      trials.push({count,reason:e.message})
    }
  }
  const two=tryStack(2),four=tryStack(4)
  if(!two&&!four)throw new Error(trials[0].reason===trials[1].reason?trials[0].reason:
    trials.map(t=>t.count+' 层。'+t.reason).join(' '))
  const [choice,why]=stackChoice(two,four,r)
  const {design}=choice
  const extra='试排双层与四层，选择 '+choice.count+' 层。'+why
  design.selection.stack={...design.selection.stack,trials,comparison:extra}
  design.selection.reason+=' '+extra
  design.changes.push(extra)
  return design
}
