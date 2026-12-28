import test from 'node:test'
import assert from 'node:assert/strict'
import {cases} from '../scripts/rail-cases.mjs'
import {estimateMeter} from '../src/rail/plan.mjs'
import {meterProfile} from '../src/rail/firmware.mjs'
import {crc16,checksum32,encodePacket,decodePacket,accumulate,seriesOf,verifiedWindow,recordMeta,
  csvOf,packLog,unpackLog,simulated} from '../src/rail/fw/codec.mjs'

function profile(id){
  const v=estimateMeter(cases[id].intent)
  return meterProfile({meter:v.meter,mcu:v.model,baud:115200})
}
const p=profile('main')
function packet(seq,tick,i=400,v=4500){
  const b=new Uint8Array(p.frameBytes),d=new DataView(b.buffer)
  d.setUint16(4,seq,true)
  d.setUint32(0,tick,true)
  for(const c of p.io){
    const bus=Math.floor(v*1000/c.busUv)
    d.setInt16(8+c.i*4,i,true)
    d.setUint16(10+c.i*4,bus,true)
    if(i*c.rawNv>=c.mA*c.mOhm*p.overPct*10)b[7]|=1<<c.i
    if(bus*c.busUv<c.mV*p.underPct*10)b[6]|=1<<c.i
  }
  return decodePacket(encodePacket(b),p)
}
test('帧采用小端有符号码，阈值按原始码比较，电流步进与电压寄存器权重独立',()=>{
  const data=new TextEncoder().encode('123456789')
  assert.equal(crc16(data),0x29b1)
  assert.equal(checksum32([{bytes:data}]),0xcbf43926)
  const f=packet(101,0xaa55ff00)
  assert.equal(f.stamp,0xaa55ff00)
  assert.equal(f.seq,101)
  assert.deepEqual(f.values.map(x=>x.mA),[20,40,20,50])
  assert.equal(f.values[0].mW,90)
  assert.equal(f.values[2].under,false)
  assert.equal(f.values[3].under,true)
  assert.equal(packet(0,0,1800,1620).values[0].under,false)
  assert.equal(packet(0,0,1800,1620).values[0].over,true)
  assert.equal(packet(0,0,1799,1619).values[0].over,false)
  assert.equal(packet(0,0,1799,1619).values[0].under,true)
  assert.equal(packet(0,0,-1).values[3].mA,-.125)
  assert.equal(packet(0,0,32767).values[3].clip,true)
})
test('跨过时间戳和序号回绕保持能量守恒，缺包和饱和不跨段补积分',()=>{
  let last,origin=4294960000
  for(let i=0;i<=180;i++)last=accumulate(packet(65534+i,origin+20000*i),last,p)
  assert.equal(last.us,3600000)
  assert.equal(last.gaps,0)
  assert.ok(Math.abs(last.values[0].Wh-.00009)<1e-14)
  assert.ok(Math.abs(last.values[0].mAh-.02)<1e-14)
  const gap=accumulate(packet(last.seq+2,last.stamp+4e4),last,p)
  assert.equal(gap.gaps,1)
  assert.equal(gap.values[0].Wh,last.values[0].Wh)
  const clip=accumulate(packet(gap.seq+1,gap.stamp+2e4,32767),gap,p)
  assert.equal(clip.values[0].clips,1)
  assert.equal(clip.values[0].mAh,last.values[0].mAh)
  const a=accumulate(packet(1,0,-10),null,p)
  const b=accumulate(packet(2,20000,10),a,p)
  assert.equal(b.values[0].mAh,0)
  assert.equal(b.values[0].peakMa,.5)
})
test('串口扰动、错误通道标记、文件截断、错误版本和伪触发均被拦截',()=>{
  const f=packet(0,0)
  for(const line of [f.line.slice(1),f.line+'0',f.line.replace('@','@1'),f.line.slice(0,-4)+'0000'])
    assert.throws(()=>decodePacket(line,p))
  f.bytes[6]^=1
  assert.throws(()=>decodePacket(encodePacket(f.bytes),p),/阈值/)
  const r=simulated(p)
  const log=packLog(r.frames,p,true,r.trigger)
  assert.throws(()=>unpackLog(log.replace(p.key,'0123456789AB'),p))
  assert.throws(()=>unpackLog(log.trim().split('\n').slice(0,-1).join('\n'),p))
  assert.throws(()=>unpackLog(log.replace(/ [A-F0-9]{8}\n/,' 00000000\n'),p),/CRC32/)
  assert.throws(()=>unpackLog(log.replace(' '+r.trigger+' ',' 3 '),p),/触发/)
  assert.throws(()=>verifiedWindow(r.frames.slice(1),{},p),/不完整/)
  assert.throws(()=>verifiedWindow(r.frames,{crc:0},p),/CRC32/)
  const blank=Array.from({length:p.frames},(_,i)=>packet(i,i*20000,0,12000))
  assert.throws(()=>verifiedWindow(blank,{crc:checksum32(blank)},p),/触发/)
  const out=[...r.frames];out[100]=out[101]
  assert.throws(()=>verifiedWindow(out,{crc:checksum32(out)},p),/连续/)
  assert.throws(()=>recordMeta('SAVED '+p.key+' 00000001 0001 00000000',p))
})
test('单路、四路、八路的示例曲线和真实协议使用同一解码器，CSV 明示数据来源与触发时刻',()=>{
  for(const key of ['main','single','rack']){
    const a=profile(key)
    const {frames,trigger}=simulated(a)
    assert.equal(frames.findIndex(f=>f.low||f.high),trigger)
    const lines=frames.map(f=>f.line)
    assert.deepEqual(seriesOf(lines,a),frames)
    if(a.record){
      const hex=(x,w)=>x.toString(16).toUpperCase().padStart(w,'0')
      const m=recordMeta('REPLAY '+a.key+' 0000000C '+hex(a.frames,4)+' '+hex(checksum32(frames),8),a)
      assert.equal(m.generation,12)
      assert.deepEqual(verifiedWindow(frames,m,a),frames)
    }
    const result=unpackLog(packLog(frames,a,true,trigger),a)
    assert.deepEqual(result,{frames,trigger,demo:true})
    const rows=csvOf(frames,a,'DEMO',trigger).trim().split('\r\n').map(s=>s.split(','))
    assert.equal(rows.length,frames.length+1)
    assert.ok(rows.every(r=>r.length===7+13*a.channels))
    assert.equal(rows[trigger+1][1],'DEMO')
    assert.equal(rows[trigger+1][4],'0')
    assert.equal(rows[trigger+1][6],'1')
    assert.throws(()=>csvOf(frames,a,'=bad',trigger))
  }
})
