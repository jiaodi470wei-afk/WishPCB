import {test} from 'node:test'
import assert from 'node:assert/strict'
import {plan,checkDesign,Conflict} from '../src/planner.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {instrumentFacts} from '../src/instrument.mjs'
import {benchPoints} from '../src/instrument-kit.mjs'
import {assemblyGraphics,boardGraphics} from '../src/eda/artwork.mjs'
import {bringup} from '../src/bringup.mjs'
import {guide} from '../src/guide.mjs'
import {frameSize,rangeFor,fullScales} from '../src/input-channels.mjs'
import {measures} from '../src/metrics.mjs'
import {purchaseList} from '../src/sourcing.mjs'
import {signalReading} from '../web/board.js'

const intent=async(text,base)=>(await parseWish(text,{isRevision:!!base,prior:base?.spec,provider:'local'})).intent
const wish=async(text,base)=>plan(await intent(text,base),base)
const part=(v,ref)=>v.board.components.find(c=>c.ref===ref)
const nets=(v,ref)=>part(v,ref).pads.map(p=>p.net)
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' != '+b)
const live='4-20mA',zero='0-20mA'
const dual='第一路 4–20mA，第二路 0–10V 的采集板'
const complex='给温室做台 Wi-Fi 温湿度记录仪，前两路 4–20 mA，后两路 0–10 V，外接 OLED、光照和时钟，5 分钟记录一次，保存一周，35 ℃ 开、30 ℃ 关，风扇外供 5 V，含启动电流 80 mA，预算 120 元。'

test('按出现顺序展开量程、端口编号及中文分组，区分信号和风扇电流',async()=>{
  for(const [text,signals] of [
    ['四路4到20毫安电流采集',[live,live,live,live]],
    ['生成4-20mA和0-10V各一路的采集板',[live,10]],
    ['测4到20mA与0到10V，分别一路',[live,10]],
    ['0-10V和4-20mA输入各两路',[10,10,live,live]],
    ['各两路4-20mA和0-10V的采集板',[live,live,10,10]],
    ['四路采集，电压输入0-10V，电流输入4-20mA各两路',[10,10,live,live]],
    ['第1、2路4-20mA，第3和第4路0–10V',[live,live,10,10]],
    ['第一二路4-20mA，第三四路0-10V',[live,live,10,10]],
    ['两路4–20 mA信号和两路0–10 V直流输入',[live,live,10,10]],
    ['做一个采集板，电压0-10v两路，4~20毫安一路',[10,10,live]],
    ['一路4-20mA和两路0到10伏电压采集',[live,10,10]],
    ['给我三路采集，分别为0–3.3V、0–20毫安和4-20mA',[3.3,zero,live]],
    ['温室四通道采集，J14 0–5 V，IN3 0–20 mA，第二路0-10V，第一路4-20mA',[live,10,zero,5]]
  ])assert.deepEqual(await intent(text),{instrument:true,inputs:signals.length,signals},text)
  const s=await intent(complex)
  assert.deepEqual(s.signals,[live,live,10,10])
  assert.equal(s.fanMa,80)
  assert.equal(s.fanOnC,35)
  assert.equal(s.intervalS,300)
  assert.equal(s.historyHours,168)
  assert.deepEqual(await intent('帮我画个0—10伏表'),{instrument:true,inputs:1,rangeV:10})
  assert.equal((await intent('4-20mA输入，接有源低压共地限流源，输出记录到CSV')).logging,true)
})

test('拒绝输出源、回路供电、矛盾单位、超限和不可落实的安装要求',async()=>{
  for(const text of [
    '4-20mA电流变送器输出','4-20mA信号发生器','电流表加OLED测温','两路0-10v信号源',
    '四路0-10V配电流表','4-20mA传感器，采集并给探头供电','二线制4-20mA采集',
    '4-20mA采集，二线制','4-20mA变送器','4–20 mA采集，24V回路','采集4-20mA，两线制供电',
    '4-20mA采集要隔离','4-20mA和0-10V各两路，差分输入','0-10v转4-20mA转换板',
    '4-20mA采样，信号端子放到右侧','两路4-20mA和一路0-12V','四路±10V测量',
    '电流量程0-10V采集','电压输入4–20mA','电流采集16–20mA','0-22mA的电流表',
    '0-10V输入 两路5V输出','0-10.001V采集','0-0.499V直流采集','0-10V和4-20mA各三路',
    '第12路4-20mA','四路0-10V和4-20mA各一路','采集两路0-10V和两路4-20mA，风扇启动90mA'
  ])await assert.rejects(()=>wish(text),Conflict,text)
  for(const i of [
    {signals:['20mA',10]},{signals:[live,11]},{signals:[live,0]},{signals:[live,0.5555]},
    {signals:[live,5],rangeV:5},{signals:[live,5],rangesV:[5,5]},{signals:[10,5]},
    {signals:[live,10,5]},{rangeV:live},{rangesV:[live,5]}
  ])assert.throws(()=>plan({instrument:true,inputs:2,...i}),Conflict)
  const s=await intent(dual)
  assert.throws(()=>plan(validateReply({...s,signals:[10,live]},dual)),Conflict)
  assert.throws(()=>plan(validateReply(s,'采集4-20mA二线制、0-10V各一路')),Conflict)
})

