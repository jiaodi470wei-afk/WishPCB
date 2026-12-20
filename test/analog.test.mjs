import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtemp,rm,readdir} from 'node:fs/promises'
import {parseWish,validateReply} from '../src/intent.mjs'
import {checkDesign,plan,Conflict} from '../src/planner.mjs'
import {thresholdMetrics,chooseThreshold,kLabel,thermal} from '../src/threshold.mjs'
import {checkDc} from '../src/dc-check.mjs'
import {comparison} from '../src/metrics.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {assemblyGraphics,boardGraphics} from '../src/eda/artwork.mjs'
import {generate,readFiles,examples} from '../src/store.mjs'
import {guide} from '../src/guide.mjs'
import {projectTitle,thresholdState} from '../web/board.js'

const by=(board,ref)=>board.components.find(c=>c.ref===ref)
const nets=(board,ref)=>by(board,ref).pads.map(p=>p.net)
async function wish(text,base){
  const {intent}=await parseWish(text,{isRevision:!!base,prior:base?.spec})
  const safe=validateReply(intent,text,!!base,base?.spec)
  assert.deepEqual(safe,intent)
  return plan(safe,base)
}

test('四个方向按实际电阻特性改变分压接法，图纸逐针一致，包含独立电源与 NC',async()=>{
  for(const [i,trigger,parallel] of [[11,'dark',true],[12,'hot',false],[13,'bright',false],[14,'cold',true]]){
    const v=await wish(examples[i]),{spec,board:b}=v
    assert.equal(spec.controller,'lm393')
    assert.equal(spec.trigger,trigger)
    assert.equal(projectTitle(v),v.title)
    assert.deepEqual(nets(b,'U1'),['OUT','CMP_IN','REF','GND','BIAS','REF',null,'5V'])
    assert.deepEqual(nets(b,'J1'),['5V','GND'])
    assert.deepEqual(nets(b,'D1'),['OUT','LED_A'])
    assert.deepEqual(nets(b,'R2'),parallel?['SENSE','GND']:['5V','DIV'])
    assert.deepEqual(nets(b,'R3'),[parallel?'5V':'DIV','SENSE'])
    assert.deepEqual(nets(b,'R4'),['SENSE','GND'])
    assert.deepEqual(nets(b,'R7'),['OUT','REF'])
    assert.deepEqual(nets(b,'R8'),['5V','OUT'])
    assert.deepEqual(nets(b,'R9'),['BIAS','GND'])
    assert.deepEqual(nets(b,'R10'),['SENSE','CMP_IN'])
    assert.deepEqual(nets(b,'C3'),['SENSE','GND'])
    assert.equal(by(b,'R2').kind,thermal(trigger)?'thermistor':'photoresistor')
    assert.equal(b.components.length,16)
    const files=buildEda(b),view=projectView(b,files)
    assert.deepEqual(view.terminals,{pins:38,nc:1,nets:parallel?8:9})
    const labels=assemblyGraphics(b)
    assert.ok(b.components.every(c=>labels.get(c.ref).label))
    const marks=boardGraphics(b,labels).labels.map(t=>t.value).join('|')
    assert.match(marks,/\+5V/)
    assert.doesNotMatch(marks,/3V3/)
    assert.match(marks,new RegExp(({hot:'HEAT',cold:'COLD',dark:'DARK',bright:'LIGHT'})[trigger]))
    assert.ok(v.checks.every(c=>c.ok))
    assert.equal(v.bom.items.length,b.components.length)
    assert.equal(v.bom.unit,thermal(trigger)?3.49:3.42)
    const m=thresholdMetrics(b,spec)
    assert.ok(m.validValues&&m.ok&&m.est.valid&&m.est.minBandMv>20&&m.onV>m.offV)
    assert.ok(m.worstMa<=spec.ledMaxMa&&m.sinkMa<4)
    assert.equal(v.checks.find(c=>c.id==='dc').ok,true)
    if(i===13)assert.deepEqual([spec.widthMm,spec.heightMm],[50,35])
    if(i===14)assert.equal(spec.widthMm,62)
  }
})

