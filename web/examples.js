import {newChips} from './core.js'

const names=['greenhouse','light','analog','calibration','dual','precision','duty','hybrid','room','slim','economy']
export const examples=[
  ...newChips.map(([label,prompt],i)=>({name:names[i],label,prompt})),
  {name:'dry',label:'苗房干燥提醒',prompt:'苗房里空气太干就响，湿度低于百分之三十时提醒我，高于百分之四十就停。加个按键可以静音。'},
  {name:'lamp',label:'室温红灯',prompt:'室温超过三十度红灯亮，低于二十八度熄灭，不要声音。'},
  {name:'month',label:'库房测温留档',prompt:'记录库房的温度，每小时存一次，能保存一个月，接电脑查看。'},
  {name:'eight',label:'八路电压',prompt:'八路电压零到五伏，测出来发给电脑。'},
  {name:'four',label:'四路高分辨率',prompt:'给我做个四路采集板，分辨率十二位，数据发给电脑，尽量便宜。'},
  {name:'reserve',label:'大容量程序',prompt:'板载温湿度和光照，要求 128 KB Flash、I²C、3 路 12 位 ADC 和 4 路 PWM，光照低于 100 lx 蜂鸣，200 lx 恢复。'},
  {name:'remap',label:'十路满采',prompt:'10 路 12 位 ADC 和两路串口。'},
  {name:'three',label:'三串口采集',prompt:'8 路 12 位 ADC，3 个 UART，I²C、SPI 和 4 路 PWM。'},
  {name:'storage',label:'存储参数',prompt:'串口，断电保存 900 字节校准参数。'},
  {name:'profiles',label:'多组校准',prompt:'储存 12 KB 校准参数，8 路 12 位 ADC，串口。'},
  {name:'sensitive',label:'提高精度',parent:'slim',prompt:'湿度典型精度 ±1%RH，温度典型精度 ±0.1 °C，锁定全部走线。'},
  {name:'weather',label:'环境记录',prompt:'高精度温湿度和光照，每 5 分钟记录一次，保存 7 天，每秒串口输出。'},
  {name:'weeks',label:'延长记录',parent:'greenhouse',prompt:'锁定 U1、J2 和全部走线，记录保存时长改为 14 天。'},
  {name:'threshold',label:'改报警点',parent:'weeks',prompt:'湿度超过 80% 报警，回落到 65% 停止，锁定全部走线。'},
  {name:'upgrade',label:'增加模拟量',parent:'greenhouse',prompt:'增加两路 12 位 ADC 输入，保留原来的监测和记录。'},
  {name:'frequency',label:'改频率',parent:'duty',prompt:'PWM 公共频率改为 1000 Hz，锁定所有走线。'},
  {name:'smaller',label:'减少参数',parent:'calibration',prompt:'校准参数改为 400 字节，保留状态灯，降低成本，锁定全部走线。'}
]

// The gallery and the test runner share this list. Only exact public examples
// with the same parent chain are eligible for linking to a saved workspace.
export function localVersions(versions){
  const byId=new Map(versions.map(row=>[row.id,row]))
  function matches(row,e){
    if(!row?.spec?.auto||!e||row.prompt!==e.prompt)return false
    return !e.parent?!row.parent:matches(byId.get(row.parent),examples.find(p=>p.name===e.parent))
  }
  return examples.map(e=>({...e,id:versions.find(v=>matches(v,e))?.id??null}))
}

