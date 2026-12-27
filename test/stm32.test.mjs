import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign,Conflict} from '../src/planner.mjs'
import {candidates,assignPins,clockFor} from '../src/stm32/config.mjs'
import {byName,pinsFor,devices} from '../src/stm32/catalog.mjs'
import {makeSilk} from '../src/stm32/silk.mjs'
import {stmFiles,stmReport} from '../src/stm32/kit.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {pcbName} from '../src/eda/ground.mjs'
import {records} from '../src/eda/terminals.mjs'
import {id} from '../src/eda/records.mjs'
import {matchesOutline} from '../src/outline.mjs'
import {buildFab,checkFab} from '../src/fab.mjs'
import {fitCheck} from '../src/fit.mjs'
import {generate,readFiles} from '../src/store.mjs'
import {guide} from '../src/guide.mjs'
import {bundle} from '../src/bundle.mjs'
import {pcb,schematic} from '../web/board.js'

const prompts=Array.from((await readFile(new URL('../web/app.js',import.meta.url),'utf8'))
  .matchAll(/\['(?:STM32 核心板|低成本 STM32|多接口 STM32)','(.*?)'\]/g),m=>m[1])
const dense='做一块紧凑的 STM32F103C8T6 最小系统板，3.3 V 直供，内部时钟，保留 SWD，不要串口，I2C、SPI2，4 路 ADC、4 路 PWM、12 个 GPIO，用户按键和 LED。'
async function wish(text,base){
  const prior=base?.spec
  const {intent}=await parseWish(text,{prior,isRevision:!!base})
  assert.deepEqual(validateReply(intent,text,!!base,prior),intent)
  return plan(intent,base)
}
const simple=await wish(prompts[0])
const economy=await wish(prompts[1])
const multi=await wish(prompts[2])
const part=(d,ref)=>d.board.components.find(c=>c.ref===ref)
const pin=(d,n)=>part(d,'U1').pads[n-1]
const nets=(d,r)=>part(d,r)?.pads.map(p=>p.net)
const ready=d=>assert.deepEqual(checkDesign(d.board,d.spec).filter(c=>!c.ok),[])

test('ST 两系列按物理脚号独立建模。每个电源、复位、启动脚都能追到真实器件',()=>{
  assert.equal(prompts.length,3)
  for(const [d,model] of [[simple,'STM32F103C8T6'],[economy,'STM32F030C8T6'],[multi,'STM32F103CBT6']]){
    ready(d)
    const f1=model.startsWith('STM32F1')
    assert.equal(d.spec.mcu,model)
    assert.equal(part(d,'U1').source.mpn,model)
    assert.equal(new Set(pinsFor(byName(model))).size,48)
    assert.equal(part(d,'U1').pads.length,48)
    assert.deepEqual([1,8,9,23,24,35,36,47,48].map(n=>pin(d,n).net),
      ['3V3','GND','3V3','GND','3V3',f1?'GND':null,f1?'3V3':null,'GND','3V3'])
    assert.equal(pin(d,1).name,f1?'VBAT':'VDD')
    assert.equal(pin(d,35).name,f1?'VSS_2':'PF6')
    assert.equal(pin(d,36).name,f1?'VDD_2':'PF7')
    assert.equal(pin(d,20).net,f1?'BOOT1':null)
    assert.equal(!!part(d,'R3'),f1)
    assert.equal(!!part(d,'C3'),f1)
    assert.equal(part(d,'C5').value,f1?'100nF':'10nF')
    assert.deepEqual(nets(d,'J2'),['3V3','SWDIO','SWCLK','GND','NRST'])
    assert.deepEqual([34,37,7,44].map(n=>pin(d,n).net),['SWDIO','SWCLK','NRST','BOOT0'])
    assert.deepEqual(nets(d,'J3'),['3V3','BOOT0'])
    assert.deepEqual(nets(d,'C8'),['NRST','GND'])
    assert.deepEqual(nets(d,'R1'),['3V3','NRST'])
    assert.deepEqual(nets(d,'R2'),['BOOT0','GND'])
    assert.equal(d.board.cornerRadiusMm,2)
    assert.equal(d.board.holes.length,4)
    assert.equal(d.selection.alternatives.length,2)
    assert.ok(d.board.components.every(c=>c.source.mpn&&c.footprint&&c.source.url))
  }
  assert.equal(simple.spec.clock.sysMHz,72)
  assert.deepEqual(nets(simple,'U2'),['5V','GND','5V',null,'3V3'])
  assert.deepEqual(nets(simple,'Y1'),['OSC_OUT','GND','OSC_IN','GND'])
  assert.equal(simple.board.vias.some(v=>v.net.startsWith('OSC_')),false)
  assert.equal(economy.spec.clock.source,'HSI')
  assert.equal(economy.spec.clock.sysMHz,48)
  assert.deepEqual(nets(economy,'J1'),['3V3','GND'])
  for(const r of ['Y1','C11','C12','C9','C10','U2','D1','R6'])assert.equal(part(economy,r),undefined)
  assert.ok(economy.bom.unit<simple.bom.unit)
})