test('无程序需求与主控板、I²C、定时器分别选型',async()=>{
  const a=await wish('不用单片机，天黑自动亮，天亮就熄灯，红灯电流上限 1 mA。')
  assert.equal(a.spec.trigger,'dark')
  assert.equal(by(a.board,'R1').value,'5600R')
  const b=await wish('5V，见光亮红灯，天黑就关灯，触发阻值 12000 Ω，板宽 58 mm，30 套。')
  assert.deepEqual([b.spec.trigger,b.spec.tripKOhm,b.spec.widthMm,b.spec.quantity],['bright',12,58,30])
  const c=await wish('LM393P 和 NTC，低温亮灯，门限 18 ℃，回差 4 ℃。')
  assert.deepEqual([c.spec.tripC,c.spec.releaseC],[18,22])
  const d=await wish('5 V 不用写程序的夜灯，天黑时点亮。')
  assert.equal(d.spec.controller,'lm393')
  assert.notEqual((await wish(examples[7])).spec.controller,'lm393')
  assert.equal((await wish(examples[9])).spec.alarmC,30)
  assert.equal((await wish(examples[6])).spec.controller,'tlc555')
  assert.equal((await wish(examples[4])).spec.controller,'passive')
})

test('比较词按整体解析，温度和阻值各自决定真实的分压方向',async()=>{
  for(const [ops,rises] of [[['不低于','不小于','不少于','大于等于','>=','≥','高于'],true],
    [['不高于','不超过','不大于','小于等于','<=','≤','低于'],false]]){
    for(const op of ops)for(const thermal of [true,false]){
      const text=thermal?'5 V，温度'+op+'35℃红灯亮':'GL5528 的阻值'+op+'12 kΩ 时亮红灯'
      const {intent}=await parseWish(text)
      assert.equal(intent.unsupported,undefined,text)
      assert.equal(intent.trigger,thermal?(rises?'hot':'cold'):(rises?'dark':'bright'),text)
      assert.deepEqual(validateReply(intent,text),intent)
    }
  }
  const limited=await wish('5V，温度不低于35度红灯亮，红灯电流上限1mA')
  assert.deepEqual([limited.spec.trigger,limited.spec.ledMaxMa],['hot',1])
  const digital=await wish('用DS18B20做温度计，温度不低于32度红灯亮，预算不超过45元')
  assert.deepEqual([digital.spec.alarmC,digital.spec.alarmStrict],[32,false])
  const hot=await wish('NTC 10K 3950K，温度高于 30 °C 红色 LED 点亮，低于 26 °C 红色 LED 熄灭')
  assert.deepEqual([hot.spec.tripC,hot.spec.releaseC,nets(hot.board,'R2')],[30,26,['5V','DIV']])
  const cold=await wish('不用单片机，温度降低到15摄氏度红灯亮，回升至19摄氏度熄灯')
  assert.deepEqual([cold.spec.tripC,cold.spec.releaseC,nets(cold.board,'R2')],[15,19,['SENSE','GND']])
  assert.equal((await wish('LM393P，5V，天黑亮1颗红灯，天亮熄灭')).spec.trigger,'dark')
  for(const text of ['用DS18B20做温度计，温度不高于32度红灯亮','NTC，高于36度亮灯，超过30度熄灭','NTC，低于15℃以上亮灯','NTC，低于25℃熄灯',
    '光敏夜灯，用运放驱动','天黑亮灯，带MOS管','天黑亮2颗红色LED','GL5528，天亮点亮，电阻不低于15kΩ红灯亮']){
    const {intent}=await parseWish(text)
    assert.throws(()=>plan(intent),Conflict,text)
  }
})

test('阈值改版保持温差与全部物理路径，按位号追加锁定，不能绕过现有约束',async()=>{
  const a=await wish(examples[12]),b=await wish('只把亮灯温度改为40度。',a)
  assert.deepEqual([b.spec.tripC,b.spec.releaseC],[40,35])
  assert.deepEqual(a.board.traces,b.board.traces)
  assert.deepEqual(a.board.components.map(c=>c.pads),b.board.components.map(c=>c.pads))
  const changed=b.board.components.filter(c=>by(a.board,c.ref).value!==c.value).map(c=>c.ref)
  assert.deepEqual(changed,['R5','R6'])
  const c=await wish('熄灯温度改为36 ℃',b)
  assert.deepEqual([c.spec.tripC,c.spec.releaseC],[40,36])
  const d=await wish('把回差改成 3 ℃。',c)
  assert.equal(d.spec.releaseC,37)
  const diff=comparison(b,a)
  for(const id of ['trip','release','band','targetTrip','targetRelease'])assert.ok(diff.rows.find(r=>r.id===id).changed)
  assert.ok(!diff.rows.find(r=>r.id==='traces').changed)
  assert.throws(()=>plan({trigger:'cold'},b),/接线已锁定/)
  assert.throws(()=>plan({widthMm:70},b),/板框已锁定/)
  assert.throws(()=>plan({controller:'xiao'},a),/已锁定/)
  const dark=await wish(examples[11]),copy=structuredClone(dark)
  const fixed=await wish('锁定R3、R4、R5、R6、R7和R1。',dark)
  assert.deepEqual(dark,copy)
  assert.ok(fixed.board.components.every(c=>c.locked))
  assert.throws(()=>plan({tripKOhm:45},fixed),/锁定/)
  assert.throws(()=>plan({ledMaxMa:1},fixed),/锁定/)
  assert.equal((await wish('光敏门限改为 22 kΩ。',dark)).spec.tripKOhm,22)
})

