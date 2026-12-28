import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {expanded,expectations,complete,uniform,circuitKey} from '../scripts/hub-variants.mjs'
import {projectedPaths} from '../scripts/hub-reference.mjs'
import {orderedRequests} from '../scripts/hub-permutations.mjs'
import {parsed,sweep} from '../scripts/hub-matrix.mjs'
import {stats} from '../scripts/hub-compare.mjs'
import {transceivers} from '../src/hub/catalog.mjs'
import {allocate} from '../src/hub/resources.mjs'
import {parameters} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
const load=async name=>JSON.parse(await readFile(new URL('../docs/hub-'+name+'-20.json',import.meta.url),'utf8'))

test('通信台 · 不依赖物料排序，检查全部 293 种前端组合与 9 个物料选项',async()=>{
  const all=expanded(),parts=new Set()
  const d=families.find(m=>m.model==='STM32F072C8T6')
  const ids=new Set()
  for(const row of all){
    const {cornerRadiusMm,...intent}=await parsed(row)
    assert.equal(cornerRadiusMm,3)
    const r=parameters(intent)
    const q=allocate(r,d,{})
    const actual=q.io.map(e=>e.part)
    assert.deepEqual(actual,expectations(row),row.prompt)
    assert.ok(!/STM32|THVD|TCAN|TRSF?|TXU/.test(row.prompt))
    for(const p of actual)parts.add(p)
    ids.add(actual.toSorted().join('/'))
    assert.ok(q.io.filter(e=>e.type!=='can'&&e.rate>230400).length<=1)
    assert.equal(new Set(q.io.flatMap(e=>[e.rx,e.tx])).size,2*q.io.length)
  }
  assert.deepEqual(parts,new Set(transceivers.map(x=>x.source.mpn)))
  assert.equal(ids.size,293)
})

test('通信台 · 逻辑 TX 许可门控额外 174 种，不把同型号的一颗和两颗当作一个电路',async()=>{
  const all=uniform(),d=families.find(m=>m.model==='STM32F072C8T6')
  assert.equal(all.length,467)
  const keys=new Set(all.slice(0,293).map(row=>circuitKey(row)))
  for(const row of all.slice(293)){
    const {cornerRadiusMm,...a}=await parsed(row),q=allocate(parameters(a),d,{})
    assert.equal(cornerRadiusMm,3)
    const actual=q.io.map(e=>e.part)
    assert.equal(a.txHiZ,true)
    assert.deepEqual(actual,expectations(row))
    assert.ok(!/STM32|THVD|TCAN|TRSF?|TXU/.test(row.prompt))
    const serial=q.io.filter(e=>e.type==='uart')
    assert.ok(serial.length&&serial.every(e=>e.en&&e.txHiZ))
    assert.equal(new Set(serial.map(e=>e.en)).size,serial.length)
    keys.add(circuitKey(row,actual))
  }
  assert.equal(keys.size,467)
})

test('通信台 · 布线对比按同一份需求配对，接插件的实际顺序有 741 种',async()=>{
  const [matrix,comparison,orders]=await Promise.all(['matrix','comparison','orders'].map(load))
  assert.deepEqual(matrix.map(({id,types,prompt})=>({id,types,prompt})),sweep())
  assert.deepEqual(comparison.data.map(k=>k.id),matrix.map(k=>k.id))
  assert.equal(comparison.matched,111)
  assert.deepEqual(stats(matrix,comparison.data),{count:111,matched:111,metrics:comparison.metrics})
  assert.ok(matrix.every(row=>!row.missing.length&&row.busVias===0&&row.pairSkew<=.1))
  assert.deepEqual(orders.map(o=>o.order),orderedRequests().map(o=>o.types.join('+')))
  assert.ok(orders.every(row=>row.mm>0&&row.parts>0&&row.nets>0&&row.pins>0&&row.busVias===0&&row.pairSkew<=.1))
})

test('通信台 · 575 份本地布线记录按需求、实际前端与主控核对，包括 108 份分口发送门控',async()=>{
  const sheets=(await Promise.all(['matrix','variants','highz','mixed'].map(load))).flat()
  const all=complete(),keys=new Set()
  assert.equal(sheets.length,all.length)
  for(const [index,row] of sheets.entries()){
    const expected=all[index]
    assert.equal(row.id,index+1)
    assert.equal(row.prompt,expected.prompt)
    assert.deepEqual(row.types,expected.types)
    assert.deepEqual(row.schemes,expectations(expected))
    assert.deepEqual(row.missing,[])
    assert.equal(row.busVias,0)
    assert.ok(row.mm>0&&row.bends>0&&row.pairSkew>=0&&row.pairSkew<=.1)
    assert.ok(row.parts>row.types.length&&row.nets>0&&row.pins>row.nets+row.nc)
    assert.ok(families.some(f=>f.model===row.mcu))
    keys.add(circuitKey(expected,row.schemes))
  }
  assert.equal(keys.size,575)
  assert.deepEqual(sheets.reduce((s,{mcu})=>({...s,[mcu]:(s[mcu]??0)+1}),{}),
    {STM32F103C8T6:146,STM32F030C8T6:9,STM32F072C8T6:420})
  assert.deepEqual(['pins','nets','parts'].map(k=>sheets.reduce((n,r)=>n+r[k],0)),[137029,28916,39326])
})

test('通信台 · 覆铜取样须查到线边缺口，只能避开同网插针',()=>{
  const t={net:'P1_H',layer:'top',width:.22,points:[[1,5],[11,5]]}
  const p={x:1,y:5,diameter:1.75,net:t.net}
  const board={traces:[t],components:[{pads:[p]}]}
  const read=fn=>projectedPaths(board,[t.net],fn)[0]
  const ok=read(x=>x>2.15)
  assert.ok(ok.launches>0&&ok.checked>300&&!ok.centerMissing&&!ok.edgeMissing)
  const edge=read((x,y)=>x<4||x>4.075||y<=5.1)
  assert.ok(!edge.centerMissing&&edge.edgeMissing>0&&edge.mm>8&&edge.uncovered>0)
  assert.equal(edge.first[0],4)
  p.net='P1_L'
  assert.ok(read(x=>x>2.15).centerMissing>0)
  t.layer='bottom'
  assert.throws(()=>read(()=>true),/顶层/)
})
