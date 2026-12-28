import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {families,alternatives} from '../src/hub/catalog.mjs'
import {hubProfile} from '../src/hub/firmware.mjs'
import {verifyLand} from '../src/hub/lands.mjs'
import {place} from '../src/stm32/layout.mjs'
import {channelQuery} from '../src/hub/tools/channels.mjs'
import {makeSilk} from '../src/stm32/silk.mjs'

const request='USB 转两路 3.3 V TTL，P1 目标板独立供电，P2 使用目标板参考电源。P1 未许可时 TX 高阻，P2 只用跳帽断开 TX。'
const direct='P2 改回直连，保留其他接口位置。'
const blocked='P2 目标板独立供电，锁定所有接口和全部走线。'
const part=(b,ref)=>b.components.find(c=>c.ref===ref)
const pins=(b,ref)=>part(b,ref)?.pads.map(p=>p.net)
const nodes=(b,net)=>b.components.flatMap(c=>c.pads.filter(p=>p.net===net).map(p=>c.ref+'.'+p.number)).sort()
async function parse(q,base){
  return (await parseWish(q,{provider:'local',prior:base?.spec,isRevision:!!base})).intent
}
async function query(q,base){
  const i=await parse(q,base)
  assert.ok(!i.unsupported,q+' '+JSON.stringify(i))
  assert.deepEqual(validateReply(i,q,!!base,base?.spec),i)
  return i
}
function layout(links){
  const r=parameters({auto:true,hub:true,links,layerCount:4,tidy:false})
  const family=families.find(d=>d.model==='STM32F072C8T6')
  const spec=hubSpec(r,family,4,{cornerRadiusMm:3},poses(r)[0])
  return {spec,board:place(spec)}
}
test('通信台 · 不同步上下电、禁止从本板给负载供电、不能保证零反灌',async()=>{
  for(const phrase of ['P1 目标板可能先上电','P1 目标板可单独断电','与本板独立供电',
    '目标板与本板分别供电','目标板独立供电','两端异步上下电','P1 目标板先掉电']){
    const i=await query('USB 转 3.3 V TTL 115200，'+phrase+'。')
    assert.equal(i.links[0].level,3.3)
    assert.equal(i.links[0].targetRef,true)
  }
  const i=await query('USB 转 3.3 V TTL 115200 目标板独立供电。')
  assert.deepEqual(i.links,[{type:'uart',rate:115200,level:3.3,targetRef:true}])
  for(const clause of ['外设热插拔','P1 必须零漏电','目标板未供电时不得倒灌','给目标板提供 5 V 电压',
    'P1 目标板电源由本板提供','P1 目标板单独断电，P1 要求直连'])
    assert.ok((await parse('USB 转 3.3 V TTL，'+clause+'。')).unsupported,clause)
})

test('通信台 · 工程检索区分同电平的供电路径与同总线的不同端接',()=>{
  const info={ports:[['uart',115200,3.3,'8N1','TXU0101DBVR'],['uart',57600,3.3,'8E1','TXU0101DBVR'],
    ['422'],['485']],targetRef:['P2'],terminationOhm:[null,null,100,0]}
  for(const [q,match] of [['P1 3.3V 直连 高阻 P2 独立供电 J13 接收侧100 Ω P4 无端接',true],
    ['P1 目标板参考',false],['P2 直连',false],['P3 120Ω',false],['J14 无端接 P3 100 欧姆',true],
    ['P3 100 Ω P4 120 Ω',false],['J12 独立供电 跳帽',false],['P1 100 Ω',false]]){
    const {rest,accept}=channelQuery(q)
    assert.equal(rest.trim(),'',q)
    assert.equal(accept(info),match,q)
  }
})

let routed
async function solve(){
  return routed??=plan(await query(request+'四层板，常规布局。'))
}

test('通信台 · 相同电压的独立目标电源逐口保留，模型不能省略供电域或用自动跟随替代',async()=>{
  const i=await query(request)
  assert.equal(i.mcu,undefined)
  assert.equal(i.targetRef,undefined)
  assert.deepEqual(i.links.map(e=>[e.type,e.level,e.targetRef,e.txHiZ]),[
    ['uart',3.3,true,true],['uart',3.3,true,false]])
  for(const change of [e=>delete e.links[0].targetRef,e=>delete e.links[1].targetRef,
    e=>e.links[0].targetRef=false,e=>e.links[1].level='ref',e=>delete e.links[1].level,
    e=>e.links[0].txHiZ=false,e=>e.targetRef=true]){
    const bad=structuredClone(i)
    change(bad)
    assert.throws(()=>validateReply(bad,request,false))
  }
  const ordinary='USB 转两路 3.3 V TTL，P1 未许可时 TX 高阻，P2 只用跳帽断开 TX。'
  const old=await query(ordinary)
  assert.ok(old.links.every(e=>!('targetRef' in e)))
  old.links[1].targetRef=true
  assert.throws(()=>validateReply(old,ordinary,false))
})

