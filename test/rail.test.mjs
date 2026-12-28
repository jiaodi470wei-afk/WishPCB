import test from 'node:test'
import assert from 'node:assert/strict'
import {cases} from '../scripts/rail-cases.mjs'
import {page,pack} from '../scripts/rail-pack.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {ids,shunts,monitorFor,monitors} from '../src/rail/catalog.mjs'
import {estimateMeter} from '../src/rail/plan.mjs'
import {parameters,poses,validPose} from '../src/rail/config.mjs'
import {combinations,frontEnd,pathDrop} from '../src/rail/resources.mjs'
import {meterProfile} from '../src/rail/firmware.mjs'
import {understand} from '../src/requirements.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {inspectionPage} from '../src/eda/review.mjs'
import {corePanel,candidatePanel} from '../web/core.js'
import {meterChips,meterEdits,meterLegend} from '../web/meter.js'
import {outlinePreview,previewPanel} from '../web/surface.js'
import {channelRegion} from '../web/board.js'

const base={auto:true,meter:true}
const parse=async(prompt,prior)=>(await parseWish(prompt,{provider:'local',isRevision:!!prior,prior})).intent
const cache=new Map()
function fixture(id='main'){
  if(!cache.has(id)){
    const {intent,prompt,parent}=cases[id]
    const v=parent?plan(intent,fixture(parent)):plan({...intent,layerCount:4,tidy:false})
    cache.set(id,{...v,prompt,id:'v1-012345abcdef',parsed:{intent}})
  }
  return cache.get(id)
}
test('功耗需求与改版不接受凭空指定的型号、松动的预算或跳过的功能',async()=>{
  for(const [key,{prompt,intent,parent}]of Object.entries(cases)){
    const prior=parent&&fixture(parent).spec
    const result=await parse(prompt,prior)
    assert.deepEqual(result,intent,key)
    assert.deepEqual(validateReply(intent,prompt,!!parent,prior),intent)
    for(const extra of [{mcu:'STM32F103C8T6'},{rate:70},{rails:[]},{budgetCny:800},{lockRoutes:'yes'}])
      assert.throws(()=>validateReply({...intent,...extra},prompt,!!parent,prior))
  }
  for(const [,prompt] of meterChips)assert.ok((await parse(prompt)).meter,prompt)
  for(const k of ['main','single']){
    const s=fixture(k).spec
    for(const [,prompt] of meterEdits(s.meter))assert.ok((await parse(prompt,s)).meter,prompt)
  }
})
test('功耗仪提取通道组、中文单位、阈值、否定列表与毫秒级改动',async()=>{
  const a=await parse('做个直流电流表，六路，三路三点三伏最大四百毫安，三路 5 伏 1 安，10Hz，去掉故障灯和状态灯以及按键。')
  assert.equal(a.rails.length,6)
  assert.deepEqual(a.rails[2],{mV:3300,mA:400})
  assert.deepEqual(a.rails[3],{mV:5000,mA:1000})
  assert.deepEqual([a.faultLeds,a.armKey,a.indicator],[false,false,false])
  const b=await parse('测 1V8 0.2A、3.3V 300mA 和5V 0.5A 的电流和电压，保存掉压前后各500ms的波形。欠压阈值为85%，过流阈值为90%。')
  assert.deepEqual(b.rails,[{mV:1800,mA:200},{mV:3300,mA:300},{mV:5000,mA:500}])
  assert.deepEqual([b.record,b.preMs,b.postMs,b.underPct,b.overPct],[true,500,500,85,90])
  const c=await parse('三路功耗仪，1.2V、3V3、5V，每路100毫安，电流读数分辨率不大于 0.1mA，电压步进2mV，优先看清小电流。')
  assert.equal(c.rails.length,3)
  assert.deepEqual([c.stepUa,c.busStepUv,c.priority],[100,2000,'resolution'])
  const old=fixture()
  const r=parameters(await parse('去掉掉电保存',old.spec),old)
  assert.deepEqual([r.record,r.preMs,r.postMs],[false,0,0])
})
test('不推测缺失量程，不暗降采样时序，不把读数步进当作测量精度',async()=>{
  for(const text of ['5V 不知道电流','5V1A，主控必须用STM32','5V1A带短路保护','5V/1A，1% 精度','24V/200mA',
    '9路5V1A','5V/-300mA','-5V/200mA','3路5V1A和3.3V0.2A','3.3V 5V 800mA','5V 1A，低侧','5V 1A，纹波',
    '5V 1A，2kHz','5V 1A，触发前 20ms，10Hz','5V 1A 电流分辨率1µA','5V / 1 A，前后各 1 秒，不要板载存储',
    '5V1A，蓝牙','5V/400mA带隔离','5V1A，触发前后各100秒','8路5V1A，100Hz','5V1A，自动断电','5V1A，过流保护',
    '5V1A，含端子总压降小于10mV','5V1A，状态灯和不要状态灯','3路，CH1 5V/1A，CH3 5V/1A']){
    const actual=await parse('共地直流功耗仪，'+text)
    assert.ok(actual.unsupported?.length,text+' '+JSON.stringify(actual))
  }
  assert.ok((await parse('电流环采集 4-20mA')).meter!==true)
})
test('分流和监测联合搜索受实际步进、铜损、失调、温度余量与总成本限制',()=>{
  const f=cases.main.intent
  const estimate=(extra={})=>estimateMeter({...f,...extra})
  const {meter:t,price}=estimate()
  assert.equal(price,109.94)
  assert.deepEqual(t.io.map(c=>c.mOhm),[200,100,50,20])
  assert.deepEqual(t.io.map(c=>c.stepUa),[50,200,50,125])
  assert.ok(t.io[1].stepUa>t.io[1].rawNv/t.io[1].mOhm)
  assert.ok(pathDrop(t.io[2])>55)
  const constrained=estimate({pathMv:55})
  assert.equal(constrained.meter.io[2].mOhm,40)
  assert.equal(constrained.meter.io[2].maxMv,40.29)
  assert.equal(pathDrop(constrained.meter.io[2]),44.915)
  assert.equal(estimate({offsetUa:500}).meter.io[1].type,'ina226')
  assert.equal(estimate({priority:'cost'}).meter.io[0].mOhm,100)
  assert.deepEqual(estimate({priority:'loss'}).meter.io.map(v=>v.mOhm),[20,20,20,20])
  const hi=estimate({priority:'resolution',budgetCny:116})
  assert.equal(hi.model,'STM32F103C8T6')
  assert.equal(hi.price,115.94)
  assert.deepEqual(hi.meter.io.map(c=>c.stepUa),[50,25,50,125])
  assert.throws(()=>estimate({budgetCny:95}),/预算/)
  assert.throws(()=>estimate({priority:'unknown'}),/偏好/)
  assert.equal(estimate({priority:'resolution',rate:65}).meter.io.filter(c=>c.type==='ina226').length,2)
  assert.throws(()=>estimate({rate:70}),/轮询/)
})


