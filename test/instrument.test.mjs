import {test} from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtemp,rm,readdir} from 'node:fs/promises'
import {once} from 'node:events'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign,Conflict} from '../src/planner.mjs'
import {instrumentFacts} from '../src/instrument.mjs'
import {adcDivider,cpus,memories} from '../src/instrument-parts.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {examples,generate,readFiles} from '../src/store.mjs'
import {measures,comparison} from '../src/metrics.mjs'
import {bringup} from '../src/bringup.mjs'
import {bundle} from '../src/bundle.mjs'
import {guide} from '../src/guide.mjs'
import {start} from '../src/server.mjs'

async function temp(t){
  const dir=await mkdtemp(join(tmpdir(),'wishpcb-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return {dir,verify:async()=>({available:false,ok:false,detail:'offline'})}
}
const intentOf=async(prompt,base)=>(await parseWish(prompt,{isRevision:!!base,prior:base?.spec})).intent
const wish=async(prompt,base)=>plan(await intentOf(prompt,base),base)
const part=(v,ref)=>v.board.components.find(c=>c.ref===ref)
const nets=(v,ref)=>part(v,ref).pads.map(p=>p.net)
const moduleOf=(v)=>bringup(v.board,v.spec)['firmware/main.py']
const version=(intent,base)=>plan({instrument:true,...intent},base)

test('同一规划器按用途、联网和预算选择主控与测温电路',async()=>{
  const offline=await wish(examples[19]),wireless=await wish(examples[22])
  assert.equal(offline.spec.sensor,'DHT20')
  assert.equal(offline.spec.cpu,'rp2040')
  assert.equal(wireless.spec.cpu,'c3')
  assert.equal(part(wireless,'U1').source.mpn,'113991054')
  assert.equal(part(offline,'U1').source.mpn,'102010428')
  assert.ok(wireless.selection.alternatives.some(a=>a.reason.includes('缺少 Wi-Fi')))
  const full=await wish(examples[20])
  assert.equal(full.spec.sensor,'DS18B20')
  const limited=await wish('做个温控风扇，带屏幕，不要无线，预算60元')
  assert.equal(limited.spec.sensor,'DHT20')
  assert.equal(limited.spec.cpu,'rp2040')
  assert.equal(limited.bom.items.reduce((sum,p)=>sum+Math.round(p.total*100),0),Math.round(limited.bom.unit*100))
  assert.equal(version({air:true,budgetCny:39}).spec.cpu,'c3')
  assert.throws(()=>version({air:true,wifi:false,budgetCny:39}),/预算/)
})

test('不同应用生成独立的专业版双图，逐脚回读网络、通孔和 NC',async()=>{
  const structures=new Set()
  for(const i of [19,20,21,22,23,24]){
    const v=await wish(examples[i])
    assert.equal(v.spec.instrument,true)
    const {board}=v,view=projectView(board,buildEda(board))
    const pads=board.components.flatMap(c=>c.pads)
    assert.equal(view.terminals.pins,pads.length)
    assert.equal(view.terminals.nc,pads.filter(p=>!p.net).length)
    assert.equal(view.terminals.nets,new Set(pads.map(p=>p.net).filter(Boolean)).size)
    assert.ok(board.components.every(c=>c.source.maker&&c.source.mpn&&c.feature==='instrument'))
    assert.ok(v.checks.every(c=>c.ok))
    structures.add(board.components.map(c=>c.ref).join('|'))
  }
  assert.equal(structures.size,6)
})

test('中英物理单位、月份上界、预算和地址不吞掉板框',async()=>{
  const s=(await wish('帮我设计一块测两路0~3.3V模拟信号的板，2层，尺寸80x50mm，100块，每块预算50元')).spec
  assert.deepEqual([s.inputs,s.rangeV,s.widthMm,s.heightMm,s.quantity,s.budgetCny],[2,3.3,80,50,100,50])
  const v=await wish('记录房间里的温度、湿度与光照，配 OLED 显示，半小时记一次，能存一个月')
  assert.equal(v.spec.intervalS,1800)
  assert.equal(v.spec.historyHours,31*24)
  assert.equal(measures(v).logRecords.value,1488)
  const t=await wish('用DS18B20做一个温控风扇，超35度打开，低于30度关掉，外部5V供电，最大启动电流60mA')
  assert.deepEqual([t.spec.fanOnC,t.spec.fanOffC,t.spec.onStrict,t.spec.offStrict,t.spec.fanMa],[35,30,true,true,60])
  const week=await wish('监测室温的记录仪，时间带年月日，5分钟保存一条，保留1星期，别用无线')
  assert.deepEqual([week.spec.intervalS,week.spec.historyHours,week.spec.memory,week.spec.wifi],[300,168,'24LC256',false])
})

test('容量边界按每条 16 B 计算，页宽和显式限制独立检查',()=>{
  for(const m of memories){
    const v=version({air:true,logging:true,intervalS:3600,historyHours:m.bytes/16})
    assert.equal(v.spec.memory,m.model)
    assert.equal(measures(v).headroom.value,0)
    assert.equal(measures(v).pageBytes.value,m.page)
    assert.throws(()=>version({air:true,memory:m.model,historyHours:m.bytes/16+.01,intervalS:3600}),/需 .* 条/)
  }
  assert.equal(version({inputs:1,rangeV:5,logging:true,historyHours:1,intervalS:7}).spec.memory,'24LC256')
})

test('增量扩容、加时钟与照度、先时钟后屏幕，已有网络和全部铜线保持',async()=>{
  const a=await wish(examples[19]),before=structuredClone(a)
  const b=await wish('延长保存时间到两天，保留板框和所有走线',a)
  assert.deepEqual(b.board.components.filter((c,i)=>c.value!==a.board.components[i].value).map(c=>c.ref),['U3'])
  assert.deepEqual(b.board.traces,a.board.traces)
  assert.deepEqual(b.board.components.map(c=>c.pads),a.board.components.map(c=>c.pads))
  const c=await wish('再加实时时钟和光照，原来的线路保持不变',b)
  assert.deepEqual(c.board.traces.slice(0,b.board.traces.length),b.board.traces)
  assert.deepEqual(c.board.holes,b.board.holes)
  assert.equal(c.board.components.length,b.board.components.length+2)
  assert.equal(comparison(b,a).rows.find(r=>r.id==='capacity').to,4096)
  await assert.rejects(wish('锁定U3，把保存时间改成48小时',a),/U3 已锁定/)
  assert.deepEqual(a,before)
  const clock=await wish(examples[23]),screen=await wish('单板预算改为90元，加个OLED屏幕',clock)
  assert.deepEqual(part(screen,'J2'),part(clock,'J2'))
  assert.ok(Math.abs(part(screen,'J2').y-part(screen,'J1').y)>11)
})

test('风扇只改阈值时电路逐字节一致，外部 5 V 与控制端隔离供电路径',async()=>{
  const v=await wish(examples[20]),next=await wish('38 ℃ 开，32 ℃ 关',v)
  assert.deepEqual(v.board,next.board)
  assert.notEqual(moduleOf(v),moduleOf(next))
  assert.equal(nets(v,'U1')[0],null)
  assert.equal(nets(v,'U1')[3],'FAN_EN')
  assert.deepEqual(nets(v,'U4'),['FAN_EN',...Array(7).fill('GND'),'FAN_5V',...Array(6).fill(null),'FAN_NEG'])
  assert.deepEqual(nets(v,'J5'),['FAN_5V','FAN_NEG'])
  assert.ok(v.board.traces.filter(t=>/^FAN_(NEG|5V)$/.test(t.net)).every(t=>t.width>=.5))
  assert.deepEqual(nets(v,'U2'),['GND','DQ','3V3'])
})

test('ADC 每路由实际量程选值，显式保留空余 GPIO，改量程与锁阻值独立',async()=>{
  for(const cpu of Object.keys(cpus))for(const range of [.5,1,1.8,2.5,3.3,4.2,5]){
    const d=adcDivider(cpu,range)
    assert.ok(d.high<=cpus[cpu].ceiling&&d.high>d.nominal&&d.tauUs<=1200)
  }
  const v=await wish('1路电压采集0~5V直流，板宽70mm，每10秒输出一次')
  const next=await wish('再增加一路0到5V直流输入，原板框保持不变',v)
  assert.equal(next.spec.inputs,2)
  assert.deepEqual(next.board.traces.slice(0,v.board.traces.length),v.board.traces)
  assert.equal(nets(v,'U1')[9],null)
  assert.equal(nets(next,'U1')[9],'ADC2')
  assert.equal(next.board.components.length-v.board.components.length,4)
  const low=await wish('双路直流输入量程改为 0 到 3.3 V',next)
  assert.deepEqual(low.board.traces,next.board.traces)
  const edits=low.board.components.filter(c=>c.value!==part(next,c.ref).value).map(c=>c.ref)
  assert.ok(edits.length>=2&&edits.every(r=>/^R[12][12]$/.test(r)))
  await assert.rejects(wish('锁定'+edits[0]+'，把直流输入量程改为0到3.3V',next),/锁定/)
  assert.notDeepEqual(adcDivider('rp2040',5),adcDivider('c3',5))
})

test('篡改供电、存储器写保护、引脚、走线或分压值，电气复核失败',async()=>{
  const original=await wish(examples[22])
  for(const [ref,n,net] of [['U1',1,'FAN_5V'],['U2',2,'SCL'],['U3',7,'3V3'],['U4',9,'GND'],['J5',2,'GND'],['J12',1,'GND']]){
    const v=structuredClone(original)
    part(v,ref).pads[n-1].net=net
    assert.ok(checkDesign(v.board,v.spec).some(c=>!c.ok))
  }
  const v=structuredClone(original)
  part(v,'R11').value='1K'
  assert.equal(checkDesign(v.board,v.spec).find(c=>c.id==='adc1').ok,false)
  const broken=structuredClone(original)
  broken.board.traces=broken.board.traces.filter(t=>t.net!=='FAN_NEG')
  assert.equal(checkDesign(broken.board,v.spec).find(c=>c.id==='fab-connect').ok,false)
  assert.ok(instrumentFacts(original.board,original.spec).legs.some(l=>l.from==='U3.4'&&l.to==='C3.2'&&l.mm<=18))
})

test('从实时采集改为记录时区分默认刷新与明确周期',async()=>{
  const live=await wish('采集一路 0 到 5 V 直流电压，板框 85×65mm')
  const archive=await wish('增加数据记录，保存一天。',live)
  assert.equal(live.spec.intervalS,3)
  assert.equal(archive.spec.intervalS,60)
  assert.equal(archive.spec.memory,'24LC256')
  assert.equal((await wish('增加记录，每5分钟一次，保留1天',live)).spec.memory,'24LC64')
  const fast=await wish('每3秒采样一次',live)
  const screen=await wish('加一块 OLED',fast)
  await assert.rejects(wish('增加记录，保存一天',screen),/28800/)
  assert.equal((await wish('加记录，保留半小时',screen)).spec.intervalS,3)
  assert.throws(()=>version({air:true,logging:false,historyHours:1}),/冲突/)
  assert.equal((await wish('双路0~5V模拟采集，配OLED显示，每分钟存一下数据')).spec.logging,true)
})

test('未支持的电压、电流、控制方式、月份容量、物料及模型篡改必须中止',async()=>{
  for(const text of [
    '风扇电流 0.3 A','用24V PWM风扇散热','机箱风扇只接主控5V供电','风扇温控，气温高时关闭，低时启动',
    '风扇温度达到25度开、28度关','双路0-12V电压采集','五路0-5V电压采集','两路0-5V电压同时采样',
    '测两路-5V到5V电压','要0-5V和0-3.3V和0-12V各一路电压采集','0~5v采集板，输入频率1kHz',
    '温湿度记录仪，用锂电池供电','温湿度记录仪，100套总共2000元','温度记录仪，保存六个月',
    '温湿度记录仪，带1.3寸OLED','温湿度记录仪，DS18B20','温控风扇接蜂鸣器','温湿度记录仪每秒采一次','温湿度记录仪，测甲烷浓度',
    '温湿度记录仪，ESP32-C6','温度记录仪配 OLED，地址0x3D','双路电压采集板，预算4元',
    '给仓库做温湿度记录仪，每分钟一次，保存三天','用RP2040做无线温湿度记录仪',
    '做个温湿度记录仪，连续记录1年','USB-C供电，5V风扇，启动电流81mA'
  ])await assert.rejects(wish(text),Conflict,text)
  const prompt=examples[22],reply=await intentOf(prompt)
  assert.deepEqual(validateReply(reply,prompt),reply)
  for(const edit of [{rangeV:12},{historyHours:1},{inputs:1},{cpu:'c3'},{fan:false},{fanMa:300}]){
    assert.throws(()=>plan(validateReply({...reply,...edit},prompt)),Conflict)
  }
  const {fan,...missing}=reply
  assert.throws(()=>plan(validateReply(missing,prompt)),/未保留/)
  assert.throws(()=>validateReply({...reply,code:'pass'},prompt),/模型结果/)
})

test('包含固件、接线、实物字段、外接模块、指标和光绘预览，失败改版不得写入',async t=>{
  const opt=await temp(t)
  const v=await generate({prompt:examples[22]},opt),files=await readFiles(v,opt.dir)
  const page=guide(v,files)
  for(const key of ['firmware/README.md','firmware/main.py','firmware/receive.py','fit-check.pdf','procurement.csv',
    'selection.json','WishPCB/pcb/PCB1.epcb2','WishPCB/sch/Schematic1/P1.esch2','wiring.csv','placement.csv'])
    assert.ok(files[key]?.length,key)
  assert.match(files['BOM.csv'].toString(),/1×7 母座/)
  assert.match(files['BOM.csv'].toString(),/BH1750 模块和短线束/)
  assert.match(files['procurement.csv'].toString(),/24LC512-I\/P/)
  assert.match(files['firmware/main.py'].toString(),/class Log:/)
  assert.match(files['report.md'].toString(),/J5 · 两线小风扇/)
  assert.match(page,/FAN_NEG/)
  assert.doesNotMatch(page,/undefined|>NaN</)
  assert.ok(!(await bundle(v,opt)).native)
  await assert.rejects(bundle(v,{...opt,requireNative:true}),Conflict)
  await assert.rejects(generate({prompt:'改为记录十天',parent:v.id},opt),Conflict)
  assert.deepEqual(await readdir(opt.dir),[v.id])
  assert.deepEqual(await readFiles(v,opt.dir),files)
})

test('本地试排无模型调用、无落盘、保留父版，可回读全部信号及冲突详情',async t=>{
  const opt=await temp(t)
  const v=await generate({prompt:examples[19]},opt)
  const app=start(0,opt.dir,{probe:()=>{throw new Error('不应连接 EDA')}})
  t.after(()=>app.close())
  await once(app,'listening')
  const post=async data=>fetch('http://127.0.0.1:'+app.address().port+'/api/trial',{
    method:'POST',headers:{'Content-Type':'application/json','X-WishPCB':'1'},body:JSON.stringify(data)})
  const res=await post({prompt:examples[22]})
  assert.equal(res.status,200)
  const preview=await res.json()
  assert.equal(preview.view.terminals.pins,90)
  assert.equal(preview.view.terminals.nets,11)
  assert.equal(preview.id,undefined)
  assert.deepEqual(preview.board,(await wish(examples[22])).board)
  const upgrade=await (await post({parent:v.id,prompt:'记录两天'})).json()
  assert.equal(upgrade.spec.memory,'24LC512')
  assert.equal(upgrade.metrics.compared,true)
  assert.deepEqual(upgrade.board.traces,v.board.traces)
  assert.equal((await post({prompt:'记录三天',parent:v.id})).status,422)
  assert.equal((await post({prompt:examples[19],provider:'openai'})).status,422)
  assert.deepEqual(await readdir(opt.dir),[v.id])
})
