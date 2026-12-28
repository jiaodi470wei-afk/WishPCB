import test from 'node:test'
import assert from 'node:assert/strict'
import {estimateTraffic,electricalReview} from '../src/hub/tools/limits.mjs'
import {accessories} from '../src/hub/bench.mjs'
const p={baud:921600,idleMs:2000,ports:[
  {type:'can',rate:500000},{type:'485',rate:115200,format:'8N1'},
  {type:'422',rate:9600,format:'8N2'},{type:'uart',rate:115200,format:'8O1'}
]}
const a=[{bytes:8,rx:100,tx:25},{bytes:32,rx:60,tx:20},{bytes:8,rx:10,tx:4},{bytes:1,rx:100,tx:0}]
test('通信台 · 试算包含心跳、回执、位填充与双工方向',()=>{
  const r=estimateTraffic(p,a)
  assert.equal(r.down,19*2.5+20*25+39*20+15*4)
  assert.equal(r.up,29*2.5+26*125+45*80+21*14+14*100)
  assert.equal(r.capacity,92160)
  assert.deepEqual(r.wires.map(d=>d.bits),[135,320,88,11])
  assert.deepEqual(r.wires.map(d=>d.fraction),[135*125/500000,320*80/115200,88*10/9600,11*100/115200])
  assert.equal(r.peak,r.wires[1].fraction)
  assert.equal(estimateTraffic({...p,idleMs:500},[{...a[0],extended:true},...a.slice(1)]).wires[0].bits,160)
  assert.equal(estimateTraffic({...p,idleMs:500},a).pulseMs,125)
  assert.ok(estimateTraffic(p,a.map(r=>({...r,rx:20000}))).peak>1)
  for(const bad of [a.slice(1),[{...a[0],bytes:9},...a.slice(1)],a.map(v=>({...v,tx:NaN})),a.map(v=>({...v,rx:-2})),a.map(v=>({...v,bytes:0}))]){
    assert.throws(()=>estimateTraffic(p,bad))
  }
})
test('通信台 · 上电测量默认为空，不能用已配置后的标称电流代替实测',()=>{
  assert.equal(electricalReview({}).missing.length,7)
  assert.equal(electricalReview({}).tj,null)
  const data={declared:100,startup:50,active:80,vin:5,vout:3.3,load:75,ta:25}
  const r=electricalReview(data)
  assert.deepEqual(r.issues,[])
  assert.equal(r.watts,.1275)
  assert.equal(r.tj,48.46)
  for(const patch of [{startup:105},{active:101},{vin:4},{vout:3.8},{load:95},{load:250,active:255,declared:500}]){
    assert.ok(electricalReview({...data,...patch}).issues.length)
  }
  assert.throws(()=>electricalReview({vin:Infinity}))
  const s={drillMm:2.7,hub:{io:[{type:'can',term:true,i:0},{type:'485',term:true,i:1},{type:'232',i:2},{type:'uart',level:'ref',i:3}]}}
  assert.deepEqual(accessories(s)[2].slice(2,4),[4,'J3 / J21 / J22 / J24'])
})