test('七个真实分流阻值、两种测量器、所有地址与两种存储容量均可被自动选到',()=>{
  const selected=new Set(),types=new Set()
  for(const mA of [25,50,100,200,300,400,500,700,1000,1250,1500,1800,2000]){
    for(const dropMv of [12,19,22,25,32,42,54,69,120]){
      for(const priority of ['resolution','balanced','cost','loss']){
        const r=parameters({...base,priority,rails:[{mV:5000,mA}],dropMv})
        const valid=combinations(r.rails[0],r).filter(a=>!a.reasons.length)
        if(!valid.length)continue
        const [c]=frontEnd(r)
        assert.equal(c.shunt,valid[0].channel.shunt)
        assert.ok(c.maxMv<=dropMv&&c.stepUa<=r.stepUa&&c.maxMv*1000<=.9*c.fsUv)
        selected.add(c.shunt)
        types.add(c.type)
      }
    }
  }
  assert.deepEqual(selected,new Set(shunts.map(s=>s.source.mpn)))
  assert.deepEqual(types,new Set(monitors.map(c=>c.id)))
  for(const n of [1,2,3,4,5,6,7,8]){
    const t=estimateMeter({...cases.rack.intent,rails:cases.rack.intent.rails.slice(0,n)}).meter
    assert.deepEqual(t.io.map(c=>c.address),[64,65,68,69,64,65,68,69].slice(0,n))
    assert.deepEqual(t.buses.map(b=>b.bus),n>4?[0,1,2]:[0,2])
    const pins=[...t.buses.flatMap(b=>b.pins),...t.ledPins]
    assert.equal(new Set(pins).size,pins.length)
    assert.equal(t.memoryBytes,8192)
  }
  assert.equal(fixture().spec.meter.memoryBytes,32768)
})

