import {test} from 'node:test'
import assert from 'node:assert/strict'
import {plan,checkDesign,Conflict} from '../src/planner.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {instrumentFacts} from '../src/instrument.mjs'
import {frameSize,fullScales} from '../src/input-channels.mjs'
import {assemblyGraphics,boardGraphics} from '../src/eda/artwork.mjs'
import {bringup} from '../src/bringup.mjs'
import {measures} from '../src/metrics.mjs'
import {channelRegion} from '../web/board.js'

const intent=async(text,parent)=>(await parseWish(text,{isRevision:!!parent,prior:parent?.spec,provider:'local'})).intent
const wish=async(text,parent)=>plan(await intent(text,parent),parent)
const four='做个四路直流采集板，量程分别为 0–5 V、0–3.3 V、0–1.8 V 和 0–2.5 V，带 OLED 和实时时钟，每分钟记录一次，保存一天，预算 85 元。'
const get=(v,ref)=>v.board.components.find(c=>c.ref===ref)
function cfg(v){
  const script=bringup(v.board,v.spec)['firmware/main.py']
  return JSON.parse(JSON.parse(script.match(/^CONFIG = json\.loads\((.+)\)$/m)[1]))
}

test('口语、序号、通道别名及共用末尾单位都逐一配对',async()=>{
  for(const [prompt,expected] of [
    ['三路0-5V电压采集',[5,5,5]],
    ['要0-5V和0-3.3V各一路电压采集',[5,3.3]],
    ['测两路电压，一路0-3.3V，另一路0-5V',[3.3,5]],
    ['测两路电压，第二路0-5V，第一路0-1.8V',[1.8,5]],
    ['三路电压分别为0到5、0到3.3和0到1.8V',[5,3.3,1.8]],
    ['四路电压分别为5、3.3、1.8、2.5V',[5,3.3,1.8,2.5]],
    ['测四路直流电压，CH1是0-1V，通道二0-2V，第三路0-3V，IN4为0-4V',[1,2,3,4]],
    ['四路电压采集，每一路都是0-5V',[5,5,5,5]]
  ])assert.deepEqual(fullScales((await wish(prompt)).spec),expected,prompt)
})

test('RP2040 逐路分压、引脚、滤波距离及两张图一致',async()=>{
  const v=await wish(four)
  const s=v.spec,board=v.board
  const {pins,nets}=projectView(board,buildEda(board)).terminals
  assert.equal(s.cpu,'rp2040')
  assert.equal(pins,70)
  assert.equal(nets,12)
  assert.equal(s.memory,'24LC512')
  assert.equal(s.rangeV,undefined)
  assert.deepEqual(s.rangesV,[5,3.3,1.8,2.5])
  const config=cfg(v)
  assert.deepEqual(config.range_mv,[5000,3300,1800,2500])
  const facts=instrumentFacts(board,s),m=measures(v)
  assert.equal(facts.count,1440)
  assert.equal(facts.capacity,2048)
  assert.equal(frameSize(s),32)
  assert.equal(m.recordBytes.value,32)
  for(const d of facts.dividers){
    const n=d.i,pad=get(v,'U1').pads.find(p=>p.net==='ADC'+n)
    assert.equal(config.pins['ADC'+n],[27,28,26,29][n-1])
    assert.equal(pad.name,'GPIO'+config.pins['ADC'+n])
    assert.deepEqual(get(v,'J1'+n).pads.map(p=>p.net),['IN'+n,'GND'])
    assert.deepEqual(get(v,'R'+n+'1').pads.map(p=>p.net),['IN'+n,'ADC'+n])
    assert.deepEqual(get(v,'R'+n+'2').pads.map(p=>p.net),['ADC'+n,'GND'])
    assert.deepEqual(get(v,'C1'+n).pads.map(p=>p.net),['ADC'+n,'GND'])
    assert.deepEqual(config.dividers[n-1],[d.top,d.bottom])
    assert.equal(m['inputRange'+n].value,s.rangesV[n-1])
    assert.ok(d.mm<24&&d.high<=3&&d.tauUs<=1200)
  }
  const silk=boardGraphics(board,assemblyGraphics(board))
  assert.deepEqual(silk.labels.filter(l=>l.value.endsWith('MAX')).map(l=>l.value),['5VMAX','3V3MAX','1V8MAX','2V5MAX'])
  const broken=structuredClone(v)
  get(broken,'R42').value='3K3'
  assert.equal(checkDesign(broken.board,s).find(c=>c.id==='adc4').ok,false)
  const flipped=structuredClone(v)
  get(flipped,'U1').pads[7].net='ADC1'
  assert.equal(checkDesign(flipped.board,s).find(c=>c.id==='cpu').ok,false)
})