const words={
  dry:'低湿度提醒与按键静音',lamp:'室温越界红灯提示',month:'每小时记录，留存一个月',eight:'八路电压送到电脑',four:'低成本四路十二位采集',
  greenhouse:'湿度报警与七天温室记录',weeks:'保留铜线，存满十四天',threshold:'保持硬件，只改报警点',upgrade:'原板增加两路 12 位采集',
  light:'仓库明暗提醒器',room:'机房温度声光报警',weather:'秒级读数与五分钟记录',reserve:'温湿度、照度与控制输出',
  slim:'薄型温湿度监测',sensitive:'同一封装，提高典型精度',
  analog:'八路 5 V 模拟量采集',precision:'四路 12 位模拟量采集',remap:'十路模拟量与双串口',three:'三串口与八路模拟量',
  dual:'双串口与高速主控',economy:'低成本双总线控制',
  duty:'十六路串口调占空比',frequency:'改为约 1 kHz 输出',hybrid:'十六路输出与十二位采集',
  calibration:'断电保存 900 字节参数',smaller:'减少参数容量并降低成本',storage:'小容量参数与串口',profiles:'多组校准与八路采集'
}
export const groups=[
  ['环境与报警',['greenhouse','light','room','slim','weather','reserve']],
  ['日常说法',['dry','lamp','month','eight','four']],
  ['采集与通信',['analog','precision','dual','remap','three','economy']],
  ['控制与存储',['duty','hybrid','calibration','storage','profiles']],
  ['改版验证',['weeks','threshold','upgrade','sensitive','smaller','frequency']]
]
export const cardTitle=name=>words[name]??examples.find(e=>e.name===name)?.label

