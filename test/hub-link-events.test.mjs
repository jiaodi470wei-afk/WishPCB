import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {setImmediate as drain} from 'node:timers/promises'
import {families} from '../src/hub/catalog.mjs'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {hubProfile,linkFor} from '../src/hub/firmware.mjs'
import {packet} from '../src/hub/fw/codec.mjs'

// Exercise the generated console with deliberately interleaved replies. The
// packaged BIN and cable-loss paths are tested separately in hub-disconnect.py.
const req=parameters({auto:true,hub:true,ordered:true,armKey:true,external5V:true,idleMs:1000,links:[
  {type:'485',rate:38400,format:'8E1',cmV:20,terminationOhm:0},
  {type:'422',rate:115200,slowEdge:true,terminationOhm:100},
  {type:'422',rate:230400,terminationOhm:120},
  {type:'can',rate:500000,terminationOhm:120}
].map(e=>({...e,connector:'screw'}))})
const spec=hubSpec(req,families.find(f=>f.model==='STM32F072C8T6'),4,{cornerRadiusMm:4},poses(req)[0])
const app=linkFor(spec).match(/<script>([\s\S]*?)<\/script>/)[1]
const key=hubProfile(spec).key
const hello=(value=key)=>packet(0x81,0,Buffer.from(value))
const sent=(seq,n,bytes)=>packet(0x91,n,[seq,0,42,0,0,0,...bytes])
const error=(n,reason)=>packet(0x83,n,[reason])
function status(flags,failed=0){
  const body=new Uint8Array(22)
  body[0]=flags
  new DataView(body.buffer).setUint32(18,failed,true)
  return packet(0x82,0,body)
}

// Only UI controls and the wire are observed. No real-time callbacks, serial
// devices, window, filesystem writes, firmware build or board routing.
function element(){
  return {style:{setProperty(){}},dataset:{},value:'',hidden:false,disabled:false,
    add(option){if(!this.value)this.value=option.value},
    append(){},replaceChildren(){},setAttribute(){},
    click(){if(!this.disabled)this.onclick()}
  }
}
async function bench(t,failed=0){
  const elements=new Map(),writes=[]
  const ui=id=>{
    if(!elements.has(id))elements.set(id,element())
    return elements.get(id)
  }
  ui('uncertain').hidden=true
  ui('filter').value='0'
  let input
  const serial={requestPort:async()=>({
    readable:new ReadableStream({start(controller){input=controller}}),
    writable:new WritableStream({write(bytes){writes.push(Array.from(bytes))}}),
    async open(){},async close(){input=null}
  })}
  runInNewContext(app,{
    navigator:{serial},performance:{now:()=>100},
    document:{hidden:false,getElementById:ui,createElement:element,createDocumentFragment:element,addEventListener(){}},
    Option:function(label,value){this.value=String(value)},
    addEventListener(){},setInterval(){},clearInterval(){},setTimeout(){}
  },{filename:'firmware/link.html'})
  t.after(async()=>{input?.close();await drain()})
  const click=async id=>{ui(id).click();await drain()}
  const receive=async(...frames)=>{
    for(const frame of frames)input.enqueue(frame)
    await drain()
  }
  function select(n){
    ui('target').value=String(n)
    ui('target').onchange()
  }
  async function send(n,data='AA 55'){
    select(n)
    ui('canid').value='321'
    ui('data').value=data
    assert.equal(ui('submit').disabled,false)
    await click('submit')
  }
  const commands=()=>writes.map(bytes=>bytes[2])
  await click('connect')
  await receive(hello(),status(0,failed))
  await receive(status(8,failed),status(10,failed))
  await click('allow')
  await receive(status(9,failed),status(13,failed))
  assert.deepEqual(commands(),[1,2,3])
  assert.equal(ui('submit').disabled,false)
  return {ui,click,select,send,receive,commands,writes}
}

