import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,Conflict} from '../src/planner.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {auditTerminals,records} from '../src/eda/terminals.mjs'
import {id} from '../src/eda/records.mjs'

test('无尺寸要求时可重试板框，显式宽高、母版和单轴锁定均有效',()=>{
  const intent={thermometer:true,ambient:true,button:true,led:true,display:true,clock:true,motion:true,pullups:true,budgetCny:99}
  const v=plan(intent)
  const s=v.selection.sizing
  assert.equal(s.compact,false)
  assert.deepEqual(s.trials.map(t=>[t.widthMm,t.heightMm,t.ok]),[[50,35,false],[55,38,false],[60,40,true]])
  assert.ok(s.trials.slice(0,-1).every(t=>t.reason))
  assert.throws(()=>plan({...intent,widthMm:50,heightMm:35}),Conflict)
  assert.throws(()=>plan({compact:true},v),/锁定/)
  assert.throws(()=>plan({widthMm:66},v),/锁定/)
  const next=plan({quantity:30},v)
  assert.deepEqual(next.board,v.board)
  for(const [field,value] of [['widthMm',50],['heightMm',35]]){
    const auto=plan({...intent,[field]:value})
    assert.equal(auto.spec[field],value)
    assert.ok(auto.selection.sizing.trials.every(t=>t[field]===value))
  }
  assert.throws(()=>plan({...intent,budgetCny:9}),/预算不足/)
  assert.throws(()=>plan({...intent,controller:'passive'}),/功能冲突/)
})

test('紧凑首版限定候选，显式尺寸优先，不将 SuperMini 型号理解为紧凑指令',async()=>{
  const simple=await parseWish('使用 ESP32-C3 SuperMini，加一个按键')
  assert.equal(simple.intent.compact,undefined)
  assert.equal((await parseWish('按键板，不需要紧凑')).intent.compact,undefined)
  assert.equal(plan(simple.intent).selection.sizing,undefined)
  const v=plan({compact:true,controller:'tlc555',button:true,blinkHz:2})
  assert.deepEqual([v.spec.widthMm,v.spec.heightMm],[46,32])
  assert.ok(!v.selection.sizing.trials[0].ok)
  const fixed=plan({compact:true,widthMm:65,heightMm:42,button:true})
  assert.deepEqual([fixed.spec.widthMm,fixed.spec.heightMm],[65,42])
  assert.throws(()=>plan(validateReply({compact:true,button:true},'做一块按键板')),/紧凑板框/)
  assert.throws(()=>plan(validateReply({button:true},'做一块紧凑型按键板')),/紧凑板框/)
})

test('P1 端点、NC、器件标识与 PCB 焊盘网名逐一核对，错接或漏接阻止通过',()=>{
  const {board}=plan({display:true,thermometer:true,led:true,pullups:true,widthMm:60,heightMm:40})
  const files=buildEda(board)
  const sheet=records(files['WishPCB/sch/Schematic1/P1.esch2'])
  const layout=records(files['WishPCB/pcb/PCB1.epcb2'])
  const audit=()=>auditTerminals(board,sheet,layout)
  assert.deepEqual(audit(),{pins:37,nets:7,nc:board.components.flatMap(c=>c.pads).filter(p=>!p.net).length})
  const sch=sheet.get(id('sheet')),pcb=layout.get(id('pcb'))
  function change(row,key,value){
    const old=row[key]
    row[key]=value
    assert.throws(audit,/图纸连通性/)
    row[key]=old
    audit()
  }
  change(pcb.find(r=>r.kind==='PAD_NET'&&r.padNet==='SCL'),'padNet','SDA')
  change(sch.find(r=>r.kind==='ATTR'&&r.key==='NET'&&r.value==='GND'),'value','3V3')
  change(sch.find(r=>r.kind==='ATTR'&&r.key==='Unique ID'),'value','invalid')
  change(pcb.find(r=>r.kind==='ATTR'&&r.key==='Designator'),'value','U99')
  change(sch.find(r=>r.kind==='ATTR'&&r.key==='Footprint'),'value','invalid')
  change(sheet.get(id('symbol','U1')).find(r=>r.key==='NO_CONNECT'),'value','no')
  const line=sch.find(r=>r.kind==='LINE')
  change(line,'endX',line.endX+1)
  const part=sch.find(r=>r.id===id('schematic','R6'))
  change(part,'x',part.x+5)
})