test('不同外设同时生效，不复用同一物理脚，不把 SPI1 连到 SPI2',async()=>{
  assert.equal(multi.board.stm32.device.flashKB,128)
  assert.deepEqual(nets(multi,'J4'),['GND','RX1','TX1'])
  assert.deepEqual(nets(multi,'J9'),['TX2','RX2','GND'])
  assert.deepEqual(nets(multi,'J5'),['3V3','SDA','SCL','GND'])
  assert.deepEqual(nets(multi,'J6'),['GND','CS','SCK','MISO','MOSI','3V3'])
  assert.deepEqual([12,13,25,26,27,28,30,31,41,42,43].map(n=>pin(multi,n).net),
    ['TX2','RX2','CS','SCK','MISO','MOSI','TX1','RX1','KEY_N','SCL','SDA'])
  assert.deepEqual(nets(multi,'J7'),['GND','AIN0','AIN1','AIN2','AIN3'])
  assert.deepEqual(nets(multi,'J8'),['PWM1','PWM2','PWM3','PWM4','GND'])
  assert.deepEqual(nets(multi,'D1'),['LED_N','LED_A'])
  assert.equal(pin(multi,2).net,'LED_N')
  const other=await wish('STM32，72 MHz，两路串口和 SPI1，4 路 ADC，4 路 PWM，8 个 GPIO，5 V。')
  ready(other)
  assert.deepEqual([14,15,16,17].map(n=>pin(other,n).net),['CS','SCK','MISO','MOSI'])
  for(const d of [multi,other]){
    const io=d.board.stm32.ports.flatMap(p=>p.signals).filter(s=>!['GND','3V3','5V'].includes(s))
    assert.equal(new Set(io).size,io.length)
    for(const net of io)assert.equal(part(d,'U1').pads.filter(p=>p.net===net).length,1)
    const timers=Object.values(d.board.stm32.pinout).filter(p=>p.net.startsWith('PWM')).map(p=>p.role)
    assert.equal(new Set(timers).size,4)
  }
})

test('紧凑板增加北侧 GPIO 排针，按需释放 JTAG，保留 SWD',async()=>{
  const d=await wish(dense)
  ready(d)
  assert.equal(nets(d,'J10').length+nets(d,'J11').length-2,12)
  assert.ok(part(d,'J11').y<part(d,'U1').y)
  assert.equal(pin(d,40).net,'PB4')
  assert.deepEqual([34,37].map(n=>pin(d,n).net),['SWDIO','SWCLK'])
  const files=stmFiles(d.board,d.spec)
  assert.match(files['firmware/board.h'],/SWD_ONLY 1u/)
  assert.match(files['pinout.csv'],/SWJ_CFG=010/)
  assert.match(stmReport(d).join('\n'),/保留 SWD/)
  assert.doesNotThrow(()=>buildEda(d.board))
})

test('从真实时钟树、Flash、SRAM、成本、系列和板框约束中选主控',async()=>{
  const [f0,f1]=devices
  assert.equal(clockFor(f0,{clockMHz:72}),null)
  assert.equal(clockFor(f1,{clockMHz:72,oscillator:'hsi'}),null)
  assert.equal(clockFor(f1,{clockMHz:64,oscillator:'hsi'}).multiplier,16)
  assert.equal(clockFor(f1,{clockMHz:72}).apb1Divider,2)
  assert.equal(clockFor(f1,{clockMHz:8}).pll,false)
  const options=t=>candidates({stm32:true,...t},null,{cornerRadiusMm:2}).choices
  assert.deepEqual(options({flashKB:128}).map(r=>r.d.model),['STM32F103CBT6'])
  assert.equal(options({economy:true,ramKB:16})[0].d.model,'STM32F103C8T6')
  assert.equal(options({family:'F030'})[0].d.core,'M0')
  const choice=await wish('STM32 最小系统，预算 18 元，不要外部晶振。')
  assert.equal(choice.spec.mcu,'STM32F030C8T6')
  assert.ok(choice.bom.unit<=18)
  assert.throws(()=>assignPins({...multi.spec,gpio:12,adc:4,pwm:4}),/冲突/)
})