test('原生图页与实际取样焊盘、告警、物料比较、固件和联动视图一致',async()=>{
  for(const key of Object.keys(cases)){
    const v=fixture(key),{board:b,spec:s}=v,t=s.meter
    const failed=[...checkDesign(b,s),...checkFab(b)].filter(q=>!q.ok)
    assert.deepEqual(failed,[],key)
    assert.ok(b.components.every(x=>/^C\d+$/.test(x.source?.lcsc)))
    const docs=buildEda(b),view=projectView(b,docs),files=coreFiles(b,s),p=meterProfile(s)
    assert.equal(view.terminals.pins,b.components.reduce((n,c)=>n+c.pads.length,0))
    assert.equal(files['measurement-options.csv'].trim().split('\n').length,1+shunts.length*monitors.length*t.channels)
    assert.ok(files['firmware/board.h'].includes(p.key))
    assert.ok(files['firmware/rail.html'].includes(p.key))
    assert.doesNotMatch(files['firmware/rail.html'],/\/\*(CODEC|CONTROLS|PROFILE)\*\//)
    assert.match(files['pinout.csv'],/右侧 IN\+/)
    assert.match(files['pinout.csv'],/左侧 OUT\+/)
    const get=ref=>b.components.find(d=>d.ref===ref)
    for(const e of t.io){
      const {shunt:r,monitor:u,port:j}=ids(e.i),ch=e.i+1
      const pair=['LOAD'+ch,'SRC'+ch]
      for(const ref of [j,r])assert.deepEqual(get(ref).pads.map(p=>p.net),pair)
      const measure=monitorFor(e)
      for(const [pin,net] of [['IN-',pair[0]],['IN+',pair[1]]])
        assert.equal(get(u).pads[measure.pins.indexOf(pin)].net,net)
      assert.equal(get(u).source.mpn,e.part)
      assert.equal(get(r).source.mpn,e.shunt)
      assert.equal(b.vias.filter(a=>pair.includes(a.net)).length,0)
      assert.deepEqual(b.traces.filter(x=>pair.includes(x.net)&&x.width===2).map(x=>x.points.length),[2,2])
      const name='通道 CH'+ch
      assert.ok(meterLegend(t,name).includes(r))
      for(const sheet of [true,false])assert.ok(channelRegion({...v,view},name,sheet)?.every(Number.isFinite))
    }
    const review=inspectionPage(v,docs)
    assert.equal(review.match(/data-lane="/g).length,t.channels)
    assert.equal(review.match(/<tr data-point=/g).length,t.channels)
    assert.ok(review.includes('两个端子孔都接正极'))
    assert.ok(review.includes('data-lane="SRC1 LOAD1"'))
    assert.doesNotMatch(review,/#layout \.picked>polyline\{[^}]*stroke-width/)
    for(const html of [corePanel(v),candidatePanel(v.selection),review])
      assert.doesNotMatch(html,/undefined|NaN|\[object Object\]/)
    assert.ok(corePanel(v).includes('/api/rail/'+v.id))
  }
  for(const [,prompt] of meterChips){
    const {layout}=await understand(prompt)
    for(const html of [outlinePreview(layout),previewPanel(layout)])assert.doesNotMatch(html,/undefined|NaN/)
  }
})
test('锁线增容重选主控，改量程重选分流器，铜线和孔坐标保持不动',()=>{
  const o=fixture(),deep=fixture('deep'),adjust=fixture('adjust')
  assert.equal(deep.spec.mcu,'STM32F303CCT6')
  assert.equal(deep.spec.meter.frames,601)
  assert.equal(adjust.spec.meter.io[3].mOhm,50)
  for(const v of [deep,adjust]){
    for(const k of ['traces','vias']){
      assert.deepEqual(v.board[k].map(({locked,...q})=>q),o.board[k].map(({locked,...q})=>q))
      assert.ok(v.board[k].every(t=>t.locked))
    }
    assert.notEqual(meterProfile(v.spec).key,meterProfile(o.spec).key)
  }
  const lock={...base,lockRoutes:true,priority:'resolution'}
  assert.throws(()=>plan(lock,o))
})
test('篡改通道、限值、焊盘、线宽、地址或报警连接时拒绝放行',()=>{
  for(const change of [
    (b,s)=>s.meter.io[0].address++,
    (b,s)=>s.meter.io[2].stepUa=1,
    (b,s)=>s.meter.memoryBytes=8192,
    (b,s)=>s.meter.frames--,
    (b,s)=>s.meter.buses[0].pins.reverse(),
    (b,s)=>s.meter.ledPins.reverse(),
    b=>b.traces.find(t=>t.net==='LOAD1'&&t.width===2).width=.2,
    b=>b.components.find(c=>c.ref==='U11').pads[7].net='LOAD1',
    b=>b.components.find(c=>c.ref==='J11').pads[1].net='GND',
    b=>b.components.find(c=>c.ref==='R31').source.mpn='no-part',
    b=>b.components.find(c=>c.ref==='D13').pads[0].net='TRIP4'
  ]){
    const {board:b,spec:s}=structuredClone(fixture())
    change(b,s)
    assert.ok(checkDesign(b,s).some(q=>!q.ok),String(change))
  }
})


test('第二条测量总线从中间馈入，兼容不同路数与封装，锁线改动不丢失约束',()=>{
  const {intent}=cases.rack
  const board=plan({...intent,layerCount:4})
  const {spec:s,selection:{routing:q}}=board,t=s.meter
  assert.ok(s.placement.split&&q.variants.filter(v=>!v.failed).length>=2)
  assert.ok(q.variants.some(p=>!p.split&&p.changes>q.changes&&p.length>q.length))
  assert.equal(q.changes,0)
  assert.equal(q.kelvinVias,0)
  assert.equal(q.sharp,0)
  assert.equal(t.buses.length,3)
  assert.equal(new Set([...t.buses.flatMap(g=>g.pins),...t.ledPins]).size,14)
  assert.deepEqual(t.io.map(e=>e.bus),[0,0,0,0,1,1,1,1])
  const p=meterProfile(s)
  assert.deepEqual(p.io.map(e=>[e.bus,e.address]),t.io.map(e=>[e.bus,e.address]))
  assert.deepEqual(checkDesign(board.board,s).filter(v=>!v.ok),[])
  const change={...base,rails:intent.rails.slice(0,3)}
  const reduced=parameters(change,board)
  assert.ok(poses(reduced,board).every(v=>!v.split&&validPose(v,3)))
  assert.deepEqual(poses(parameters(base,board),board),[s.placement])
  const prior=structuredClone(board)
  prior.board.traces[0].locked=true
  assert.throws(()=>poses(reduced,prior),/锁线/)
  assert.ok(!validPose({...s.placement,split:2},8))
  assert.ok(!validPose(s.placement,4))
  assert.ok(!validPose({...s.placement,bank:87},8))
})


test('同电流不同电压按各路分别约束，分流热耗限制独立生效',async()=>{
  const old=fixture('five'),next=fixture('cool')
  const {intent,prompt}=cases.five
  const {labels}=await understand(prompt)
  assert.ok(labels.some(c=>c.includes('1.2%')))
  assert.ok((await understand(prompt+'每路分流热耗不超过20毫瓦。')).labels.some(c=>c.includes('20 mW')))
  const shuntOnly=await parse(prompt.replace('分流和铜线合计','分流电阻'))
  assert.deepEqual([shuntOnly.dropPct,shuntOnly.pathPct],[1.2,undefined])
  assert.deepEqual(estimateMeter(shuntOnly).meter.io.map(e=>e.mOhm),[20,40,50,50,100])
  assert.deepEqual(old.spec.meter.io.map(e=>e.mOhm),[10,30,50,50,100])
  assert.deepEqual(next.spec.meter.io.map(e=>e.mOhm),[10,30,50,50,50])
  assert.ok(next.spec.meter.io.every(e=>pathDrop(e)<=e.mV*.012&&e.heatMw<=20))
  const edit=await parse('分流器耗散功率上限0.020W',old.spec)
  assert.equal(edit.maxShuntMw,20)
  assert.ok((await parse(prompt.replace('1.2%','0.3%'))).unsupported[0].includes('含铜线压降比例'))
  assert.throws(()=>estimateMeter({...intent,pathPct:1.1234}))
  assert.throws(()=>estimateMeter({...intent,maxShuntMw:0}))
  for(const k of ['traces','vias'])assert.deepEqual(old.board[k],next.board[k].map(a=>({...a,locked:false})))
})


test('离线资料按明确版本配对，原文转义，随包链接不依赖本机工作台',async()=>{
  const v=structuredClone(fixture()),profile=meterProfile(v.spec)
  v.prompt='测量</p><script>alert(3)</script><p>'
  const row={v,profile,diagram:'<svg/>',local:{},portable:{}}
  for(const k of ['review','viewer','pdf','map','bom','design','image']){
    row.local[k]='../workspace/'+k
    row.portable[k]=v.id+'/'+k
  }
  assert.match(page([row],false),/\.\.\/workspace\/viewer/)
  const html=page([row],true)
  assert.ok(html.includes('href="'+v.id+'/review"')&&html.includes(profile.key))
  assert.doesNotMatch(html,/<script|workspace\/|undefined|127\.0\.0\.1/)
  await assert.rejects(pack([]))
  await assert.rejects(pack(['../workspace']))
  await assert.rejects(pack([v.id,v.id]))
})
