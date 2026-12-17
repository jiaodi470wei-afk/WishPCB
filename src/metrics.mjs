import { modules } from './catalog.mjs'

// 从最终器件值、网络和实际折线路径独立回算单板指标，便于改版前后逐项对照。
export function measures(v) {
  const {board,spec,bom}=v
  const parts=board.components, routes=board.traces
  const byRef=ref=>parts.find(c=>c.ref===ref)
  const devices=parts.filter(c=>Object.hasOwn(modules,c.value))
  const entries={}
  const add=(name,label,unit,value,digits=0)=>{
    if(!Number.isFinite(value))throw new RangeError('无法计算 '+label)
    entries[name]={label,unit,value:+value.toFixed(digits),digits}
  }
  const distance=routes.reduce((s,t)=>s+t.points.slice(1).reduce((n,p,i)=>
    n+Math.hypot(p[0]-t.points[i][0],p[1]-t.points[i][1]),0),0)
  add('price','单板物料','元',bom.unit,2)
  add('budget','预算余量','元',spec.budgetCny-bom.unit,2)
  if(spec.led){
    const ohms=Number(byRef('R1')?.value?.replace(/R$/,''))
    add('ohms','R1 阻值','Ω',ohms)
    add('maxMa','LED 约束','mA',spec.ledMaxMa??4,2)
    add('nominalMa','LED 典型值','mA',(3.3-2)*1000/ohms,3)
    add('worstMa','LED 容差上界','mA',(3.3*1.05-1.8)*1000/(.95*ohms),3)
    add('power','R1 最大耗散','mW',(3.3*1.05-1.8)**2*1000/(.95*ohms),2)
  }
  if(spec.ambient){
    const kOhms=ref=>Number(byRef(ref)?.value?.replace('K','.'))
    const [r3,r4]=[kOhms('R3'),kOhms('R4')]
    const nf=Number(byRef('C1')?.value?.replace(/nF$/,''))
    add('adcHigh','ADC 电压上界','V',3.465*1.01*r4/(.99*r3+1.01*r4),3)
    add('tau','10 kΩ 光敏时 RC','µs',(10+r3)*r4/(10+r3+r4)*nf,1)
    if(spec.led)add('distance','灯与光敏间距','mm',Math.hypot(byRef('D1').x-byRef('R2').x,byRef('D1').y-byRef('R2').y),2)
  }
  if(devices.length){
    add('busCap','总线电容','pF',50+25*devices.length)
    add('rise','I²C 上升时间','ns',.8473*4.7*entries.busCap.value)
  }
  add('rail','外设电流预留','mA',devices.reduce((s,c)=>s+modules[c.value].ma,0)+
    (spec.led?(spec.ledMaxMa??4):0)+(spec.ambient?1:0)+(spec.button?1:0),2)
  add('parts','载板器件','件',parts.length)
  add('pads','通孔焊盘','个',parts.reduce((s,c)=>s+c.pads.length,0))
  add('length','铜线总长','mm',distance,2)
  add('traces','走线','条',routes.length)
  add('lockedParts','锁定器件','件',parts.filter(c=>c.locked??c.ref!=='J2').length)
  add('lockedLines','锁定走线','条',routes.filter(t=>t.locked??t.id.startsWith('J1-')).length)
  add('batch','整批物料','元',bom.batch,2)
  return entries
}

export function comparison(v,parent) {
  const current=measures(v), before=parent?measures(parent):{}
  const rows=[...new Set([...Object.keys(current),...Object.keys(before)])].map(id=>{
    const {label,unit,digits}=current[id]??before[id]
    const to=current[id]?.value??null, from=before[id]?.value??null
    return {id,label,unit,digits,from,to,changed:!!parent&&from!==to}
  })
  return {
    id:v.id,parent:v.parent??null,compared:!!parent,
    note:'按样例物料价、元件容差、上拉和电容假设估算。完整条件见 report.md。实物未测。',
    rows:rows.sort((a,b)=>Number(b.changed)-Number(a.changed))
  }
}
