import {monitors,shunts,stores,busNet,fanPins,ids,signals} from './catalog.mjs'

export const titleFor=t=>t.rails.length+' 路直流功耗'+(t.record?'与故障记录仪':'监测仪')
const round=x=>Number(x.toFixed(4))
export const priorities={balanced:'成本与读数均衡',resolution:'小信号优先',loss:'低损耗优先',cost:'低成本优先'}
// Uninterrupted force traces from both terminals to the shunt. Recomputed
// from the routed board before release. Does not include the terminations.
export const leadMm=18.5
export const copperDrop=(mA,mm=leadMm)=>mA*.0175*mm/1000/(.035*2)
export const pathDrop=(e,mm=leadMm)=>round(e.maxMv+copperDrop(e.mA,mm))

// Try every shunt against each sensor's least-noisy non-clipping gain.
// Four independent error terms are intentionally not called accuracy.
// Worst drop includes initial tolerance and 45 °C change from 25 °C.
export function combinations(rail,r){
  const {mA,mV}=rail
  const choices=[]
  for(const {mOhm,watts,source,price,ppm,tolerance} of shunts){
    const idealUv=mA*mOhm,limitUv=idealUv*(1e6+tolerance*10000+45*ppm)/1e6
    for(const d of monitors){
      const range=d.ranges.find(t=>limitUv<=.9*t.fsUv)
      const stepUa=range&&Math.ceil(range.stepNv*1000/mOhm)/1000
      const reasons=[]
      if(limitUv>r.dropMv*1000)reasons.push('压降')
      // Apply relative limits separately to each nominal voltage. Use
      // full precision before rounding any result for the drawing.
      const burdenMv=limitUv/1000+copperDrop(mA)
      if(r.pathMv!=null&&burdenMv>r.pathMv+1e-9)reasons.push('分流和铜线压降')
      if(r.dropPct!=null&&limitUv>mV*r.dropPct*10+1e-9)reasons.push('分流压降比例')
      if(r.pathPct!=null&&burdenMv>mV*r.pathPct/100+1e-9)reasons.push('含铜线压降比例')
      if(r.maxShuntMw!=null&&limitUv*mA>r.maxShuntMw*1e6+1e-7)reasons.push('分流热耗')
      if(range&&r.offsetUa!=null&&range.offsetUv*1000>r.offsetUa*mOhm)reasons.push('失调折算')
      if(limitUv*mA>watts*.25e9)reasons.push('功率余量')
      if(!range)reasons.push('差分量程')
      if(range&&stepUa>r.stepUa)reasons.push('电流步进')
      if(d.busUv>r.busStepUv)reasons.push('电压步进')
      const channel={mV,mA,mOhm,shunt:source.mpn,type:d.id,part:d.source.mpn,unit:round(price+d.price),
        watts,ppm,...(tolerance===1?{}:{tolerance}),dropMv:idealUv/1000,maxMv:round(limitUv/1000),heatMw:round(limitUv*mA/1e6),
        busUv:d.busUv,rawNv:d.rawNv,...(range?{...range,stepUa,offsetMa:round(range.offsetUv/mOhm)}:{})}
      choices.push({channel,reasons})
    }
  }
  function preference(a,b){
    if(r.priority==='cost')return a.unit-b.unit
    if(r.priority==='loss')return a.mOhm-b.mOhm
    if(r.priority==='resolution')return (a.stepUa??Infinity)-(b.stepUa??Infinity)||
      (a.offsetMa??Infinity)-(b.offsetMa??Infinity)||a.busUv-b.busUv
    return 0
  }
  return choices.sort((a,b)=>a.reasons.length-b.reasons.length||preference(a.channel,b.channel)||
    (a.channel.part!==b.channel.part?a.channel.unit-b.channel.unit:0)||
    b.channel.mOhm-a.channel.mOhm||a.channel.ppm-b.channel.ppm||a.channel.unit-b.channel.unit)
}

// Do not trade a large deterioration of resolution on one rail for a
// small improvement on another simply because they have equal rank.
function penalty(r,list,i){
  if(!i)return 0
  const a=list[0],b=list[i]
  if(r.priority==='resolution')return Math.round(1000*(b.stepUa/a.stepUa-1))+i/100
  if(r.priority==='loss')return Math.round((b.heatMw-a.heatMw)*1000)+i/100
  if(r.priority==='cost')return Math.round((b.unit-a.unit)*100)+i/100
  return i
}
export const preference=t=>round(t.io.reduce((n,c)=>{
  const list=options(c,t,c.i)
  return n+penalty(t,list,list.findIndex(b=>b.part===c.part&&b.shunt===c.shunt))
},0))