test('中文数量、接口序号、否定、板框与数字间的空格不能串位',async()=>{
  const read=async s=>(await parseWish(s)).intent
  assert.deepEqual(await read('STM32 2个串口 1个SPI 1个I2C 4个PWM 4个ADC 12个通用IO'),
    {stm32:true,uart1:true,uart2:true,spi:2,i2c:true,adc:4,pwm:4,gpio:12})
  assert.deepEqual(await read('STM32 F103 72 MHz，5v转3.3V 带SWD下载口 晶振8M 串口1 串口2 IIC SPI 4路PWM 4路ADC 12个GPIO'),
    {stm32:true,family:'F103',clockMHz:72,inputV:5,oscillator:'hse',uart1:true,uart2:true,spi:2,i2c:true,adc:4,pwm:4,gpio:12})
  assert.deepEqual(await read('STM32，USART1 2路PWM，ADC四路，板框长70宽50，圆角R2.5'),
    {stm32:true,uart1:true,pwm:2,adc:4,widthMm:70,heightMm:50,cornerRadiusMm:2.5})
  assert.deepEqual(await read('STM32，48 MHz，片内时钟 8 MHz，无需外部晶振，不要串口、LED 和按键。'),
    {stm32:true,oscillator:'hsi',clockMHz:48,uart1:false,uart2:false,statusLed:false,userKey:false})
  const d=await wish('低成本 STM32，UART2，极简版。')
  assert.deepEqual(d.board.stm32.ports.map(p=>p.ref),['J1','J2','J3','J9'])
  const d2=await wish('再加一个串口1。',d)
  assert.ok(part(d2,'J4')&&part(d2,'J9'))
  assert.equal((await parseWish('再加两路ADC',{isRevision:true,prior:economy.spec})).intent.adc,4)
  assert.equal((await parseWish('减少一路PWM',{isRevision:true,prior:multi.spec})).intent.pwm,3)
})

test('不静默换芯片、忽略指标或用排针代替未支持的硬件',async()=>{
  for(const text of ['STM32F407VET6','STM32F103C6T6','STM32F030 72MHz','STM32F103C8T6，128 KB Flash',
    'STM32 72 MHz，内部时钟','STM32 外部25MHz晶振','STM32 96 KB SRAM','STM32 2MB Flash',
    'STM32 12V供电','STM32 5V电平串口','STM32 5V 上拉 I2C','STM32 要测0至5V的ADC',
    'STM32 不要SWD','STM32 不要安装孔','STM32 4个串口','STM32 两组SPI','STM32 SPI3',
    'STM32 11路ADC','STM32 17个PWM','STM32 十三个GPIO','STM32 引出所有GPIO',
    'STM32 只用PA9做PWM','STM32，要两颗用户LED','STM32 低功耗小于1uA','STM32 土壤湿度监测',
    'STM32带RS485','STM32板载ST-Link','STM32 USB下载','STM32 继电器','STM32 还要WiFi',
    'STM32 3.3V和5V双供电','STM32 4层板','STM32 主控尺寸20×10 mm','STM32预算1元']){
    await assert.rejects(wish(text),Error,text)
  }
  const {intent}=await parseWish(prompts[0])
  assert.throws(()=>validateReply({...intent,clockMHz:32},prompts[0]),/模型结果/)
  assert.throws(()=>validateReply({...intent,arbitraryPin:'PB7'},prompts[0]),/模型结果/)
  assert.throws(()=>plan({stm32:true,usb:true}),Conflict)
  assert.throws(()=>plan({stm32:true,controller:'xiao'}),Conflict)
  assert.throws(()=>plan({stm32:true},null,{schema:4}),/不支持 STM32/)
})

