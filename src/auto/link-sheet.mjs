import {musicSheet} from '../console/sheet.mjs'
import {alarmText} from './config.mjs'

// The repeated ADC cells are generated from the MCU mux. The connector
// side of each resistor is a different electrical net from its ADC side.
export function linkSheet(board,p,{block,put,tag,connect,earth,note,info,pen}){
  const {left:l,width:w,low,first}=p
  const end=w-20,m=board.stm32
  const x=a=>l+a
  const split=m.hub?.external5V
  let n=first
  if(m.surface?.host==='midi'){
    musicSheet(board,l,end,{block,put,tag,connect,earth,note,info})
    n++
  }else{
  block(n++,l,1010,end,615,'USB 数据通道与静电防护','USB-B    /    UART  '+(m.hub?921600:m.drive||m.surface||m.capture||m.meter?115200:9600)+'  8N1')
  put('J1',x(80),855)
  const shunt=board.components.find(c=>c.ref==='D4').pads.length===3
  put('D4',x(305),shunt?760:855)
  put('U9',x(550),855)
  const line=(a,b,u,y)=>connect(a,[[a,b]],[x(u),y])
  if(shunt){
    tag('J1.1',80)
    connect('J1.2',[['J1.2',[x(220),880],'U9.2'],[[x(220),880],[x(220),775],'D4.1']],[x(390),880])
    connect('J1.3',[['J1.3',[x(195),850],'U9.1'],[[x(195),850],[x(195),745],'D4.2']],[x(390),850])
  }else{
    line('J1.1','D4.5',185,915)
    line('J1.2','D4.6',185,880)
    line('J1.3','D4.4',185,850)
    line('D4.1','U9.2',425,880)
    line('D4.3','U9.1',425,850)
  }
  connect('J1.4',[['J1.4',[x(175),820],[x(175),795],[x(175),770],[x(175),760]],
    ['J1.5',[x(175),795]],['J1.6',[x(175),770]]],[x(165),820])
  earth(x(175),760)
  if(shunt){
    connect('D4.3',[['D4.3',[x(425),760],[x(425),720]]],[x(402),760])
    connect('U9.3',[['U9.3',[x(455),820],[x(455),780]]],[x(455),820])
    earth(x(455),780)
  }else connect('D4.2',[['D4.2',[x(425),820],'U9.3'],[[x(425),820],[x(425),785]]],[x(417),820])
  earth(x(425),shunt?720:785)
  tag('U9.5',95);tag('U9.8',70);tag('U9.6',95);tag('U9.7',95)
  put('C24',x(90),690)
  put('C22',x(515),690)
  put('C23',x(635),690)
  connect('C24.1',[[[x(35),735],[x(90),735],'C24.1']],[x(55),735])
  connect('C24.2',[['C24.2',[x(90),640],[x(155),640]]],[x(125),640])
  earth(x(155),640)
  for(const [pad,y] of [[1,735],[2,640]]){
    if(pad===1&&split){
      for(const [r,xx] of [['C22.2',515],['C23.1',635]])
        connect(r,[[[x(xx-46),y],[x(xx),y],r]],[x(xx-23),y])
      continue
    }
    connect('C22.'+(3-pad),[[[x(465),y],[x(515),y],[x(635),y],[x(710),y]],
      ['C22.'+(3-pad),[x(515),y]],['C23.'+pad,[x(635),y]]],[x(680),y])
    if(pad===2)earth(x(710),640)
  }
  info(x(205),shunt?683:701,split?'TXD → U8.B2     /     RXD ← U8.B1Y':'TXD → PA10     /     RXD ← PA9')
  note(x(205),shunt?650:672,split?'VCC 接 VBUS，V3 仅接 C23。':'U9 使用片内时钟，V3 与 VCC 接 3V3。')
  }
  block(n++,l,600,end,305,'上电斜率控制',split?'VIN_SAFE    →    5V    /    CT  1 nF':'VBUS    →    5V    /    CT  1 nF')
  put('U10',x(310),465)
  put('C25',x(115),425)
  put('C26',x(465),380)
  connect('U10.1',[[[x(40),505],[x(115),505],[x(185),505],'U10.1'],
    [[x(185),505],[x(185),465],'U10.3'],[[x(115),505],'C25.2']],[x(65),505])
  tag('U10.6',120)
  connect('U10.4',[['U10.4',[x(465),425],'C26.1']],[x(430),425])
  connect('U10.2',[['C25.1',[x(115),330],[x(195),330],[x(465),330],[x(505),330]],
    ['U10.2',[x(195),425],[x(195),330]],['C26.2',[x(465),330]]],[x(320),330])
  earth(x(505),330)
  info(x(535),497,split?'J4 供给主板':m.meter?'J1 只给仪表供电':m.drive?'J1 为逻辑供电入口':'J1 为唯一供电入口')
  note(x(535),464,split?'VIN_SAFE 驱动 ON。':'VBUS 直接驱动 ON。')
  note(x(535),431,'QOD 不接，停用快速放电。')
  note(x(535),398,split?'带载复测 U2 输入压降。':'输出 5V 供给 U2'+(board.components.some(c=>c.ref==='BZ1')?' 和 BZ1':'')+'。')
  note(x(535),365,'上电前检查极性和短路。')
  if(m.drive||m.surface||m.capture||m.meter||m.hub)return
  const pins=Object.entries(m.pinout).filter(([,q])=>q.net.startsWith('AIN'))
    .sort((a,b)=>+a[1].net.slice(3)-Number(b[1].net.slice(3)))
  let top=290
  if(pins.length){
    const rows=Math.ceil(pins.length/2),spare=top-low
    const notes=spare>=rows*140+270
    const floor=notes?Math.max(low+260,Math.min(45,top-rows*185-105)):low
    block(n++,l,top,end,floor,'模拟输入与 RC 滤波',pins.length+' CH    /    0 … 3.3 V    /    12 BIT')
    const pitch=(top-floor-60)/rows
    for(const [i,[id,q]] of pins.entries()){
      const a=x(i%2?405:15)
      const y=Math.round((top-80-Math.floor(i/2)*pitch)/5)*5
      const r='R'+(20+i),c='C'+(30+i)
      put(r,a+125,y)
      tag(r+'.1',65)
      put(c,a+225,y-50)
      connect(r+'.2',[[r+'.2',[a+225,y],[a+325,y]],[[a+225,y],c+'.1']],[a+290,y])
      connect(c+'.2',[[c+'.2',[a+225,y-105],[a+285,y-105]]],[a+255,y-105])
      earth(a+285,y-105)
      info(a+28,y-49,'CH '+(i+1)+'    /    '+id)
      note(a+28,y-77,'J7.'+(i+2)+'     →     U1.'+q.number)
    }
    top=floor-15
  }
  if(top-low>=180){
    block(n,l,top,end,low,'数据与报警逻辑',board.stackup?'4 LAYERS    /    L2 GND    /    L3 3V3':'2 LAYERS    /    GND')
    const a=m.accessories
    const lines=[
      ['主机通信','J1 使用 USB 数据线连接电脑，打开 U9 对应串口。下载应用固件仍使用 J2 SWD。'],
      ...(pins.length?[['采样条件','模拟输入仅接共地低阻慢变信号，1 kΩ 与 100 nF 组成一阶低通。无过压保护。']]:[]),
      ...(a?.records?[['循环存储',a.intervalS+' 秒 / 条     ·     '+a.records+' 条需求     ·     '+a.slots+' 槽     ·     每槽 16 字节，含校验。']]:[]),
      ...(m.alarm?[['报警规则',alarmText(m.alarm)]]:[]),
      ...(m.alarm&&m.ports&&board.components.some(c=>c.ref==='SW2')&&!m.zeroKey?[['静音','按下 SW2 确认本次报警，超限指示仍保留。新触发的报警会重新发声。']]:[])
    ]
    const pitch=Math.min(55,(top-low-55)/lines.length)
    for(const [i,[name,detail]] of lines.entries()){
      const y=top-52-pitch*(i+.5)
      info(x(25),y,name)
      note(x(120),y,detail)
      if(i<lines.length-1)pen([[x(25),y-pitch*.5],[end-25,y-pitch*.5]])
    }
  }
}