function options(rail,r,i){
  const pairs=combinations(rail,r)
  const valid=pairs.filter(a=>!a.reasons.length).map(a=>a.channel)
  if(valid.length)return valid
  const possible=pairs.filter(a=>!a.reasons.some(k=>k!=='电流步进'))
  const hint=possible.length?'当前压降内最小步进 '+Math.min(...possible.map(c=>c.channel.stepUa))+' µA。':
    '最接近的组合仍不满足'+pairs[0].reasons.join('、')+'。'
  throw Error('第 '+(i+1)+' 路没有同时满足约束的测量组合。'+hint)
}

// Preserve interchangeable assemblies on identical rails. Dynamic programming
// over exact cents and converter count bounds the number of timing trials
// even when each rail has ten available monitoring combinations.
export function frontEnd(r,allowance=Infinity){
  const groups=new Map()
  for(const [i,a] of r.rails.entries()){
    const key=a.mV+'-'+a.mA
    if(!groups.has(key))groups.set(key,{options:options(a,r,i),indices:[]})
    groups.get(key).indices.push(i)
  }
  const top=[]
  for(const {indices,options} of groups.values())for(const i of indices)
    top[i]={...options[0],i,bus:Math.floor(i/4),address:0x40+(i&1)+((i&2)<<1)}
  if(top.reduce((n,c)=>n+Math.round(c.unit*100),0)<=allowance){
    try{sizeFor(r,top);return top}catch{ /* Try other converter mixes. */ }
  }
  const rank=(a,b)=>a.loss-b.loss||a.cents-b.cents||a.fine-b.fine
  let states=[{cents:0,fine:0,loss:0,selected:[]}]
  for(const {options,indices} of groups.values()){
    const offered=new Map(),n=indices.length
    for(const state of states)for(const [i,pair] of options.entries()){
      const cents=state.cents+n*Math.round(pair.unit*100)
      const fine=state.fine+(pair.type==='ina226'?n:0)
      const key=cents+'-'+fine,loss=round(state.loss+n*penalty(r,options,i))
      if((offered.get(key)?.loss??Infinity)<=loss)continue
      const selected=[...state.selected]
      for(const j of indices)selected[j]=pair
      offered.set(key,{cents,fine,loss,selected})
    }
    states=[...offered.values()]
  }
  let error,min=Infinity
  const tried=new Map()
  for(const state of states.sort(rank)){
    const io=state.selected.map((a,i)=>({...a,i,bus:Math.floor(i/4),address:0x40+(i&1)+((i&2)<<1)}))
    // Rate feasibility depends on the number of slow converters, not order.
    if(!tried.has(state.fine)){
      try{sizeFor(r,io);tried.set(state.fine,true)}
      catch(e){error??=e;tried.set(state.fine,false)}
    }
    if(!tried.get(state.fine))continue
    if(state.cents<=allowance)return io
    min=Math.min(min,state.cents)
  }
  if(!Number.isFinite(min))throw error
  const fixed=Math.floor(r.budgetCny*100+1e-7)-allowance
  throw Error('单板物料至少 ¥'+((fixed+min)/100).toFixed(2)+'，超出预算 ¥'+r.budgetCny+'。')
}
export function budgetFor(board,r){
  const prices=board.components.filter(c=>c.kind!=='current-monitor'&&c.footprint!=='R_2512_SENSE_H')
  return Math.floor(r.budgetCny*100+1e-7)-Math.round(prices.reduce((a,c)=>a+c.price,0)*100)
}

export const channelBuses=t=>[0,...(t.channels>4?[1]:[]),...(t.record?[2]:[])]
export const headerBytes=48