test('混合量程改单路与通道锁定不影响其他电阻和走线',async()=>{
  const a=await wish(four)
  const b=await wish('锁定第三路的量程，只把第四路量程改为 0 到 5 V，其余不动。',a)
  assert.deepEqual(a.spec.rangesV,[5,3.3,1.8,2.5])
  assert.deepEqual(b.spec.rangesV,[5,3.3,1.8,5])
  assert.deepEqual(b.spec.lockedRanges,[3])
  for(const ref of ['R31','R32'])assert.ok(!get(a,ref).locked&&get(b,ref).locked)
  const replaced=a.board.components.filter(c=>get(b,c.ref).value!==c.value).map(c=>c.ref)
  assert.deepEqual(replaced,['R41','R42'])
  assert.deepEqual(a.board.holes,b.board.holes)
  assert.deepEqual(a.board.traces,b.board.traces)
  assert.deepEqual(cfg(b).range_mv,[5000,3300,1800,5000])
  await assert.rejects(wish('第三路量程改成0到2.5V',b),/第 3 路量程已锁定/)
  await assert.rejects(wish('统一改为0到5V',b),/锁定/)
  await assert.rejects(wish('量程改为0到5V',b),/哪一路/)
  assert.deepEqual((await wish('将所有通道统一改成0到3.3V',a)).spec.rangeV,3.3)
  const changed=await wish('改第一路为0到2.5V，第二路改为0到5V',b)
  assert.deepEqual(changed.spec.rangesV,[2.5,5,1.8,5])
})

test('三路追加第四路，复用旧工程的 41 条线。已有 DQ 引脚不被挪动',async()=>{
  const a=await wish('做一台三路 0 到 5 V 直流记录仪，板框 95 × 65 mm，配 OLED，每 5 分钟记录一次，保留两天。')
  const b=await wish('再加一路 0 到 3.3 V 直流输入，原器件和走线不动。',a)
  assert.deepEqual(fullScales(b.spec),[5,5,5,3.3])
  assert.equal(a.board.traces.length,41)
  assert.deepEqual(b.board.traces.slice(0,41),a.board.traces)
  assert.deepEqual(b.board.components.filter(c=>!get(a,c.ref)).map(c=>c.ref),['J14','R41','R42','C14'])
  for(const c of a.board.components)assert.deepEqual([get(b,c.ref).x,get(b,c.ref).y],[c.x,c.y])
  const prior=await wish('三路0-5V直流采集，带DS18B20')
  assert.equal(cfg(prior).pins.DQ,29)
  await assert.rejects(wish('再加一路0-5V直流采集',prior),/D3/)
  const next=await wish('四路0-5V直流采集，带DS18B20')
  assert.equal(cfg(next).pins.DQ,0)
  assert.equal(cfg(next).pins.ADC4,29)
})

test('逐路解析拒绝超量程、缺失编号、无线冲突、错误主控和宿主改写',async()=>{
  for(const t of ['五路0–5V直流采集','无线四路0-5V直流采集，只用片内ADC','四路直流采集，量程分别为5V、3.3V',
    '两路电压，第一路0-3V，第三路0-2V','四路电压采集，三路0-5V',
    '两路电压，第一路0-3V，第一路0-4V','测电压，量程分别为0–5V、0–12V',
    '三路电压采集，使用XIAO RP2040 Plus，量程0-5V','四路直流0-5V，使用ESP32-C3，不要外置ADC',
    '三路直流0-5V，每分钟记录一次，保留两天',
    '四路直流0-5V，选择24LC256，每分钟记录一次，保存一天'])
    await assert.rejects(wish(t),Conflict,t)
  const original=await intent(four)
  for(const overrides of [{rangesV:[1.8,3.3,5,2.5]},{rangeV:5},{inputs:2},{lockInputs:[1]}])
    assert.throws(()=>plan(validateReply({...original,...overrides},four)),Conflict)
  for(const overrides of [{rangesV:[5,2]},{rangesV:[3,3,2,null]},{inputs:0},{rangeV:5},{channel:2}])
    assert.throws(()=>plan({...original,...overrides}),Conflict)
})

