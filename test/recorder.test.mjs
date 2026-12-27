import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {request,adjust,dual,otherRails} from '../scripts/recorder-cases.mjs'
import {busSummary} from '../src/auto/bus.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {validateRules} from '../src/auto/multi-alarm.mjs'
import {compareLayout,comparisonPage} from '../src/auto/layout-compare.mjs'
import {routeQuality} from '../src/auto/quality.mjs'
import {usbReport} from '../src/auto/usb.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {planeSources,matchPours} from '../src/eda/planes.mjs'
import {editorStackMatches,innerStack,planes,totalMm} from '../src/stack.mjs'
import {archive} from '../src/zip.mjs'
import {comparePlots} from '../src/eda/manufacture.mjs'
import {cardData} from '../web/examples.js'
import {corePanel,triggered} from '../web/core.js'
import {stackPanel,planeKey} from '../web/ground.js'

async function parse(prompt,base){
  const {intent}=await parseWish(prompt,{isRevision:!!base,prior:base?.spec,provider:'local'})
  assert.deepEqual(validateReply(intent,prompt,!!base,base?.spec),intent)
  return intent
}
async function route(prompt,base){
  const intent=await parse(prompt,base)
  const v=plan(intent,base)
  assert.deepEqual([...v.checks,...checkFab(v.board)].filter(c=>!c.ok),[])
  return {...v,prompt,parsed:{intent}}
}
let cached
const recorder=()=>cached??=route(request)
const at=(b,ref)=>b.components.find(c=>c.ref===ref)
const nets=(b,ref)=>at(b,ref)?.pads.map(p=>p.net)

test('自动选型比较候选和两套实际布线，数据随图和板一起交付',async()=>{
  const v=await recorder(),{spec:s,board:b,selection:t,parsed:{intent}}=v
  assert.ok(intent.auto&&!intent.mcu&&!intent.humidityPart&&intent.layerCount==='auto')
  assert.equal(t.candidates.length,6)
  assert.deepEqual(t.candidates.filter(c=>c.state==='selected').map(c=>c.model),['STM32F030C8T6'])
  assert.ok(t.candidates.filter(c=>c.state==='rejected').length>=3)
  assert.equal(t.humidity.find(c=>c.model==='DHT20').eligible,false)
  assert.equal(t.humidity.find(c=>c.selected).model,'SHT40')
  assert.equal(busSummary(b,s),'U5 0x10、U6 0x44、U4 0x50')
  assert.deepEqual([s.layerCount,s.sampleSeconds,s.adc,s.cornerRadiusMm],[4,1,4,3])
  assert.deepEqual([s.accessories.records,s.accessories.slots,s.accessories.intervalS],[4032,4096,300])
  assert.equal(s.accessories.memory,'AT24C512C-SSHM-T')
  assert.ok(v.bom.unit<=s.budgetCny&&b.components.every(c=>/^C[0-9]+$/.test(c.source.lcsc)))
  const {trials}=t.stack
  assert.deepEqual(trials.map(r=>r.count),[2,4])
  const [a,z]=trials.map(t=>t.q)
  assert.ok(z.length<a.length&&z.bends<a.bends&&z.sharp===0)
  assert.deepEqual(z,routeQuality(b))
  for(const q of [a,z])assert.equal(q.vias,q.returns+q.supply+q.power+q.changes)
  assert.deepEqual([a.changes,z.changes],[1,1])
  const view=projectView(b,buildEda(b))
  assert.deepEqual(view.terminals,{pins:192,nets:29,nc:29})
  assert.ok(t.routing.complete>1&&t.routing.placements>1)
  assert.equal(planeKey(v,'power'),'3V3')
  const info=stackPanel(v,'power')
  assert.match(info,/L2 · GND/)
  assert.match(info,/L3 · 3V3/)
  assert.match(info,/信号 1/)
  assert.ok(info.includes(String(a.length))&&info.includes(String(z.length)))
  const card=cardData(v)
  assert.equal(card.layers,4)
  assert.ok(card.usb&&card.features.some(f=>f.includes('USB-B')))
  assert.match(corePanel(v),/报警逻辑试验/)
})