export function sizeFor(r,io){
  const channels=io.length
  const pre=r.rate*r.preMs/1000,post=r.rate*r.postMs/1000
  if(![pre,post].every(Number.isInteger))throw Error('前后时间需要对应整数个采样周期。')
  // u32 timestamp (us), u16 sequence, u8 UV, u8 OC, signed raw shunt
  // and unsigned bus code per rail. The trigger point occupies a slot.
  const frameBytes=8+4*channels,frames=pre+1+post
  const payload=frames*frameBytes
  const slotBytes=r.record?payload+headerBytes:0
  const memory=r.record?stores.find(c=>c.bytes>=2*slotBytes):null
  if(r.record&&!memory)throw Error('断电记录双槽需 '+2*slotBytes+' B，超过 32 KiB。请缩短前后时间或降低频率。')
  // 2 KiB stack + 4.25 KiB reserve for communications, transaction
  // scratch space, status and growth. Avoid relying on CCM for F303.
  const reserve=6400,bytes=payload+reserve
  // Upper-bound estimate. 36 pulses per start command, 45 per read,
  // 4 pulses-equivalent reserve per transaction for framing / setup.
  // Output @ + hex(frame) + 4 hex CRC16 + LF, 115200/8N1.
  const pulses=io.reduce((a,e)=>a+40+49*(e.type==='ina219'?2:3),0)
  const transferUs=pulses*11,settleUs=io.some(e=>e.type==='ina226')?2600:1400
  const serialUs=Math.ceil((2*frameBytes+6)*10e6/115200)
  const budgetUs=transferUs+settleUs+serialUs+900
  if(budgetUs*r.rate>1000000)throw Error('本次轮询和串口传输每帧估算 '+budgetUs+' µs，建议不超过 '+Math.floor(1e6/budgetUs)+' 次/秒。')
  return {channels,io,pre,post,frames,frameBytes,payload,slotBytes,headerBytes,bytes,reserve,
    memoryBytes:memory?.bytes??0,memory:memory?.source.mpn??null,
    transferUs,serialUs,settleUs,budgetUs}
}

export function allocate(r,d,allowance){
  const a=sizeFor(r,frontEnd(r,allowance))
  if(d.ramKB*1024<a.bytes||d.ramKB<r.ramKB)throw Error('SRAM '+d.ramKB+' KiB 不够，含运行预留至少需 '+Math.max(a.bytes,1024*r.ramKB)+' B。')
  if(d.flashKB<Math.max(32,r.flashKB))throw Error('Flash 低于 '+Math.max(32,r.flashKB)+' KiB。')
  if(d.family!=='st'||!['F030','F103','F303'].includes(d.series))throw Error('暂无已校核的时基和串口后端。')
  return a
}

// Allocate open-drain buses and indicators together, after placement
// determines their left-to-right order. A via cannot cure every crossing
// close to a fine-pitch land. Preserve one spare when possible at the bend.
export function matchPins(t,p){
  const ids=channelBuses(t)
  const pins=fanPins.slice()
  if(p.split){
    const left=t.io.filter(c=>!c.bus).length,right=t.channels-left
    const k=p.fan&&left<4?3:4
    // The inner edge of bus 1 is mirrored. Route SDA, SCL, SCL, SDA
    // in that order, between the two sets of channel indicators.
    const buses=[{bus:0,pins:[pins[k+1],pins[k]]},{bus:1,pins:pins.slice(k+2,k+4)}]
    if(t.record)buses.push({bus:2,pins:['PB12','PB13']})
    return {buses,ledPins:t.faultLeds?[...pins.slice(k-left,k),...pins.slice(k+4,k+4+right)]:[]}
  }
  if(t.channels<8||!t.faultLeds)pins.splice(p.fan?2:4,1)
  const ledPins=[],buses=[]
  for(const bus of ids){
    if(bus===2){buses.push({bus,pins:['PB12','PB13']});continue}
    const row=t.io.filter(e=>e.bus===bus)
    const before=bus===0?Math.min(2,row.length):Math.min(1,row.length)
    if(t.faultLeds)ledPins.push(...pins.splice(0,before))
    buses.push({bus,pins:pins.splice(0,2)})
    if(t.faultLeds)ledPins.push(...pins.splice(0,row.length-before))
  }
  return {ledPins,buses}
}

export function railPins(spec,bind,port){
  const t=spec.meter
  port('J10','REF GND',['GND','GND'])
  for(const e of t.io){
    const {input,out,alarm}=signals(e.i)
    if(t.faultLeds)bind(t.ledPins[e.i],alarm,'GPIO_OUT')
    port(ids(e.i).port,'CH'+(e.i+1),[out,input])
  }
  for(const {bus,pins} of t.buses){
    const wires=busNet(bus)
    pins.forEach((pin,i)=>bind(pin,wires[i],'GPIO_OD'))
  }
  if(t.armKey)bind('PB15','ARM_N','GPIO_IN')
  if(t.indicator)bind('PB14','RUN_N','GPIO_OUT')
}
