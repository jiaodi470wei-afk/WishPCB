import test from 'node:test'
import assert from 'node:assert/strict'
import { plan, Conflict, checkDesign } from '../src/planner.mjs'
import { examples } from '../src/store.mjs'
import { parseWish, validateReply, configuredModels } from '../src/intent.mjs'
import { bringup } from '../src/bringup.mjs'
import { createBoard } from '../src/board.mjs'

const parts=d=>d.board.components.map(c=>c.value)
const request=async (s,base)=>plan((await parseWish(s,{isRevision:!!base})).intent,base)

test('同一解析链生成三种拓扑，器件与网络由功能决定',async()=>{
  const station=await request(examples[3])
  assert.deepEqual(parts(station),['ESP32-C3 SuperMini','BME280','SSD1306'])
  assert.equal(station.bom.unit,34.55)
  assert.ok(station.selection.alternatives.some(a=>a.models.includes('BMP280')))
  const passive=await request(examples[4])
  assert.deepEqual(parts(passive),['I2C IN','BH1750','MPU6050'])
  assert.equal(passive.board.components[0].ref,'J0')
  assert.equal(passive.bom.unit,13.70)
  const gpio=await request(examples[5])
  assert.deepEqual(parts(gpio),['Seeed XIAO RP2040','470R','RED','KEY'])
  assert.deepEqual(gpio.board.components[0].pads.filter(p=>p.net).map(p=>[p.name,p.net]),
    [['GND','GND'],['GPIO26','LED_OUT'],['GPIO27','KEY']])
  assert.equal(gpio.bom.unit,33.61)
  const later=await request('增设光照传感器',gpio)
  assert.equal(later.board.components[0].pads.find(p=>p.net==='SDA').name,'GPIO6')
  assert.deepEqual((await request('移除光照',later)).board,gpio.board)
})

test('自动选型满足预算和指定型号，显式指定的器件不因超支被替换',async()=>{
  assert.equal(parts(await request('温湿度监测，单价 18 元'))[1],'AHT20')
  assert.equal(parts(await request('带 SHT30 温湿度监测，单价 25 元'))[1],'SHT30')
  await assert.rejects(request('带 SHT30 温湿度监测，单价 18 元'),/预算/)
  const paired=await request('温湿度和气压板，单价 23 元')
  assert.deepEqual(parts(paired),['ESP32-C3 SuperMini','AHT20','BMP280'])
  assert.equal(paired.bom.unit,22.8)
  assert.throws(()=>plan({controller:'xiao',wifi:true,light:true}),Conflict)
  assert.throws(()=>plan({controller:'passive',button:true}),Conflict)
  assert.throws(()=>plan({temperature:true,widthMm:20,heightMm:16}),Conflict)
  assert.ok(plan({light:true},plan({temperature:true,widthMm:42})).spec.light)
})

test('锁定的地址不能漂移，新增外设可调地址并显式提醒装配',()=>{
  const first=plan({motion:true,clock:true})
  assert.deepEqual(first.board.components.slice(1).map(c=>c.address).sort(),['0x68','0x69'])
  const fixed=plan({motion:true})
  assert.throws(()=>plan({clock:true},fixed),/地址/)
  const flex=plan({motion:true},plan({light:true}))
  const plus=plan({clock:true},flex)
  assert.ok(plus.changes.some(s=>s.includes('AD0')))
  const changed=structuredClone(plus.board)
  changed.components[1].pads[0].x+=1
  assert.ok(checkDesign(changed,plus.spec,flex.board).some(c=>!c.ok&&c.id==='pins'))
})

test('移除组合传感器的部分功能时重新覆盖剩余需求，保留其他器件与走线',()=>{
  const base=plan({light:true})
  const expanded=plan({temperature:true,pressure:true},base)
  assert.ok(parts(expanded).includes('BME280'))
  const reduced=plan({temperature:false},expanded)
  assert.deepEqual(parts(reduced),['ESP32-C3 SuperMini','BH1750','BMP280'])
  assert.deepEqual(reduced.board.traces.slice(0,4),base.board.traces)
  assert.throws(()=>plan({pressure:false},plan({temperature:true,pressure:true})),/锁定/)
})

test('上一版固定板工程继续派生，不改写旧快照',()=>{
  const legacy={board:createBoard({light:true}),spec:{widthMm:50,heightMm:35,temperature:true,light:true,quantity:100,budgetCny:30},bom:{unit:25.7}}
  const original=structuredClone(legacy)
  const next=plan({light:false},legacy)
  assert.deepEqual(legacy,original)
  assert.deepEqual(next.board.traces,createBoard().traces)
  assert.deepEqual(next.board.components[0].pads,legacy.board.components[0].pads)
})

test('宿主可从用途推断功能，仍受电压、型号、数量和明确需求制约',()=>{
  const text='我要在山路上估测海拔，还要测温湿度，预算 36 元'
  const intent={temperature:true,pressure:true,budgetCny:36}
  assert.deepEqual(validateReply(intent,text),intent)
  assert.ok(validateReply({...intent,led:true},text).unsupported.length)
  assert.ok(validateReply({...intent,models:['SHT30']},text).unsupported.length)
  assert.ok(validateReply({...intent},text+'，电源用 12 V').unsupported.length)
  assert.throws(()=>validateReply({controller:'../../',...intent},text),/字段/)
  assert.deepEqual(configuredModels({OPENAI_API_KEY:'sensitive',OPENAI_MODEL:'sensitive',QWEN_MODEL:'alias'}),{openai:'',qwen:'',deepseek:''})
})