test('USB 物理方向、桥接引脚、电源开关、滤波器和干线均受约束',async()=>{
  const {board:b,spec:s}=await recorder()
  assert.deepEqual(nets(b,'J1'),['VBUS','USB_N','USB_P','GND','GND','GND'])
  assert.deepEqual(nets(b,'U9'),['USB_P','USB_N','GND',null,'3V3','RX1','TX1','3V3'])
  assert.deepEqual(nets(b,'D4'),['USB_N','GND','USB_P','USB_P','VBUS','USB_N'])
  assert.deepEqual(nets(b,'U10'),['VBUS','GND','VBUS','RISE',null,'5V'])
  assert.equal(at(b,'C26').value,'1nF')
  assert.equal(at(b,'J4'),undefined)
  assert.deepEqual(nets(b,'J2'),['3V3','SWDIO','SWCLK','GND','NRST'])
  const {n,p,skew,good}=usbReport(b)
  assert.ok(good&&n>0&&n<16&&p===n&&skew===0)
  assert.deepEqual(nets(b,'J7'),['GND','IN0','IN1','IN2','IN3'])
  for(let i=0;i<4;i++){
    assert.deepEqual(nets(b,'R'+(20+i)),['IN'+i,'AIN'+i])
    assert.deepEqual(nets(b,'C'+(30+i)),['AIN'+i,'GND'])
    assert.equal(at(b,'U1').pads[9+i].net,'AIN'+i)
  }
  for(const damage of [
    o=>at(o,'U9').pads[1].net='USB_P',
    o=>at(o,'U10').pads[4].net='5V',
    o=>o.vias.push({...o.vias[0],net:'USB_N'}),
    o=>o.traces.find(t=>t.net==='USB_P').points[1][0]+=.125
  ]){
    const copy=structuredClone(b)
    damage(copy)
    assert.equal(usbReport(copy).good,false)
  }
  for(const damage of [
    o=>at(o,'R20').pads[1].net='AIN1',
    o=>o.stackup.layers[4].net='GND',
    o=>o.stackup.layers[2].mm*=2,
    o=>o.vias.splice(o.vias.findIndex(v=>v.net==='3V3'),1)
  ]){
    const copy=structuredClone(b)
    damage(copy)
    assert.ok(checkDesign(copy,s).some(c=>!c.ok))
  }
})

test('独立后沿和严格上限，单改照度保留湿度、过孔和铜线',async()=>{
  const v=await recorder(),r=await route(adjust,v)
  const a=v.spec.alarm,b=a.others[0]
  assert.deepEqual([a.trip,a.release,b.trip,b.release],[65,60,150,120])
  for(const rule of [a,b]){
    assert.equal(triggered(rule,rule.trip),false)
    assert.equal(triggered(rule,rule.trip+.1),true)
    assert.equal(triggered(rule,rule.release+.1,true),true)
    assert.equal(triggered(rule,rule.release,true),false)
  }
  assert.deepEqual(r.spec.alarm,{...a,others:[{...b,trip:180,release:130}]})
  for(const k of ['stackup','components'])assert.deepEqual(r.board[k],v.board[k])
  for(const k of ['traces','vias'])assert.deepEqual(r.board[k],v.board[k].map(t=>({...t,locked:true})))
  const before=coreFiles(v.board,v.spec),after=coreFiles(r.board,r.spec)
  assert.match(before['firmware/board.h'],/ENV_RULES .*650L,600L.*1500L,1200L/)
  assert.match(after['firmware/board.h'],/ENV_RULES .*650L,600L.*1800L,1300L/)
  assert.ok(after['firmware/read_usb.py']&&after['firmware/conditions.h'])
  assert.equal(before['pinout.csv'],after['pinout.csv'])
})

test('阻止意图替换、重复及越界条件，不把不支持的硬件需求降级',async()=>{
  const r=await parse(request)
  for(const edit of [{mcu:'STM32F103CBT6'},{layerCount:2},{adc:2},{rules:r.rules.slice().reverse().map(a=>({...a,trip:47}))}])
    assert.throws(()=>validateReply({...r,...edit},request,false))
  const [h,l]=r.rules
  for(const bad of [null,[],[h],[h,h],[h,l,l,h],[h,{...l,trip:.001}],[h,{...l,strict:1}],[h,{...l,model:'x'}]])
    assert.throws(()=>validateRules(bad))
  for(const prompt of ['温湿度采集板，六层板。','温湿度采集板，四层，必须用 USB-C。','湿度超过 75% 并且照度高于 150 lx 才声光报警。'])
    await assert.rejects(async()=>plan(await parse(prompt)))
})

