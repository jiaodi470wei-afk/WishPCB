import {describeInstruments} from './peripherals.mjs'
import {releasedJtag} from './catalog.mjs'
import {firmware} from './firmware.mjs'

const csv=rows=>'\ufeff'+rows.map(row=>row.map(item=>'"'+String(item??'').replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n'
const match=(board,signal)=>Object.entries(board.stm32.pinout).find(([,p])=>p.net===signal)
const specific=net=>!['GND','3V3','5V'].includes(net)
const note=(ref,net)=>{
  if(ref==='J1')return net==='GND'?'输入地':'稳压输入，无反接保护'
  if(net==='3V3')return ref==='J2'?'仅供下载器 VTref，禁止反供':'3.3 V 同网，外接负载需核算，禁止反供'
  if(net==='GND')return '公共地'
  if(ref==='J3')return '正常开路，接跳帽时拉高 BOOT0'
  if(ref==='J2')return 'SWD 调试，3.3 V 电平'
  if(/^AIN/.test(net))return '直连 ADC，0 至 VDDA，未加衰减或保护'
  if(/^RX/.test(net))return '本机接收，连对端 TX，3.3 V TTL'
  if(/^TX/.test(net))return '本机发送，连对端 RX，3.3 V TTL'
  if(ref==='J5')return '开漏信号，板载 4.7 kΩ 拉至 3.3 V'
  if(ref==='J6'&&net==='CS')return '软件控制片选，外设需要时在外设侧上拉'
  return '3.3 V 逻辑，仅限信号'
}

export function stmTips(board,spec){
  const freq=board.stm32.clock
  const list=[
    ['J1 供电',spec.inputV===5?'1 脚接稳压 5 V，2 脚接地。先测 U2 第 5 脚的 3.3 V，再连接下载器。':'1 脚直接给芯片供电，只许稳压 3.3 V，2 脚接地。严禁输入 5 V。'],
    ['装配方向','元件面顶视，U1 圆点为左上角 1 脚。排针带独立框的一端为 1 脚。丝印 G 为地，B0 为 BOOT0，灯的横杠为阴极。'],
    ['J2 下载','按 1 到 5 脚依次为 VTref、SWDIO、SWCLK、GND、NRST。用支持目标电压检测的 3.3 V SWD 下载器，按信号逐根对接。禁止并接两路电源。'],
    ['J3 启动','正常使用时断开跳帽，从 Flash 启动。SW1 低电平复位。'+(board.stm32.device.series==='F103'?'PB2 通过 R3 下拉，跳帽短接后复位可选系统引导程序。':'系统引导方式还受 nBOOT1 选项位影响，请按芯片手册确认。')],
    ['时钟',freq.source==='HSE'?'Y1 为 8 MHz 无源晶体，2、4 脚接地。18 pF 配对电容按寄生 3 pF 初选，需验证起振、频偏及驱动功率。':'采用片内 HSI，无外部高速晶体。串口时序和温漂需要实测。']
  ]
  const a=spec.accessories
  for(const item of describeInstruments(spec))list.push([item.ref+' '+item.model,item.reason])
  if(a)list.push(['板载 I²C','J5 与板载芯片共用 SCL、SDA，请避开 '+[a.thermometer?'0x48':null,a.memory?'0x50':null].filter(Boolean).join(' 和 ')+'。SOIC 缺口朝上，圆点对应 1 脚。'])
  if(a?.thermometer)list.push(['测温范围','报告的是 PCB 局部温度。应在裸板、装壳、不同负载下与参考温度计比对，不可直接当作环境温度。'])
  if(a?.records)list.push(['记录模式','默认程序只读 EEPROM。需要记录时按固件说明显式启用，仅使用已备份或空白的存储器。记录相对开机时间，断电期间不计时。'])
  const shared=releasedJtag(board.stm32)
  if(shared.length)list.push(['调试脚复用',shared.join('、')+' 上电时为 JTAG 脚。初始化 AFIO，设置 SWJ_CFG=010 以保留 SWD 并释放 JTAG，复位期间请勿强驱。'])
  if(spec.statusLed)list.push(['D1 用户灯','PC13 拉低时亮。'+(spec.userKey?'SW2 接 PB5，按下为低。':'')])
  else if(spec.userKey)list.push(['SW2 用户键','PB5 上拉，按下为低。'])
  if(spec.powerLed)list.push(['D2 电源灯','指示 3.3 V 电源存在，不能代替电压测量。'])
  if(spec.uart1||spec.uart2)list.push(['TTL 串口','本机 TX 接对端 RX，RX 接对端 TX。必须共地，仅支持 3.3 V 逻辑。'])
  if(spec.i2c)list.push(['J5 I²C','SDA、SCL 各有 4.7 kΩ 上拉。外接模块的并联上拉和总线电容需要复核。'])
  if(spec.spi)list.push(['J6 SPI'+spec.spi,'MI 接 MISO，MO 接 MOSI。CS 由 GPIO 控制。上电期间需要保持片选无效的外设须自带上拉。'])
  if(spec.adc)list.push(['J7 模拟输入','A0 等为通道顺序，MCU 的实际 ADC 通道见 pinout.csv。仅接共地、低阻、0 至 VDDA 的信号，先供电再接信号。'])
  if(spec.pwm)list.push(['J8 PWM','P1 等为逻辑输出，未带负载驱动器。同一定时器的通道共用周期。'])
  return list
}

function portTable(board){
  const table=[['排针','功能','脚号','网络','主控引脚','LQFP48 脚号','复用功能','接线说明']]
  for(const {ref,label,signals} of board.stm32.ports)for(const [i,net] of signals.entries()){
    const [name,pin]=specific(net)?match(board,net)??[]:[]
    table.push([ref,label,i+1,net,name,pin?.number,pin?.role,releasedJtag(board.stm32).includes(net)?'上电时属于 JTAG，设置 SWJ_CFG=010 后可用':note(ref,net)])
  }
  return table
}

export function stmReport({board,spec}){
  const {device,clock}=board.stm32
  return ['','## 装配与上电','',
    ...stmTips(board,spec).map(([k,v])=>'- **'+k+'**　'+v),'',
    '1. 断电检查 '+(spec.inputV===5?'U1 与 U2':'U1')+' 方向、相邻焊盘连锡、3V3 对地短路和 J1 极性。先不要接外设或下载器。',
    '2. 用限流实验电源从 J1 供电。测量 J2 的 1、4 脚之间电压及 NRST，异常时立即断电排查。禁止通过接口给未上电的主控反供。',
    '3. 断电后按 J2 信号接 SWD，复查 J3 开路。重新上电，先读芯片 ID 与容量，再核对链接脚本。自检源代码见 firmware 目录。',
    '4. 对照 pinout.csv 检查串口、外设与 GPIO。未安排的引脚为 NC。上电、频率、外设负载和电磁兼容均须用样板实测。','',
    '## 引脚分配','',
    '| 接口 | 用途 | 脚号 | 网络 | 芯片引脚 | 物理脚号 | 功能 | 接线 |',
    '|---|---|---|---|---|---|---|---|',
    ...portTable(board).slice(1).map(row=>'| '+row.map(s=>s??'—').join(' | ')+' |'),'',
    '## 审核依据','',
    '主控按 [ST '+device.model+' 数据手册]('+device.url+') 的 LQFP48 引脚及推荐焊盘绘制。'+
      (device.series==='F103'?'外围电路参考 [AN2586](https://www.st.com/resource/en/application_note/an2586-stm32-hardware-design-guidelines-stmicroelectronics.pdf)。':
      '外围电路参考 [AN4325](https://www.st.com/resource/en/application_note/an4325-getting-started-with-stm32f030xx-and-stm32f070xx-series-hardware-development-stmicroelectronics.pdf)。'),
    ...(spec.inputV===5?['U2 参考 [AP2112 数据手册](https://www.diodes.com/assets/Datasheets/AP2112.pdf)。按 100 mA 总电流举例，线性稳压损耗约 0.17 W。需核对输入容差、环境温度、有效电容和实际温升。']:[]),
    ...(clock.source==='HSE'?['Y1 参考 [YSX321SL 焊盘](https://www.yxc.hk/uploadfiles/2025/07/YXC-YSX321SL.pdf)，按 [ST AN2867](https://www.st.com/resource/en/application_note/cd00221665-oscillator-design-guide-for-stm8afals-stm32-mcus-and-mpus-stmicroelectronics.pdf) 在板上复测晶体工作条件。']:[]),
    ...board.components.filter(c=>c.kind==='soic').map(c=>c.ref+' 参考 ['+c.source.mpn+' 数据手册]('+c.source.url+')。'),
    'pinout.csv 对应排针，mcu-pins.csv 覆盖全部 48 脚，clock.json 记录目标分频。板载器件采用自建符号与封装，采购前核对料号、封装方向和库存。']
}

export function stmFiles(board,spec){
  const {pinout,clock}=board.stm32
  return {
    'pinout.csv':csv(portTable(board)),
    'mcu-pins.csv':csv([['LQFP48 脚号','引脚','网络','功能'],
      ...board.components.find(c=>c.ref==='U1').pads.map(p=>[p.number,p.name,p.net??'NC',pinout[p.name]?.role??'未连接'])]),
    'clock.json':JSON.stringify(clock,null,2)+'\n',
    ...firmware(board,spec)
  }
}
