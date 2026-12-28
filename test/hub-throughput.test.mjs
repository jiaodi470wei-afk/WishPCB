import test from 'node:test'
import assert from 'node:assert/strict'
import {receiveBudget} from '../src/hub/tools/throughput.mjs'
import {estimateTraffic} from '../src/hub/tools/limits.mjs'
import {packet,sendBody} from '../src/hub/fw/codec.mjs'

// Nominal settings from the v1-fb7df7bc1ada dual-instrument profile.
// This test also runs in a clean checkout without a local workspace.
const dual={baud:921600,idleMs:1000,ports:[
  {i:0,type:'485',rate:38400,format:'8E1'},{i:1,type:'422',rate:115200,format:'8N1'},
  {i:2,type:'422',rate:230400,format:'8N1'},{i:3,type:'can',rate:500000}
]}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' ≠ '+b)
const single=rate=>receiveBudget({...dual,ports:[{type:'can',rate}]})

test('通信台 · 双仪表连续满收的最小封包开销、心跳与剩余上行预算',()=>{
  const original=structuredClone(dual),r=receiveBudget(dual)
  assert.deepEqual(dual,original)
  assert.deepEqual([r.capacity,r.warningAt,r.pulseMs,r.heartbeat],[92160,73728,250,116])
  assert.deepEqual(r.ports.map(e=>e.bits),[11,10,10,null])
  assert.deepEqual(r.ports.map(e=>e.payload),[38400/11,11520,23040,null])
  near(r.uartPayload,38050.90909090909)
  near(r.ports[0].up,4909.090909090909)
  assert.deepEqual(r.ports.slice(1).map(e=>e.up),[16200,32400,null])
  assert.ok(r.ports[0].spanMs>r.timeoutMs&&r.ports[2].spanMs<r.timeoutMs)
  assert.equal(r.best,r.samples.at(-1))
  near(r.best.uartUp,53509.09090909091)
  near(r.best.up,53625.09090909091)
  near(r.best.fraction,r.best.up/92160)
  near(r.best.remaining,38534.90909090909)
  near(r.best.fullMinUp,134875.09090909091)
  assert.ok(r.overload&&!r.best.uartOverload)
  assert.deepEqual(r.samples.map(s=>[s.bytes,s.canFps,s.can80Fps,s.uartOverload]),[
    [1,0,0,true],[4,0,0,true],[8,0,0,true],[16,887,178,false],[32,1482,773,false]])
  assert.deepEqual([r.can.i,r.can.reportBytes,r.can.soloFps,r.can.solo80Fps],[3,26,3540,2831])
})

test('通信台 · 逐个包长与固件编码和已有双向流量试算交叉核对，预警按总容量计算',()=>{
  const status=packet(0x82,0,new Uint8Array(22))
  const data=sendBody(dual.ports[3],'00 11 22 33 44 55 66 77','123')
  const event=packet(0x90,4,[0,0,0,0,0,0,...data])
  for(const idleMs of [500,999,1000,2000,30000]){
    const profile={...dual,idleMs},r=receiveBudget(profile)
    assert.equal(r.can.reportBytes,event.length)
    near(r.heartbeat,status.length*1000/r.pulseMs)
    for(const s of r.samples){
      const bytes=packet(0x90,1,new Uint8Array(6+s.bytes)).length
      near(s.uartUp,r.uartPayload*bytes/s.bytes)
      const compare=(fps,extended=false)=>estimateTraffic(profile,profile.ports.map(p=>p.type==='can'?
        {bytes:8,rx:fps,tx:0,extended}:{bytes:s.bytes,rx:p.rate/(p.format==='8E1'?11:10)/s.bytes,tx:0}))
      const quiet=compare(0)
      assert.equal(r.pulseMs,quiet.pulseMs)
      near(quiet.up,s.up)
      near(compare(500000/160,true).up,s.fullMinUp)
      assert.equal(quiet.wires[3].bits,r.can.standard.maxBits)
      assert.equal(compare(0,true).wires[3].bits,r.can.extended.maxBits)
      for(const [limit,frames] of [[r.capacity,s.canFps],[r.warningAt,s.can80Fps]]){
        assert.ok(frames>=0&&Number.isInteger(frames))
        if(frames)assert.ok(compare(frames).up<=limit)
        assert.ok(compare(frames+1).up>limit)
      }
    }
  }
})

test('通信台 · CAN 独占时同时限制物理总线和电脑链路，满载超限判断采用最长帧',()=>{
  const r=single(500000)
  assert.deepEqual(r.can.standard,{minBits:111,maxBits:135,maxFps:4504,stuffedFps:3703})
  assert.deepEqual(r.can.extended,{minBits:131,maxBits:160,maxFps:3816,stuffedFps:3125})
  assert.equal(r.best.canFps,3540)
  assert.equal(r.best.can80Fps,2831)
  assert.ok(r.samples.every(s=>s.up===116&&s.canFps===r.can.soloFps))
  assert.equal(r.overload,false)
  assert.equal(single(1000000).overload,true)
  assert.equal(single(10000).can.soloFps,90)
  assert.equal(single(10000).best.canFps,90)
  // A synthetic host ceiling of 781 events/s is below the long-run
  // minimum 781.25. Rounding before the comparison would hide the deficit.
  const edge=receiveBudget({...dual,baud:(116+781*26)*10,ports:[{type:'can',rate:125000}]})
  assert.ok(edge.overload&&edge.best.canFps===781)
})

test('通信台 · 无 CAN、无业务及串口过载，奇偶校验与双停止位均占 11 位',()=>{
  const idle=receiveBudget({...dual,ports:[]})
  assert.equal(idle.can,null)
  assert.ok(idle.samples.every(s=>s.up===116&&s.canFps===null&&s.can80Fps===null&&!s.overload))
  for(const format of ['8E1','8O1','8N2']){
    const r=receiveBudget({...dual,ports:[{type:'232',rate:115200,format}]})
    assert.equal(r.ports[0].bits,11)
    near(r.uartPayload,115200/11)
    assert.equal(r.overload,false)
  }
  const fast=receiveBudget({...dual,ports:[{type:'uart',format:'8N1',rate:921600}]})
  assert.ok(fast.overload&&fast.best.uartOverload)
  assert.equal(fast.best.remaining,0)
  for(const patch of [{baud:0},{idleMs:0},{ports:null},{ports:[dual.ports[3],dual.ports[3]]},
    {ports:[{...dual.ports[1],format:'8E2'}]},{ports:[{...dual.ports[2],rate:NaN}]}])
    assert.throws(()=>receiveBudget({...dual,...patch}))
})
