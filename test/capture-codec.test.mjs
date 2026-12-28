import test from 'node:test'
import assert from 'node:assert/strict'
import {crc32,triggerCode,FrameReader,asCSV,fromCSV,asVCD,metrics,widthAt,
  uartEvents,spiEvents,i2cEvents,quadrature,decodeFrame,demonstration} from '../src/capture/fw/codec.mjs'

const p={channels:8,sampleHz:2e6,frame:8193,pre:4096,key:'123456ABCDEF',protocols:['spi','i2c','uart'],
  decode:{spi:[0,1,2,3],i2c:[4,5],uart:[6,7]}}
const tiny={...p,pre:2,frame:16}
function packet(t,bytes,cmd='000000'){
  const hash=crc32(bytes).toString(16).padStart(8,'0').toUpperCase()
  const len=bytes.length.toString(16).padStart(4,'0').toUpperCase()
  return Buffer.concat([Buffer.from(`DATA ${t.key} 00000002 ${cmd} ${len} ${hash}\n`),bytes,Buffer.from('\n')])
}

test('命令能表达任意单通道边沿、立即采样和受限掩码，不接受非法位',()=>{
  assert.equal(triggerCode(8,'now'),'000000')
  for(let ch=0;ch<8;ch++){
    const s=(1<<ch).toString(16).toUpperCase().padStart(2,'0')
    assert.equal(triggerCode(8,'rise',ch),s+s+s)
    assert.equal(triggerCode(8,'fall',ch),s+'00'+s)
  }
  assert.equal(triggerCode(8,'level',0,0xa5,0x21),'A52100')
  for(const [mask,value]of [[1,2],[5,2],[0,0],[1.5,0],[256,2],[3,-1],[4,NaN]])
    assert.throws(()=>triggerCode(8,'level',0,mask,value))
  assert.throws(()=>triggerCode(1,'rise',1))
  assert.throws(()=>triggerCode(1,'toggle',0))
})

test('IEEE 帧校验，二进制负载含换行、零、ASCII 命令，多帧与任意分片',()=>{
  assert.equal(crc32(Buffer.from('123456789')),0xcbf43926)
  const body=Buffer.from([10,13,0,65,68,65,84,65,32,126,128,255,0,1,10,10])
  const msg=Buffer.concat([Buffer.from('WPLOGIC 1 '+tiny.key+'\r\nARMED '+tiny.key+'\n'),packet(tiny,body),
    Buffer.from('ERR TIMEOUT\nIDLE\n'),packet(tiny,body)])
  for(let chunk=1;chunk<=msg.length;chunk++){
    const rows=[],reader=new FrameReader(tiny,x=>rows.push(x))
    for(let i=0;i<msg.length;i+=chunk)reader.push(msg.slice(i,i+chunk))
    assert.deepEqual(rows.map(x=>x.type),['ready','armed','data','error','data'])
    assert.equal(rows[3].message,'TIMEOUT')
    for(const row of [rows[2],rows[4]]){
      assert.equal(row.sequence,2)
      assert.deepEqual(Buffer.from(row.bytes),body)
    }
  }
})

test('版本、帧长、触发点、CRC 或结尾错误均拒收，不污染下一帧',()=>{
  const body=Buffer.alloc(tiny.frame)
  body[2]=1
  const good=packet(tiny,body,'010101')
  const broken=Buffer.from(good)
  broken[broken.length-6]^=0x40
  for(const bad of [broken,packet(tiny,body,'010001'),packet(tiny,body,'030303'),
    packet(tiny,body,'010200'),packet(tiny,Buffer.alloc(3)),packet({...tiny,key:'123456ABCDAA'},body),
    Buffer.from('MAGIC\n'),Buffer.from([255]),Buffer.from('a'.repeat(110)),
    Buffer.concat([good.slice(0,-1),Buffer.from([0])])]){
    const got=[],r=new FrameReader(tiny,e=>got.push(e))
    assert.throws(()=>r.push(bad))
    assert.equal(got.length,0)
    r.push(good)
    assert.equal(got.length,1)
  }
  const reader=new FrameReader({...tiny,channels:1},()=>assert.fail())
  assert.throws(()=>reader.push(packet(tiny,Buffer.alloc(16,2))),/通道/)
})

test('CSV 逐位往返，VCD 时间不累计舍入误差并单独标注触发',()=>{
  const src=demonstration(p),csv=asCSV(p,src)
  assert.deepEqual(fromCSV(p,csv),src)
  for(const x of [csv.replace('D0','D8'),csv.replace('0,-2048.000000','0,-20.000000'),
    csv.replace('4096,0.000000,1','4096,0.000000,0'),csv.replace('0,-2048.000000,0,','0,-2048.000000,0,0,'),csv.slice(100)])
    assert.throws(()=>fromCSV(p,x))
  const raw=Uint8Array.from({length:16},(_,i)=>i)
  const v=asVCD({...tiny,sampleHz:1500000},raw)
  assert.match(v,/\$timescale 1 ps \$end/)
  assert.ok(v.includes('#1333333\n0d0\n1d1\n1t\n#2000000'))
  assert.ok(v.endsWith('#10666667\n'))
  assert.ok(asVCD({...tiny,pre:15},raw).endsWith('1t\n#8000000\n0t\n'))
})

