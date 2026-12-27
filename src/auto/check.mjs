import {busDevices} from './bus.mjs'
import {usbReport} from './usb.mjs'
import {stackValid,automaticLayers} from '../stack.mjs'
import {isDeepStrictEqual as same} from 'node:util'
import {describeHumidity,humidityPart,isSht} from './climate.mjs'
import {describeTilt} from './tilt.mjs'
import {copper,gap} from '../stm32/geometry.mjs'
import {climateClear} from './sensors.mjs'
import {describeBank} from './pwm.mjs'
import {byMicro,families} from './catalog.mjs'
import {populate} from './layout.mjs'
import {alarmText,requirements,defaults,reasons,coreSpec,stSpec,bankOption,needsBank,parameterOption} from './config.mjs'
import {costing,checkMixed,sameLocks,checkStm} from '../stm32/check.mjs'

const distance=(p,q)=>p&&q?Math.hypot(p.x-q.x,p.y-q.y):Infinity
const bad=detail=>({id:'constraints',ok:false,label:'选型条件',detail})
export function checkAuto(board,spec,old){
  const checks=[]
  const check=(id,label,ok,detail)=>checks.push({id,label,ok:!!ok,detail})
  const d=families.find(c=>c.model===spec.mcu)
  if(!d)return [bad('主控型号未收录。')]
  if(!stackValid(board,spec))return [bad('层数或物理叠层与主控电源不匹配。')]
  let expected,r
  try{
    r=defaults(requirements({auto:true,...spec.requirements}))
    if(automaticLayers(spec.requirements)&&[2,4].includes(spec.layerCount))r.layerCount=spec.layerCount
    if(spec.expander)r=bankOption(r,spec.requirements)
    else if(needsBank(r))return [bad('需要扩展 PWM 控制器。')]
    r=parameterOption(d,r)
    if(r.tiltPart!==spec.tiltPart||!!r.tilt!==!!spec.tilt||r.zeroKey!==spec.zeroKey||r.holdMs!==spec.holdMs)return [bad('倾角器件、校零或触发延时与需求不符。')]
    if(r.humidityPart!==spec.humidityPart)return [bad('温湿度器件与原始要求不符。')]
    if(!same(r.parameters,spec.parameters))return [bad('参数存储与需求不一致。')]
    const rejected=reasons(d,r)
    if(rejected.length)return [bad(rejected.join('、'))]
    if(spec.stm32){
      if(d.family!=='st')return [bad('主控架构与封装不符。')]
      const from=stSpec(d,{...r,widthMm:r.widthMm??spec.widthMm,heightMm:r.heightMm??spec.heightMm},
        null,{cornerRadiusMm:spec.cornerRadiusMm}).spec
      const equal=from.layerCount===spec.layerCount&&from.usbLink===spec.usbLink&&Object.keys(from).every(k=>k==='requested'||same(from[k],spec[k]))
      if(spec.baud!==9600||spec.logicV!==3.3||spec.rail!=='3V3'||!equal||!!from.application!==!!spec.application||!same(from.accessories,spec.accessories))
        return [bad('时钟、资源、接口、外围、尺寸或预算与原始要求不符。')]
      checks.push(...checkStm(board,spec,old))
      check('resolution','采集分辨率',d.bits>=(r.adcBits??0),d.bits+' 位片内 ADC，通道顺序采样。')
      if(!spec.application&&spec.expander)return [bad('扩展芯片与所选方案不一致。')]
    }else{
      // Verify the actual locked outline against the hard fitting limits,
      // including sizes smaller than the default placement margin.
      const calc=coreSpec(byMicro(spec.mcu),{...r,widthMm:r.widthMm??spec.widthMm,heightMm:r.heightMm??spec.heightMm},
        null,{cornerRadiusMm:spec.cornerRadiusMm})
      if(!Object.keys(calc).every(k=>same(calc[k],spec[k])))return [bad('器件配置与原始约束不一致。')]
      expected=populate(spec)
    }
  }catch(e){return [bad(e.message)]}
  const ref=id=>board.components.find(c=>c.ref===id)
  const pads=id=>ref(id)?.pads??[]
  const linked=(id,...nets)=>same(pads(id).map(p=>p.net),nets)
  const rail=spec.rail,avr=d.family==='avr'
  if(!spec.stm32){
    const vin=spec.inputV===5?'5V':'3V3'
    const power=vin===rail?'J1 直供 '+spec.logicV+' V':'J1 输入 5 V，经 AP2112K 稳压至 3.3 V'
    const pins=pads('U1')
    const net=(n,name)=>pins.find(p=>+p.number===n)?.net===name
    const cap=(n,id,signal)=>net(n,signal)&&ref(id)?.value==='100nF'&&pads(id).some(p=>p.net==='GND')&&
      distance(pins[n-1],pads(id).find(p=>p.net===signal))<2.25
    check('mcu','主控与资源',ref('U1')?.value===d.model&&d.pins.length===pins.length&&
      d.clocks.includes(spec.clock.sysMHz)&&d.bits>=(r.adcBits??0)&&d.nvm>=(r.nvmBytes??0),
      d.model+'，'+spec.clock.sysMHz+' MHz，Flash '+d.flashKB+' KB，SRAM '+d.ramKB+' KB，原生 EEPROM '+d.nvm+' B。')
    check('mapped','封装、料号与引脚',same(board.core,expected.core)&&
      board.components.length===expected.components.length&&expected.components.every(c=>same(c,{...ref(c.ref),locked:c.locked}))&&
      same(board.ground?.keepouts,expected.ground.keepouts),'按顶视图逐脚复核，保留编程接口并检查各信号的复用功能。')
    check('rails','供电与旁路',linked('J1',vin,'GND')&&
      (vin===rail?!ref('U2'):linked('U2','5V','GND','5V',null,'3V3')&&linked('C9','5V','GND')&&linked('C10',rail,'GND'))&&
      (avr?cap(4,'C1',rail)&&cap(6,'C2',rail)&&cap(18,'C3',rail)&&cap(20,'C4','AREF')&&[3,5,21].every(n=>net(n,'GND')):
        cap(9,'C1',rail)&&net(7,'GND')),power+'，信号电平 '+spec.logicV+' V。每个电源脚旁有独立旁路。')
    check('boot','编程和复位',linked('R1',rail,'NRST')&&linked('SW1','NRST','GND')&&(avr?
      net(29,'NRST')&&linked('J2','MISO',rail,'SCK','MOSI','NRST','GND')&&net(16,'MISO')&&net(17,'SCK')&&net(15,'MOSI'):
      net(18,'SWIO')&&net(4,'NRST')&&linked('J2',rail,'SWIO','GND','NRST')&&linked('C8','GND','NRST')),
      avr?'保留六针 ISP 和 PC6 复位。烧录时先断开外部 SPI 负载。':'PD1 专供单线调试，PD7 用于复位，J2 标示目标电压。')
    const lines=Object.values(board.core?.pinout??{})
    const counts=[['adc',/^ADC_IN/],['pwm',/^(TIM|OC)/],['gpio',/^GPIO$/]]
    check('pins','外设同时可用',counts.every(([k,p])=>lines.filter(t=>p.test(t.role)).length===(k==='pwm'&&spec.expander?0:spec[k]))&&
      new Set(lines.map(t=>t.number)).size===lines.length&&new Set(lines.filter(t=>/^(TIM|OC)/.test(t.role)).map(t=>t.role)).size===(spec.expander?0:spec.pwm),
      [spec.adc+' 路 '+d.bits+' 位 ADC',spec.pwm+' 路 PWM',spec.gpio+' 个 GPIO',spec.uart1?'UART':'',spec.i2c?'I²C':'',spec.spi?'SPI':''].filter(Boolean).join('、')+'。ADC 轮询，定时器通道可共用周期。')
  }
  if(spec.i2c){
    const addresses=busDevices(board,spec)
    const busPf=55+addresses.length*12
    const rise=Math.ceil(.8473*4747*busPf/1000)
    check('bus','总线地址与上拉',(addresses.every(([ref])=>ref==='U7')||rail==='3V3')&&linked('R4',rail,'SDA')&&linked('R5',rail,'SCL')&&
      rise<=1000&&new Set(addresses.map(t=>t[1])).size===addresses.length&&
      (!spec.light||linked('U5','SCL',rail,'GND','SDA')&&linked('C15',rail,'GND'))&&
      (!spec.humidity||(isSht(spec)?linked('U6','SDA','SCL',rail,'GND')&&linked('C16','GND',rail):linked('U6',rail,'SDA','GND','SCL')&&linked('C16',rail,'GND'))),
      (addresses.map(t=>t.join(' ')).join('、')||'外接排针')+'。一组 4.7 kΩ 上拉，按 '+busPf+' pF 估算上升时间 '+rise+' ns，外接后需实测。')
  }
  if(spec.tilt){
    const u=ref('U8'),{x,y}=u??{}
    const area={rect:true,x:x-1.5,y:y-2.5,u:x+1.5,v:y+2.5,r:0}
    const quiet=copper(board).every(o=>!(o.layers&2)||gap(area,o)>.15)
    const separation=Math.min(...['BZ1','SW1','SW2'].map(id=>distance(u,ref(id))))
    check('tilt','倾角测量与供电',spec.i2c&&rail==='3V3'&&u?.value===spec.tiltPart&&
      linked('U8',rail,'GND',null,'GND','GND','ACC_VS',rail,null,null,null,null,'GND','SDA','SCL')&&
      linked('R13',rail,'ACC_VS')&&ref('R13')?.value==='10R'&&
      linked('C20','ACC_VS','GND')&&ref('C20')?.polarized&&ref('C20').value==='1uF'&&pads('C20')[0].y>pads('C20')[1].y&&
      linked('C19',rail,'GND')&&linked('C21','GND','ACC_VS')&&['C19','C21'].every(id=>ref(id).value==='100nF')&&
      distance(pads('U8')[0],pads('C19')[0])<2.15&&distance(pads('U8')[5],pads('C21')[1])<2.15&&
      (!spec.zeroKey||linked('SW2','KEY_N','GND'))&&quiet&&separation>=14,
      describeTilt(spec)+'两只 100 nF 分别旁路 VS 与 VDD I/O，C20 正极接 ACC_VS。传感器下方保留地铜，与按键和蜂鸣器相距至少 '+separation.toFixed(1)+' mm。')
  }
  if(spec.humidity){
    const p=humidityPart(spec)
    check('humidity','温湿度传感器',p&&ref('U6')?.source.mpn===p.source.mpn&&ref('C16')?.value==='100nF'&&
      (!isSht(spec)||climateClear(board)&&distance(pads('U6')[2],pads('C16')[1])<1.9),
      describeHumidity(spec)+(isSht(spec)?(board.stackup?'复核 4 个引脚、旁路电容、外层走线和两个内层的禁铺区。':'复核 4 个引脚、旁路电容、双面走线与底层禁铺区。'):''))
  }
  if(spec.parameters){
    const {internal,bytes,implicit}=spec.parameters
    check('parameters','校准参数区',bytes>0&&(internal?bytes<=d.nvm:
      spec.accessories?.capacityKB*1024>=bytes&&!spec.accessories.records&&!!ref('U4')),
      '使用 '+(internal?'主控片内 EEPROM':'U4 外置 EEPROM')+'，'+(implicit?'未给出容量，默认预留 ':'预留 ')+bytes+' 字节。'+
      (spec.accessories?.records?'与 U4 记录区物理隔离。':'')+'固件只探测可读性，写入须显式启用。')
  }
  if(spec.expander){
    const bank=pads('U7')
    const pin=(n,net)=>bank[n-1]?.net===net
    const outputs=Array.from({length:16},(_,n)=>'PWM'+(n+1))
    const routed=[...pads('J8'),...pads('J12')].filter(p=>p.net!=='GND').map(p=>p.net)
    check('pwm-bank','扩展输出与默认电平',same(r.expander,spec.expander)&&
      bank.length===28&&[1,2,3,4,5,14,24,25].every(n=>pin(n,'GND'))&&pin(28,rail)&&pin(27,'SDA')&&pin(26,'SCL')&&pin(23,'OE_N')&&
      pads('U1').filter(p=>p.net==='OE_N').length===1&&linked('R12','OE_N',rail)&&ref('R12')?.value==='10K'&&
      linked('C18',rail,'GND')&&distance(bank[27],pads('C18')[0])<2.4&&
      outputs.every((net,i)=>pin(i<8?i+6:i+7,i<spec.pwm?net:null))&&same(routed,outputs.slice(0,spec.pwm)),
      describeBank(spec.expander)+'OE 上拉，复位期间输出禁用，未引出的通道标为 NC。')
  }
  if(spec.light){
    const spacing=Math.min(...['D1','D2'].filter(ref).map(k=>distance(ref('U5'),ref(k))))
    check('optics','感光面与指示灯',spacing>=15,Number.isFinite(spacing)?'与最近指示灯相距 '+spacing.toFixed(1)+' mm，壳体需遮挡灯光反射。':'顶面留透光窗，避免被外壳遮挡。')
  }
  if(spec.buzzer)check('sounder','蜂鸣器低边驱动',spec.inputV===5&&pads('U1').filter(p=>p.net==='BEEP').length===1&&linked('BZ1','5V','BZ_N')&&linked('Q1','GATE','GND','BZ_N')&&
    linked('D3','5V','BZ_N')&&linked('R10','BEEP','GATE')&&linked('R11','GATE','GND')&&linked('C17','GND','5V')&&
    ref('R10')?.value==='330R'&&ref('R11')?.value==='100K','蜂鸣器正极接 5 V，Q1 控制低边，栅极有下拉，D3 阴极接正极。检查装配极性及实测声压。')
  const a=spec.accessories
  if(a?.memory)check('memory','存储余量',a.records<=a.slots&&ref('U4')?.source.mpn===a.memory&&linked('U4','GND','GND','GND','GND','SDA','SCL','GND',rail),
    a.memory+'，'+a.capacityKB+' KB。'+(a.records?'需要 '+a.records+' 条，最多 '+a.slots+' 条。':'WP 接地，可读写。'))
  if(spec.alarm)check('alarm','报警与回差',[spec.alarm,...(spec.alarm.others??[])].every(rule=>rule.direction==='low'?rule.release>rule.trip:rule.release<rule.trip),alarmText(spec.alarm))
  if(spec.stm32){
    const count=Number(r.uart1)+Number(r.uart2)+Number(!!r.uart3)
    if(spec.usbLink){
      const pair=usbReport(board)
      check('usb','USB 数据与供电',pair.good&&spec.uart1&&spec.inputV===5&&spec.rail==='3V3',
        'D+ '+pair.p+' mm，D− '+pair.n+' mm，顶层贯穿 D4，两线无过孔。3.3 V 串口与 U9 交叉连接。阻抗、枚举和浪涌需要实测。')
      if(spec.adc)check('filters','模拟通道滤波',Array.from({length:spec.adc},(_,i)=>i).every(i=>
        pads('J7')[i+1]?.net==='IN'+i&&linked('R'+(20+i),'IN'+i,'AIN'+i)&&linked('C'+(30+i),'AIN'+i,'GND')&&
        ref('R'+(20+i))?.value==='1K'&&ref('C'+(30+i))?.value==='100nF'),
        '每路 1 kΩ / 100 nF，理想低阻源下截止频率约 1.59 kHz。只接板内量程内慢变信号，不作过压保护。')
    }
    const nUart=Number(!!spec.usbLink)+board.stm32.ports.filter(p=>p.label.startsWith('USART')).length
    const mux=Object.values(board.stm32.pinout)
    check('pinmux','接口分配与复用',count===nUart&&
      mux.filter(p=>p.role.startsWith('ADC_IN')).length===r.adc&&mux.filter(p=>p.role.startsWith('TIM')).length===(r.expander?0:r.pwm)&&
      (!spec.uart3||d.series==='F103'&&linked('J13','TX3','RX3','GND')&&pads('U1')[20].net==='TX3'&&pads('U1')[21].net==='RX3'),
      count+' 组硬件串口，'+r.adc+' 路 ADC，'+r.pwm+' 路 PWM。'+(spec.serialRemap?'USART3 避开 PA2、PA3。':''))
    return checks
  }
  const {unit}=costing(board,spec)
  check('budget','物料预算',unit<=spec.budgetCny,'单板估计 ¥'+unit.toFixed(2)+'，不含制板、贴装、下载器与运费。')
  check('outline','板框与孔位',same(board.holes,expected.holes)&&spec.widthMm===board.widthMm&&spec.heightMm===board.heightMm&&
    board.cornerRadiusMm===spec.cornerRadiusMm&&board.cornerRadiusMm>=0&&board.cornerRadiusMm<=6,'四个等径非金属化安装孔，板框 R'+board.cornerRadiusMm+' mm。')
  if(old)check('locks','保留父版约束',sameLocks(old,board),'复验板框尺寸、安装孔及已锁定的器件和铜线。')
  return [...checks,...checkMixed(board)]
}
