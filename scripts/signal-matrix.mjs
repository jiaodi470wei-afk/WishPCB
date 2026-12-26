// 按每个位置独立取值，检查通道顺序、采样电路、原理图、PCB 和程序。
// 仅跑本地合成与回读，嘉立创客户端复验另见 board-lab.mjs --signals。
import assert from 'node:assert/strict'
import {plan} from '../src/planner.mjs'
import {instrumentFacts} from '../src/instrument.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {bringup} from '../src/bringup.mjs'
import {benchPoints} from '../src/instrument-kit.mjs'
import {boardGraphics,assemblyGraphics} from '../src/eda/artwork.mjs'
import {signalReading} from '../web/board.js'
import {isCurrent} from '../src/input-channels.mjs'

const counts={boards:0,channels:0,current:0,voltage:0,mixed:0,terminals:0,nets:0,shunt100:0,shunt120:0,
  maxWindowV:0,maxShuntMw:0,maxShuntMm:0,maxFilterMm:0}
const scales=['4-20mA','0-20mA',10,0.5]
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' != '+b)
function verify(intent,samples){
  const v=plan(intent)
  const {board:b,spec:s,checks}=v
  assert.ok(checks.every(c=>c.ok))
  assert.equal(s.cpu,intent.cpu)
  const external=intent.externalAdc||intent.wifi&&samples.length>2
  assert.equal(!!s.externalAdc,external)
  const {terminals}=projectView(b,buildEda(b))
  const pads=b.components.flatMap(c=>c.pads)
  assert.equal(terminals.pins,pads.length)
  assert.equal(terminals.nets,new Set(pads.map(p=>p.net).filter(Boolean)).size)
  const files=bringup(b,s),program=files['firmware/main.py']
  const cfg=JSON.parse(JSON.parse(program.match(/^CONFIG = json\.loads\((.+)\)$/m)[1]))
  const marks=boardGraphics(b,assemblyGraphics(b)).labels.map(l=>l.value)
  assert.equal(!!files['firmware/receive.py'],s.wifi)
  assert.equal(cfg.adc==='MCP3204',external)
  assert.equal(cfg.signals.length,samples.length)
  const port=ref=>b.components.find(c=>c.ref===ref).pads.map(p=>p.net)
  const facts=instrumentFacts(b,s)
  assert.equal(facts.dividers.length,samples.length)
  const table=benchPoints(s,facts)
  assert.equal(table.length,samples.length*3)
  for(const [k,p] of table.entries()){
    const n=Math.floor(k/3)+1
    assert.equal(p.n,n)
    assert.equal(p.port,'J1'+n)
    for(const ref of [p.adc,p.probe]){
      const [part,pin]=ref.split('.')
      const pad=b.components.find(c=>c.ref===part).pads.find(p=>Number(p.number)===Number(pin))
      assert.equal(pad.net,'ADC'+n)
    }
    const nominal=signalReading(v,n,(1+k%3)/4)
    near(p.nominal,nominal.voltage)
    assert.ok(p.low<p.nominal&&p.high>p.nominal)
    assert.ok(files['firmware/README.md'].includes(p.column+' = '+p.expected))
  }
  const profile=program.match(/^PROFILE = \(([^)]+)\)/m)[1].split(',').map(Number)
  assert.equal(profile.length,4)
  assert.ok(profile.slice(samples.length).every(v=>v===0))
  for(const [j,scale] of samples.entries()){
    const i=j+1,cur=isCurrent(scale),d=facts.dividers[j]
    const c3=s.cpu==='c3'&&!external
    assert.equal(d.i,i)
    assert.equal(profile[j],cur?(0x8000|Number(scale[0])*1000):scale*1000)
    assert.ok(marks.includes((cur?'I':'V')+i))
    assert.ok(marks.includes(cur?scale:scale===10?'10VMAX':'0V5MAX'))
    assert.deepEqual(port('J1'+i),['IN'+i,'GND'])
    assert.deepEqual(port('R'+i+'1'),['IN'+i,'ADC'+i])
    assert.deepEqual(port('R'+i+'2'),[(cur?'IN':'ADC')+i,'GND'])
    assert.deepEqual(port('C1'+i),['ADC'+i,'GND'])
    if(external)assert.equal(port('U5')[j],'ADC'+i)
    assert.ok(program.includes('in'+i+(cur?'_ua':'_mv')))
    assert.ok(d.high<=(c3?2.25:3)&&d.mm<24&&d.tauUs<=1200)
    const r=signalReading(v,i,1)
    near(d.nominal,r.voltage)
    if(cur){
      const ohms=c3?100:120
      assert.deepEqual(cfg.signals[j],{shunt_ohm:ohms,filter_k:1})
      assert.equal(d.ohms,ohms)
      assert.ok(d.shuntMm<24&&d.powerMw<=1000/12)
      near(d.high,.022*ohms*1.01)
      near(d.powerMw,.022**2*ohms*1.01*1000)
      near(r.dissipationMw,.02**2*ohms*1000)
      near(signalReading(v,i,0).voltage,Number(scale[0])*ohms/1000)
      counts.current++
      counts['shunt'+ohms]++
      counts.maxShuntMm=Math.max(counts.maxShuntMm,d.shuntMm)
      counts.maxShuntMw=Math.max(counts.maxShuntMw,d.powerMw)
    }else{
      assert.deepEqual(cfg.signals[j],{top_k:d.top,bottom_k:d.bottom})
      near(d.high,scale*1.05*d.bottom*1.01/(d.bottom*1.01+d.top*.99))
      near(signalReading(v,i,0).voltage,0)
      counts.voltage++
    }
    counts.maxWindowV=Math.max(counts.maxWindowV,d.high)
    counts.maxFilterMm=Math.max(counts.maxFilterMm,d.mm)
  }
  counts.boards++
  counts.channels+=samples.length
  counts.terminals+=terminals.pins
  counts.nets+=terminals.nets
  if(samples.some(isCurrent)&&samples.some(v=>!isCurrent(v)))counts.mixed++
}
for(const inputs of [1,2,3,4]){
  for(let index=0;index<scales.length**inputs;index++){
    const samples=Array.from({length:inputs},(_,j)=>scales[Math.floor(index/scales.length**j)%scales.length])
    if(samples.every(s=>s===.5))continue  // 普通低压帧的覆盖见 channel-matrix
    for(const cpu of ['c3','rp2040'])for(const extra of [false,true])for(const heavy of [false,true]){
      const wifi=cpu==='c3'
      if(extra&&wifi&&inputs>2)continue // 无线多路自动选 U5
      const intent={instrument:true,inputs,cpu,wifi,...(extra?{externalAdc:true}:{}),
        ...(samples.some(isCurrent)?{signals:samples}:{rangesV:samples}),
        ...(heavy?{air:true,display:true,light:true,clock:true,fan:true,logging:true,historyHours:168,intervalS:300}:{}),
        budgetCny:150}
      try{verify(intent,samples)}
      catch(e){console.error('未通过的组合',intent);throw e}
    }
  }
  console.log(inputs+' 路通过，累计 '+counts.boards+' 份双图。')
}
console.log(JSON.stringify(counts))