test('真实工程、丝印、双层及装配输出统一使用贴片尺寸、物理脚号与圆角板框',()=>{
  for(const {board} of [simple,economy,multi]){
    const files=buildEda(board)
    const view=projectView(board,files)
    const pads=board.components.flatMap(c=>c.pads)
    const smd=pads.filter(p=>p.smd).length
    assert.deepEqual(view.terminals,{pins:pads.length,nc:pads.filter(p=>!p.net).length,nets:new Set(pads.map(p=>p.net).filter(Boolean)).size})
    const items=records(files[pcbName]).get(id('pcb'))
    assert.equal(items.filter(r=>r.kind==='VIA').length,board.vias.length)
    assert.ok(matchesOutline(board,items.filter(r=>r.kind==='POLY'&&r.layerId===11)))
    const g=makeSilk(board)
    assert.ok(board.components.every(c=>g.get(c.ref).label))
    assert.ok(g.get('board').labels.some(l=>l.value==='WISHPCB'))
    const fab=buildFab(board)
    assert.equal(fab['WishPCB.GTP'].match(/D03\*/g).length,smd)
    assert.equal(fab['WishPCB.GKO'].match(/G02X/g).length,4)
    assert.match(fab['README.txt'],/禁止用于生产/)
    const fit=fitCheck(board)
    assert.match(fit['fit-check.pdf'].toString(),/4x R2/)
    for(const graphic of [pcb(board,'all','',null,'GND',view),schematic(board,'','',view),fab['assembly.svg'],fit['fit-check.svg']]){
      assert.doesNotMatch(graphic,/NaN|Infinity|undefined/)
    }
  }
})

test('故障注入能发现脚号串网、切断过孔、断开的端口、短路、打孔侵入和错误时钟布线',()=>{
  for(const [change,id] of [
    [b=>{b.components[0].pads[34].net='3V3'},'rails'],
    [b=>{b.components.find(c=>c.ref==='R4').value='47K'},'mapped'],
    [b=>{b.traces=b.traces.filter(t=>t.net!=='TX1')},'mixed-nets'],
    [b=>{b.vias=b.vias.filter(v=>v.net==='GND')},'mixed-nets'],
    [b=>{b.traces.find(t=>t.net==='OSC_IN').layer='bottom'},'frequency'],
    [b=>{b.vias[0].x=b.holes[0].x;b.vias[0].y=b.holes[0].y},'mixed-clearance'],
    [b=>{b.traces.find(t=>t.net==='TX1').net='3V3'},'mixed-clearance'],
    [b=>{b.traces[1].id=b.traces[0].id},'mixed-clearance']
  ]){
    const b=structuredClone(multi.board)
    change(b)
    assert.ok(checkDesign(b,multi.spec).some(c=>c.id===id&&!c.ok),id)
    if(id.startsWith('mixed-')){
      assert.ok(checkFab(b).some(c=>!c.ok))
      assert.throws(()=>buildFab(b))
    }
  }
})

test('锁定主控、晶体、SWD、全线和过孔后只加 PWM 并改圆角，冲突改版不能污染父版',async()=>{
  const original=structuredClone(simple)
  const child=await wish('锁定主控和 J2、Y1，锁定所有现有走线，增加一路 PWM，板框四角改为 R3。',simple)
  assert.deepEqual(simple,original)
  for(const ref of ['U1','J2','Y1'])assert.equal(part(child,ref).locked,true,ref)
  assert.deepEqual(nets(child,'J8'),['PWM1','GND'])
  assert.equal(child.board.cornerRadiusMm,3)
  assert.equal(child.board.widthMm,original.board.widthMm)
  for(const key of ['traces','vias'])for(const row of simple.board[key]){
    assert.deepEqual(child.board[key].find(q=>q.id===row.id),{...row,locked:true})
  }
  const rev=await wish('板框改成圆角 R1.5。',child)
  assert.deepEqual(rev.board.traces,child.board.traces)
  assert.deepEqual(rev.board.vias,child.board.vias)
  assert.equal(rev.board.cornerRadiusMm,1.5)
  await assert.rejects(wish('换成 STM32F103CBT6，128 KB Flash。',child),/锁定/)
  await assert.rejects(wish('改为片内时钟，48MHz。',child),/锁定/)
  await assert.rejects(wish('去掉串口和 LED。',child),/锁/)
  await assert.rejects(wish('把板框缩到 60 × 44 mm。',child),/尺寸/)
  const unlocked=await wish('改成 3.3 V 直供。',simple)
  assert.equal(part(unlocked,'U2'),undefined)
  assert.deepEqual(nets(unlocked,'J1'),['3V3','GND'])
  await assert.rejects(wish('改成 3.3 V 直供。',child),/锁/)
  assert.equal(part(unlocked,'J1').x,part(simple,'J1').x)
  assert.deepEqual(simple,original)
})

