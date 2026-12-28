import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
import {verifyLand} from '../src/hub/lands.mjs'
import {makeSilk} from '../src/stm32/silk.mjs'
import {pinMap} from '../src/hub/pin-map.mjs'
import {benchData} from '../src/hub/bench.mjs'
import {mountModel} from '../src/hub/mount.mjs'
import {rayClearance,terminalAccess} from '../src/hub/tool-space.mjs'
import {panelClearance} from '../src/hub/frame.mjs'
import {place} from '../src/stm32/layout.mjs'
import {stations} from '../scripts/hub-cases.mjs'
import {readFileSync} from 'node:fs'
import {assignments,countFor,verifyAssignment} from '../scripts/hub-connectors.mjs'

async function parse(text,base){
  return (await parseWish(text,{provider:'local',prior:base?.spec,isRevision:!!base})).intent
}
async function draft(text,base){
  const intent=await parse(text,base)
  assert.ok(!intent.unsupported,JSON.stringify(intent))
  assert.deepEqual(validateReply(intent,text,!!base,base?.spec),intent)
  const {cornerRadiusMm=base?.spec.cornerRadiusMm??2,...rest}=intent
  const r=parameters(rest,base)
  const model=families.find(c=>c.model==='STM32F072C8T6')
  const spec=hubSpec(r,model,4,{cornerRadiusMm},poses(r,base)[0],base)
  return {id:'connectors',spec,intent,board:place(spec)}
}
const jacks=v=>v.spec.hub.links.map((e,i)=>v.board.components.find(c=>c.ref==='J'+(11+i)))

