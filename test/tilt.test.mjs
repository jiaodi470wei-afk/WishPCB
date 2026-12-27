import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {routeQuality} from '../src/auto/quality.mjs'
import {routeBoard} from '../src/stm32/route.mjs'
import {checkMixed} from '../src/stm32/check.mjs'
import {coreFeed} from '../src/auto/feed.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {archive} from '../src/zip.mjs'
import {comparePlots} from '../src/eda/manufacture.mjs'
import {compareFacts,compareLayout,comparisonPage} from '../src/auto/layout-compare.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {corePanel,candidatePanel,triggered} from '../web/core.js'

const text='做一块桌面倾角提醒器，倾斜超过 20° 持续 2 秒就声光报警，回到 15° 以内解除，按键校零，每秒把角度发给电脑，5 V 供电，板框四角 R3。'
const ask=async(prompt,base)=>(await parseWish(prompt,{isRevision:!!base,prior:base?.spec})).intent
async function generate(prompt,base){
  const request=await ask(prompt,base)
  assert.deepEqual(validateReply(request,prompt,!!base,base?.spec),request)
  const design=plan(request,base)
  assert.ok(design.checks.every(c=>c.ok))
  assert.ok(checkFab(design.board).every(c=>c.ok))
  return design
}
const get=(d,ref)=>d.board.components.find(c=>c.ref===ref)
const nets=(d,ref)=>get(d,ref).pads.map(p=>p.net)
const files=d=>coreFiles(d.board,d.spec)
const request=await ask(text)
const d=await generate(text)

test('功能句选择主控、三轴器件和完整的滤波、校零与报警链路',()=>{
  assert.deepEqual(request,{auto:true,tilt:true,zeroKey:true,userKey:true,holdMs:2000,uart1:true,sampleSeconds:1,
    buzzer:true,alarmEnabled:true,metric:'tilt',direction:'high',trip:20,strict:true,release:15,statusLed:true,inputV:5,cornerRadiusMm:3})
  assert.throws(()=>validateReply({...request,accelerometer:'ADXL345'},text,false))
  assert.equal(d.spec.mcu,'CH32V003F4P6')
  assert.equal(d.selection.candidates.length,6)
  assert.equal(d.selection.candidates.filter(p=>p.state==='selected').length,1)
  assert.deepEqual(d.selection.accelerometers.map(x=>[x.model,x.selected,x.estimate]),[['ADXL343',true,50.65],['ADXL345',false,64.15]])
  assert.equal(get(d,'U8').source.lcsc,'C579454')
  assert.equal(get(d,'C20').source.lcsc,'C7174')
  assert.equal(new Set(d.board.components.map(c=>c.source.lcsc)).size,21)
  assert.ok(d.board.components.every(c=>/^C\d+$/.test(c.source.lcsc)))
  assert.deepEqual(nets(d,'U8'),['3V3','GND',null,'GND','GND','ACC_VS','3V3',null,null,null,null,'GND','SDA','SCL'])
  assert.deepEqual(nets(d,'R13'),['3V3','ACC_VS'])
  assert.deepEqual(nets(d,'C19'),['3V3','GND'])
  assert.deepEqual(nets(d,'C20'),['ACC_VS','GND'])
  assert.deepEqual(nets(d,'C21'),['GND','ACC_VS'])
  assert.deepEqual(nets(d,'Q1'),['GATE','GND','BZ_N'])
  assert.deepEqual(nets(d,'D3'),['5V','BZ_N'])
  assert.deepEqual(nets(d,'J4'),['TX1','RX1','GND'])
  assert.deepEqual(nets(d,'J2'),['3V3','SWIO','GND','NRST'])
  assert.ok(get(d,'J2').pads[0].x>get(d,'J2').pads[3].x)
  const view=projectView(d.board,buildEda(d.board))
  assert.deepEqual(view.terminals,{pins:99,nets:16,nc:15})
  assert.equal(d.board.cornerRadiusMm,3)
  const k=files(d)
  assert.match(k['assembly-check.csv'],/ADXL343BCCZ-RL7.*C579454.*VDD_IO.*3V3/)
  assert.match(k['assembly-check.csv'],/TAJA105K016RNJ.*C7174.*ACC_VS.*正极色带/)
  assert.match(k['firmware/board.h'],/TILT_HOLD_MS 2000UL/)
  assert.match(k['firmware/board.h'],/TRIP_VALUE \(200L\)/)
  assert.match(k['firmware/board.h'],/RESET_VALUE \(150L\)/)
  assert.match(k['firmware/board.h'],/TILT_ZERO_KEY 1/)
  assert.match(k['firmware/board.h'],/SAMPLE_MS 1000UL/)
  assert.match(candidatePanel(d.selection),/ADXL345BCCZ-RL7/)
  assert.match(corePanel(d),/校零/)
  assert.match(corePanel(d),/主控供电路径/)
  const a=d.spec.alarm
  assert.deepEqual([[20,false],[20.1,false],[16,true],[15,true]].map(([v,on])=>triggered(a,v,on)),[false,true,true,false])
})

