import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {alternatives,families,partOf} from '../src/hub/catalog.mjs'
import {requestedEdge,conditions} from '../src/hub/electrical.mjs'
import {place} from '../src/stm32/layout.mjs'
import {stations} from '../scripts/hub-cases.mjs'

async function parse(text,base){
  return (await parseWish(text,{provider:'local',prior:base?.spec,isRevision:!!base})).intent
}
async function fixture(text,base){
  const intent=await parse(text,base)
  assert.ok(!intent.unsupported,JSON.stringify(intent))
  assert.deepEqual(validateReply(intent,text,!!base,base?.spec),intent)
  const {cornerRadiusMm=base?.spec.cornerRadiusMm??2,...rest}=intent
  const r=parameters(rest,base)
  const device=families.find(c=>c.model==='STM32F072C8T6')
  const spec=hubSpec(r,device,4,{cornerRadiusMm},poses(r)[0],base)
  return {spec,intent,board:place(spec)}
}

test('通信台 · 对照数据表下限遍历速率、共模和边沿的边界，缺少下限时不能用典型值代替',()=>{
  // Price order, max bit/s, symmetric V span, guaranteed minimum ns.
  const table={
    485:[['THVD1410DR',500000,15,250],['THVD1450DR',50000000,15,1],
         ['THVD2410DR',500000,25,240],['THVD2450DR',50000000,25,0]],
    422:[['THVD1452DR',50000000,15,1],['SN65HVD1470DR',400000,7,100]]
  }
  let n=0
  for(const type of ['485','422'])
    for(const rate of [2400,4800,9600,14400,19200,38400,57600,115200,230400,460800,576000,921600])
      for(let cm=0;cm<=(type==='485'?25:0);cm++)
        for(const ns of [0,1,2,100,101,240,241,250,251])
          for(const slow of [false,true]){
            const link={type,rate,...(cm&&{cmV:cm}),...(ns&&{edgeNs:ns}),...(slow&&{slowEdge:true})}
            const minimum=Math.max(ns,slow?100:0)
            const want=table[type].find(([,speed,v,limit])=>rate<=speed&&cm<=v&&minimum<=limit)
            const matches=alternatives(link,false)
            const first=matches.find(a=>!a.reason)
            assert.equal(requestedEdge(link),minimum)
            assert.equal(first?.part,want?.[0],JSON.stringify(link))
            const read=()=>parameters({auto:true,hub:true,links:[link]})
            if(want){
              assert.equal(read().links[0].rate,rate)
              assert.ok(!matches[0].reason)
            }else assert.throws(read,/找不到/)
            if(cm>15&&ns>0)assert.match(matches.find(c=>c.part==='THVD2450DR').reason,/未保证/)
            n++
          }
  assert.equal(n,5832)
})
test('通信台 · 端口、设备名和全称量词各自绑定，接收共模和板上供电分别判断',async()=>{
  for(const clause of ['收发器共模输入范围至少 ±20 V','485 共模电压为正负20伏','P1 收发器要求接收输入共模范围 +/-20V',
    'J11 共模范围需覆盖 -20 V 到 +20 V','接收器共模电压范围 −20~+20 V']){
    const text='USB 转 RS-485 9600，'+clause
    const i=await parse(text)
    assert.equal(i.links?.[0].cmV,20,clause)
    assert.deepEqual(validateReply(i,text,false),i)
    for(const cmV of [undefined,10,25]) {
      const bad=structuredClone(i)
      if(!cmV)delete bad.links[0].cmV
      else bad.links[0].cmV=cmV
      assert.throws(()=>validateReply(bad,text,false))
    }
    assert.ok((await parse(text+'，24V供电')).unsupported)
  }
  for(const [text,part] of [
    ['共地USB转485 9600 8E1 选择缓边沿收发器','THVD1410DR'],
    ['USB 转 RS-485 460800，差分输出上升和下降时间至少 200 ns','THVD1410DR'],
    ['USB 转 485，485 的共模范围 ±15.5V，边沿时间要求下限240ns','THVD2410DR'],
    ['USB 转 485，收发器上升时间和下降时间至少 250ns','THVD1410DR'],
    ['USB 转 422，差分输出上升/下降时间不低于100纳秒','SN65HVD1470DR'],
    ['USB 转 422 115200采用低斜率收发器','SN65HVD1470DR']]){
    const link=(await parse(text)).links?.[0]
    assert.ok(link,text)
    assert.ok(requestedEdge(link)>0)
    assert.equal(alternatives(link,true)[0].part,part)
    assert.match(conditions({...link,part}),/54 Ω，50 pF/)
  }
  const two=await fixture('USB 转两路485，P1 9600 8E1，P2 921600，所有485 收发器共模输入范围至少±20V')
  assert.deepEqual(two.spec.hub.io.map(e=>[e.cmV,e.part]),[[20,'THVD2410DR'],[20,'THVD2450DR']])
  const lab=await fixture(stations.lab)
  assert.deepEqual(lab.spec.hub.io.map(e=>e.part),['THVD2410DR','SN65HVD1470DR','TXU0101DBVR','TCAN330DR'])
  assert.equal(lab.spec.hub.io[2].level,2.5)
  assert.equal(lab.spec.hub.io[2].txHiZ,true)
})
test('通信台 · 模糊或超范围条件、错误端口、冲突及未标明下限的边沿时间都不能降级为默认型号',async()=>{
  for(const text of ['两路485，485 共模 ±20 V','485，P2 共模 ±20V','485，P1 共模±15V，P1 共模±20V',
    '485，收发器共模 ±26V','485，收发器共模 -7V到+12V','485，收发器共模±0V',
    '485，收发器要低EMI','485，上升沿不大于 0.1us','485，收发器上升时间至少300ns',
    '485，边沿时间至少300ns','485，共模 ±20V，边沿时间至少250ns','485 921600，要求缓边沿',
    '485 921600，共模±25V，边沿时间至少1ns','422 460800，用慢边沿','422，共模 ±7 V',
    '232，P1 缓边沿','TTL，P1 共模 ±10V','CAN，P1 缓边沿','485，去掉缓边沿要求']){
    assert.ok((await parse('USB 转'+text)).unsupported?.length,text)
  }
  for(const invalid of [{cmV:'12'},{cmV:Infinity},{cmV:NaN},{edgeNs:0},{edgeNs:1.1},{slowEdge:false},{slowEdge:1},{slew:1}])
    assert.throws(()=>parameters({auto:true,hub:true,links:[{type:'485',...invalid}]}))
})
test('通信台 · 同封装改版后提速依然保留收发器条件，显式取消只作用于指定对象',async()=>{
  const a=await fixture(stations.mount)
  const b=await fixture(stations.swapic,a)
  const c=await fixture(stations.boost,b)
  const both=await parse('保留接口和全部走线，J11 收发器共模范围至少 ±20 V，P3 采用缓边沿',a)
  assert.deepEqual(both,b.intent)
  const pair=d=>[0,2].map(i=>d.spec.hub.io[i].part)
  assert.deepEqual(pair(a),['THVD1410DR','THVD1452DR'])
  assert.deepEqual(pair(b),['THVD2410DR','SN65HVD1470DR'])
  assert.deepEqual(pair(c),['THVD2450DR','SN65HVD1470DR'])
  for(const rev of [b,c]){
    assert.equal(rev.intent.lockRoutes,true)
    assert.equal(rev.intent.lockRefs.length,10)
    assert.equal(rev.spec.hub.io[0].cmV,20)
    assert.equal(rev.spec.hub.io[2].slowEdge,true)
    for(const [i,e] of rev.spec.hub.io.entries()){
      const old=partOf(a.spec.hub.io[i]),next=partOf(e)
      assert.equal(old.foot,next.foot)
      assert.deepEqual(old.pins,next.pins)
    }
  }
  const d=await fixture('取消PLC的共模要求',c)
  assert.deepEqual(pair(d),['THVD1450DR','SN65HVD1470DR'])
  assert.ok((await parse('取消PLC的共模要求',d)).unsupported)
  const e=await fixture('取消HMI的缓边沿要求',d)
  assert.deepEqual(pair(e),['THVD1450DR','THVD1452DR'])
})