test('通信台 · 同口只允许一笔在途，异口或载荷不符的 91 不能解除等待',async t=>{
  const {ui,send,select,click,receive,writes}=await bench(t)
  await send(1)
  await click('submit')
  await send(2)
  assert.deepEqual(writes.filter(w=>w[2]===5).map(w=>w[3]),[1,2])
  await receive(sent(0,2,[0xaa,0x55]),sent(1,1,[0xaa,0x56]))
  assert.equal(ui('submit').disabled,false)
  select(1)
  assert.equal(ui('submit').disabled,true)
  assert.match(ui('txHelp').textContent,/P1/)
  await receive(sent(2,1,[0xaa,0x55]))
  assert.equal(ui('submit').disabled,false)
  await send(4,'55')
  await receive(sent(3,4,[0x22,3,0,0,1,0x55]),sent(4,4,[0x21,3,0,0x80,1,0x55]))
  assert.equal(ui('submit').disabled,true)
  await receive(sent(5,4,[0x21,3,0,0,1,0x55]))
  assert.equal(ui('submit').disabled,false)
})

test('通信台 · P4 已明确报告的 CAN 失败不应截断 P1，下一次漏报仍须撤销',async t=>{
  const {ui,send,receive,commands}=await bench(t)
  await send(4)
  await receive(error(4,5))
  await send(1)
  await receive(status(13,1))
  assert.deepEqual(commands().slice(3),[5,5])
  assert.equal(ui('uncertain').hidden,true)
  await receive(sent(0,1,[0xaa,0x55]))
  assert.equal(ui('submit').disabled,false)
  await send(2)
  await receive(status(13,2))
  assert.deepEqual(commands().slice(-2),[4,1])
  await receive(hello(),status(0,2))
  assert.equal(ui('uncertain').hidden,false)
  assert.match(ui('pendingNote').textContent,/P2/)
  assert.doesNotMatch(ui('pendingNote').textContent,/P1|P4/)
})

test('通信台 · 发送失败计数回绕时只抵消已收到的失败数',async t=>{
  const {send,receive,commands}=await bench(t,0xffffffff)
  await send(4)
  await receive(error(4,5))
  await send(3)
  await receive(status(13,1)) // Two failures modulo 2^32, only one reported.
  assert.deepEqual(commands().slice(-2),[4,1])
})

test('通信台 · 83/07 先到，旧状态与手工确认不能复用许可，撤销涵盖其它在途口',async t=>{
  const {ui,send,receive,click,commands}=await bench(t)
  await send(1)
  await send(4)
  await receive(error(4,7))
  assert.equal(ui('uncertain').hidden,false)
  assert.equal(ui('acknowledge').disabled,true)
  await receive(status(13))
  await click('acknowledge')
  await click('submit')
  assert.equal(ui('submit').disabled,true)
  assert.equal(ui('uncertain').hidden,false)
  assert.deepEqual(commands().slice(3),[5,5])
  await receive(status(8,2))
  assert.match(ui('pendingNote').textContent,/P1、P4/)
  assert.equal(ui('acknowledge').disabled,false)
  await click('acknowledge')
  assert.equal(ui('uncertain').hidden,true)
  assert.equal(ui('submit').disabled,true)
  assert.equal(ui('allow').disabled,true)
  await receive(status(10,2))
  assert.equal(ui('allow').disabled,false)
})

test('通信台 · 重连配置不匹配时保留上次可导出的通信记录',async t=>{
  const {ui,send,receive,click}=await bench(t)
  await send(1)
  await receive(sent(0,1,[0xaa,0x55]))
  ui('filter').oninput()
  assert.equal(ui('count').textContent,'1 条')
  await click('connect')
  await receive(hello(),status(0))
  await click('connect')
  await receive(hello((key[0]==='0'?'1':'0')+key.slice(1)))
  assert.match(ui('notice').textContent,/配置码不匹配/)
  ui('filter').oninput()
  assert.equal(ui('count').textContent,'1 条')
  assert.equal(ui('save').disabled,false)
})
