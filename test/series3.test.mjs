import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseWish,validateReply } from '../src/intent.mjs'
import { plan,checkDesign,Conflict } from '../src/planner.mjs'
import { chooseTimer,timerMetrics } from '../src/timer.mjs'
import { comparison } from '../src/metrics.mjs'
import { wireLength } from '../src/layout.mjs'
import { fitCheck } from '../src/fit.mjs'
import { generate,readFiles,examples } from '../src/store.mjs'
import { bundle } from '../src/bundle.mjs'
import { buildEda } from '../src/eda/index.mjs'
import { projectView } from '../src/eda/view.mjs'
import { assemblyGraphics,boardGraphics } from '../src/eda/artwork.mjs'
import { start } from '../src/server.mjs'

const by=(v,ref)=>v.board.components.find(c=>c.ref===ref)
async function design(text,parent){
  const {intent}=await parseWish(text,{isRevision:!!parent})
  const safe=validateReply(intent,text,!!parent)
  assert.deepEqual(safe,intent)
  return plan(intent,parent)
}

test('同一句式可以选直焊器件、主控、外部主机或纯定时电路',async()=>{
  const a=await design(examples[6]),b=await design(examples[8]),c=await design(examples[4])
  assert.deepEqual([a.spec.controller,b.spec.controller,c.spec.controller],['tlc555','esp32c3','passive'])
  assert.ok(by(a,'U1').value==='TLC555CP'&&by(a,'SW1').value==='HOLD')
  assert.deepEqual(by(b,'U2').pads.map(p=>[p.number,p.name,p.net,p.drill]),
    [['1','GND','GND',.85],['2','DQ','ONEWIRE',.85],['3','VDD','3V3',.85]])
  assert.deepEqual(by(b,'R5').pads.map(p=>p.net),['3V3','ONEWIRE'])
  assert.deepEqual(by(b,'C2').pads.map(p=>p.net),['3V3','GND'])
  assert.equal(by(b,'J1').value,'SSD1306')
  assert.equal(by(c,'J0').value,'I2C IN')
  assert.ok(!by(c,'U1'))
  assert.equal(by(await design('做个小夜灯，天黑自动亮天亮灭'),'R2').value,'GL5528')
  const ds=await design('DS18B20 测量温度，用 OLED 显示温度')
  assert.deepEqual(ds.board.components.filter(c=>c.kind==='header').map(c=>c.value),['SSD1306'])
})

test('定时器识别周期、频率和预算，不允许从廉价方案误退到超预算物料',async()=>{
  for(const [q,hz] of [['5 V 红灯每秒两次',2],['每两秒闪一次',.5],['LED 闪烁周期250毫秒',4],['5V 纯硬件红灯 7 Hz',7]]){
    const v=await design(q)
    assert.equal(v.spec.blinkHz,hz)
    const m=timerMetrics(v.board)
    assert.ok(Math.abs(m.hz/hz-1)<.03&&m.hzMin<m.hz&&m.hz<m.hzMax)
    assert.ok(m.worstMa<=3.5&&m.powerMw<125&&m.lit>=.4&&m.lit<.5)
  }
  const caps=[]
  for(const budgetCny of [10,6.3,6.1]){
    const v=plan({blinkHz:2,budgetCny})
    assert.ok(v.bom.unit<=budgetCny)
    caps.push(by(v,'C1').value)
  }
  assert.deepEqual(caps,['1uF','470nF','220nF'])
  assert.throws(()=>plan({blinkHz:2,budgetCny:6}),/预算/)
})

test('0.50–10.00 Hz 每 0.01 Hz 重算 E24，电阻、电容和频率满足限制',()=>{
  for(let i=50;i<=1000;i++){
    const spec={blinkHz:i/100,ledMaxMa:2,budgetCny:10,quantity:1}
    const {ra,rb,uf,led}=chooseTimer(spec)
    const hz=1e6/Math.log(2)/(ra+rb*2)/uf
    assert.ok(Math.abs(hz/spec.blinkHz-1)<=.03)
    assert.ok(ra>=2000&&ra<=rb*.5&&rb<=1500000&&5250/(.99*led)<=2)
  }
})

test('定时板只改单板频率时沿用全部走线，增删按键可撤销，锁定后冲突拒绝',async()=>{
  const a=await design('不用单片机，5V 红灯闪烁，每秒两次。')
  const b=await design('改成1 Hz，板框和安装孔保持不变。',a)
  assert.deepEqual(b.board.traces,a.board.traces)
  assert.deepEqual(a.board.components.map(c=>c.pads),b.board.components.map(c=>c.pads))
  assert.deepEqual(b.board.components.filter(c=>c.value!==by(a,c.ref).value).map(c=>c.ref),['R2','R3'])
  const c=await design('增加按键，按住常亮',b)
  assert.equal(c.board.traces.length,b.board.traces.length+2)
  const undo=await design('移除按键',c)
  assert.deepEqual(undo.board,b.board)
  const d=await design('锁定 R2、R3、C1，锁定全部现有走线。',c)
  assert.ok(d.board.traces.every(t=>t.locked))
  await assert.rejects(design('调为 8 Hz',d),/锁定/)
  const e=await design('红灯电流上限改为 1 mA',d)
  assert.deepEqual(e.board.traces,d.board.traces)
  assert.deepEqual(e.board.components.filter(c=>c.value!==by(d,c.ref).value).map(c=>c.ref),['R1'])
  assert.ok(timerMetrics(e.board).worstMa<=1)
})