test('分组量程按数量展开，临时保留与长期锁定分开检查',async()=>{
  for(const prompt of ['电压采集，前两路0-5V，后两路0-3.3V','四路直流采集，两路0-5V和两路0-3.3V',
    '采集四路电压，前两路0到5V，第三路0到3.3V，第四路0到3.3V'])
    assert.deepEqual(fullScales((await wish(prompt)).spec),[5,5,3.3,3.3],prompt)
  assert.deepEqual(fullScales((await wish('双路采集，CH2和CH1分别为0-3.3V和0-5V')).spec),[5,3.3])
  const a=await wish(four)
  const b=await wish('第三路不变，其他通道统一改到0-5V',a)
  assert.deepEqual(fullScales(b.spec),[5,5,1.8,5])
  assert.deepEqual(fullScales((await wish('只改后两路为0-3V',b)).spec),[5,5,3,3])
  for(const msg of ['第二路改0到1.8V，第二路不动','第三路保持不变，所有通道改为0–5V',
    '保留第六路，第一路改为0-2V','第一路改为0-2V，同时保留第一路'])
    await assert.rejects(wish(msg,a),Conflict,msg)
  for(const msg of ['三路采集，前两路0-5V，后两路0-3V','电压采集，前三路0到5V，后两路0到3.3V','两路采集，CH1和CH2分别为0–5V'])
    await assert.rejects(wish(msg),Conflict,msg)
})

test('双路记录仪连续扩到三路与四路，保留原板孔位、朝向、铜线和历史保护',async()=>{
  const a=await wish('双路0–5V直流采集，带OLED和时钟，板框95×75mm，每分钟记录一次，保存一天。')
  const b=await wish('再加一路0–3.3V直流输入。',a)
  const c=await wish('再加一路0–1.8V直流输入。',b)
  assert.deepEqual([a,b,c].map(v=>v.spec.memory),['24LC256','24LC512','24LC512'])
  assert.deepEqual([a,b,c].map(v=>frameSize(v.spec)),[16,32,32])
  assert.ok(b.changes.some(t=>t.includes('先导出历史')))
  assert.ok(!c.changes.some(t=>t.includes('先导出历史')))
  assert.deepEqual(fullScales(c.spec),[5,5,3.3,1.8])
  for(const before of [a,b]){
    assert.deepEqual(c.board.holes,before.board.holes)
    assert.deepEqual(c.board.traces.slice(0,before.board.traces.length),before.board.traces)
    for(const p of before.board.components){
      const q=get(c,p.ref)
      assert.deepEqual([q.x,q.y,q.footprint,q.body],[p.x,p.y,p.footprint,p.body])
      for(const pad of p.pads)if(pad.net)assert.deepEqual(q.pads.find(u=>u.number===pad.number),pad)
    }
  }
  const d=await wish('双路0–5V直流采集，板框85×65mm。')
  for(const v of [b,c,await wish('再加两路0–3.3V直流输入。',d)]){
    assert.ok(instrumentFacts(v.board,v.spec).dividers.every(row=>row.mm<=24))
    assert.ok(v.checks.every(k=>k.ok))
    projectView(v.board,buildEda(v.board))
  }
})

test('网络追踪从原生图框定位通道、主控和实际布线，增减功能后仍对齐',async()=>{
  for(const s of [four,'双路电压分别为0-2V和0-4V','带温湿度、风扇、照度和时钟的三路0到5V记录仪']){
    const v=await wish(s)
    v.view=projectView(v.board,buildEda(v.board))
    const inside=([x,y,w,h],a,b)=>a>=x&&a<=x+w&&b>=y&&b<=y+h
    const hit=(box,ref)=>{
      const [a,b,c,d]=v.view.sheet.groups.find(q=>q.ref===ref).bounds
      return inside(box,a,b)&&inside(box,c,d)
    }
    for(let i=1;i<=v.spec.inputs;i++){
      const name='ADC'+i,block=channelRegion(v,name,true),cpu=channelRegion(v,name,true,true)
      assert.ok(hit(cpu,'U1')&&!hit(block,'U1'))
      for(const ref of ['R'+i+'1','R'+i+'2','J1'+i,'C1'+i])assert.ok(hit(block,ref))
      assert.deepEqual(block,channelRegion(v,'IN'+i,true))
      const pcb=channelRegion(v,name,false)
      for(const t of v.board.traces)if(t.net===name)for(const [x,y] of t.points)assert.ok(inside(pcb,x,y))
    }
    assert.equal(channelRegion(v,'GND',true),null)
    assert.equal(channelRegion(v,'IN5',false),null)
  }
})