test('光敏 5–50 kΩ 与 NTC 10–55 ℃、2–8 ℃ 回差共 736 组整数目标，按焊盘独立回算',()=>{
  let total=0
  for(const trigger of ['dark','bright','hot','cold']){
    const b=plan({trigger}).board,ntc=thermal(trigger)
    for(let i=ntc?10:5;i<=(ntc?55:50);i++)for(let gap=ntc?2:8;gap<=8;gap++){
      total++
      const spec={trigger,ledMaxMa:.5+total%6/2,...(ntc?{tripC:i,releaseC:i+(trigger==='hot'?-gap:gap)}:{tripKOhm:i})}
      const {leg,led,r5,r6,r7}=chooseThreshold(spec)
      for(const [ref,value] of Object.entries({R1:led+'R',R3:kLabel(leg),R4:kLabel(leg),R5:kLabel(r5),R6:kLabel(r6),R7:kLabel(r7)}))
        by(b,ref).value=value
      const m=thresholdMetrics(b,spec)
      assert.ok(m.validValues&&m.ok&&m.est.valid)
      assert.ok(m.est.onMin<=m.actual&&m.est.onMax>=m.actual&&m.est.offMin<=m.back&&m.est.offMax>=m.back)
      assert.ok(m.sensorMw<1&&m.sinkMa<4&&m.worstMa<=spec.ledMaxMa&&m.est.minBandMv>20)
      assert.ok(m.error<=(ntc?.5:.05)&&m.deviation<=(ntc?.75:.1))
      assert.equal(checkDc(b,m).ok,true,JSON.stringify(spec))
    }
  }
  assert.equal(total,736)
})

test('网表错误、反馈接反、限流不足和闲置通道都不能冒充电气检查通过',()=>{
  const {spec,board}=plan({trigger:'hot',tripC:35,releaseC:30})
  const m=thresholdMetrics(board,spec)
  for(const [ref,number,net] of [['D1',1,'5V'],['U1',6,'GND'],['R7',1,'5V'],['R2',2,'GND'],['R10',2,'OUT']]){
    const b=structuredClone(board)
    by(b,ref).pads[number-1].net=net
    assert.equal(checkDc(b,m).ok,false,ref)
    assert.equal(checkDesign(b,spec).find(c=>c.id==='pins').ok,false,ref)
  }
  const tooHot=structuredClone(board)
  by(tooHot,'R1').value='330R'
  assert.equal(checkDesign(tooHot,spec).find(c=>c.id==='led').ok,false)
  const nc=structuredClone(board)
  by(nc,'U1').pads[6].net='OUT'
  assert.equal(checkDesign(nc,spec).find(c=>c.id==='pins').ok,false)
})

test('明确的错误与未支持的负载不退化成小红灯，模型字段不能自行换方向或改温度',async()=>{
  for(const q of ['LM393 光敏感应板','做个 12 V 小夜灯，天黑亮红灯','纯硬件光敏板，天黑亮红灯，天亮也亮红灯',
    '做 5W 照明夜灯','光敏小夜灯，低于 30 lux 点亮','光敏夜灯，阈值 500Ω','天黑亮灯，LED 上限 4mA',
    '5V 高温提示，35度亮灯，36度灭','NTC 低温提示，15°C开灯，16°C关灯','NTC到30度亮灯，20度熄灭',
    'NTC控风扇，高于30度亮红灯','LM393P感应板，天黑亮灯，按键','NTC 纯硬件温控，超过 35 度点亮红灯，要求精度 0.1 ℃',
    '纯硬件光敏板，指定 2mm 宽的走线，天黑亮灯','LM393P 纯硬件光敏夜灯，USB-C供电','做个夜灯，预算 2 元',
    '温度低于15度亮红灯，NTC，做安全保护','LM393P 做独立感应灯，天黑亮灯，板宽40mm']){
    const {intent}=await parseWish(q)
    assert.throws(()=>plan(intent),Conflict,q)
  }
  const text=examples[12],{intent}=await parseWish(text)
  for(const patch of [{trigger:'cold'},{tripC:32},{releaseC:26},{led:false},{controller:'xiao'},{tripKOhm:10}]){
    const parsed=validateReply({...intent,...patch},text)
    assert.ok(parsed.unsupported?.length)
    assert.throws(()=>plan(parsed),Conflict)
  }
  assert.throws(()=>validateReply({...intent,trigger:'both'},text))
  assert.throws(()=>plan({controller:'lm393',trigger:'__proto__'}))
})

