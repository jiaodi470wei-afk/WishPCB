import {hubFiles,hubPort,hubReport,hubTips} from '../hub/kit.mjs'
import {meterFiles,meterPort,meterReport,meterTips} from '../rail/kit.mjs'
import {captureChannels,capturePort,captureTips} from '../capture/kit.mjs'
import {channelMap,surfaceTips,surfacePort} from '../console/kit.mjs'
import {driveTips,drivePort} from '../drive/kit.mjs'
import {busSummary} from './bus.mjs'
import {describeTilt} from './tilt.mjs'
import {describeHumidity,isSht} from './climate.mjs'
import {coreFirmware} from './firmware.mjs'
import {describeBank} from './pwm.mjs'
import {alarmText} from './config.mjs'
import {describeInstruments} from '../stm32/peripherals.mjs'

const csv=rows=>'\ufeff'+rows.map(row=>row.map(s=>'"'+String(s??'').replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n'
const rails=['GND','5V','3V3']
const match=(b,n)=>Object.entries((b.core??b.stm32).pinout).find(([,p])=>p.net===n)??[]
function usage(s,ref,net){
  if(s.hub?.external5V&&ref==='J1'&&net==='VBUS')return 'USB 5 V 只供通信侧，不接 J4 正端。两路共地。'
  if(s.usbLink&&ref==='J1')return ({VBUS:'USB 总线 5 V，只通过接口供电',USB_N:'USB D−',USB_P:'USB D+',GND:'信号地和屏蔽共地'})[net]
  if(s.usbLink&&ref==='J7'&&net!=='GND')return '经 1 kΩ 串联及 100 nF 对地到 A'+net.slice(2)+'，共地低阻源，0 至 3.3 V'
  if(net==='GND')return '公共地'
  if(ref==='J1')return '限流上电，稳压 '+s.inputV+' V 输入，未做反接保护'
  if(rails.includes(net))return ref==='J2'?'目标电源参考，禁止并接下载器电源':'同网电源，外接负载需核算，禁止反供'
  if(ref==='J3'&&s.stm32)return '断开从 Flash 启动，短接前核对 BOOT 配置'
  if(ref==='J2')return s.stm32?'SWD，使用 3.3 V 接口':s.controller==='avr'?'ISP，注意奇偶脚序与外部 SPI 隔离':'单线调试，使用匹配电平的 WCH-Link'
  if(net.startsWith('AIN'))return '直连 ADC，低阻源，0 至 '+s.logicV+' V，无保护或衰减'
  if(/^[TR]X[123]$/.test(net))return s.logicV+' V TTL，接对端 '+(net[0]==='T'?'RX':'TX')
  if(ref==='J5')return '开漏，板载 4.7 kΩ 拉至 '+s.logicV+' V'
  if(net.startsWith('PWM')&&s.expander)return 'U7 推挽输出，'+s.logicV+' V，低有效使能，禁止接功率负载'
  if(net==='CS'&&s.tidy&&s.controller==='wch')return 'GPIO 软件片选，低有效，R2 上拉到 3.3 V'
  if(net==='CS')return s.stm32?'低有效，复位期间外设须提供上拉':'低有效，R2 上拉'
  return s.logicV+' V 逻辑信号，不能直接驱动负载'
}
function pinTable(board,s){
  return [['接口','用途','序号','网络','信号源引脚','封装脚号','实际功能','接线说明'],
    ...(board.core??board.stm32).ports.flatMap(({ref,label,signals})=>signals.map((net,index)=>{
      if(s.hub){
        const row=hubPort(s,ref,label,net,index+1)
        if(row){if(row[4])row[5]=board.stm32.pinout[row[4]].number;return row}
      }
      if(s.meter){
        const row=meterPort(s,ref,label,net,index+1)
        if(row)return row
      }
      if(s.capture){
        const row=capturePort(s,ref,label,net,index+1)
        if(row)return row
      }
      if(s.surface){
        const row=surfacePort(board,s,ref,label,net,index+1)
        if(row)return row
      }
      if(s.drive){
        const row=drivePort(board,s,ref,label,net,index+1)
        if(row)return row
      }
      if(s.expander&&net.startsWith('PWM')){
        const pad=board.components.find(c=>c.ref==='U7').pads.find(q=>q.net===net)
        return [ref,label,index+1,net,'U7.'+pad.name,pad.number,'12 位 PWM',usage(s,ref,net)]
      }
      const [name,p]=rails.includes(net)?[]:match(board,s.usbLink&&/^IN\d+$/.test(net)?'A'+net:net)
      return [ref,label,index+1,net,name,p?.number,p?.role,usage(s,ref,net)]
    }))]
}
export function coreTips(board,s){
  const avr=s.controller==='avr'
  const list=[
    s.hub?.external5V?['J4 主供电','USB-B 朝右，J4.1 在右，外接稳压限流 5.00 V ±2%。J4.2 在左，接地。先拔掉 USB、SWD 和信号线，核对线束正负再上电。测 J4.1、D5 阴极、U10.6 和 U2.5。禁止从下载器反供。']:
    s.usbLink?['J1 供电','USB-B 开口朝右。断电测短路，再用带限流保护的 USB 5 V 电源首测，测 U10.6 的 5 V 和 U2.5 的 3.3 V。U10 控制接通速度，不是限流器。禁止从排针或下载器反供。']:['J1 供电','1 脚接稳压 '+s.inputV+' V，2 脚接地。'+(s.inputV===s.logicV?'直供主控。':'先测 U2 第 5 脚的 3.3 V。')+'无防反接，先断电检查短路和极性，再限流上电。'],
    ['装配方向','元件面顶视，U1 圆点为左上角 1 脚，单排针独立框为 1 脚。G 表示地，灯的横杠标阴极。SW1 按下复位。'],
    ['J2 下载',s.stm32?(s.usbLink&&(s.tidy||s.capture||s.meter||s.hub)?'元件面朝上，沿上边从右向左。':'')+'从 1 脚依次为 3V3 参考、SWDIO、SWCLK、GND、NRST。J3 保持断开，从 Flash 启动。':avr?'双排 2×3，奇数在左，1 到 6 脚分别为 MISO、目标电源、SCK、MOSI、RESET、GND。使用匹配 '+s.logicV+' V 的 ISP 下载器。保留 SPIEN 与 RESET，首次使用低速 ISP。':
      (board.core?.row?'元件面朝上、接口在上边，J2 从右向左编号。':'')+'从 1 脚依次为目标电源、SWIO、GND、NRST。用 WCH-LinkE 的 RISC-V 模式，按信号对接 PD1 和地，独立供电时勿连下载器的供电输出。'],
    ['时钟',s.stm32?(s.clock.source==='HSE'?'外部 8 MHz 晶体':'内部 HSI')+'，程序设置为 '+s.clock.sysMHz+' MHz。上电检查时钟及串口误差。':avr?'内部 8 MHz RC，出厂 CKDIV8 先分频，程序启动时解除分频。不要按外部晶振的 Arduino 板设置熔丝。':
      '内部 24 MHz RC'+(s.clock.pll?' 经 PLL 倍频至 48 MHz。':'，无需外接晶振。')+'串口偏差和温漂需用样板复测。']
  ]
  if(board.stackup)list.push(['四层结构','元件面为 L1，L2 为 GND，L3 为 '+s.rail+'，L4 为底层信号。按 '+board.stackup.reference+' 名义 1.6 mm 叠层，投板前由板厂确认实际叠层和线宽。'])
  if(s.hub)return [...list,...hubTips(s)]
  if(s.meter)return [...list,...meterTips(s)]
  if(s.capture)return [...list,...captureTips(s)]
  if(s.surface)return [...list,...surfaceTips(s)]
  if(s.drive)return [...list,...driveTips(s)]
  if(s.usbLink)list.push(['USB 数据','普通 USB-B 打印机数据线接电脑，选择 CH340 对应串口，9600 8N1。U9 的 TXD 到 PA10，RXD 到 PA9。J1 只作电源和数据，烧录仍走 J2。'],
    ['方向与接口','J1 两个外壳脚焊接到 GND。D4 的 1 脚在左下，U9 右上，U10 与 U2 右下。插头从右侧伸出板边。先试插并核对外壳，再测枚举、断连重连与电源瞬态。'])
  if(s.tilt)list.push(['U8 三轴倾角',describeTilt(s)+'限静态或缓慢变化的角度，器件面朝上为默认基准。封装无外露引脚，建议钢网回流并检查底部焊点。'],
    ['极性核对','U8 左上角为 1 脚。C20 色带端朝下，接 ACC_VS。'+(board.core?.row&&s.buzzer?'Q1 的 1 脚在右下角，左侧单脚为漏极。':'')+'贴片文件角度相对工程自定义封装，须按 1 脚核对贴装方向。'],
    ['读数检查','检查 0x53 的器件 ID 和寄存器回读，平放、立放和翻面分别接近 0°、90° 和 180°。不能通过单个 ID 区分 ADXL343 与 ADXL345。'])
  if(s.light)list.push(['U5 照度','VEML7700 顶部留透光窗，与指示灯遮光隔离。地址 0x10，按实装窗口透过率标定。'])
  if(s.humidity)list.push(['U6 温湿度',describeHumidity(s)+(isSht(s)?'1 脚在左上角，中心裸片不焊接，保持感湿孔开放，不清洗、不涂覆传感器。':'网格面向板图下方，1 脚在左。')+'留通风口，避开热源与冷凝。'])
  for(const q of describeInstruments(s))list.push([q.ref+' '+q.model,q.reason])
  if(s.accessories?.records)list.push(['环境记录','使用相对时间，断电期间不计时。先备份 EEPROM，再按固件说明启用写入，满容量后覆盖最旧记录。'])
  if(s.parameters)list.push(['校准参数',(s.parameters.implicit?'默认预留 ':'预留 ')+s.parameters.bytes+' 字节'+
    (s.parameters.internal?'片内 EEPROM，擦除前核对 EESAVE。':'外置 EEPROM，U4 从地址 0 开始。')+'自检仅读，不会写入用户参数。'])
  if(s.buzzer)list.push(['BZ1 报警',(s.tilt||s.usbLink?'C3811713 在商城标为 CUI，来料核对 CMI-9605IC-0580T。':'')+'正极朝上接 5 V，D3 色带端接 5 V。Q1 低边开关由 '+match(board,'BEEP')[0]+' 控制。揭下蜂鸣器封条后测试。'])
  if(s.alarm)list.push(['触发条件',alarmText(s.alarm)+'仅供实验提示，须标定后复测，不能用于安全保护。'])
  if(s.statusLed)list.push(['D1 状态灯',match(board,'LED_N')[0]+' 拉低点亮。'])
  if(s.userKey)list.push([s.zeroKey?'SW2 校零键':'SW2 用户键',match(board,'KEY_N')[0]+' 上拉，按下为低。'])
  if(s.tilt)list.push(['测量与上报','传感器以 25 Hz 更新，主控约每 100 ms 读取一组新数据。'+(s.uart1||s.uart2||s.uart3?'每 '+(s.sampleSeconds??(s.humidity&&!isSht(s)?2:1))+' 秒通过串口上报。'+(s.usbLink?'使用 J1 的板载串口。':'使用外接 3.3 V USB 转串口，转换器的 VCC 悬空。'):'')])
  else if(s.sampleSeconds)list.push(['采样周期','每 '+s.sampleSeconds+' 秒轮询并输出一次。'])
  if(s.alarm?.others)list.push(['多条件报警','实时串口 CAUSE 位 1 表示温度、2 表示湿度、4 表示照度，可相加。各自按回差解除。'+(s.userKey?'SW2 切换静音，新增触发自动取消静音。':'')+'无效通道报告故障并保持该项原状态。'])
  if(s.uart1&&!s.usbLink)list.push(['J4 串口','目标为 '+s.baud+' 8N1。使用 '+s.logicV+' V 逻辑电平，TX 接对端 RX，RX 接对端 TX，必须共地。'])
  if(s.uart2)list.push(['J9 串口','第二路 3.3 V 逻辑串口，9600 8N1，与对端交叉连接并共地。'])
  if(s.uart3)list.push(['J13 串口','USART3 使用 PB10、PB11，3.3 V，9600 8N1。所有已配置串口输出相同数据。'])
  if(s.i2c)list.push(['J5 I²C',((s.usbLink||board.stackup)&&busSummary(board,s)?'七位地址已用 '+busSummary(board,s)+'。':'')+(s.usbLink&&s.placement?.air?'从左至右为 GND、SCL、SDA、3V3。':board.core?.row?'从左至右为 3V3、SCL、SDA、GND。':'')+'SDA、SCL 各一颗 4.7 kΩ 上拉到 '+s.logicV+' V，核对外接模块电平、地址和并联上拉。'])
  if(s.spi)list.push(['J6 SPI',(s.stm32?'复位期间须由外设上拉 CS。':board.core?.row?'软件控制片选，'+match(board,'CS')[0]+' 接 CS，R2 上拉。':'CS 已上拉。')+'MI 代表 MISO，MO 代表 MOSI。'+(avr?'与 ISP 共用信号。烧录时断开外设。':'')])
  if(s.adc)list.push(['J7 模拟输入',(s.usbLink?'IN0 起经各路 1 kΩ / 100 nF 低通接入。':'')+'A0 起为通道序号，请按 pinout.csv 接线。仅接共地、低阻、0 至 '+s.logicV+' V 信号。先供电再接信号，未提供过压保护。'])
  if(s.expander){
    list.push(['U7 PWM 扩展',describeBank(s.expander)+'I²C 地址 0x40，配置前另保留 0x70。OE_N 接 '+match(board,'OE_N')[0]+'，复位时禁用，输出低。P1 起对应 LED0 至 LED'+(s.pwm-1)+'。'])
    if(s.uart1||s.uart2||s.uart3)list.push(['控制命令','等待 PWM_READY 后用 pwmctl.py 按通道设置，0 0 关闭全部。断开串口会保持输出，请先关闭或按复位。'])
  }
  else if(s.pwm)list.push(['J8 PWM','P1 起为定时器逻辑输出，同一定时器共用周期。电机、灯条等负载需外接驱动。'])
  return list
}
export function coreReport({board,spec}){
  return ['','## 装配与调试','',...coreTips(board,spec).map(([a,b])=>'- **'+a+'**　'+b),
    ...(spec.tilt||spec.usbLink||spec.surface?['','assembly-check.csv 列出从元件面观察的封装与 1 脚坐标，原点为板框左下角。正 Y 向上。贴片文件的角度以自定义封装为基准，生产前核对实物和机台零度方向。']:[]),
    ...(spec.hub?hubReport(board,spec.hub):[]),
    ...(spec.meter?meterReport(board,spec.meter):[]),
    '',spec.meter?'## 端子与排针接线':'## 排针接线','',
    ...pinTable(board,spec).flatMap((r,i)=>['| '+r.map(v=>v??'—').join(' | ')+' |',...(!i?['|---|---|---|---|---|---|---|---|']:[])]),
    '','## 器件依据','',
    ...board.components.filter(c=>['mcu','ldo','pwm-bank','soic','als','humidity','buzzer','nmos','diode','schottky','isp','accelerometer','usb-b','usb-uart','usb-esd','load-switch','bridge','latch','opto','schmitt','pmos','tvs','screw','io-bank','pot','dac','usb-midi','inverter','din','buffer','receiver','line-esd','interface','can-esd','current-monitor','fram'].includes(c.kind)||c.footprint==='R_2512_SENSE_H'||c.footprint==='XH_1x02_P2.50_R180'||c.polarized)
      .map(c=>'- '+c.ref+'　['+c.source.mpn+']('+c.source.url+')。'+c.source.fit+'。'),
    '','pinout.csv 按排针列出接线，mcu-pins.csv 覆盖 U1 全部引脚。核对 procurement.csv 的料号、来料规格、库存及焊接方向。']
}
function assemblyCheck(board){
  const mm=n=>n.toFixed(3)
  const rows=board.components.map(c=>{
    const p=c.pads.find(q=>q.number==='1')
    const mark=board.stm32?.hub?.external5V&&['D5','J4'].includes(c.ref)?c.source.fit:
      board.stm32?.hub&&['interface','can-esd'].includes(c.kind)?'按三角标记和 1 脚坐标核对。'+c.source.fit:
      board.stm32?.meter&&(['screw','current-monitor','fram'].includes(c.kind)||c.footprint==='R_2512_SENSE_H')?c.source.fit:
      board.stm32?.capture&&c.kind==='receiver'?'1 脚朝左下，核对三角标记。'+c.source.fit:
      board.stm32?.capture&&c.kind==='line-esd'?c.source.fit:board.stm32?.surface&&['io-bank','pot','dac','usb-midi','inverter','din','buffer','soic','button'].includes(c.kind)?c.source.fit:
      board.stm32?.drive&&['bridge','opto','latch','schmitt','pmos','tvs','screw','polar'].includes(c.kind)?c.source.fit:
      ['usb-b','usb-uart','usb-esd','load-switch'].includes(c.kind)?c.source.fit:
      c.kind==='accelerometer'?'1 脚在左上方三角标记处，LGA 回流':
      c.polarized?'正极色带朝下，对准 + 号':c.kind==='led'||c.kind==='schottky'?'1 脚为阴极，找丝印横杠':
      c.kind==='nmos'?'1 脚为栅极，3 脚为漏极':c.kind==='buzzer'?'1 脚为正，朝向 + 号':
      c.kind==='header'?'按丝印核对 1 脚和排针方向':c.kind==='mcu'?'1 脚对圆点':'按封装和实物核对'
    return [c.ref,c.source.mpn,c.source.lcsc,c.mount,c.footprint,mm(c.x),mm(board.heightMm-c.y),
      mm(p.x),mm(board.heightMm-p.y),'1 / '+p.name,p.net??'NC',mark,c.source.lcsc?'https://www.lcsc.com/product-detail/'+c.source.lcsc+'.html':'']
  })
  return csv([['位号','制造商料号','立创编号','装配','自定义封装','参考 X mm','参考 Y mm','1 脚 X mm','1 脚 Y mm','引脚名称','1 脚网络','元件面方向核对','备料链接'],...rows])
}

export function coreFiles(board,spec){
  const {pinout,clock}=board.core??board.stm32
  return {'pinout.csv':csv(pinTable(board,spec)),
    ...(spec.hub?hubFiles(board,spec.hub,csv):{}),
    ...(spec.meter?meterFiles(board,spec.meter,csv):{}),
    ...(spec.capture?{'channel-map.csv':csv(captureChannels(spec.capture))}:{}),
    ...(spec.surface?{'channel-map.csv':csv(channelMap(board,spec.surface))}:{}),
    ...(spec.tilt||spec.usbLink||spec.surface?{'assembly-check.csv':assemblyCheck(board)}:{}),
    'mcu-pins.csv':csv([['封装脚号','引脚','网络','功能'],...board.components[0].pads.map(p=>[p.number,p.name,p.net??'NC',pinout[p.name]?.role??'未连接'])]),
    'clock.json':JSON.stringify(clock,null,2)+'\n',...coreFirmware(board,spec)}
}
