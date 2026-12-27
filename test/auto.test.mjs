import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {measures} from '../src/metrics.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {families} from '../src/auto/catalog.mjs'
import {climateClear} from '../src/auto/sensors.mjs'
import {projectView} from '../src/eda/view.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {pcbName} from '../src/eda/ground.mjs'
import {candidatePanel,corePanel,pwmFrame,triggered} from '../web/core.js'
import {examples} from '../scripts/auto-benchmark.mjs'

const sample=name=>examples.find(e=>e.name===name).prompt
const ref=(v,key)=>v.board.components.find(c=>c.ref===key)
const nets=(v,key)=>ref(v,key).pads.map(p=>p.net)
const pins=v=>(v.board.core??v.board.stm32).pinout
const kit=v=>coreFiles(v.board,v.spec)
const constants=v=>kit(v)['firmware/board.h']
async function request(prompt,base){
  const {intent}=await parseWish(prompt,{prior:base?.spec,isRevision:!!base})
  assert.deepEqual(validateReply(intent,prompt,!!base,base?.spec),intent)
  return intent
}
async function design(prompt,base){
  const v=plan(await request(prompt,base),base)
  assert.ok(v.spec.auto&&v.checks.every(c=>c.ok)&&checkFab(v.board).every(c=>c.ok))
  assert.deepEqual(v.selection.candidates.map(c=>c.model),families.map(d=>d.model))
  assert.deepEqual(v.selection.candidates.filter(c=>c.state==='selected').map(c=>c.model),[v.spec.mcu])
  assert.equal(v.selection.alternatives.length,5)
  assert.equal(v.board.cornerRadiusMm,v.spec.cornerRadiusMm)
  return v
}
function damaged(v,edit){
  const copy=structuredClone(v)
  edit(copy)
  assert.ok(checkDesign(copy.board,copy.spec).some(c=>!c.ok),'损坏的配置应拒绝')
}