test('相同功能和物料比较布局与布线，保留接地过孔和连续回流',async()=>{
  const before=await generate('常规布局，'+text)
  const a=routeQuality(before.board),b=routeQuality(d.board)
  const functions=v=>v.board.components.map(c=>[c.ref,c.value,nets(v,c.ref).sort()])
  assert.deepEqual(functions(d),functions(before))
  assert.deepEqual(nets(d,'J5'),['3V3','SCL','SDA','GND'])
  assert.equal(d.board.core.pinout.PD0.net,'BEEP')
  assert.equal(d.board.core.pinout.PC0.net,'LED_N')
  assert.equal(d.bom.unit,before.bom.unit)
  assert.ok(b.length<a.length*.8&&b.bends<a.bends&&b.short<a.short)
  assert.ok(b.feed<a.feed&&b.bottom<a.bottom*.2&&b.changes<=2)
  assert.equal(b.returns,a.returns)
  assert.equal(b.sharp,0)
  assert.ok(d.selection.routing.complete>1&&d.selection.routing.attempts>=d.selection.routing.complete)
  assert.ok(['J1','J2','J4','J5'].every(id=>get(d,id).y===3))
  assert.equal(get(d,'R1').x,get(d,'R10').x)
  assert.equal(get(d,'R11').x,get(d,'R10').x)
  assert.equal(get(d,'SW1').y,get(d,'SW2').y)
  assert.equal(get(d,'D1').y,get(d,'R6').y)
  const acc=get(d,'U8')
  assert.ok(!d.board.vias.some(p=>Math.abs(p.x-acc.x)<2&&Math.abs(p.y-acc.y)<3))
  assert.equal(get(d,'R13').pads[1].y,get(d,'C20').pads[0].y)
  assert.ok(get(d,'C20').pads[0].y>get(d,'C20').pads[1].y)
})

