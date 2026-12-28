import test from 'node:test'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {assignments,loadKey,summarize,verifyAssignment,verifyAssembly} from '../scripts/hub-loads.mjs'
import {parsed} from '../scripts/hub-matrix.mjs'
import {plan} from '../src/planner.mjs'

// Build the reference universe directly from per-port circuits. Do not
// import the base matrix, the script's impedance table or its deduplicator.
function reference(){
  const pair=mpn=>[mpn+'@0',mpn+'@120']
  const rx=mpn=>[...pair(mpn),mpn+'@100']
  const normal=[...pair('THVD1410DR'),...pair('THVD2410DR'),...rx('THVD1452DR'),...rx('SN65HVD1470DR'),
    'TRS3221EIPWR','3V3','TXU0202DCUR','TXU0101DBVR×1','TXU0101DBVR×2']
  const fast=[...pair('THVD1450DR'),...pair('THVD2450DR'),'TRSF3221EIPWR']
  const can=[null,...pair('TCAN330DR'),...pair('TCAN332DR')]
  const combinations=new Set()
  function add(ports,start){
    for(const bus of can)for(const extra of ports.length===3?[null]:[null,...fast]){
      const key=[bus,extra,...ports].filter(Boolean).sort().join('+')
      if(key)combinations.add(key)
    }
    if(ports.length<3)for(let i=start;i<normal.length;i++)add([...ports,normal[i]],i)
  }
  add([],0)
  // At most 3 ordinary serial ports, or one fast plus at most 2 ordinary.
  const n=normal.length
  const count=can.length*((n+3)*(n+2)*(n+1)/6+fast.length*(n+2)*(n+1)/2)-1
  assert.equal(count,7479)
  assert.equal(combinations.size,count)
  return combinations
}
const rows=[...assignments()]
const three=rows.find(r=>r.expected.join('+')==='THVD1452DR+THVD1452DR+THVD1452DR'&&r.loads.join()==='0,100,120')
const mixed=rows.find(r=>r.expected.join('+')==='TCAN330DR+THVD1410DR+THVD1410DR+TXU0101DBVR'&&
  r.types[3]==='shifted'&&r.loads.join()==='120,0,120,')

test('通信台 · 逐口端接全集与独立多重集枚举一致，不重复计算同器件的接口排列',()=>{
  const expected=reference()
  assert.equal(rows.length,expected.size)
  assert.equal(new Set(rows.map(r=>r.key)).size,1154)
  assert.equal(new Set(rows.map(r=>r.prompt)).size,rows.length)
  for(const [idx,row] of rows.entries()){
    assert.equal(row.id,idx+1)
    assert.ok(row.prompt.includes('四层板')&&!/STM32|THVD|TCAN|SN65HVD|TXU|TRSF?|PS06|RC1206/.test(row.prompt))
    assert.equal(row.loads.length,row.types.length)
    assert.equal(row.expected.length,row.types.length)
    const keys=row.expected.map((mpn,i)=>mpn==='TXU0101DBVR'?mpn+(row.types[i]==='shifted'?'×2':'×1'):
      row.loads[i]===null?mpn:mpn+'@'+row.loads[i])
    const key=keys.sort().join('+')
    assert.equal(loadKey(row),key)
    assert.ok(expected.delete(key),key)
  }
  assert.equal(expected.size,0)
  assert.ok(three&&mixed)
  assert.equal(rows.filter(r=>r.key===three.key).length,10)
  assert.equal(rows.filter(r=>r.key===mixed.key).length,6)
})

test('通信台 · 每种前端的逐口端接归档都与独立电路清单对应',()=>{
  const summary=JSON.parse(readFileSync(new URL('../docs/hub-loads-20.json',import.meta.url),'utf8'))
  const groups=Map.groupBy(rows,r=>r.key)
  assert.deepEqual(summary.map(t=>t.key),[...groups.keys()])
  assert.equal(new Set(summary.map(t=>t.sha256)).size,1154)
  for(const g of summary){
    const records=groups.get(g.key),loads=records.flatMap(r=>r.loads)
    assert.deepEqual([g.count,g.omitted,g.r100,g.r120],[records.length,...[0,100,120].map(k=>loads.filter(x=>x===k).length)])
    assert.ok(g.optimized>=0&&g.optimized<=g.count&&g.models.length>0)
    assert.ok(g.pins>g.parts&&g.parts>g.nets&&g.nets>0&&g.maxSkew>=0&&g.maxSkew<=.1&&g.maxSignalVias>=0)
    assert.match(g.sha256,/^[a-f0-9]{64}$/)
  }
})

test('通信台 · 三个同型 422 分别不装、100 Ω、120 Ω，两个同型 485 混用端接并实布回读',async()=>{
  for(const row of [three,mixed]){
    const r=await verifyAssignment(row)
    assert.equal(r.id,row.id)
    assert.deepEqual(r.loads,row.loads)
    assert.ok(r.mm>0&&r.parts>30&&r.pins>100&&r.busVias===0&&r.skew<=.1)
    assert.match(r.sha256,/^[a-f0-9]{64}$/)
  }
})

test('通信台 · 同型错口、无跳帽位误装和串网不能靠端接总数一致通过检查',async()=>{
  const p=plan(await parsed({...three,prompt:three.prompt.replace('优化布局布线','常规布局')}))
  verifyAssembly(three,p)
  assert.throws(()=>verifyAssembly({...three,loads:[0,120,100]},p))
  for(const edit of [m=>m.R42.pads[1].net='P3_A',m=>m.J23.pads[0].net='P3_Y',m=>m.J22.value='120R',
    m=>m.R42.source.mpn='RC0603FR-07100RL',m=>m.R42.ref='R41']){
    const bad=structuredClone(p)
    edit(Object.fromEntries(bad.board.components.map(c=>[c.ref,c])))
    assert.throws(()=>verifyAssembly(three,bad))
  }
})

test('通信台 · 分片可乱序合并，缺失、重复、错组、错端接及错误摘要输入均须拒绝',async()=>{
  const group=rows.filter(r=>r.key===1),records=[]
  assert.deepEqual(group.map(r=>r.loads),[[0],[120]])
  for(const r of group)records.push(await verifyAssignment(r))
  const result=summarize(records,group)
  assert.deepEqual(summarize(records.toReversed(),group),result)
  const [g]=result
  assert.deepEqual([g.key,g.count,g.omitted,g.r100,g.r120],[1,2,1,0,1])
  assert.equal(records[1].parts-records[0].parts,2)
  assert.equal(records[1].pins-records[0].pins,4)
  assert.equal(records[1].nets-records[0].nets,1)
  assert.match(g.sha256,/^[a-f0-9]{64}$/)
  assert.throws(()=>summarize(records.slice(1),group))
  assert.throws(()=>summarize([records[0],records[0]],group))
  for(const patch of [{id:3},{key:2},{loads:[100]},{request:'x'},{sha256:records[0].sha256},{skew:.2},{busVias:1}])
    assert.throws(()=>summarize([records[0],{...records[1],...patch}],group))
  assert.notEqual(summarize([records[0],{...records[1],mm:records[1].mm+1}],group)[0].sha256,g.sha256)
})