test('旧版拒绝的 STM32 需求由新规划器实际完成引脚、布线和自检配置',async()=>{
  const three=await design('STM32 3个串口')
  assert.deepEqual(nets(three,'J13'),['TX3','RX3','GND'])
  assert.equal(measures(three).uart.value,3)
  assert.match(constants(three),/#define HAS_UART3 1/)
  const adc=await design('STM32 8路ADC')
  assert.equal(Object.values(pins(adc)).filter(p=>p.role.startsWith('ADC_IN')).length,8)
  assert.match(constants(adc),/#define ADC_COUNT 8/)
  const pwm=await design('STM32 5个PWM')
  assert.equal(pwm.spec.expander.count,5)
  assert.equal(ref(pwm,'U7').pads.length,28)
  const room=await design('STM32 温湿度监测')
  assert.equal(ref(room,'U6').value,'DHT20')
  assert.equal(room.spec.uart1,true)
  assert.match(constants(room),/#define HAS_DHT20 1/)
  for(const v of [three,adc,pwm,room]){
    const view=projectView(v.board,buildEda(v.board))
    assert.equal(view.terminals.pins,v.board.components.flatMap(c=>c.pads).length)
  }
})

test('以占用量分配串口，只有未指定编号时才能绕开 PA2 和 PA3',async()=>{
  const v=await design(sample('remap'))
  assert.equal(v.spec.mcu,'STM32F103C8T6')
  assert.ok(v.spec.serialRemap&&v.spec.uart1&&v.spec.uart3&&!v.spec.uart2)
  assert.equal(ref(v,'J9'),undefined)
  assert.equal(pins(v).PB10.net,'TX3')
  assert.equal(pins(v).PB11.net,'RX3')
  for(const p of ['PA2','PA3'])assert.match(pins(v)[p].net,/^AIN/)
  assert.match(constants(v),/#define ADC_COUNT 10/)
  await assert.rejects(design('10路12位ADC、串口1和USART2'),/冲突/)
  damaged(v,d=>{d.spec.uart3=false})
  damaged(v,d=>{ref(d,'U1').pads[20].net='GND'})
})

test('同一需求由数量、端口、主频、存储和物料约束共同筛选',async()=>{
  const compact=await design(sample('economy'))
  assert.equal(compact.spec.mcu,'CH32V003F4P6')
  assert.ok(!ref(compact,'U2'))
  assert.deepEqual(nets(compact,'J2'),['3V3','SWIO','GND','NRST'])
  assert.equal(pins(compact).PD1.net,'SWIO')
  assert.equal(pins(compact).PD7.net,'NRST')
  assert.ok(!compact.spec.expander)
  assert.match(constants(compact),/#define PWM_COUNT 2/)
  const st=await design(sample('dual'))
  assert.equal(st.spec.mcu,'STM32F103C8T6')
  assert.equal(st.spec.clock.sysMHz,72)
  assert.equal(st.spec.gpio,8)
  assert.equal(st.spec.logicV,3.3)
  assert.ok(st.selection.candidates.find(c=>c.model==='CH32V003F4P6').reason.includes('串口'))
  assert.match(candidatePanel(st.selection),/STM32F103CBT6/)
  damaged(compact,d=>{d.spec.requirements.clockMinMHz=72})
  damaged(compact,d=>{ref(d,'C1').value='1pF'})
  damaged(compact,d=>{ref(d,'J2').pads.reverse()})
})

test('同电平和存储约束匹配 AVR，锁住所有走线仍可换成同封装的低容量主控',async()=>{
  const v=await design(sample('calibration'))
  assert.equal(v.spec.mcu,'ATmega328P-AU')
  assert.equal(v.spec.logicV,5)
  assert.deepEqual(nets(v,'J2'),['MISO','5V','SCK','MOSI','NRST','GND'])
  assert.equal(ref(v,'U4'),undefined)
  assert.ok(v.spec.parameters.internal&&v.spec.parameters.bytes===900)
  assert.match(constants(v),/#define PARAM_INTERNAL 1/)
  const low=await design(sample('smaller'),v)
  assert.equal(low.spec.mcu,'ATmega168PA-AU')
  assert.ok(low.delta<0&&low.spec.parameters.bytes===400)
  assert.deepEqual(low.board.traces,v.board.traces.map(t=>({...t,locked:true})))
  assert.ok(v.board.traces.every(t=>!t.locked))
  await assert.rejects(design('锁定 U1，校准参数改为 900 字节。',low),/锁定|冲突/)
  damaged(low,d=>{d.spec.parameters.bytes=900})
})

test('供电、阈值、记录与模拟输入改版，保留父版原始条件和孔位',async()=>{
  const v=await design(sample('greenhouse')),s=v.spec
  const captured=structuredClone(v)
  assert.equal(s.mcu,'CH32V003F4P6')
  assert.deepEqual(nets(v,'U5'),['SCL','3V3','GND','SDA'])
  assert.deepEqual(nets(v,'U6'),['3V3','SDA','GND','SCL'])
  assert.deepEqual(nets(v,'Q1'),['GATE','GND','BZ_N'])
  assert.deepEqual(nets(v,'D3'),['5V','BZ_N'])
  assert.ok(!ref(v,'U3'))
  assert.ok(s.accessories.records===2016&&s.accessories.capacityKB===32)
  assert.deepEqual([85,86,79,70,69.9].reduce((trace,n)=>[...trace,triggered(s.alarm,n,trace.at(-1))],[]),[false,true,true,true,false])
  assert.match(constants(v),/#define RESET_VALUE \(699L\)/)
  const w=await design(sample('weeks'),v)
  const t=await design(sample('threshold'),w)
  assert.ok(w.spec.accessories.capacityKB===64&&w.spec.accessories.records===4032)
  assert.equal(ref(w,'U4').value,'AT24C512C')
  assert.equal(t.spec.alarm.trip,80)
  assert.equal(t.spec.alarm.release,65)
  assert.equal(triggered(t.spec.alarm,65,true),false)
  assert.match(constants(t),/#define RESET_VALUE \(650L\)/)
  assert.match(constants(t),/#define TRIP_VALUE \(800L\)/)
  assert.deepEqual(t.board.traces,v.board.traces.map(x=>({...x,locked:true})))
  assert.deepEqual(t.board.vias,w.board.vias)
  assert.ok(ref(t,'U1').locked&&ref(t,'J2').locked)
  await assert.rejects(design(sample('upgrade'),w),/锁定|锁线|冲突/)
  const more=await design(sample('upgrade'),v)
  assert.equal(more.spec.mcu,'STM32F030C8T6')
  assert.equal(more.spec.adc,2)
  assert.equal(more.spec.requirements.adcBits,12)
  assert.deepEqual(more.spec.alarm,s.alarm)
  assert.deepEqual(more.board.holes,v.board.holes)
  assert.equal(more.spec.accessories.records,s.accessories.records)
  assert.deepEqual(v,captured)
  const quiet=await design('去掉蜂鸣器，保留湿度报警和状态灯。',v)
  for(const id of ['BZ1','Q1','D3','R10','R11'])assert.equal(ref(quiet,id),undefined)
  assert.equal(quiet.spec.alarm.trip,85)
  assert.ok(quiet.spec.statusLed)
  damaged(v,d=>{ref(d,'D3').pads.reverse()})
  damaged(more,d=>{ref(d,'U4').pads[1].net='3V3'})
})

test('温湿度精度选择、贴片焊盘、铜区和驱动按同一设计更新',async()=>{
  const v=await design(sample('slim'))
  assert.equal(v.spec.humidityPart,'SHT40')
  assert.equal(v.selection.humidity.filter(c=>c.eligible).length,2)
  assert.equal(ref(v,'U6').source.mpn,'SHT40-AD1B-R2')
  assert.deepEqual(nets(v,'U6'),['SDA','SCL','3V3','GND'])
  assert.equal(ref(v,'U6').mount,'SMD')
  assert.ok(ref(v,'U6').pads.every(p=>p.smd&&p.width===.5&&p.height===.3))
  assert.equal(v.board.ground.keepouts.find(z=>z.name==='U6').width,2.25)
  assert.equal(v.board.cornerRadiusMm,3)
  assert.ok(climateClear(v.board))
  assert.match(buildEda(v.board)[pcbName].toString(),/"name":"U6"/)
  assert.match(corePanel(v,''),/0x44/)
  assert.match(constants(v),/#define HAS_SHT4X 1/)
  assert.match(constants(v),/#define HAS_DHT20 0/)
  assert.match(constants(v),/#define SAMPLE_MS 1000UL/)
  const change=await design(sample('sensitive'),v)
  assert.deepEqual(change.board.traces,v.board.traces.map(t=>({...t,locked:true})))
  assert.equal(ref(change,'U6').source.mpn,'SHT45-AD1B-R2')
  assert.equal(change.selection.humidity.filter(c=>c.eligible).length,1)
  assert.equal(measures(change).typicalRh.value,1)
  assert.equal(measures(change).typicalTemperature.value,.1)
  const {x,y}=ref(v,'U6')
  for(const layer of ['top','bottom']){
    const bad=structuredClone(v.board)
    bad.traces.push({id:'bad',net:'GND',layer,width:.18,points:[[x-1,y],[x+1,y]]})
    assert.equal(climateClear(bad),false)
  }
  damaged(v,d=>{d.board.ground.keepouts.pop()})
  damaged(v,d=>{d.spec.humidityPart='SHT45'})
  const timed=await design(sample('weather'))
  assert.equal(timed.spec.sampleSeconds,1)
  assert.equal(timed.spec.accessories.intervalS,300)
  assert.equal(timed.spec.accessories.capacityKB,32)
  assert.equal(timed.spec.humidityPart,'SHT45')
  assert.match(constants(timed),/#define LOG_INTERVAL_MS 300000UL/)
  assert.match(constants(timed),/#define SAMPLE_MS 1000UL/)
})

test('参数优先比较整板估价，强制片内或已占用外部存储时改变策略',async()=>{
  const external=await design(sample('storage'))
  assert.equal(external.spec.mcu,'CH32V003F4P6')
  assert.ok(!external.spec.parameters.internal&&external.spec.parameters.bytes===900)
  assert.equal(external.spec.accessories.capacityKB,8)
  assert.ok(kit(external)['firmware/parameters.h'])
  const native=await design('串口，掉电保存 900 字节校准参数，要求片内 EEPROM。')
  assert.ok(native.spec.parameters.internal)
  assert.equal(native.spec.mcu,'ATmega328P-AU')
  assert.equal(ref(native,'U4'),undefined)
  const both=await design('温湿度记录板，每5分钟记录，保存7天，断电保存900字节校准参数，串口输出。')
  assert.ok(both.spec.parameters.internal)
  assert.equal(both.spec.accessories.capacityKB,32)
  assert.ok(kit(both)['firmware/records.h']&&kit(both)['firmware/parameters.h'])
  const huge=await design(sample('profiles'))
  assert.equal(huge.spec.mcu,'STM32F030C8T6')
  assert.equal(huge.spec.parameters.bytes,12288)
  assert.equal(huge.spec.accessories.capacityKB,32)
})

test('串口调节 16 路占空比，标称频率改版沿用铜线，复位默认禁用输出',async()=>{
  const v=await design(sample('duty'))
  assert.equal(v.spec.expander.requestedHz,200)
  assert.equal(v.spec.expander.prescale,30)
  assert.equal(ref(v,'U7').source.mpn,'PCA9685PW,118')
  assert.equal(ref(v,'U7').pads[22].net,'OE_N')
  assert.deepEqual(nets(v,'R12'),['OE_N','3V3'])
  assert.deepEqual([...nets(v,'J8'),...nets(v,'J12')].filter(n=>n!=='GND'),Array.from({length:16},(_,i)=>'PWM'+(i+1)))
  assert.equal(pwmFrame(1,2048),'@01=2048*80')
  assert.equal(pwmFrame(17,0),'')
  assert.equal(pwmFrame(0,1),'')
  assert.equal(pwmFrame(2,4097),'')
  assert.match(kit(v)['firmware/pwmctl.py'],/CHANNELS = 16/)
  const f=await design(sample('frequency'),v)
  assert.equal(f.spec.expander.prescale,5)
  assert.equal(measures(f).pwmFrequency.value,1017.25)
  assert.deepEqual(f.board.traces,v.board.traces.map(t=>({...t,locked:true})))
  assert.match(constants(f),/#define PRE_SCALE 5/)
  damaged(v,d=>{ref(d,'R12').pads[1].net='GND'})
  damaged(f,d=>{d.spec.expander.prescale=1})
})

test('口语表达保留方向、负温度、小数和中文百分比，未提型号时不强行指定主控',async()=>{
  const items=[
    ['温度低于零下五度就响，回升到三度后停止','temperature','low',-5,3],
    ['温度超过三十五点五度就叫，降到三十度关掉。','temperature','high',35.5,30],
    ['湿度大于百分之八十就响，降到百分之七十停止，按键静音。','humidity','high',80,70],
    ['仓库光照低于 100 勒克斯时发出提示音，150 勒克斯时停止。','light','low',100,150],
  ]
  for(const [s,metric,direction,trip,release] of items){
    const t=await request(s)
    assert.deepEqual([t.metric,t.direction,t.trip,t.release],[metric,direction,trip,release])
    assert.ok(t.buzzer&&!t.mcu&&!t.unsupported)
  }
  const alarm=await design('做一个能检测亮度和潮湿程度的板子，天黑时发出提示音')
  assert.ok(alarm.spec.humidity&&alarm.spec.light&&alarm.spec.buzzer)
  assert.equal(alarm.spec.alarm.metric,'light')
  const t=await request('测一下0到5伏的模拟量，采集8路，电脑看数据')
  assert.ok(t.uart1&&t.logicV===5&&t.adc===8)
  assert.throws(()=>validateReply({...t,adc:7},'测一下0到5伏的模拟量，采集8路，电脑看数据',false))
  const both=await request('温湿度板，每秒采集一次，每5分钟记录，串口输出。')
  assert.ok(both.sampleSeconds===1&&both.intervalS===300)
})

test('不兼容的电平、接口、用途或采样条件不能静默降级',async()=>{
  for(const prompt of [
    '原生5V电平，ADC输入12位，串口输出。','3.3 V 直供的光照声光报警板',
    '温湿度监测板，串口输出，要求保证整机误差±0.1度。','做薄型温湿度板，湿度典型精度 ±0.5 %RH，串口',
    '光照低于80lx时蜂鸣，低于60lx时停止','做一块没有主控的12位ADC、串口输出板',
    'SHT40，电池供电，低功耗蓝牙上传','串口输出的烟雾报警器','双串口，设备预留250 KB Flash。',
    '16 路片内 PWM，串口。','每 5 分钟记录一次温湿度，保存 365 天，串口。','主控自选，8路16位ADC。',
    '湿度超过75%蜂鸣，光照低于200lx报警。','串口，温湿度，每7秒输出，每分钟保存，保存4小时',
    '原生5V，4路ADC，保证过压保护，量程0至24V','DHT20，每秒串口输出。','贴片温湿度，传感器限高 0.5 mm。',
    'SHT41-AD1B，串口输出','原生5V，用SHT45。','温度超过30度就响，降到26度关掉，给我两个按键',
    '自动选型，1元，12位ADC和三路串口，预算1元。','16路PWM，公共频率 2 kHz。','12路PWM，不要I2C'
  ]){
    const {intent}=await parseWish(prompt)
    assert.throws(()=>plan(intent),error=>error?.name==='Conflict'||error?.constructor.name==='Conflict',prompt)
  }
})

test('生活用语把读数范围、时间和报警行为落到实物接口与程序，不能把欠缺的功能静默删掉',async()=>{
  const dry=await request(sample('dry'))
  assert.ok(dry.humidity&&dry.userKey&&dry.buzzer&&dry.strict&&dry.releaseStrict)
  assert.deepEqual([dry.metric,dry.direction,dry.trip,dry.release],['humidity','low',30,40])
  const lamp=await request(sample('lamp'))
  assert.ok(lamp.thermometer&&lamp.statusLed&&!lamp.buzzer)
  assert.deepEqual([lamp.trip,lamp.release,lamp.releaseStrict],[30,28,true])
  const month=await request(sample('month'))
  assert.ok(month.logging&&month.uart1&&month.thermometer)
  assert.deepEqual([month.intervalS,month.historyHours],[3600,744])
  const eight=await request(sample('eight'))
  assert.deepEqual([eight.adc,eight.logicV,eight.uart1],[8,5,true])
  const four=await request(sample('four'))
  assert.deepEqual([four.adc,four.adcBits,four.economy,four.uart1],[4,12,true,true])
  const soft=await request('大棚空气太干就提醒我，湿度回升到百分之四十就停')
  assert.deepEqual([soft.metric,soft.direction,soft.release],['humidity','low',40])
  for(const [q,m,d] of [['室内太冷的时候就鸣叫','temperature','low'],['光线太强就鸣叫','light','high'],
    ['粮仓同时测量温度、湿度和光照，光线特别暗的时候报警','light','low']]){
    const fields=await request(q)
    assert.deepEqual([fields.metric,fields.direction,fields.buzzer],[m,d,true])
  }
  assert.deepEqual((await request('做一块独立按键指示灯板，两个按键各控制一颗红灯')).channels,['red/key','red/key'])
  const cold=await request('不用单片机，温度降低到15摄氏度红灯亮，回升至19摄氏度熄灯')
  assert.equal(cold.controller,'lm393')
  for(const prompt of ['鱼缸水温超过30度就报警','我想温度过高时发微信通知','四路采集板，精度十六位，通过电脑查看']){
    const intent=(await parseWish(prompt)).intent
    assert.throws(()=>plan(intent))
  }
})