test('按实际配置交付接线表、裸机时钟、存储映射和样板检查工具',async()=>{
  const v=await wish('低成本 STM32，不用外部晶振，3.3V 直供，只要最小系统。')
  for(const d of [simple,economy,multi,v]){
    const out=stmFiles(d.board,d.spec)
    const header=out['firmware/board.h'],link=out['firmware/stm32.ld']
    const {device,clock,ports}=d.board.stm32
    assert.equal(out['mcu-pins.csv'].trim().split('\n').length,49)
    assert.equal(out['pinout.csv'].trim().split('\n').length,1+ports.reduce((n,p)=>n+p.signals.length,0))
    assert.ok(header.includes('#define TARGET_HZ '+clock.sysMHz+'000000u'))
    assert.ok(header.includes('#define STATUS_LED '+Number(d.spec.statusLed)+'u'))
    assert.ok(link.includes('0x08000000, LENGTH = '+device.flashKB+'K'))
    assert.ok(link.includes('0x20000000, LENGTH = '+device.ramKB+'K'))
    assert.deepEqual(JSON.parse(out['clock.json']),clock)
    assert.ok(out['firmware/BUILD.md'].includes(device.core==='M0'?'cortex-m0':'cortex-m3'))
    assert.doesNotMatch(stmReport(d).join('\n'),/undefined|NaN|MicroPython/)
  }
  assert.equal(v.board.stm32.ports.length,3)
  assert.match(stmFiles(v.board,v.spec)['firmware/board.h'],/#define TX_USART 0u/)
})

test('离线保存、工作台、归档与预览独立于专业版，无原生凭据时禁止标成复验通过',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wishpcb-stm-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const opt={dir,copper:false,verify:async()=>({available:false,detail:'本地测试'})}
  const v=await generate({prompt:prompts[0]},opt)
  const files=await readFiles(v,dir)
  assert.equal(v.copper.filled,false)
  for(const path of ['pinout.csv','mcu-pins.csv','clock.json','firmware/board.h','firmware/bringup.c','firmware/stm32.ld','firmware/BUILD.md',
    'WishPCB/WishPCB.eprj3','WishPCB/sch/Schematic1/P1.esch2','WishPCB/pcb/PCB1.epcb2','report.md','fit-check.pdf']){
    assert.ok(files[path]?.length>30,path)
  }
  assert.doesNotMatch(guide(v,files),/undefined|NaN|MicroPython/)
  const pack=await bundle(v,opt)
  assert.ok(Buffer.isBuffer(pack.zipped))
  assert.equal(pack.native,false)
  await assert.rejects(bundle(v,{...opt,requireNative:true}))
})