test('同一板框、器件和引脚仅更换布线算法仍改善供电路径、短折和换层',()=>{
  const b=structuredClone(d.board)
  delete b.core.tidy
  routeBoard(b)
  assert.ok(checkMixed(b).every(c=>c.ok))
  assert.deepEqual(b.components,d.board.components)
  const a=routeQuality(b),q=routeQuality(d.board)
  for(const k of ['bottom','changes','bends','short','feed','length'])assert.ok(q[k]<a[k],k)
  assert.equal(q.returns,a.returns)
  assert.deepEqual(coreFeed(d.board),{feed:q.feed,detour:q.detour})
})
test('改阈值、延时或替换兼容传感器，保留所有锁线和底层回流',async()=>{
  const u=await generate('倾角超过25°持续3秒报警，回到18°以内解除，锁定全部走线。',d)
  assert.deepEqual(u.spec.alarm,{...d.spec.alarm,trip:25,release:18,holdMs:3000})
  assert.match(files(u)['firmware/board.h'],/TILT_HOLD_MS 3000UL/)
  const v=await generate('改为ADXL345，锁定全部走线。',d)
  assert.equal(get(v,'U8').source.lcsc,'C9667')
  assert.equal(v.bom.unit,64.15)
  for(const item of [u,v]){
    for(const k of ['traces','vias']){
      assert.ok(item.board[k].every(o=>o.locked))
      assert.deepEqual(item.board[k],d.board[k].map(o=>({...o,locked:true})))
    }
    assert.equal(item.board.cornerRadiusMm,3)
    assert.equal(item.board.widthMm,d.board.widthMm)
    assert.equal(item.board.heightMm,d.board.heightMm)
  }
})
test('预算、闪存和静音直供需求各自作用于真实元件',async()=>{
  const b=await generate(text+'预算55元。')
  assert.equal(b.selection.accelerometers[1].eligible,false)
  assert.match(b.selection.accelerometers[1].reason,/预算/)
  assert.throws(()=>plan({...request,budgetCny:40}),/预算/)
  const v=await generate('带三轴倾角的串口采集板，32 KB Flash，选用ADXL345，3.3V供电，无需蜂鸣器。')
  assert.equal(v.spec.mcu,'STM32F030C8T6')
  assert.equal(get(v,'U8').value,'ADXL345')
  assert.equal(get(v,'U2'),undefined)
  assert.equal(get(v,'BZ1'),undefined)
  assert.ok(!v.spec.alarm)
  assert.deepEqual(nets(v,'J1'),['3V3','GND'])
  assert.equal(projectView(v.board,buildEda(v.board)).terminals.pins,v.board.components.flatMap(c=>c.pads).length)
})
test('电气回读拒绝静默换器件、滤波短接、极性反接或丢失焊盘和延时',()=>{
  for(const edit of [
    x=>{get(x,'U8').pads[11].net='3V3'},x=>{get(x,'U8').pads.pop()},
    x=>{get(x,'C20').pads.reverse()},x=>{get(x,'C20').pads[0].net='GND'},
    x=>{get(x,'R13').pads[1].net='3V3'},x=>{get(x,'U8').source.lcsc='C9667'},
    x=>{x.spec.holdMs=0},x=>{x.board.traces=x.board.traces.filter(t=>t.net!=='SDA')}
  ]){
    const copy=structuredClone(d)
    edit(copy)
    assert.ok(checkDesign(copy.board,copy.spec).some(c=>!c.ok),edit.toString())
  }
})
test('角度与摄氏度、持续超限与响铃时间分开解析，拒绝不支持的用途',async()=>{
  const alt=await ask('倾斜超过三十度连续两秒报警，十五度以下解除，按键校准')
  assert.equal(alt.trip,30)
  assert.equal(alt.release,15)
  assert.equal(alt.holdMs,2000)
  assert.equal(alt.zeroKey,true)
  const simple=await ask('做一个角度测量仪，每隔 3 秒传给电脑，只要测量不用报警，3.3V供电。')
  assert.equal(simple.alarmEnabled,false)
  assert.equal(simple.sampleSeconds,3)
  for(const s of ['倾角超过20℃就报警','倾斜超限，用MPU6050','用倾角测航向角','倾角板，校零后掉电保存',
    '倾角超过15度报警持续2秒','倾斜超过30度持续250毫秒报警','倾角，长按按键校零','三轴倾角加速度计，角度误差0.1°',
    '倾角报警器，超过 30°，回到 20° 持续 2 秒解除','倾角报警器，按键校零和按键静音']){
    assert.ok((await ask(s)).unsupported?.length,s)
  }
})