test('传感器、按键、指示灯和显示接口可组合，两种主控按实际 GPIO 布线',()=>{
  for(const controller of ['xiao','esp32c3']){
    const v=plan({controller,thermometer:true,ambient:true,button:true,led:true,display:true,widthMm:70,heightMm:45,budgetCny:76})
    const pin=net=>by(v,'U1').pads.find(p=>p.net===net)
    assert.equal(pin('ONEWIRE').name,controller==='xiao'?'GPIO4':'GPIO1')
    assert.equal(pin('LIGHT_ADC').name,controller==='xiao'?'GPIO28':'GPIO0')
    assert.ok(wireLength(v.board,'LIGHT_ADC','U1.'+pin('LIGHT_ADC').number,'C1.1')<=12)
    assert.ok(wireLength(v.board,'LIGHT_ADC','U1.'+pin('LIGHT_ADC').number,'R3.2')<=42)
    assert.ok(wireLength(v.board,'GND','U2.1','C2.2')<=11)
    assert.ok(wireLength(v.board,'3V3','U2.3','C2.1')<=11)
    assert.equal(v.board.ground.keepouts.some(z=>z.name==='RF'),controller==='esp32c3')
    const cells=assemblyGraphics(v.board)
    assert.ok([...cells.values()].every(cell=>cell.label))
    const view=projectView(v.board,buildEda(v.board))
    const nc=view.sheet.groups.find(g=>g.ref==='U1').paths.filter(p=>p.color==='#178165')
    assert.equal(nc.length,2*by(v,'U1').pads.filter(p=>!p.net).length)
    assert.ok(view.sheet.groups.some(g=>g.net==='ONEWIRE'))
    assert.ok(view.legend.U2.labels.some(t=>t.value==='TEMP'))
    assert.equal(view.plane.length,0)
  }
})

test('板载总线上拉可增删，走线避让既有分支，撤销后恢复初版',async()=>{
  const a=await design('无主控 I²C 扩展板，测光照和姿态，55 × 35 mm。')
  const b=await design('增加 I²C 板载上拉电阻，板框和安装孔保持不变。',a)
  assert.deepEqual(b.board.traces.slice(0,a.board.traces.length),a.board.traces)
  assert.equal(b.delta,.19)
  for(const [ref,net] of [['R6','SDA'],['R7','SCL'],['C3','GND']])
    assert.deepEqual(by(b,ref).pads.map(p=>p.net),['3V3',net])
  assert.equal(by(b,'C3').pitchAxis,'y')
  assert.ok(b.checks.some(c=>c.id==='pullups'&&c.ok))
  const c=await design('移除 I²C 板载上拉，其他保持不变。',b)
  assert.deepEqual(c.board,a.board)
  assert.deepEqual(buildEda(c.board),buildEda(a.board))
  assert.ok((await design(examples[10])).spec.pullups)
  assert.ok((await design('板载温度计，显示温度，板上加4.7kΩ上拉电阻，超过30℃红灯报警，60x40mm')).spec.display)
  await assert.rejects(design('加 I²C 上拉电阻 10 kΩ',a),/4.7/)
  await assert.rejects(design('红灯和按键，板载上拉电阻'),/外设接口/)
})

test('注入封装、极性与接地问题时复验能拒绝',()=>{
  const temp=plan({thermometer:true,led:true,widthMm:55,heightMm:38})
  const timer=plan({blinkHz:2})
  for(const [v,edit,id] of [
    [temp,v=>by(v,'U2').body.width=.1,'pins'],
    [temp,v=>by(v,'U2').pads[2].net='GND','pins'],
    [temp,v=>v.board.ground.keepouts.pop(),'zones'],
    [timer,v=>by(v,'C4').pads.reverse(),'pins'],
    [timer,v=>by(v,'R3').value='100K','frequency'],
    [timer,v=>by(v,'R1').value='10R','led'],
    [timer,v=>v.board.holes[0].id='H8','locks']
  ]){
    const bad=structuredClone(v)
    edit(bad)
    assert.ok(checkDesign(bad.board,bad.spec).some(c=>c.id===id&&!c.ok),id)
  }
  const legend=assemblyGraphics(temp.board),marks=boardGraphics(temp.board,legend)
  assert.ok(marks.labels.some(t=>t.value.includes('WISHPCB')))
})