const loggerText='做一块 STM32 温度记录板，5 V 输入，主频 72 MHz，板载测温，每 5 分钟记录一次，断电保存 7 天，带串口、用户按键和 LED。'
test('板载 TMP75 与 AT24C 各有独立去耦，先算记录需求再选存储器',async()=>{
  const d=await wish(loggerText)
  ready(d)
  const a=d.spec.accessories
  assert.deepEqual(a,{thermometer:true,memory:'AT24C256C-SSHL-T',capacityKB:32,page:64,
    records:2016,slots:2048,intervalS:300,historyHours:168})
  assert.deepEqual(nets(d,'U3'),['SDA','SCL','ALERT_N','GND','GND','GND','GND','3V3'])
  assert.deepEqual(nets(d,'U4'),['GND','GND','GND','GND','SDA','SCL','GND','3V3'])
  assert.deepEqual(nets(d,'C13'),['3V3','GND'])
  assert.deepEqual(nets(d,'C14'),['3V3','GND'])
  for(const n of ['U3','U4']){
    const pads=part(d,n).pads
    assert.ok(pads.every(p=>p.smd&&p.width===1.55&&p.height===.6))
    assert.ok(Math.abs(pads[7].x-pads[0].x-5.4)<.001)
    assert.ok(Math.abs(pads[1].y-pads[0].y-1.27)<.001)
  }
  const files=buildEda(d.board)
  const view=projectView(d.board,files)
  assert.equal(view.sheet.height,1355)
  assert.ok(view.sheet.groups.every(group=>!group.bounds||group.bounds[3]<view.sheet.height))
  assert.match(schematic(d.board,'','',view),/0x48/)
  assert.match(schematic(d.board,'','',view),/0x50/)
  const kit=stmFiles(d.board,d.spec)
  assert.match(kit['firmware/board.h'],/EEPROM_BYTES 32768u/)
  assert.match(kit['firmware/board.h'],/LOG_INTERVAL_S 300u/)
  assert.match(kit['firmware/bringup.c'],/#define WISH_LOG_ENABLE 0/)
  assert.ok(kit['firmware/logger.h']&&kit['firmware/i2c.h']&&kit['firmware/readlog.py'])
  const damaged=structuredClone(d.board)
  damaged.components.find(c=>c.ref==='U4').pads[6].net='3V3'
  assert.ok(checkDesign(damaged,d.spec).some(c=>c.id==='aux'&&!c.ok))
  const longer=await wish('锁定 U1 和所有走线，延长到两周。',d)
  assert.equal(longer.spec.accessories.records,4032)
  assert.equal(longer.spec.accessories.capacityKB,64)
  assert.equal(part(longer,'U4').source.mpn,'AT24C512C-SSHM-T')
  assert.deepEqual(longer.board.traces,d.board.traces.map(t=>({...t,locked:true})))
  assert.deepEqual(longer.board.vias,d.board.vias.map(t=>({...t,locked:true})))
  await assert.rejects(wish('锁定 U4，延长到两周。',d),/锁定/)
  await assert.rejects(wish('改为每分钟记录一次，保存7天。',d),/161280 字节/)
  assert.equal(part(d,'U4').source.mpn,'AT24C256C-SSHL-T')
})

test('测温、单独扩存和自动记录可拆分。容量、页长、总线和日志限制要独立生效',async()=>{
  const small=await wish('低成本 STM32 温度记录仪，每 10 分钟记录一次，保留一天，3.3 V 直供。')
  assert.equal(small.spec.accessories.capacityKB,8)
  assert.equal(small.spec.accessories.page,32)
  assert.equal(small.spec.mcu,'STM32F030C8T6')
  const plain=await wish('取消温度记录，去掉 EEPROM。',small)
  assert.ok(part(plain,'U3')&&!part(plain,'U4')&&!part(plain,'C14'))
  const kit=stmFiles(plain.board,plain.spec)
  assert.ok(kit['firmware/i2c.h']&&!kit['firmware/logger.h'])
  const mem=await wish('STM32 最小系统板，要 256 Kbit EEPROM。')
  assert.equal(mem.spec.accessories.capacityKB,32)
  assert.equal(mem.spec.accessories.page,64)
  assert.equal(part(mem,'U3'),undefined)
  assert.ok(part(mem,'U4')&&part(mem,'J5'))
  const key='STM32 低成本，板载测温，每 5 分钟写入一次，保留一周。'
  const known=(await parseWish(key)).intent
  assert.equal(known.intervalS,300)
  assert.equal(known.historyHours,168)
  assert.throws(()=>validateReply({...known,historyHours:12},key),/模型结果/)
  for(const text of ['STM32 需要 128 KB EEPROM','STM32 用 AT24C64D 测温，每5分钟记录一次，保留一周',
    'STM32 需要测温，不要 I2C','STM32 温度记录仪，不要 EEPROM','STM32 两个温度传感器',
    'STM32 需要温度控制，40℃ 报警','STM32 实时时钟温度记录','STM32 外接温度探头',
    'STM32 4 路 ADC，记录数据，保存一周','STM32 TMP75，24LC512存储','STM32 需要 EEPROM，采用 AT24C1024']){
    await assert.rejects(wish(text),Error,text)
  }
})

test('区分主频上限、下限和精确频率。允许合法整数倍频，不能静默接近指定值',async()=>{
  const low=await wish('低成本 STM32，主频不低于 50 MHz，最高主频 64 MHz，不要外部晶振。')
  assert.equal(low.spec.mcu,'STM32F103C8T6')
  assert.equal(low.spec.clock.sysMHz,64)
  assert.equal(low.spec.clock.source,'HSI')
  const cheaper=await wish('STM32 主频不超过 50 MHz，成本优先。')
  assert.equal(cheaper.spec.mcu,'STM32F030C8T6')
  assert.equal(cheaper.spec.clock.sysMHz,48)
  assert.equal((await wish('改成主频 40MHz。',low)).spec.clock.sysMHz,40)
  await assert.rejects(wish('STM32，主频 50 MHz。'),/指定时钟/)
  await assert.rejects(wish('STM32，主频最低 70 MHz，不超过64MHz。'),/主频范围/)
  await assert.rejects(wish('STM32，选 SPI 或者 I2C。'),/二选一/)
  assert.equal((await parseWish('STM32温度记录，10分钟一次，保存7天。')).intent.intervalS,600)
})

test('不同语序、数量单位和空格不能把主频、端口和记录周期吞掉',async()=>{
  const read=async s=>(await parseWish(s)).intent
  const counts={stm32:true,adc:4,pwm:2,gpio:6}
  for(const phrase of ['ADC输入四路、PWM输出两路、GPIO留6个','ADC 4 路 PWM 2 路 GPIO 6 个',
    'ADC×4，PWM×2，GPIO×6','4个模拟量采集通道，PWM输出2路，GPIO预留六根']){
    assert.deepEqual(await read('STM32，'+phrase),counts,phrase)
  }
  assert.deepEqual(await read('STM32两个串口，ADC 和 PWM 各四路，留6个 GPIO'),
    {...counts,pwm:4,uart1:true,uart2:true})
  assert.deepEqual(await read('STM32，48MHz内部时钟，3.3V，只保留SWD，GPIO都不要，USB口也不用。'),
    {stm32:true,bare:true,inputV:3.3,oscillator:'hsi',clockMHz:48,gpio:0})
  assert.deepEqual(await read('STM32 7天记录温度，每5分钟一次'),
    {stm32:true,thermometer:true,historyHours:168,intervalS:300,logging:true})
  assert.deepEqual((await parseWish('再加一路串口',{isRevision:true,prior:simple.spec})).intent,{stm32:true,uart2:true})
  for(const text of ['68MHz内部时钟','两个状态灯','两路独立LED','ADC输出2路','PWM输入4路','ADC4 PWM2 GPIO6','SPI1两路','6路数字输入'])
    await assert.rejects(wish('STM32，'+text),Error,text)
})

test('固定四个安装孔，按需求选择直径，装配、孔径、板框和排针均独立校核',async()=>{
  const bare=await wish('低成本 STM32，内部时钟，3.3V，极简版，四角各一个Φ3.2mm的安装孔，60×45mm，板框圆角 R2。')
  assert.equal(bare.spec.drillMm,3.2)
  assert.deepEqual(bare.board.holes.map(p=>[p.x,p.y,p.drill]),[[3.25,3.25,3.2],[56.75,3.25,3.2],[3.25,41.75,3.2],[56.75,41.75,3.2]])
  assert.deepEqual(bare.board.stm32.ports.map(p=>p.ref),['J1','J2','J3'])
  assert.ok(checkFab(bare.board).every(c=>c.ok))
  const fab=buildFab(bare.board)
  assert.match(fab['WishPCB-NPTH.drl'].toString(),/C3\.2/)
  const damaged=structuredClone(bare.board)
  damaged.holes[1].drill=3
  assert.ok(checkFab(damaged).some(c=>!c.ok))
  await assert.rejects(wish('安装孔改为 2.7 mm。',bare),/安装孔已锁定/)
  for(const [phrase,drill] of [['4×Φ3.2mm安装孔',3.2],['安装孔直径3mm',3],['四个2.5毫米螺丝孔',2.5],
    ['4个非金属化安装孔，孔径2.2 mm',2.2],['4个安装孔 64×48mm，孔径Ø2.7mm',2.7]]){
    const d=await wish('低成本 STM32，3.3V，极简版，'+phrase)
    assert.ok(d.board.holes.every(h=>h.drill===drill),phrase)
  }
  for(const bad of ['两个安装孔','安装孔4mm','开M3安装孔','三个螺丝孔','不装安装孔','安装孔间距为 50 mm'])
    await assert.rejects(wish('STM32，'+bad),Error,bad)
})