test('通信台 · 外部供电约束只允许明确的 3.3 V 逻辑口和布尔真值，拒绝矛盾或越界条件',async()=>{
  const link={type:'uart',level:3.3,targetRef:true}
  const read=(entry,extra={})=>parameters({auto:true,hub:true,links:[entry],...extra})
  assert.equal(read(link).links[0].targetRef,true)
  for(const targetRef of [undefined,null,false,0,1,'true','false',{},[]])assert.throws(()=>read({...link,targetRef}))
  for(const level of [undefined,1.8,2.5,5,'ref','3.3'])assert.throws(()=>read({...link,level}))
  for(const type of ['485','422','232','can'])assert.throws(()=>read({type,targetRef:true}))
  assert.throws(()=>read({type:'uart',level:3.3},{targetRef:true}))
  for(const q of ['USB 转两路 3.3 V TTL，P3 目标板独立供电。',
    'USB 转 RS-485 和 3.3 V TTL，P1 使用目标板参考电源。',
    'USB 转两路 3.3 V TTL，P1 目标板独立供电，P1 改回直连。',
    'USB 转 3.3 V TTL，给目标板供电。'])assert.ok((await parse(q)).unsupported,q)
})

test('通信台 · 直连和独立参考的接收路径分别选型，保留其他电平的原有转换方式',()=>{
  for(const txHiZ of [false,true])for(const level of [1.8,2.5,3.3,5,'ref']){
    const link={type:'uart',level,txHiZ}
    const {spec,board}=layout([link])
    const remote=level!==3.3
    assert.equal(spec.hub.io[0].part,txHiZ?'TXU0101DBVR':remote?'TXU0202DCUR':'3V3')
    assert.equal(pins(board,'J11').length,remote?4:3)
    assert.equal(!!part(board,'U21'),txHiZ&&remote)
    assert.deepEqual(pins(board,'R61'),[remote?'P1_BIN':'P1_DOUT','P1_RX'])
    assert.ok(!('targetRef' in spec.hub.io[0]))
  }
  for(const txHiZ of [false,true]){
    const link={type:'uart',rate:115200,level:3.3,targetRef:true,txHiZ}
    const choices=alternatives(link,true).filter(c=>!c.reason)
    assert.equal(choices[0].part,txHiZ?'TXU0101DBVR':'TXU0202DCUR')
    assert.ok(!choices.some(c=>c.part==='3V3'))
    if(txHiZ)assert.equal(choices[0].count,2)
    const {board}=layout([{...link,connector:'screw'}])
    assert.equal(verifyLand(part(board,'J11')),'JL102 1 × 4')
    assert.deepEqual(pins(board,'J11'),['P1_TX','P1_RX','P1_REF','GND'])
  }
})

