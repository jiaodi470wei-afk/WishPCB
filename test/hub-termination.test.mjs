import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
import {verifyLand} from '../src/hub/lands.mjs'
import {sameLocks} from '../src/stm32/check.mjs'
import {place} from '../src/stm32/layout.mjs'
import {makeSilk} from '../src/stm32/silk.mjs'

const request='给双仪表工位做一块共地的 USB 联调板，按输入顺序从左到右布置半双工 RS-485 38400 8E1、全双工 RS-422 115200、全双工 RS-422 230400 和经典 CAN 500 kbit/s。'+
  'P1 在总线中间，不装端接。P2 接收端在 100 Ω 双绞线末端。P3 接收端在 120 Ω 双绞线末端。P4 可选 120 Ω 终端。'+
  'P1 收发器共模输入范围至少 ±20 V，P2 采用缓边沿。四个信号口都用螺钉端子。每口独立活动灯，按键确认后才允许发送，电脑断联 1 秒撤销。'+
  '板框不超过 118 × 80 mm，尽量紧凑，四角 R4，四个 3.2 mm 安装孔，外径 6 mm 绝缘垫圈，单侧预留 0.5 mm。物料不超过 130 元，自动选层，优化布局布线。'
const edit='P2 的端接改成 120 Ω，锁定所有接口和全部走线。'
const part=(b,ref)=>b.components.find(c=>c.ref===ref)
const ohms=links=>links.map(e=>e.terminationOhm)
const pins=(b,ref)=>part(b,ref)?.pads.map(p=>p.net)
const labels=(silk,ref)=>silk.get(ref).labels.map(l=>l.value)
async function parse(text,base){
  return (await parseWish(text,{provider:'local',prior:base?.spec,isRevision:!!base})).intent
}
async function query(text,base){
  const intent=await parse(text,base)
  assert.ok(!intent.unsupported,text+' '+JSON.stringify(intent))
  assert.deepEqual(validateReply(intent,text,!!base,base?.spec),intent)
  return intent
}
// 这里只展开焊盘、器件和丝印。下方的双口测试走完整选型、布线和改版流程。
function layout({cornerRadiusMm=3,...intent},base){
  const r=parameters(intent,base)
  const device=families.find(c=>c.model==='STM32F072C8T6')
  const spec=hubSpec(r,device,4,{cornerRadiusMm},poses(r,base)[0],base)
  return {spec,board:place(spec)}
}

test('通信台 · 双仪表共用协议时分别选型和匹配，外部回复不得遗漏、互换或添加端接',async()=>{
  const intent=await query(request)
  assert.equal(intent.mcu,undefined)
  assert.equal(intent.termination,undefined)
  assert.deepEqual(ohms(intent.links),[0,100,120,120])
  assert.deepEqual(intent.links.map(e=>[e.type,e.rate]),[['485',38400],['422',115200],['422',230400],['can',500000]])
  assert.ok(intent.links.every(e=>e.connector==='screw'&&e.part===undefined))
  for(const change of [i=>delete i.links[0].terminationOhm,i=>i.links[1].terminationOhm=120,
    i=>i.links[2].terminationOhm=100,i=>i.termination=true]){
    const bad=structuredClone(intent)
    change(bad)
    assert.throws(()=>validateReply(bad,request,false))
  }
  const v=layout(intent),{io}=v.spec.hub
  assert.deepEqual(io.map(e=>e.part),['THVD2410DR','SN65HVD1470DR','THVD1452DR','TCAN330DR'])
  assert.deepEqual(io.map(e=>e.term),[false,true,true,true])
  assert.deepEqual(ohms(io),[0,100,120,120])
  assert.equal(v.spec.requirements.termination,undefined)
  const speed=await query('P2 速率改为 57600，保留其他接口位置。',v)
  assert.deepEqual(speed.links,v.spec.hub.links.map((e,i)=>i===1?{...e,rate:57600}:e))
  assert.deepEqual(speed.lockRefs,['J1','J11','J13','J14','J2','J23','J24','J3'])
  const swap=await query(edit,v)
  assert.deepEqual(ohms(swap.links),[0,120,120,120])
  assert.deepEqual(swap.lockRefs,['J1','J11','J12','J13','J14','J2','J22','J23','J24','J3'])
  assert.equal(swap.lockRoutes,true)
})