test('只测完整周期和双边界脉宽，区间外不虚构跳变',()=>{
  const b=Uint8Array.from([1,0,0,1,1,1,0,0,1,1,1,0,0,1,1])
  assert.deepEqual(metrics(b,0),{period:5,cycles:2,high:3,low:2})
  assert.equal(metrics(b,0,3,8).period,null)
  assert.deepEqual(widthAt(b,0,5),{left:3,right:6,level:1,complete:true})
  assert.equal(widthAt(b,0,14).complete,false)
  assert.equal(widthAt(b,0,0).complete,false)
  assert.deepEqual(decodeFrame({...p,decode:{pulse:[0]}},b).map(e=>e.width),[3,3])
  assert.deepEqual(decodeFrame({...p,decode:{},protocols:['bus']},b).map(e=>e.start),[0,1,3,6,8,11,13])
})

test('独立构造 8N1、非法停止位、正交双跳变和未选通 SPI',()=>{
  const tx=(v,end)=>[1,0,...Array.from({length:8},(_,i)=>v>>i&1),end,1].flatMap(i=>Array(10).fill(i))
  const raw=Uint8Array.from([...tx(0x96,1),...tx(0x31,0)])
  assert.deepEqual(uartEvents(raw,0,1e5,1e4).map(e=>[e.value,e.ok]),[[0x96,true],[0x31,false]])
  assert.throws(()=>uartEvents(raw,0,1e5,2e4))
  const events=quadrature([0,1,3,2,0,3,2,3],[0,1])
  assert.equal(events[3].count,4)
  assert.equal(events[4].ok,false)
  assert.equal(events.at(-1).errors,1)
  assert.equal(events.at(-1).count,4)
  assert.deepEqual(spiEvents(Array.from({length:100},(_,i)=>8|(i&1)),[0,1,2,3]),[])
  assert.deepEqual(i2cEvents([0,0,1,0,1,0,1],[0,1]),[])
})

test('四种 SPI 边沿和位序、I²C 重复起始与 NACK、双 UART 并行解码',()=>{
  for(const spiMode of [0,1,2,3])for(const lsbFirst of [false,true]){
    const t={...p,spiMode,lsbFirst}
    const events=decodeFrame(t,demonstration(t))
    const of=key=>events.filter(e=>e.type===key)
    assert.deepEqual(of('SPI').map(x=>[x.tx,x.rx]),[[0xa5,0x3c],[0x42,0xf0],[9,0xab]])
    assert.deepEqual(of('I²C').map(x=>x.value??x.text),['START',0x48,2,'RESTART',0x48,0x5a,'STOP'])
    assert.equal(of('I²C').at(-2).ack,false)
    assert.ok(of('UART').every(e=>e.ok))
    assert.deepEqual([6,7].map(k=>String.fromCharCode(...of('UART').filter(e=>e.channel===k).map(e=>e.value))),['WPCB','OK'])
  }
})

import {dutyStats} from '../src/capture/fw/duty.mjs'

test('占空比按完整上升沿区间加权，截断周期与直流不产生假读数',()=>{
  const bitStream=Uint8Array.from('1101100111101000',d=>Number(d)*4)
  // Starts at 3, 7 and 12. The last high interval has no next rise.
  assert.deepEqual(dutyStats(bitStream,2),{count:2,ticks:9,high:6,ratio:6/9,min:.5,max:.8})
  assert.equal(dutyStats(bitStream,2,4,12),null)
  assert.equal(dutyStats(bitStream,0),null)
  assert.equal(dutyStats(Uint8Array.from([1,1,1,1]),0),null)
  for(let n=3;n<100;n++)for(const k of [1,Math.floor(n/2),n-1]){
    const wave=Uint8Array.from({length:n*6+1},(_,i)=>i%n<k?128:0)
    assert.equal(dutyStats(wave,7).ratio,k/n)
  }
})


import {stimulus,verifySignals} from '../scripts/capture-stimulus.mjs'

test('独立异步时序源覆盖四种 SPI 模式和双位序、I²C、两路背靠背高速串口',()=>{
  const scope={channels:6,sampleHz:1600000,frame:32001,pre:16000,spiHz:200000,i2cHz:100000,
    protocols:['spi','i2c'],decode:{spi:[0,1,2,3],i2c:[4,5]}}
  for(const c of [scope,{...p,frame:32769,pre:16384}]){
    let cases=0
    for(const mode of [0,1,2,3])for(const lsb of [false,true])for(let i=0;i<16;i++){
      const result=stimulus(c,{mode,lsb,phase:i/16})
      assert.equal(result.events.length,c===scope?14:24)
      cases++
    }
    assert.equal(cases,128)
    const q=stimulus(c)
    const bad=q.data.slice()
    for(let j=0;j<bad.length;j++)bad[j]^=2
    assert.throws(()=>verifySignals(c,bad,q))
    assert.deepEqual(fromCSV(c,asCSV(c,q.data)),q.data)
  }
})