test('Wi-Fi 片内、普通 RP2040 和指定外置 ADC 按输入窗口选用实料，电阻两端的网络不同',async()=>{
  for(const [msg,ohms,chip,ext] of [['无线'+dual,100,'c3',false],[dual,120,'rp2040',false],['WiFi 外置 ADC '+dual,120,'c3',true]]){
    const v=await wish(msg)
    const {spec:s,board:b}=v
    assert.equal(s.cpu,chip)
    assert.equal(!!s.externalAdc,ext)
    assert.deepEqual(nets(v,'J11'),['IN1','GND'])
    assert.deepEqual(nets(v,'R11'),['IN1','ADC1'])
    assert.deepEqual(nets(v,'R12'),['IN1','GND'])
    assert.deepEqual(nets(v,'R22'),['ADC2','GND'])
    assert.deepEqual(nets(v,'C11'),['ADC1','GND'])
    assert.equal(part(v,'R12').source.mpn,'MFR-12FRF52-'+ohms+'R')
    assert.equal(part(v,'R12').value,ohms+'R')
    assert.equal(part(v,'R11').value,'1K')
    const f=instrumentFacts(b,s),d=f.dividers[0]
    close(d.high,.022*ohms*1.01)
    close(d.powerMw,.022**2*ohms*1.01*1000)
    close(d.tauUs,100+ohms/10)
    assert.equal(measures(v).shunt1.value,ohms)
    assert.ok(d.powerMw<1000/12&&d.shuntMm<24&&d.mm<24)
    assert.equal(signalReading(v,1,0).input,4)
    close(signalReading(v,1,.5).voltage,.012*ohms)
    close(signalReading(v,1,1).dissipationMw,.4*ohms)
    close(signalReading(v,2,1).voltage,f.dividers[1].nominal)
    for(const p of [[0,.5],[3,1],[2,-.01],[1,NaN]])assert.equal(signalReading(v,...p),null)
    const points=benchPoints(s,f)
    assert.equal(points.length,6)
    for(const [index,p] of points.entries()){
      assert.equal(p.expected,[8000,12000,16000,2500,5000,7500][index])
      assert.ok(p.low<p.nominal&&p.nominal<p.high)
      for(const [ref,no] of [p.probe.split('.'),p.adc.split('.')])
        assert.equal(part(v,ref).pads.find(k=>k.number===no).net,'ADC'+p.n)
    }
    const text=bringup(b,s)['firmware/README.md']
    assert.match(text,/J11\.1 \| 12 mA \| C11\.1 → U[15]\.[19] .*in1_ua = 12000/)
    assert.match(text,/J12\.1 \| 5 V .*in2_mv = 5000/)
    assert.match(text,/空载电压不超过 3.3 V/)
    assert.doesNotMatch(text,/undefined|NaN/)
  }
})