test('通信台 · 端子线序、收发器脚号和跳帽丝印一致，RS-422 只在接收侧接入',async()=>{
  const {board:b}=layout(await query(request)),silk=makeSilk(b)
  assert.deepEqual(pins(b,'J11'),['P1_A','P1_B','GND'])
  for(const ref of ['J21','R41'])assert.equal(part(b,ref),undefined)
  assert.ok(!b.components.some(c=>c.pads.some(p=>p.net==='P1_TERM')))
  for(const n of [2,3]){
    const prefix='P'+n+'_',pair=['Y','Z','B','A'].map(s=>prefix+s)
    const chip=part(b,'U1'+n)
    assert.equal(verifyLand(chip),'D-14')
    assert.deepEqual(chip.pads.slice(8,12).map(p=>[+p.number,p.net]),pair.map((net,i)=>[9+i,net]))
    assert.deepEqual(pins(b,'J1'+n),[...pair,'GND'])
    assert.deepEqual(labels(silk,'J1'+n).slice(0,5),['Y+','Z-','B-','A+','G'])
    assert.deepEqual(pins(b,'J2'+n),[prefix+'B',prefix+'TERM'])
    assert.deepEqual(pins(b,'R4'+n),[prefix+'TERM',prefix+'A'])
  }
  assert.deepEqual(pins(b,'J24'),['P4_L','P4_TERM'])
  assert.deepEqual(pins(b,'R44'),['P4_TERM','P4_H'])
  for(const n of [2,3,4]){
    const r=part(b,'R4'+n),value=n===2?'100R':'120R'
    assert.equal(verifyLand(r),'1206')
    assert.equal(r.value,value)
    assert.equal(r.source.mpn,n===2?'PS06W2F1000T5E':'RC1206FR-07120RL')
    assert.equal(labels(silk,'J2'+n)[0],value)
  }
})

test('通信台 · 四口的 36 种端接组合分别落到对应的跳帽和端接电阻',()=>{
  const types=['485','422','422','can']
  for(const a of [0,120])for(const b of [0,100,120])for(const c of [0,100,120])for(const d of [0,120]){
    const values=[a,b,c,d]
    const links=types.map((type,i)=>({type,terminationOhm:values[i]}))
    const {board,spec}=layout({auto:true,hub:true,links,tidy:false,layerCount:4})
    assert.deepEqual(ohms(spec.hub.io),values)
    for(const [i,n] of values.entries()){
      const r=part(board,'R'+(41+i)),j=part(board,'J'+(21+i))
      if(!n){
        assert.equal(r,undefined)
        assert.equal(j,undefined)
      }else{
        assert.equal(r.value,n+'R')
        assert.equal(j.value,n+'R')
        assert.equal(r.pads[0].net,'P'+(i+1)+'_TERM')
        assert.equal(j.pads[1].net,r.pads[0].net)
      }
    }
  }
})

test('通信台 · 协议、线缆、端口编号、方向和整板要求冲突时拒绝降级',async()=>{
  for(const q of ['485，P1 可选 100 Ω 端接','经典 CAN，P1 可选 100 Ω 终端','TTL，P1 不装端接',
    '232，P1 可选 120 Ω 终端','422，P2 可选 120 Ω 终端','422，P1 发送端用 100 Ω 端接',
    '422，P1 固定 120 Ω 端接','422，P1 接收端在 110 Ω 双绞线末端','两路422，422 可选 100 Ω 终端',
    '422，P1 在总线中间，P1 接收端在 100 Ω 双绞线末端','485，去掉所有终端电阻，P1 可选 120 Ω 终端'])
    assert.ok((await parse('USB 转 '+q)).unsupported,q)
  const read=(type,terminationOhm,extra={})=>parameters({auto:true,hub:true,links:[{type,terminationOhm}],...extra})
  for(const value of [true,false])assert.throws(()=>read('422',100,{termination:value}),/全局|整板/)
  for(const [type,value] of [['485',100],['can',100],['uart',0],['232',120],['422','100'],['422',null],['422',110]])
    assert.throws(()=>read(type,value))
})

