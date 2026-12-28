import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
import {localPolicy} from '../src/hub/ttl-policy.mjs'
import {place} from '../src/stm32/layout.mjs'
import {hubEdits,hubChips} from '../web/hub.js'
import {linkFor,hubProfile} from '../src/hub/firmware.mjs'
import {benchFiles} from '../src/hub/bench.mjs'
import {mixed,complete,circuitKey,expectations} from '../scripts/hub-variants.mjs'
import {parsed} from '../scripts/hub-matrix.mjs'
import {channelQuery} from '../src/hub/tools/channels.mjs'
import {allocate} from '../src/hub/resources.mjs'

const ask=hubChips.find(([t])=>t.includes('分别控制 TX'))[1]
const family=families.find(m=>m.model==='STM32F072C8T6')
async function intentFor(q,base){
  return (await parseWish(q,{provider:'local',prior:base?.spec,isRevision:!!base})).intent
}
async function build(q,base){
  const intent=await intentFor(q,base)
  assert.ok(!intent.unsupported,JSON.stringify(intent))
  assert.deepEqual(validateReply(intent,q,!!base,base?.spec),intent)
  const {cornerRadiusMm=base?.spec.cornerRadiusMm??3,...i}=intent
  const r=parameters(i,base)
  const spec=hubSpec(r,family,4,{cornerRadiusMm},poses(r,base)[0],base)
  return {id:'policy',intent,spec,board:place(spec)}
}
const flags=v=>v.spec.hub.io.filter(e=>e.type==='uart').map(e=>!!e.txHiZ)
test('通信台 · 混用独立 OE 和跳帽的 108 种去重方案，含三路同电平',async()=>{
  const rows=mixed(),all=complete()
  assert.equal(rows.length,108)
  assert.deepEqual(all.slice(467),rows)
  assert.equal(new Set(all.map(r=>circuitKey(r))).size,575)
  const seen=new Set()
  for(const row of rows){
    const {cornerRadiusMm,...args}=await parsed(row)
    assert.ok(!/STM32|THVD|TCAN|TXU|TRS/.test(row.prompt))
    assert.equal(args.txHiZ,undefined)
    const q=allocate(parameters(args),family,{})
    assert.deepEqual(q.io.map(e=>e.part),expectations(row))
    const logic=q.io.filter(e=>e.type==='uart')
    assert.deepEqual(new Set(logic.map(e=>!!e.txHiZ)),new Set([true,false]))
    const en=logic.filter(e=>e.txHiZ).map(e=>e.en)
    assert.ok(en.every(Boolean)&&new Set(en).size===en.length)
    for(const e of logic){
      assert.equal(!!e.en,args.links[e.i].txHiZ)
      assert.equal(e.part,e.txHiZ?'TXU0101DBVR':e.level===3.3?'3V3':'TXU0202DCUR')
    }
    seen.add(logic.map(e=>e.part==='3V3'?'direct':e.level===3.3?'gated':e.txHiZ?'pair':'shift').sort().join('-'))
  }
  for(const a of ['direct-direct-gated','direct-gated-gated','pair-shift-shift','pair-pair-shift'])assert.ok(seen.has(a))
})

test('通信台 · 设备、插座和组合编号限定逻辑发送路径，含逆序要求',async()=>{
  const a='USB通信调试板，'
  for(const [q,expect] of [
    [a+'定位模块接TTL 1.8V，打印机接TTL 3.3V，打印机只用跳帽断开发送，定位模块未许可时TX高阻。',[true,false]],
    [a+'乙端接TTL 1.8V，甲端接TTL 5V，甲端撤销许可后TX高阻，乙端只用跳帽断开TX。',[false,true]],
    ['USB转三路TTL串口，分别1.8V、2.5V、5V，第1路和第3路未许可时TX高阻，第2路只用跳帽断开TX。',[true,false,true]],
    ['USB转3.3V TTL 115200 两路，P1 TX 高阻，P2只用跳帽断开TX。',[true,false]],
    ['USB转两路TTL串口，两个口都是3.3V，J12 发送高阻，J11 取消发送高阻。',[false,true]],
    ['USB转两路TTL串口，P1 上电、复位和撤销许可后TX自动高阻。',[true,false]]
  ])assert.deepEqual(flags(await build(q)),expect,q)
})

test('通信台 · 发送控制绑定实物引脚、使能和每套随板说明，不把手动口写成自动',async()=>{
  const v=await build(ask),t=v.spec.hub
  const pins=ref=>v.board.components.find(c=>c.ref===ref)?.pads.map(p=>p.net)
  assert.deepEqual(t.io.map(e=>e.part),['TXU0101DBVR','3V3','THVD1410DR','TCAN330DR'])
  assert.deepEqual(pins('U11'),['3V3','GND','P1_DIN','P1_BOUT','P1_EN','P1_REF'])
  assert.deepEqual(pins('U21'),['P1_REF','GND','P1_BIN','P1_DOUT','P1_REF','3V3'])
  assert.deepEqual(pins('R81'),['P1_EN','GND'])
  assert.deepEqual(pins('R52'),['P2_DIN','P2_JTX'])
  assert.deepEqual(pins('J22'),['P2_JTX','P2_TX'])
  for(const ref of ['R82','U12','U22'])assert.equal(pins(ref),undefined)
  const note=localPolicy(t)
  assert.match(note,/P1 未许可时 TX 自动高阻.*P2 .*TX 跳帽.*共用发送许可/)
  assert.ok(linkFor(v.spec).includes(note))
  assert.ok(benchFiles(v)['bench.html'].toString().includes(note))
  assert.deepEqual(hubProfile(v.spec).ports.slice(0,2).map(e=>!!e.en),[true,false])
})