test('通信台 · 接线要求可由端口、对端名、总线和分组指定，不能漏掉或改写接头',async()=>{
  for(const [q,expected] of [
    [stations.wire,['screw','screw','header','screw']],
    ['共地 USB 转 CAN 500k 和 RS485 9600，所有信号口都用螺钉端子。',['screw','screw']],
    ['USB 转 485 和 CAN，485 和 CAN 的现场线缆直接拧紧，自动选层。',['screw','screw']],
    ['USB 转两路485，所有485接口使用螺钉接线端子。',['screw','screw']],
    ['USB 转 485 两路，P1 用 3.5 mm 螺丝端子，J12 用 2.54 mm 排针。',['screw','header']],
    [stations.line.replace('110 × 72','110 × 78')+'PLC 和 HMI 都用螺丝端子。打印机保留排针。',['screw','header','screw',undefined]]
  ]){
    const i=await parse(q)
    assert.deepEqual(i.links?.map(e=>e.connector),expected,q)
    assert.deepEqual(validateReply(i,q,false),i)
    for(const j of expected.keys()){
      const forged=structuredClone(i)
      if(expected[j])delete forged.links[j].connector
      else forged.links[j].connector='screw'
      assert.throws(()=>validateReply(forged,q,false))
    }
  }
  for(const q of ['双路485，485用螺钉端子','CAN，P2 采用螺钉端子','485和CAN，差分口用螺丝式端子，P2用排针',
    '485，使用弯排针','485，使用3.81mm螺钉端子','485，配2mm排针','485，配插拔式接线端子','422，3.5mm直排针'])
    assert.ok((await parse('USB 转'+q)).unsupported?.length,q)
  for(const connector of [false,null,'','socket','screw-3','5.08'])
    assert.throws(()=>parameters({auto:true,hub:true,links:[{type:'485',connector}]}))
})
test('通信台 · 3/4/5 位接线端子的脚序、孔径、板边、工具空间及锁定改版',async()=>{
  const a=await draft(stations.wire)
  const b=await draft(stations.clamp,a)
  const c=await draft('P3 改成115200',b)
  assert.deepEqual(b.intent.lockRefs,['J1','J11','J12','J14','J2','J21','J22','J24','J3'])
  assert.deepEqual(b.spec.hub.io.map(e=>e.slot),[0,1,2,3])
  assert.deepEqual(jacks(a).map(p=>p.source.mpn),['JL102-35003G01','JL102-35005G01','TSW-104-07-G-S','JL102-35003G01'])
  assert.deepEqual(jacks(b).map(p=>p.source.lcsc),['C2917332','C2917334','C2917333','C2917332'])
  assert.deepEqual(jacks(b).map(p=>p.pads.map(q=>q.net).join(' ')),[
    'P1_A P1_B GND','P2_Y P2_Z P2_B P2_A GND','P3_TX P3_RX P3_REF GND','P4_L P4_H GND'])
  assert.deepEqual(jacks(b),jacks(c))
  for(const [v,n] of [[a,11],[b,15]]){
    assert.deepEqual([v.spec.widthMm,v.spec.heightMm],[104,74])
    const m=mountModel(v)
    assert.deepEqual(m.contacts,[])
    assert.ok(panelClearance(v.board).ok)
    assert.equal(m.accessTests.length,n)
    assert.ok(m.accessTests.every(t=>t.spare>=0&&t.radius===2&&t.slope===.5&&t.ref!==t.nearest))
    assert.ok(m.holes.every(h=>h.radius>=3.5))
  }
  const silk=makeSilk(b.board)
  for(const p of jacks(b)){
    const {paths,labels}=silk.get(p.ref)
    assert.equal(paths.length,p.pads.length+2)
    const near=(a,b)=>Math.abs(a-b)<1e-6
    assert.ok(near(paths[1].points[2][0],p.pads[0].x))
    for(const [j,pad] of p.pads.entries()){
      const mark=paths[2+j].points
      assert.equal(mark.length,4)
      assert.ok(near((mark[0][0]+mark[3][0])/2,pad.x))
      assert.ok(mark.every(([x,y])=>Math.abs(x-pad.x)<=1&&y>pad.y+4&&y<pad.y+5))
      assert.ok(near(labels[j].x,pad.x)&&labels[j].y>p.body.y+p.body.height)
    }
    assert.equal(verifyLand(p),'JL102 1 × '+p.pads.length)
    assert.ok(p.pads.every((q,i)=>q.drill===1.1&&q.diameter===2&&q.y===66&&q.x===p.pads[0].x+3.5*i))
    for(const tamper of [c=>c.pads.reverse(),c=>c.pads[0].drill=1.2,c=>c.pads[1].x-=.1,
      c=>c.pads.forEach(u=>u.x=2*c.x-u.x),c=>c.pads.pop(),c=>c.mount='SMD']){
      const bad=structuredClone(p)
      tamper(bad)
      assert.throws(()=>verifyLand(bad))
    }
  }
  await assert.rejects(()=>draft(stations.wire.replace('116 × 80','103 × 80')),/104 × 74/)
})
test('通信台 · 工具杆与相邻包络碰撞、背面和斜向接近的间隙保守下界',()=>{
  const t={kind:'terminal',ref:'J11',pins:[{x:6,y:4,n:'2',net:'GND'}]}
  const other={kind:'header',ref:'J21',box:[5,7,8,9],top:10}
  assert.equal(terminalAccess([t,other])[0].spare,-2)
  const origin=[6,6.91,7.86]
  let count=0
  for(const x of [2,5,6,8])for(const y of [1,4,6,9,12])for(const top of [3,7.86,13]){
    const item={box:[x,y,x+2,y+2],top}
    const bound=rayClearance(origin,item)
    for(const slope of [.5,.75,1,2,8])for(let step=0;step<=300;step++){
      const offset=step/25,cy=origin[1]+offset,cz=origin[2]+offset*slope
      const measured=Math.hypot(Math.max(0,x-6,4-x),Math.max(0,y-cy,cy-y-2),Math.max(0,cz-top))
      assert.ok(bound<=measured+1e-9)
      count++
    }
  }
  assert.equal(count,90300)
})