test('通信台 · 旧版整板开关维持原样，逐口改版沿用未点名的端接状态',async()=>{
  const prefix='USB 转 RS-485、RS-422 和经典 CAN'
  for(const suffix of ['','，可选 120 Ω 终端','，去掉所有终端电阻']){
    const base=layout(await query(prefix+suffix)),t=base.spec.hub
    const enabled=!suffix.includes('去掉')
    assert.equal(t.termination,enabled)
    assert.ok(t.links.every(e=>!('terminationOhm' in e)))
    assert.deepEqual(t.io.map(e=>e.term),[enabled,enabled,enabled])
    if(enabled){
      assert.deepEqual(pins(base.board,'J21'),['P1_A','P1_TERM'])
      assert.deepEqual(pins(base.board,'R41'),['P1_TERM','P1_B'])
    }
    const rev=layout(await query('J12 接收端在 100 欧姆双绞线末端。',base),base)
    const unchanged=enabled?120:0
    assert.deepEqual(ohms(rev.spec.hub.io),[unchanged,100,unchanged])
    assert.equal(rev.spec.hub.termination,undefined)
    const off=layout(await query('去掉所有终端电阻。',rev),rev)
    assert.equal(off.spec.hub.termination,false)
    assert.ok(off.spec.hub.io.every(e=>!e.term&&!('terminationOhm' in e)))
  }
})

test('通信台 · TTL 串阻与接收端接同为 100 Ω 时分列 BOM，改为 120 Ω 保留接口、走线和过孔',async()=>{
  const text='USB 转 3.3 V TTL 9600 和 RS-422 115200，P2 接收端在 100 Ω 双绞线末端。四层板，常规布局。'
  const base=plan(await query(text)),b=base.board
  const match=part(b,'R42'),series=part(b,'R51')
  for(const [ref,foot,mpn] of [['R42','1206','PS06W2F1000T5E'],['R51','0603','RC0603FR-07100RL'],['R61','0603','RC0603FR-07100RL']]){
    const c=part(b,ref)
    assert.equal(verifyLand(c),foot)
    assert.equal(c.value,'100R')
    assert.equal(c.source.mpn,mpn)
    assert.equal(c.source.lcsc,foot==='1206'?'C2785576':'C105588')
    assert.equal(base.bom.items.find(row=>row.ref===ref).name,'100R / '+mpn)
  }
  assert.throws(()=>verifyLand({...match,source:series.source}))
  assert.throws(()=>verifyLand({...series,source:match.source}))
  const corrupt=structuredClone(b)
  part(corrupt,'R42').source=series.source
  assert.ok(checkDesign(corrupt,base.spec).some(c=>!c.ok))
  const intent=await query(edit,base)
  assert.equal(intent.lockRoutes,true)
  assert.deepEqual(intent.lockRefs,['J1','J11','J12','J2','J21','J22','J3'])
  const next=plan(intent,base),after=next.board
  assert.deepEqual([...next.checks,...checkDesign(after,next.spec,b)].filter(c=>!c.ok),[])
  assert.equal(next.bom.items.find(r=>r.ref==='R42').name,'120R / RC1206FR-07120RL')
  assert.equal(part(after,'R42').source.lcsc,'C114928')
  assert.deepEqual(part(after,'R51').source,series.source)
  assert.equal(labels(makeSilk(after),'J22')[0],'120R')
  assert.equal(labels(makeSilk(after),'J21')[0],'TX ON')
  for(const ref of intent.lockRefs)assert.equal(part(after,ref).locked,true)
  const geometry=board=>board.components.map(({ref,x,y,footprint,pads})=>({ref,x,y,footprint,pads}))
  assert.deepEqual(geometry(after),geometry(b))
  assert.deepEqual(after.holes,b.holes)
  const clean=list=>list.map(({locked,...rest})=>rest)
  for(const key of ['traces','vias']){
    assert.ok(after[key].length&&after[key].every(item=>item.locked))
    assert.deepEqual(clean(after[key]),clean(b[key]))
  }
  // 允许端接跳帽更新丝印，不能因此放宽对电阻本身或跳帽位置的锁。
  assert.throws(()=>plan({...intent,lockRefs:[...intent.lockRefs,'R42']},base))
  const before=structuredClone(b)
  for(const ref of intent.lockRefs)part(before,ref).locked=true
  assert.ok(sameLocks(before,after))
  for(const change of [c=>c.x+=.5,c=>c.pads[0].net='P2_Y',c=>c.pads[1].number='3',
    c=>c.source.mpn='WRONG',c=>c.footprint='HDR_1x2_P2.54_V',c=>c.locked=false]){
    const bad=structuredClone(after)
    change(part(bad,'J22'))
    assert.equal(sameLocks(before,bad),false,String(change))
  }
  const locked=structuredClone(after)
  part(before,'R42').locked=true
  part(locked,'R42').locked=true
  assert.equal(sameLocks(before,locked),false)
})