// Keep the offline manifest small and avoid copying paths or account data.
export function cardData(v,proof=v.native){
  const b=v.board,s=v.spec,{device,ports}=b.core??b.stm32
  const m=proof?.manufacturing
  const verified=!!(proof?.ok&&m?.ok)
  const a=s.accessories,t=s.surface
  const lead=v.selection.candidates.find(c=>c.state==='selected')
  const checks=v.checks.filter(c=>s.hub&&c.id.startsWith('hub-')||['alarm','pwm-bank','parameters','humidity','memory','tilt','usb','filters','drive-timers','interlock','motor-supply','motor-copper','feedback','meter-scale','meter-memory','meter-kelvin','capture','receiver','paths','operate',...(t?['io','analog','scene','ui','outputs','instrument']:[])].includes(c.id))
  const serial=[s.uart1,s.uart2,s.uart3].filter(Boolean).length
  const features=[
    b.stackup&&'四层 · L2 GND / L3 '+s.rail,s.usbLink&&'USB-B 供电与通信',
    s.hub&&s.hub.io.map(e=>e.type==='can'?'CAN':e.type==='uart'?'TTL':'RS-'+e.type).join(' / '),
    s.hub&&'共地 · 启动只听 · '+s.hub.idleMs+' ms 失联禁发',s.hub?.armKey&&'按键许可发送',s.hub?.activity&&'分口活动灯',s.hub?.txHiZ&&'TTL 自动高阻',
    s.meter&&s.meter.channels+' 路直流功耗 · '+s.meter.rate+' 组/秒',s.meter?.record&&s.meter.frames+' 帧故障窗口',
    s.meter&&'正极串接 · 分流压降 ≤ '+s.meter.dropMv+' mV',
    s.capture&&s.capture.channels+' 路同步 · '+s.capture.sampleHz+' S/s',s.capture&&s.capture.frame+' 点 · 边沿或电平组合触发',
    s.capture?.testHz&&s.capture.testHz+' Hz 校验',s.capture?.protocols.join(' / ').toUpperCase(),
    t?.host==='midi'&&'USB MIDI · 通道 '+t.midiChannel,t?.din&&'独立乐器输出',
    t?.knobs&&t.knobs+' 个旋钮',t?.keys&&t.keys+' 个按键',t?.indicators&&t.indicators+' 盏状态灯',
    t?.contacts&&t.contacts+' 路触点',t?.analogOutputs&&t.analogOutputs+' 路电压输出',
    t?.logicOutputs&&t.logicOutputs+' 路逻辑输出',t?.independent&&'电脑独立控制',t?.idleMs&&'断联 '+t.idleMs+' ms 清零',
    t?.scenes&&t.scenes+' 组场景',t?.pickup&&'软接管',t?.windowHighMv&&t.windowLowMv+'–'+t.windowHighMv+' mV 窗口',
    s.drive&&s.drive.axes+' 轴闭环 · '+s.drive.driver,s.drive&&'独立动力 '+s.drive.motorV+' V',
    s.drive&&s.drive.maxRpm+' rpm · '+s.drive.pwmHz/1000+' kHz',s.drive&&'常闭停机回路',
    s.tilt&&s.tiltPart,s.humidity?s.humidityPart:a?.thermometer?'板载测温':'',s.light&&'照度',
    s.adc&&s.adc+' 路 '+(s.stm32?12:10)+' 位 ADC · 0～'+s.logicV+' V',
    s.pwm&&s.pwm+' 路 PWM'+(s.expander?' · 约 '+s.expander.actualHz+' Hz':''),
    s.gpio&&s.gpio+' 路 GPIO',s.spi&&'SPI',s.i2c&&'I²C',serial&&!t&&!s.hub&&serial+' 路串口 · '+s.baud,
    s.zeroKey?'按键校零':s.userKey&&s.buzzer&&s.alarm?'按键静音':s.userKey?'用户键':'',s.buzzer&&'蜂鸣器',s.statusLed&&'状态灯',
    a?.records&&a.records+' 条 / '+a.historyHours+' 小时',s.parameters?.bytes&&s.parameters.bytes+' B 参数'
  ].filter(Boolean)
  return {features,chip:device.model,architecture:lead.architecture,package:s.stm32?'LQFP48':device.package.split('_')[0],
    flash:device.flashKB,ram:device.ramKB,clock:s.clock.sysMHz,logic:s.logicV,input:s.inputV,
    width:b.widthMm,height:b.heightMm,radius:b.cornerRadiusMm,drill:b.holes[0].drill,
    count:b.components.length,pins:b.components.reduce((n,c)=>n+c.pads.length,0),vias:b.vias.length,
    traces:b.traces.length,locked:b.traces.filter(t=>t.locked).length,
    unit:v.bom.unit,delta:v.delta??0,modelNote:v.selection.reason,
    ...(s.layerCount?{layers:s.layerCount,usb:!!s.usbLink}:{}),
    ...(s.drive?{drivers:v.selection.drivers,drive:s.drive}:{}),
    parts:b.components.filter(c=>/^(?:U(?:[2-9]|10)|BZ1|Q1|D[34])$/.test(c.ref)||s.hub&&/^(U[12][1-4]|D2[1-4])$/.test(c.ref)||s.drive&&/^(U1[1-4]|D5|C45)$/.test(c.ref)||t&&/^(U1[1-5]|J11|RV1)$/.test(c.ref)).map(c=>[c.ref,c.source.mpn]),
    candidates:v.selection.candidates,climate:v.selection.humidity,
    ...(s.tilt?{accelerometers:v.selection.accelerometers}:{}),...(v.selection.routing?{routing:v.selection.routing}:{}),changes:v.parent||v.delta?v.changes:[],
    ports:ports.map(p=>[p.ref,p.label,p.signals]),tips:checks.map(c=>[c.label,c.detail]),
    ...(a?.records?{log:{seconds:a.intervalS,slots:a.slots,records:a.records,capacity:a.capacityKB}}:{}),
    ...(s.sampleSeconds?{cycle:s.sampleSeconds}:{}),
    ...(verified?{proof:{version:proof.version,erc:proof.ercCount,drc:proof.drcCount,
      regions:m.plane.regions,segments:proof.traceSegments,groundVias:m.plane.groundVias,inks:m.legend.minMaskGapMm}}:{})}
}

// Older public trials rounded the recovery comparison to include equality.
// Link only to a verified prompt/parent chain with the same set points.
export function strictReplacement(current,versions){
  const a=current.spec?.alarm
  if(!current.id||!current.spec.auto||!a||a.releaseStrict||!versions?.length)return
  const key=localVersions([current,...versions]).find(e=>e.id===current.id)?.name
  if(!key)return
  const id=localVersions(versions).find(e=>e.name===key)?.id
  const next=versions.find(v=>v.id===id)?.spec?.alarm
  if(next?.releaseStrict&&['metric','direction','trip','release','strict'].every(p=>next[p]===a[p]))return id
}