test('通信台 · 两个 3.3 V 目标电源独立布线，核对芯片脚号、接收常开、去耦和跳帽',async()=>{
  const v=await solve(),{board:b,spec:s}=v
  assert.deepEqual([...v.checks,...checkDesign(b,s)].filter(c=>!c.ok),[])
  assert.equal(s.layerCount,4)
  assert.deepEqual(s.hub.io.map(e=>[e.level,e.targetRef,e.part,!!e.en]),[
    [3.3,true,'TXU0101DBVR',true],[3.3,true,'TXU0202DCUR',false]])
  const silk=makeSilk(b),profile=hubProfile(s)
  for(const n of [1,2]){
    const k='P'+n+'_',ref='J1'+n
    assert.equal(verifyLand(part(b,ref)),'TSW 1 × 4')
    assert.deepEqual(pins(b,ref),[k+'TX',k+'RX',k+'REF','GND'])
    assert.deepEqual(silk.get(ref).labels.slice(0,4).map(p=>p.value),['TX','RX','REF','G'])
    assert.deepEqual(profile.ports[n-1].wires,['TX','RX','REF','GND'])
    assert.equal(profile.ports[n-1].targetRef,true)
    assert.deepEqual(pins(b,'R5'+n),[k+'BOUT',k+'JTX'])
    assert.deepEqual(pins(b,'J2'+n),[k+'JTX',k+'TX'])
    assert.deepEqual(pins(b,'R6'+n),[k+'BIN',k+'RX'])
    assert.equal(part(b,'R7'+n).value,'47K')
    assert.ok(b.traces.some(t=>t.net===k+'REF'))
  }
  for(const ref of ['U11','U21','U12']){
    const chip=part(b,ref),gate=ref!=='U12'
    assert.equal(verifyLand(chip),gate?'DBV-6':'DCU-8')
    assert.equal(chip.source.lcsc,gate?'C7136368':'C5186957')
    assert.equal(chip.source.mpn,gate?'TXU0101DBVR':'TXU0202DCUR')
    assert.ok(v.bom.items.find(row=>row.ref===ref).name.includes(chip.source.mpn))
  }
  for(const ref of ['R82','U22'])assert.equal(part(b,ref),undefined)
  assert.deepEqual(pins(b,'U11'),['3V3','GND','P1_DIN','P1_BOUT','P1_EN','P1_REF'])
  assert.deepEqual(pins(b,'U21'),['P1_REF','GND','P1_BIN','P1_DOUT','P1_REF','3V3'])
  assert.deepEqual(pins(b,'U12'),['P2_BIN','GND','3V3','P2_DOUT','P2_DIN','3V3','P2_REF','P2_BOUT'])
  assert.deepEqual(pins(b,'R81'),['P1_EN','GND'])
  assert.equal(part(b,'R81').value,'10K')
  assert.deepEqual(nodes(b,'P1_REF'),['C32.1','C33.1','J11.3','R71.1','U11.6','U21.1','U21.5'])
  assert.deepEqual(nodes(b,'P2_REF'),['C42.2','J12.3','R72.2','U12.7'])
  for(const [ref,n,supply,cap] of [['U11',1,'3V3','C31'],['U11',6,'P1_REF','C32'],
    ['U21',1,'P1_REF','C33'],['U21',6,'3V3','C34'],['U12',3,'3V3','C41'],['U12',7,'P2_REF','C42']]){
    const pad=part(b,ref).pads[n-1],c=part(b,cap),power=c.pads.find(p=>p.net===supply)
    assert.equal(c.value,'100nF')
    assert.ok(power&&c.pads.some(p=>p.net==='GND'))
    assert.equal(pad.net,supply)
    assert.ok(Math.hypot(power.x-pad.x,power.y-pad.y)<2.4,cap)
  }
  for(const [ref,pin,net] of [['U21',5,'P1_EN'],['R61',1,'P1_DOUT'],['U12',7,'P1_REF'],['J11',3,'3V3']]){
    const bad=structuredClone(b)
    part(bad,ref).pads[pin-1].net=net
    assert.ok(checkDesign(bad,s).some(c=>!c.ok),ref+'.'+pin)
  }
})

test('通信台 · 单口恢复三针直连不动另一路，接口和铜线锁定后拒绝增针换件',async()=>{
  const base=await solve()
  const faster=await query('P1 波特率改成 57600，保留其他接口位置。',base)
  assert.deepEqual(faster.links,base.spec.hub.links.map((e,i)=>i===0?{...e,rate:57600}:e))
  const i=await query(direct,base)
  assert.deepEqual(i.lockRefs,['J1','J11','J2','J21','J3'])
  assert.deepEqual(i.links[0],base.spec.hub.links[0])
  assert.equal(i.links[1].level,3.3)
  assert.ok(!('targetRef' in i.links[1]))
  const next=plan(i,base),b=next.board
  assert.deepEqual([...next.checks,...checkDesign(b,next.spec,base.board)].filter(c=>!c.ok),[])
  assert.notEqual(hubProfile(next.spec).key,hubProfile(base.spec).key)
  assert.deepEqual(next.spec.hub.io.map(e=>e.part),['TXU0101DBVR','3V3'])
  assert.deepEqual(pins(b,'J12'),['P2_TX','P2_RX','GND'])
  assert.deepEqual(pins(b,'R52'),['P2_DIN','P2_JTX'])
  assert.deepEqual(pins(b,'R62'),['P2_DOUT','P2_RX'])
  assert.deepEqual(pins(b,'J22'),['P2_JTX','P2_TX'])
  assert.deepEqual(nodes(b,'P2_REF'),[])
  assert.ok(!b.traces.some(t=>t.net==='P2_REF'))
  for(const ref of ['U12','U22','C41','C42','R72','R82'])assert.equal(part(b,ref),undefined)
  for(const ref of i.lockRefs)assert.deepEqual(part(b,ref),{...part(base.board,ref),locked:true})
  for(const ref of ['U11','U21','R81','R71','R51','R61'])assert.deepEqual(part(b,ref),part(base.board,ref))
  const upgrade=await query(blocked,next)
  assert.equal(upgrade.links[1].targetRef,true)
  assert.equal(upgrade.lockRoutes,true)
  assert.deepEqual(upgrade.lockRefs,['J1','J11','J12','J2','J21','J22','J3'])
  const old=structuredClone(b)
  assert.throws(()=>plan(upgrade,next),/锁定|锁住/)
  assert.deepEqual(b,old)
})