test('交互图的上行、下行与保持区对应真实极性，在相同输入下可以有不同历史状态',()=>{
  for(const t of ['hot','cold','dark','bright']){
    const m=thresholdMetrics(plan({trigger:t}).board,{trigger:t})
    const center=(m.actual+m.back)/2
    assert.deepEqual(thresholdState(t,m.actual,m.back,m.actual),{on:true,held:false})
    assert.deepEqual(thresholdState(t,m.actual,m.back,m.back,true),{on:false,held:false})
    for(const on of [true,false])assert.deepEqual(thresholdState(t,m.actual,m.back,center,on),{on,held:true})
    assert.throws(()=>thresholdState(t,m.back,m.actual,center))
  }
})

test('从一句话到工程与增量复验，输出中没有主控模块说明，矛盾要求不留下半成品',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wishpcb-analog-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const cfg={dir,verify:async()=>({available:false,ok:false,detail:'offline'})}
  const v=await generate({prompt:examples[12]},cfg)
  const f=await readFiles(v,dir)
  assert.ok(!f['firmware/main.py'])
  for(const file of ['WishPCB/WishPCB.eprj3','WishPCB/sch/Schematic1/P1.esch2','WishPCB/pcb/PCB1.epcb2','fit-check.pdf','BOM.csv','wiring.csv'])
    assert.ok(f[file]?.length>30,file)
  assert.match(f['report.md'].toString(),/电阻箱/)
  assert.doesNotMatch(f['report.md'].toString(),/USB-C|MicroPython|ADC 输入/)
  assert.match(f['fit-check.svg'].toString(),/预弯至 2.54 mm/)
  assert.match(guide(v,f),/固定偏置|7 脚悬空/)
  const next=await generate({prompt:'只把熄灯温度改为 32 ℃。',parent:v.id},cfg)
  assert.equal(next.spec.releaseC,32)
  assert.deepEqual(next.board.traces,v.board.traces)
  assert.notEqual(next.files['BOM.csv'],v.files['BOM.csv'])
  const before=await readdir(dir)
  await assert.rejects(generate({prompt:'改成天黑亮灯',parent:next.id},cfg),Conflict)
  assert.deepEqual(await readdir(dir),before)
  assert.deepEqual(await readFiles(v,dir),f)
})

test('采购料号随阻值变化，5 mm 电容、1.02 mm 电源孔和两张图纸的料号相符',async()=>{
  const {purchasing,purchaseList}=await import('../src/sourcing.mjs')
  const a=await wish(examples[11])
  const b=await wish('把光敏门限改为 22 kΩ，保持安装孔。',a)
  for(const v of [a,b]){
    const rows=purchaseList(v)
    assert.equal(rows.reduce((n,c)=>n+c.count,0),16)
    assert.equal(rows.reduce((n,c)=>n+c.total,0),16*v.spec.quantity)
    assert.ok(rows.every(c=>c.maker&&c.mpn&&c.fit&&c.url.startsWith('https://')))
    assert.equal(rows.find(c=>c.mpn==='LM393P').lcsc,'C5209')
    assert.equal(rows.find(c=>c.mpn==='GL5528(10-20)').lcsc,'C10081')
    assert.deepEqual(rows.find(c=>c.mpn==='RDER71H104K0K1H03B').refs,['C1','C3'])
    assert.equal(by(v.board,'J1').pads[0].drill,1.02)
    for(const ref of ['C1','C2','C3']){
      const [a,b]=by(v.board,ref).pads
      assert.equal(+Math.abs(a.x-b.x).toFixed(3),5)
    }
    const files=buildEda(v.board)
    for(const f of ['WishPCB/sch/Schematic1/P1.esch2','WishPCB/pcb/PCB1.epcb2']){
      const text=files[f].toString()
      for(const {mpn} of rows)assert.ok(text.includes(mpn))
      assert.ok(text.includes('Manufacturer Part')&&!text.includes('Supplier Part'))
    }
    const csv=purchasing(v)['procurement.csv']
    assert.match(csv,/MFR-12FRF52-1K8/)
    assert.match(csv,/C1 C3","2","200"/)
  }
  assert.equal(by(a.board,'R5').source.mpn,'MFR-12FRF52-10K')
  assert.equal(by(b.board,'R5').source.mpn,'MFR-12FRF52-20K')
  const fake=structuredClone(b.board)
  by(fake,'R5').source.mpn='MFR-12FRF52-10K'
  assert.ok(!checkDesign(fake,b.spec,a.board).find(c=>c.id==='pins').ok)
})