test('从明暗用途合成板上分压和滤波，按电流上限自动选取 E24 阻值',async()=>{
  const sentence='做一块天黑亮红灯、天亮熄灭的 USB-C 提示板，LED 电流上限 2 mA，单板预算 15 元。'
  const d=await request(sentence)
  assert.deepEqual(parts(d),['ESP32-C3 SuperMini','910R','RED','GL5528','4K7','10K','100nF'])
  assert.equal(d.bom.unit,13.2)
  assert.ok(d.checks.some(c=>c.id==='optics'&&c.ok))
  assert.ok(d.checks.some(c=>c.id==='adc'&&c.ok))
  assert.ok(d.checks.find(c=>c.id==='led').detail.includes('1.93'))
  assert.match(bringup(d.board)['firmware/main.py'],/"LIGHT_ADC":0/)
  assert.match(bringup(plan({ambient:true,controller:'xiao'}).board)['firmware/main.py'],/"LIGHT_ADC":28/)
  assert.deepEqual(bringup(plan({controller:'passive',light:true}).board),{})
  await assert.rejects(request('LED 电流上限降至 1 mA',d),/锁定/)
  assert.throws(()=>plan({led:true,ledMaxMa:10}),/上限/)
  assert.ok(validateReply({led:true,ambient:true,budgetCny:15},sentence).unsupported.length)
})

test('后加的限流支路可只换阻值，走线不变，整体撤回时恢复原 ADC 板',async()=>{
  const a=await request('USB-C 光敏电阻明暗感应板')
  const b=await request('增加红色指示灯，LED 电流上限 2mA',a)
  const c=await request('把 LED 电流降到 1 毫安',b)
  assert.deepEqual(c.board.traces,b.board.traces)
  assert.equal(c.board.components.find(p=>p.ref==='R1').value,'1800R')
  assert.deepEqual(c.board.components.filter(p=>p.ref!=='R1'),b.board.components.filter(p=>p.ref!=='R1'))
  assert.deepEqual((await request('移除指示灯',c)).board,a.board)
})

test('从父版升级位号与已有铜线锁定，不污染兄弟分支，后续仍能接新模块',async()=>{
  const first=await request('做个明暗感应板，尺寸 60 × 40 mm')
  const second=await request('加红色指示灯，LED 电流上限 2mA',first)
  const before=structuredClone(second)
  const third=await request('锁定 R1 和 D1，锁定现有走线',second)
  assert.deepEqual(second,before)
  assert.deepEqual(third.board.components,second.board.components.map(c=>({...c,locked:true})))
  assert.deepEqual(third.board.traces,second.board.traces.map(t=>({...t,locked:true})))
  assert.equal(third.delta,0)
  assert.ok(checkDesign(third.board,third.spec,second.board).every(c=>c.ok))
  await assert.rejects(request('LED 电流上限改为 1 mA',third),/锁定/)
  await assert.rejects(request('移除红色指示灯',third),/锁定/)
  assert.equal(parts(await request('LED 电流上限改为 1 mA',second))[1],'1800R')
  const next=await request('新增一个 OLED 显示屏',third)
  assert.deepEqual(next.board.traces.slice(0,third.board.traces.length),third.board.traces)
  assert.ok(next.board.traces.slice(third.board.traces.length).every(t=>!t.locked))
  assert.ok(next.board.components.find(c=>c.value==='SSD1306'))
})

test('仅锁铜线和仅锁器件分别生效，不能删除锁定走线的端点、冒充位号或解除保护',async()=>{
  const one=plan({temperature:true})
  const two=plan({display:true},one)
  const tracesOnly=await request('锁定所有现有走线',two)
  assert.equal(tracesOnly.board.components[2].locked,false)
  await assert.rejects(request('移除 OLED',tracesOnly),/锁定/)
  const partsOnly=await request('锁定 J2',two)
  assert.equal(partsOnly.board.components[2].locked,true)
  assert.deepEqual(partsOnly.board.traces,two.board.traces)
  await assert.rejects(request('删除显示屏',partsOnly),/锁定/)
  assert.deepEqual((await request('移除 OLED',two)).board,one.board)
  for(const cmd of ['锁定 J99','解锁 J1，增加光照','锁定 J2 的走线','不要锁定 J2','锁定 J1'])
    await assert.rejects(request(cmd,two),Conflict,cmd)
  assert.deepEqual((await parseWish('锁定 J2 和所有走线',{isRevision:true})).intent,{lockRefs:['J2'],lockRoutes:true})
  assert.ok(validateReply({lockRefs:['J1']},'锁定 J2',true).unsupported.length)
  assert.ok(validateReply({lockRefs:['J2']},'锁定 J2，锁定全部走线',true).unsupported.length)
  for(const intent of [{lockRoutes:false},{lockRefs:[]},{lockRefs:['../J2']},{lockRefs:'J2'}])assert.throws(()=>plan(intent,two),Conflict)
})