test('通信台 · 逐口增改和整板切换不破坏其他口的标志、速率和接插件锁',async()=>{
  const v=await build(ask)
  const a=await build('P2 也改成未许可时 TX 高阻，保留其他接口位置。',v)
  assert.deepEqual(flags(a),[true,true])
  assert.deepEqual(a.intent.lockRefs,['J1','J11','J13','J14','J2','J21','J23','J24','J3'])
  assert.notEqual(hubProfile(a.spec).key,hubProfile(v.spec).key)
  for(const i of [0,2,3])assert.deepEqual(a.spec.hub.links[i],v.spec.hub.links[i])
  const b=await build('J11 只用跳帽断开 TX，保留其他接口位置。',a)
  assert.deepEqual(flags(b),[false,true])
  assert.equal(b.spec.hub.io[0].part,'TXU0202DCUR')
  assert.deepEqual(flags(await build('把 P1 波特率改成 57600，锁定其他接口。',b)),[false,true])
  const c=await build('全部逻辑发送端撤销许可时自动高阻，接收常开。',b)
  assert.ok(c.spec.hub.txHiZ&&!c.spec.hub.links.some(e=>'txHiZ' in e))
  assert.deepEqual(flags(await build('取消发送高阻。',a)),[false,false])
  const d=await build('P2 只用跳帽断开 TX，保留其他接口位置。',c)
  assert.deepEqual(flags(d),[true,false])
  assert.deepEqual(d.intent.lockRefs,a.intent.lockRefs)
  for(const [label,prompt]of hubEdits(v.spec.hub).filter(([label])=>/手动跳帽|未许可时高阻/.test(label))){
    const revised=await build(prompt,v)
    assert.deepEqual(flags(revised),label.startsWith('P1')?[false,false]:[true,true])
  }
})

test('通信台 · 工程库按实际 J 编号查询电平、门控、接头和波特率',async()=>{
  const {spec:{hub:t}}=await build(ask)
  const info={ports:t.io.map(e=>[e.type,e.rate,e.level,e.format,e.part,e.slot+1])}
  const jacks=t.io.map(e=>({jack:'J'+(11+e.i),connector:e.connector==='screw'?'JL102-35003G01':'TSW-103-07-G-S'})).reverse()
  for(const [q,ok] of [
    ['P1 1.8V 高阻 P2 3.3V 跳帽 J13 螺钉端子',true],
    ['P1 1.8V 高阻 P2 3.3V 跳帽 P3 排针',false],
    ['J11 115200 P1 1.8 V TX 自动高阻 排针 P2 57600 J12 手动断开',true],
    ['P1 跳帽 P2 高阻',false],['P3 跳帽',false],['P1 REF',false],
    ['J11 1.8V 排针 J14 500k J14 螺钉端子',true],
    ['P2 1.8V',false],['J11 高阻 J11 57600',false]
  ]){
    const {rest,accept}=channelQuery(q)
    assert.equal(rest.trim(),'',q)
    assert.equal(accept(info,jacks),ok,q)
  }
})

test('通信台 · 拒绝错误口号、许可反转、门控冲突、永久驱动和篡改模型响应',async()=>{
  for(const q of ['P1 授权后 TX 高阻','P1 已许可时 TX 高阻','P1 TX 高阻，P2 保持常驱动','P1 用开关断开 TX',
    'P3 未授权时 TX 高阻','J13 只用跳帽断开 TX','P1 TX 高阻，P1 只靠跳帽断开 TX',
    'P1 TX 高阻，全部 TTL 未许可时 TX 高阻','P1 只用跳帽断开 TX P2 未授权时 TX 高阻',
    'P1 接收端要高阻','P1 发送结束后立即高阻','P1 在未知条件下 TX 高阻','P1 和 P2 各口独立授权']){
    const x=await intentFor('USB 转两路 3.3 V TTL 9600，'+q+'。')
    assert.ok(x.unsupported,q)
  }
  assert.ok((await intentFor('USB 转 485 和 TTL 9600，P1 只用跳帽断开 TX。')).unsupported)
  for(const mutate of [i=>delete i.links[1].txHiZ,i=>i.links[0].txHiZ=false,i=>i.links[1].txHiZ='false',
    i=>i.links[3].txHiZ=false,i=>i.txHiZ=true]){
    const i=await intentFor(ask)
    mutate(i)
    assert.throws(()=>validateReply(i,ask))
  }
})