test('通信台 · 接线卡区分上边下载口与底边口的 1 脚，拒绝反向针序与对端错位',async()=>{
  const v=await draft(stations.wire)
  const ports=benchData(v).profile.ports
  const model=pinMap(v.board,ports)
  const j=ref=>model.parts.find(c=>c.ref===ref)
  assert.ok(j('J2').pads[0][1]>j('J2').pads[4][1])
  assert.ok(j('J12').pads[0][1]<j('J12').pads[4][1])
  assert.equal(j('J12').kind,'terminal')
  assert.equal(j('J13').kind,'header')
  assert.deepEqual(j('J13').pads.map(p=>p[3]),['P3_TX','P3_RX','P3_REF','GND'])
  for(const tamper of [c=>c.pads.reverse(),c=>c.pads[2].x-=10,c=>c.pads[2].net='3V3',c=>c.pads[2].drill=0,c=>c.pads[2].y=NaN]){
    const b=structuredClone(v.board)
    tamper(b.components.find(c=>c.ref==='J13'))
    assert.throws(()=>pinMap(b,ports),/J13/)
  }
  const wrong=structuredClone(ports)
  wrong[0].slot=2
  wrong[2].slot=0
  assert.throws(()=>pinMap(v.board,wrong),/实际口序/)
})
test('通信台 · 接线库的 1154 组记录逐组计数，覆盖全部 13564 种接头分配',()=>{
  const audit=JSON.parse(readFileSync(new URL('../docs/hub-connectors-20.json',import.meta.url)))
  const jobs=Map.groupBy([...assignments()],t=>t.id)
  assert.deepEqual(audit.map(t=>t.key),[...jobs.keys()])
  assert.equal(new Set(audit.map(t=>t.sha256)).size,1154)
  for(const a of audit){
    const list=jobs.get(a.key)
    const tools=list.reduce((total,t)=>t.types.reduce((sum,type,i)=>sum+(t.modes[i]==='screw'?countFor[type]:0),total),0)
    assert.equal(a.count,list.length)
    assert.equal(a.tools,tools)
    assert.ok(a.optimized===0&&a.minSpare>=1.255&&a.maxSkew<=.052)
    assert.ok(a.models.length&&a.models.every(m=>families.some(f=>f.model===m)))
    assert.match(a.sha256,/^[a-f0-9]{64}$/)
  }
  const sum=k=>audit.reduce((n,g)=>n+g[k],0)
  assert.deepEqual(['count','tools','parts','pins'].map(sum),[13564,85788,959572,3344888])
})
test('通信台 · 逐个端口指定接头，按原文顺序覆盖每个接线组合',async()=>{
  const jobs=[...assignments()]
  assert.equal(jobs.length,13564)
  assert.equal(jobs.filter(e=>e.id<=575).length,6534)
  assert.equal(jobs.filter(e=>e.id<=467).length,5174)
  assert.equal(new Set(jobs.map(j=>j.prompt)).size,jobs.length)
  const grouped=Map.groupBy(jobs,j=>j.id)
  assert.equal(grouped.size,1154)
  for(const group of grouped.values()){
    const n=group[0].types.length
    assert.equal(group.length,2**n)
    assert.equal(new Set(group.map(j=>j.modes.join('/'))).size,group.length)
    assert.ok(group.every(j=>j.modes.length===n&&!/STM32|THVD|JL102|TCAN|TXU0|TRSF|SN65HVD/.test(j.prompt)))
  }
  for(const mask of [0,7,15]){
    const row=grouped.get(381)[mask]
    const r=await verifyAssignment(row)
    const n=row.types.reduce((a,t,i)=>a+(((mask>>i)&1)?({can:3,485:3,422:5,shifted:4})[t]:0),0)
    assert.equal(r.tools,n)
    assert.ok(r.mm>0&&r.pins>150&&r.skew<=.1&&r.busVias===0)
    assert.equal(r.spare===null,n===0)
  }
})