test('综合板逐路核对双图、标题、丝印、料号、测点与采样电流回路',async()=>{
  const v=await wish(complex)
  const {board:b,spec:s}=v
  const eda=buildEda(b)
  const view=projectView(b,eda)
  const page=guide({...v,id:'v1-1234567890ab',prompt:complex},eda)
  assert.match(page,/模数转换器 ·/)
  assert.match(page,/C11\.1 → U5\.1/)
  assert.match(page,/空载 ≤ 3\.3 V/)
  assert.equal(page.match(/inputmode="decimal"/g).length,24)
  assert.doesNotMatch(page,/undefined|NaN|<script|<iframe/)
  assert.equal(view.terminals.nets,19)
  assert.equal(view.terminals.pins,126)
  assert.equal(b.traces.length,94)
  assert.equal(b.components.length,37)
  const labels=view.sheet.groups.flatMap(q=>q.labels).map(l=>l.text)
  assert.ok(labels.some(t=>t.includes('温湿度 · 电流 · 电压')))
  assert.deepEqual(labels.filter(t=>t.startsWith('直流电流采集')),['直流电流采集  01','直流电流采集  02'])
  const silk=boardGraphics(b,assemblyGraphics(b)).labels.map(l=>l.value)
  for(const expected of ['I1','I2','V3','V4','V + mA'])assert.ok(silk.includes(expected))
  for(const expected of ['4-20mA','10VMAX'])assert.equal(silk.filter(t=>t===expected).length,2)
  assert.deepEqual(nets(v,'U5').slice(0,4),['ADC1','ADC2','ADC3','ADC4'])
  assert.equal(part(v,'R12').source.lcsc,'C1743276')
  const ports=purchaseList(v).find(r=>r.refs.includes('J11'))
  assert.equal(ports.count,6)
  assert.equal(ports.value,'IIN1 / IIN2 / VIN3 / VIN4 / FAN DC / FAN OUT')
  assert.equal(s.memory,'24LC512')
  const facts=instrumentFacts(b,s)
  assert.equal(facts.count,2016)
  assert.equal(facts.capacity,2048)
  const files=bringup(b,s)
  assert.match(files['firmware/README.md'],/1.4400 \| 1.4256–1.4544/)
  assert.match(files['firmware/main.py'],/in1_ua,in2_ua,in3_mv,in4_mv/)
  assert.match(files['firmware/receive.py'],/WP9-8fa08fa027102710/)
  for(const [key,edit] of [
    ['adc1',q=>part(q,'R12').value='100R'],
    ['adc1',q=>part(q,'R12').pads[0].net='ADC1'],
    ['adc1',q=>part(q,'J11').currentMa=zero],
    ['adc2',q=>part(q,'R21').value='10K'],
    ['adc3',q=>part(q,'R32').pads[0].net='IN3'],
    ['adc4',q=>part(q,'C14').value='10nF']
  ]){
    const bad=structuredClone(v)
    edit(bad)
    assert.equal(checkDesign(bad.board,s).find(c=>c.id===key).ok,false,key)
  }
  const current=await wish('单路0–20mA电流表')
  const t=projectView(current.board,buildEda(current.board)).sheet.groups.flatMap(g=>g.labels).map(l=>l.text)
  assert.ok(t.includes('愿板   /   电流 采集系统'))
  assert.ok(!t.includes('愿板   /   电压 采集系统'))
})

test('增加电流口、保留所有旧走线、锁定第三路量程并阻止静默更改输入类型',async()=>{
  const a=await wish('两路0-10V电压记录仪，带 OLED 和外置ADC，每分钟一次存一天，板框 115×80mm。')
  const b=await wish('再加两路4-20mA的电流输入。',a)
  const frozen=structuredClone(b)
  assert.deepEqual(fullScales(b.spec),[10,10,live,live])
  for(const t of a.board.traces)assert.ok(b.board.traces.some(x=>JSON.stringify(x)===JSON.stringify(t)))
  const c=await wish('锁定第三路量程，第四路改成0到20毫安，第二路量程改为0–5V。',b)
  assert.deepEqual(b,frozen)
  assert.deepEqual(c.board.traces,b.board.traces)
  assert.deepEqual(c.spec.signals,[10,5,live,zero])
  assert.deepEqual(c.spec.lockedRanges,[3])
  assert.equal(rangeFor(c.spec,4),zero)
  assert.ok(c.changes.some(t=>t.includes('先导出历史')))
  const before=structuredClone(c)
  await assert.rejects(()=>wish('第三路改成0-20mA。',c),/第 3 路量程已锁定/)
  await assert.rejects(()=>wish('第一路改成4–20mA',c),/切换类型需要改网/)
  await assert.rejects(()=>wish('第四路改为0–3.3V',c),/切换类型需要改网/)
  await assert.rejects(()=>wish('把量程改为4-20mA',c),/各路量程不同/)
  assert.deepEqual(c,before)
})

test('5 V 升至 10 V 时更新分压器、存储器和固件字段，父版和走线不变',async()=>{
  const a=await wish('单路 0–5 V 电压记录仪，配 OLED，每分钟一次，保存一天，板框 85 × 60 mm。')
  const snapshot=structuredClone(a)
  const b=await wish('把第一路改到0–10V，保留原有走线',a)
  assert.deepEqual(a,snapshot)
  assert.deepEqual(b.board.traces,a.board.traces)
  assert.equal(a.spec.memory,'24LC256')
  assert.equal(b.spec.memory,'24LC512')
  assert.equal(frameSize(a.spec),16)
  assert.equal(frameSize(b.spec),32)
  assert.deepEqual(['R11','R12'].map(r=>part(b,r).value),['39K','15K'])
  assert.ok(b.changes.some(t=>t.includes('先导出历史')))
  const files=bringup(b.board,b.spec)
  assert.match(files['firmware/main.py'],/PROFILE = \(10000, 0, 0, 0\)/)
  assert.match(files['firmware/README.md'],/J11\.1 \| 5 V \| C11\.1 → U1\.9/)
  assert.ok(!files['firmware/receive.py'])
})