test('限宽且锁线时将 ADC、PWM、SPI 和 GPIO 分配到空闲边沿',async()=>{
  const io=await generate('增加两路 PWM 和两路 ADC，锁定全部走线。',d)
  const spi=await generate('增加一组 SPI，锁定全部走线。',d)
  const digital=await generate('增加三个 GPIO，锁定全部走线。',d)
  for(const t of [io,spi,digital]){
    for(const key of ['traces','vias'])for(const o of d.board[key])
      assert.deepEqual(t.board[key].find(a=>a.id===o.id),{...o,locked:true})
    assert.deepEqual(t.board.holes,d.board.holes)
    for(const c of d.board.components){
      const {x,y}=get(t,c.ref)
      assert.deepEqual([x,y],[c.x,c.y])
    }
    assert.equal(t.board.widthMm,57)
    assert.equal(t.board.heightMm,40)
    assert.equal(projectView(t.board,buildEda(t.board)).terminals.nets,routeNets(t))
  }
  function routeNets(t){return new Set(t.board.components.flatMap(c=>c.pads.map(p=>p.net)).filter(Boolean)).size}
  assert.deepEqual(nets(io,'J7'),['GND','AIN0','AIN1'])
  assert.deepEqual(nets(io,'J8'),['PWM1','PWM2','GND'])
  assert.equal(get(io,'J7').x,get(io,'J8').x)
  assert.equal(get(digital,'J10').pads.length,4)
  assert.deepEqual(nets(spi,'J6'),['GND','CS','SCK','MISO','MOSI','3V3'])
  assert.deepEqual(nets(spi,'R2'),['3V3','CS'])
  assert.equal(spi.board.core.pinout.PC0.net,'LED_N')
  assert.equal(spi.board.core.pinout.PC4.net,'CS')
  assert.match(files(spi)['firmware/board.h'],/P_CS .*PC4/)
  assert.ok((await ask('加硬件片选 SPI',d)).unsupported)
  assert.throws(()=>plan({auto:true,spi:2,spiAny:true,adc:2},d),/至少需要/)
})

test('功能输入识别不同角度说法，分开供电、接口电平与串口周期',async()=>{
  const p=await ask('支架偏斜超过20度就声光报警，按键校零，3.3V串口发给电脑，5V供电。')
  assert.ok(p.tilt&&p.zeroKey&&p.uart1&&p.inputV===5&&p.logicV===3.3)
  const s=await ask('桌面倾角仪，按下一个按键进行校准，蜂鸣器提示超过二十度，低于十五度停响，每秒输出数据。')
  assert.ok(s.zeroKey&&s.release===15&&s.releaseStrict&&s.sampleSeconds===1)
  assert.ok((await ask('倾角采集，串口每两秒输出，1个月数据存在板上。')).unsupported)
  assert.ok((await ask('温度超过30°C持续5秒后蜂鸣，5V供电。')).unsupported)
})

test('对照页仅在本地试排，板数据不可变且用户输入被转义',()=>{
  const v={...d,parsed:{intent:request},id:'v1-000000000000',prompt:'<img src="t">'}
  const before=structuredClone(v)
  const result=compareLayout(v,buildEda(v.board))
  const metrics=compareFacts(result)
  assert.ok(metrics.layout.length>metrics.actual.length&&metrics.routing.bends>metrics.actual.bends)
  const html=comparisonPage(v,result)
  assert.match(html,/&lt;img/)
  assert.doesNotMatch(html,/<img|<script|ERC 0/)
  assert.match(html,/固定器件位置和引脚/)
  assert.match(html,/J2 从右往左编号/)
  const ids=Array.from(html.matchAll(/ id="([^"]+)"/g),m=>m[1])
  assert.equal(ids.length,new Set(ids).size)
  assert.deepEqual(v,before)
  assert.throws(()=>compareLayout({...v,parent:'v1-111111111111'},{}),/父子版本对比/)
})

test('两份光绘仅跳过导出时间、未使用的光圈和光圈编号，阻止实际孔位与铜宽变化',()=>{
  const zip=(tool,width=.28,drill=40)=>archive({
    'Gerber_TopLayer.GTL':Buffer.from('G04 EasyEDA Pro v4.1.126, 2026-05-06 10:37:'+tool+'*\n%ADD'+tool+'C,'+width+'*%\n%ADD88C,'+(tool/10)+'*%\nG54D'+tool+'*\nX0Y0D02*\nX100Y0D01*\nM02*'),
    'Drill_PTH_Through.DRL':Buffer.from('X100Y'+drill+'\n')})
  assert.deepEqual(comparePlots(zip(12),zip(19)),{files:2,match:true,changed:[]})
  assert.deepEqual(comparePlots(zip(12),zip(19,.27)).changed,['Gerber_TopLayer.GTL'])
  assert.deepEqual(comparePlots(zip(12),zip(12,.28,44)).changed,['Drill_PTH_Through.DRL'])
  assert.throws(()=>comparePlots(zip(12),zip(12).subarray(5)))
})
