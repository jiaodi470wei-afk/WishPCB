import test from 'node:test'
import assert from 'node:assert/strict'
import {crc16,packet,decoder,readHex,sendBody,parsePacket,logCsv,keepRow} from '../src/hub/fw/codec.mjs'

const bytes=s=>new TextEncoder().encode(s)
const can={type:'can',name:'CAN'},serial={type:'485',name:'RS-485',format:'8E1'}
const ports=[can,serial]
const key='01ABCDEF0000'
const stamp=[0x23,0x01,0,0x80,0xff,0xff]
const event=(id,data,code=0x90)=>parsePacket(ports,code,id,Uint8Array.from([...stamp,...data]))
test('通信台 · CRC-16/CCITT-FALSE 互通向量和任意切分的连续帧',()=>{
  assert.equal(crc16(bytes('123456789')),0x29b1)
  const p=packet(1),q=packet(0x81,0,bytes(key))
  const payload=[...Array.from({length:35},(_,i)=>i),165,90,255],r=packet(0x90,2,payload)
  const joined=Uint8Array.from([10,12,165,...p,...q,...r])
  for(let n=1;n<=joined.length;n++){
    const got=[]
    const feed=decoder((c,i,b)=>got.push([c,i,[...b]]),()=>assert.fail('正常帧校验错误'))
    for(let j=0;j<joined.length;j+=n)feed(joined.slice(j,j+n))
    assert.deepEqual(got,[[1,0,[]],[0x81,0,[...bytes(key)]],[0x90,2,payload]])
  }
  for(const fn of [()=>packet(-1),()=>packet(1,256),()=>packet(0,2,[.1]),()=>packet(1,0,Array(39).fill(1))])assert.throws(fn)
})

test('通信台 · 坏帧、错长度、前导噪声后的同步和心跳计数',()=>{
  let errors=0
  const events=[],feed=decoder((...args)=>events.push(parsePacket(ports,...args)),()=>errors++)
  const bad=packet(0x81,0,bytes(key))
  bad[5]^=1
  feed([0,165,90,0,0,255,1,2,...bad,165])
  feed(packet(0x81,0,bytes(key)))
  feed(packet(0x82,0,[31,4,255,255,255,255,1,0,0,0,2,0,0,0,3,0,0,0,4,0,0,128]))
  assert.equal(errors,2)
  assert.deepEqual(events,[{kind:'key',key},{kind:'status',armed:true,permit:true,ready:true,linked:true,
    fault:true,can:4,ms:4294967295,errors:1,host:2,lost:3,failed:2147483652}])
  assert.equal(parsePacket(ports,0x81,0,bytes('not-a-key!!!')),null)
  assert.equal(parsePacket(ports,0x82,0,new Uint8Array(21)),null)
  assert.match(parsePacket(ports,0x83,1,[5]).message,/P1.*CAN/)
  const unknown=parsePacket(ports,0x83,1,[7])
  assert.ok(unknown.uncertain)
  assert.match(unknown.message,/P1.*未确认.*可能已发出/)
  assert.equal(parsePacket(ports,0x83,3,[1]),null)
})

test('通信台 · 经典 CAN 的数据帧、远程帧只读及边界检查',()=>{
  const data='aa 00 bb 01 02 03 04 05'
  const a=event(1,sendBody(can,data,'0x7ff'))
  assert.deepEqual(a,{kind:'event',port:1,name:'CAN',ms:4294934528,seq:291,dir:'RX',format:'STD',id:'7FF',dlc:8,bytes:data.toUpperCase()})
  const b=event(1,sendBody(can,'','1fffffff',true),0x91)
  assert.deepEqual({...b},{...a,id:'1FFFFFFF',format:'EXT',dlc:0,bytes:'',dir:'TX'})
  const rtr=[0x23,1,0,64,8]
  assert.equal(event(1,rtr).format,'STD RTR')
  assert.equal(event(1,rtr,0x91),null)
  assert.equal(event(1,[0,0,0,192,4]).format,'EXT RTR')
  for(const b of [[1,8,0,0,0],[0,0,0,32,0],[1,0,0,0,9],[0,0,0,0,1],[0,0,0,0,0,1],[0]])assert.equal(event(1,b),null)
  for(const args of [['','-1'],['','800'],['','20000000',true],['','123456789',true],[data+' 00','123']])
    assert.throws(()=>sendBody(can,...args))
})

test('通信台 · 串口长度、十六进制输入、分口搜索和 CSV 演示来源',()=>{
  assert.deepEqual(readHex('0xAA,00，cdf0 0F'),[170,0,205,240,15])
  for(const s of ['G0','0x','FF 0','12a','', '11'.repeat(33)])assert.throws(()=>sendBody(serial,s))
  assert.equal(event(2,sendBody(serial,'0F'.repeat(32))).dlc,32)
  assert.equal(event(2,[]),null)
  assert.equal(event(0,[255]),null)
  assert.equal(event(3,[1]),null)
  assert.equal(event(2,new Uint8Array(33)),null)
  const a=event(1,sendBody(can,'AA 55','123')),b=event(2,sendBody(serial,'BB AA 55'),0x91)
  assert.ok(keepRow(a,1,'RX','0x123'))
  assert.ok(!keepRow(b,1,'TX','AA55'))
  assert.ok(!keepRow(b,0,'RX','AA 55'))
  assert.ok(keepRow(b,2,'TX','aa55'))
  assert.ok(!keepRow(b,2,'TX','zz'))
  assert.match(logCsv([a,b],key,true),/DEMO,01ABCDEF0000,\d+,291,P2,RS-485,TX,8E1,,3,BB AA 55\r\n$/)
  assert.match(logCsv([a],key),/DEVICE,01ABCDEF0000,.*P1,CAN,RX,STD,123,2,AA 55/)
})