test('区分主控输入与总线上拉电压，保留明确的阻值和 SDA / SCL 配对要求',async()=>{
  for(const wiring of ['SDA、SCL 加 4.7 k 上拉','I²C 上拉电阻 4K7','I²C 用 4700 欧姆上拉','I²C 上拉到 3V3',
    'USB-C 5V 供电，I²C 用 3.3V 上拉','板载上拉，阻值 4.7 千欧']){
    const v=await design('做个桌面温度计，用小屏显示，超过 30 度亮灯，'+wiring+'，60x40 mm')
    assert.ok(v.spec.display&&v.spec.thermometer&&v.spec.alarmStrict&&v.spec.pullups,wiring)
    assert.equal(v.spec.alarmC,30)
    for(const ref of ['R6','R7'])assert.ok(by(v,ref).pads.some(p=>p.net==='3V3'))
  }
  for(const wiring of ['I²C 上拉到 5V','I²C 接口用 5V','I²C 上拉到 VBUS','I²C 上拉用 10k',
    'I²C 上拉阻值为2.2k','板载上拉，阻值为 3K3','SDA 加 4k7 上拉','SDA 和 SCL 接 10kΩ 上拉']){
    const prompt='做一块外接OLED的温度计，'+wiring
    const {intent}=await parseWish(prompt)
    assert.throws(()=>plan(intent),Conflict,wiring)
    assert.throws(()=>plan(validateReply({thermometer:true,display:true,pullups:true},prompt)),Conflict,wiring)
  }
})

test('不能把调光当照度检测、把测温采样率当闪灯频率',async()=>{
  for (const q of ['做个小夜灯，天黑自动开灯，亮度可调','温度计，每秒读一次，超过 30 度亮灯']){
    const {intent}=await parseWish(q)
    assert.notEqual(intent.controller,'tlc555')
    assert.throws(()=>plan(intent),/调光|采样/)
  }
})

test('超出能力、寄生供电、多路、歧义占空比及模型遗漏阈值均拒绝',async()=>{
  for(const q of ['双闪红灯，2 Hz','用 NE555 闪灯','用 USB-C 供电的 555 闪灯','每3秒闪一次','闪灯 20 Hz',
    '红灯每秒闪2次，按键暂停闪烁','用 DS18B20 寄生供电','要两个 DS18B20，带 OLED','加两颗红灯，带按键',
    '无主控测温板，用DS18B20','DS18B20，精度0.1℃','温度低于10℃亮红灯','温度达到88℃亮红灯',
    '温度计超过30℃亮红灯，天黑也亮红灯','做一个 5 W 照明小夜灯']){
    const {intent}=await parseWish(q)
    assert.throws(()=>plan(intent),Conflict,q)
  }
  assert.throws(()=>plan(validateReply({thermometer:true,led:true},'温度达到30℃亮红灯')),/高温亮灯阈值/)
})

test('高温阈值改版只更改固件及记录，取消后保留硬件',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wishpcb-temp-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const options={dir,verify:async()=>({available:false,ok:false,detail:'offline'})}
  const v=await generate({prompt:examples[9]},options)
  const next=await generate({prompt:'把高温报警阈值改为 32 ℃，保留器件和安装孔。',parent:v.id},options)
  assert.deepEqual(next.board,v.board)
  assert.deepEqual(comparison(next,v).rows.filter(r=>r.changed).map(r=>r.id),['alarmC','clearC'])
  for(const key of Object.keys(v.files))if(!['selection.json','report.md','firmware/main.py'].includes(key))assert.equal(next.files[key],v.files[key],key)
  const files=await readFiles(next,dir)
  assert.match(String(files['firmware/main.py']),/ALARM_C = 32\nSTRICT = True/)
  const off=await generate({prompt:'取消高温提示',parent:next.id},options)
  assert.deepEqual(off.board,v.board)
  assert.equal(off.spec.alarmC,undefined)
  assert.equal(off.copper.filled,false)
  await assert.rejects(bundle(off,{dir,requireNative:true}),/缺少/)
})

test('A4 打印图按毫米生成并受版本摘要保护，预览和下载共用同份文件',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wishpcb-fit-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const v=await generate({prompt:examples[8]},{dir,verify:async()=>({available:false,ok:false,detail:'offline'})})
  const files=fitCheck(v.board),svg=files['fit-check.svg'],pdf=files['fit-check.pdf']
  assert.match(svg,/width="210mm" height="297mm" viewBox="0 0 210 297"/)
  assert.match(svg,/预弯 1.27 mm/)
  assert.match(String(pdf),/\/PrintScaling \/None/)
  const box=String(pdf).match(/\/MediaBox \[0 0 ([.\d]+) ([.\d]+)\]/)
  assert.deepEqual(box.slice(1).map(n=>Math.round(+n/72*25.4)),[210,297])
  const white=svg.match(/r="0.425" stroke="#ffffff"/g)
  assert.equal(white.length,3)
  const app=start(0,dir)
  t.after(()=>app.close())
  await once(app,'listening')
  const get=path=>fetch('http://127.0.0.1:'+app.address().port+'/api/'+path+'/'+v.id)
  assert.equal(await (await get('fit')).text(),svg)
  assert.deepEqual(Buffer.from(await (await get('fit-pdf')).arrayBuffer()),pdf)
  await writeFile(join(dir,v.id,'fit-check.svg'),'edited')
  assert.equal((await get('fit')).status,422)
  await assert.rejects(bundle(v,{dir}),/发生外部修改/)
})