test('明确指定双层时保留双层布线，区分 3V3 布线孔和信号孔',async()=>{
  const {board:b,spec:s,selection:t}=await route(dual)
  assert.equal(s.layerCount,2)
  assert.equal(b.stackup,undefined)
  assert.ok(!t.stack.trials&&usbReport(b).good)
  const q=routeQuality(b)
  assert.equal(q.power,b.vias.filter(v=>v.net==='3V3').length)
  assert.equal(q.changes,b.vias.filter(v=>!['VBUS','5V','3V3','GND'].includes(v.net)).length)
  assert.ok(q.power>0)
  assert.deepEqual(planeSources(b).map(l=>l.layer),[2])
})

test('不同主控、逻辑电压和通道数使用相应内层，简单需求可以自动保留双层',async()=>{
  for(const [i,p]of otherRails.entries()){
    const {spec:s,board:b}=await route(p)
    assert.equal(s.mcu,['ATmega168PA-AU','CH32V003F4P6'][i])
    assert.deepEqual(planes(b).map(l=>l.net),['GND',i?'3V3':'5V'])
    assert.ok(!s.usbLink&&!at(b,'U9'))
    assert.equal(s.adc,i?0:6)
  }
  const d=await route('做一块温湿度采集板，串口输出，自动选层，物料预算 60 元。')
  assert.deepEqual(d.selection.stack.trials.map(t=>t.count),[2,4])
  assert.equal(d.spec.layerCount,2)
  const reference=compareLayout(d,buildEda(d.board))
  const stack=reference.refs.find(r=>r.key==='stack')
  assert.ok(stack.board.stackup&&stack.metrics.layers===4)
  const html=comparisonPage(d,reference)
  assert.match(html,/双层与四层/)
  assert.doesNotMatch(html,/undefined|NaN/)
  assert.doesNotMatch(html,/本版嘉立创 EDA/)
})

test('专业版层序、厚度单位、网络及实际铺铜缺一不可',()=>{
  const stackup=innerStack(),b={stackup}
  assert.equal(totalMm(stackup),1.5862)
  assert.throws(()=>innerStack('VBUS'))
  const raw={unit:'mil',layers:stackup.layers.map(({id,zIndex,mm,name})=>({
    layerId:id,zIndex,thickness:mm/.0254,kind:id>=361?'dielectric':'copper',layerType:'SIGNAL',layerName:name
  }))}
  assert.ok(editorStackMatches(b,raw))
  assert.ok(editorStackMatches(b,{unit:'mm',layers:raw.layers.map(l=>({...l,thickness:l.thickness*.0254}))}))
  for(const edit of [x=>x.unit='mm',x=>x.layers.reverse(),x=>x.layers[1].thickness+=1,x=>x.layers[4].layerName='L2 GND',x=>x.layers.splice(2,1)]){
    const copy=structuredClone(raw)
    edit(copy)
    assert.equal(editorStackMatches(b,copy),false)
  }
  const src=planeSources(b),state={pours:src.map(x=>[x.pid,x.net,x.layer,false]),fills:src.map(x=>[x.pid,x.layer,2])}
  assert.ok(matchPours(b,state))
  for(const edit of [x=>x.pours[0][1]='3V3',x=>x.pours[1][2]=15,x=>x.fills.pop(),x=>x.fills[1][2]=0,x=>x.pours[0][3]=true]){
    const copy=structuredClone(state)
    edit(copy)
    assert.equal(matchPours(b,copy),false)
  }
})

test('G1 和 G2 改光圈编号等价，改孔径、坐标或缺层必须可见',()=>{
  const mk=(tool,width='0.3',x=23)=>Buffer.from('%ADD'+tool+'C,'+width+'*%\nD'+tool+'*\nX'+x+'Y123D03*\nM02*\n')
  const zip=data=>archive({'Gerber_InnerLayer1.G1':mk(11),...(data?{'Gerber_InnerLayer2.G2':data}:{})})
  const ref=zip(mk(10))
  assert.ok(comparePlots(ref,zip(mk(13))).match)
  for(const bad of [mk(10,'0.4'),mk(10,'0.3',24),null])
    assert.deepEqual(comparePlots(ref,zip(bad)).changed,['Gerber_InnerLayer2.G2'])
})
