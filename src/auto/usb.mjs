import {checkSeparate} from '../hub/supply.mjs'
import {mm,body,smd,th,passive} from '../stm32/parts.mjs'
import {part} from '../stm32/catalog.mjs'
import {isDeepStrictEqual as same} from 'node:util'

const socket=part('SOFNG','USB-B01','SOF-G006，卧式 USB-B，4 个信号脚和 2 个屏蔽脚。开口向右，外壳两脚接地',
  'https://datasheet.lcsc.com/datasheet/pdf/611ecd58d5ea81460478dba520547db5.pdf?productCode=C498173','C498173')
const bridge=part('WCH','CH340N','SOP8，内置时钟，3.3 V 模式下 V3 和 VCC 同接 3V3，1 脚在右上',
  'https://www.wch.cn/downloads/CH340DS1_PDF.html','C2977777')
const clamp=part('STMicroelectronics','USBLC6-2SC6','SOT23-6，1/6 脚接 D−，3/4 脚接 D+，5 脚接原始 VBUS，1 脚在左下',
  'https://www.st.com/resource/en/datasheet/usblc6-2.pdf','C7519')
const dataClamp=part('Texas Instruments','TPD2E2U06QDBZRQ1','DBZ SOT-23，1 脚在左下，D−、D+ 各一路，3 脚接地。只保护数据线，VBUS 不经过此器件',
  'https://www.ti.com/lit/ds/symlink/tpd2e2u06-q1.pdf','C488151')
const limit=part('Texas Instruments','TPS22918DBVR','DBV 6 脚，ON 接输入，CT 外接 1 nF，QOD 悬空。上电斜率控制，不提供过流保护',
  'https://www.ti.com/lit/ds/symlink/tps22918.pdf','C131941')

export const usbPort={ref:'J1',label:'USB-B',signals:['VBUS','USB_N','USB_P','GND','GND','GND']}
export const isPair=net=>net==='USB_N'||net==='USB_P'

// SOF-G006 mounting pattern viewed from the component side. With the
// opening at the right edge, the 4.71 mm row is at the left. Case pins
// use their own pad numbers so that the shield must pass connectivity.
function entry(w,y){
  const x=mm(w-5.34)
  const rows=[['VBUS',-12.25,-1.25],['D-',-12.25,1.25],['D+',-10.25,1.25],
    ['GND',-10.25,-1.25],['SH1',-7.54,-6.02],['SH2',-7.54,6.02]]
  return {ref:'J1',kind:'usb-b',value:socket.mpn,source:socket,x,y,price:1.35,
    footprint:'USB-B01_SOF-G006_E',body:body(x,y,16.3,12),
    pads:rows.map(([name,a,b],i)=>({...th(i+1,name,usbPort.signals[i],w+a,y+b,i<4?.92:2.3),diameter:i<4?1.5:3.05}))}
}

function serial(x,y){
  const pins=[['UD+','USB_P'],['UD-','USB_N'],['GND','GND'],['RTS#',null],
    ['VCC','3V3'],['TXD','RX1'],['RXD','TX1'],['V3','3V3']]
  return [{ref:'U9',kind:'usb-uart',value:bridge.mpn,source:bridge,x,y,price:2.2,
    footprint:'SOP8_P1.27_3.9_N',body:body(x,y,4.9,3.9),
    pads:pins.map(([name,net],i)=>smd(i+1,name,net,x+(i<4?1.5-i:i-5.5)*1.27,y+(i<4?-2.7:2.7),.6,1.55))},
    passive('C22','100nF',x-3.875,y+2.625,'GND','3V3'),
    passive('C23','100nF',x+3.875,y+2.625,'3V3','GND')]
}

function protect(x,y,mpn){
  // On two layers the supply of a 6-pin flow-through TVS would cut the
  // USB return path. DBZ0003A is a shunt on the data pair only.
  if(mpn===dataClamp.mpn){
    const pins=[['IO1','USB_N',-.95,1.05],['IO2','USB_P',.95,1.05],['GND','GND',0,-1.05]]
    return {ref:'D4',kind:'usb-esd',value:'TPD2E2U06-Q1',source:dataClamp,x,y,price:1.85,
      footprint:'DBZ0003A_P0.95_S',body:body(x,y,3.04,1.75),
      pads:pins.map(([name,net,u,v],i)=>smd(i+1,name,net,x+u,y+v,.60,1.30))}
  }
  const pins=[['IO1','USB_N'],['GND','GND'],['IO2','USB_P'],['IO2','USB_P'],['VBUS','VBUS'],['IO1','USB_N']]
  return {ref:'D4',kind:'usb-esd',value:'USBLC6-2',source:clamp,x,y,price:1.32,
    footprint:'SOT23-6_P0.95_S',body:body(x,y,3,1.75),
    pads:pins.map(([name,net],i)=>smd(i+1,name,net,x+(i<3?i-1:4-i)*.95,y+(i<3?1.15:-1.15),.6,1.2))}
}

function softStart(x,y){
  const pins=[['VIN','VBUS'],['GND','GND'],['ON','VBUS'],['CT','RISE'],['QOD',null],['VOUT','5V']]
  return [{ref:'U10',kind:'load-switch',value:'TPS22918',source:limit,x,y,price:2.84,
    footprint:'DBV6_P0.95_R180',body:body(x,y,1.75,3),
    pads:pins.map(([name,net],i)=>smd(i+1,name,net,x+(i<3?1.35:-1.35),y+(i<3?1-i:i-4)*.95,1.1,.6))},
    passive('C25','1uF',x+3.25,y,'GND','VBUS',true),
    passive('C26','1nF',x-3.25,y,'RISE','GND',true)]
}

export function linkParts(s,y){
  const w=s.widthMm,mid=mm(w-11.25)
  return [entry(w,y),protect(mid,mm(y+9.25),s.usbProtector),...serial(mm(mid-1.27),mm(y+16.25)),
    passive('C24','100nF',w-15.25,y+5,'VBUS','GND',true),...softStart(w-19,y-2.5)]
}

// The two mirror routes traverse both I/O lands of the TVS. No tees,
// stubs, length compensation loops or signal vias. Units are mm.
export function usbTraces(b){
  const j=b.components.find(c=>c.ref==='J1'),x=b.widthMm-11.25
  return ['USB_N','USB_P'].map((net,i)=>{
    const music=b.stm32?.surface?.host==='midi'
    const sign=i?1:-1,edge=net+'|J1.'+(2+i)+'|U9.'+((music?7:2)-i)
    const points=[[1,1.25],[.325,1.925],[.325,5.75],[.95,6.375],[.95,11.875],...(music?[[.325,12.5],[.325,13.7]]:[[.635,12.19],[.635,13.55]])]
      .map(([u,v])=>[mm(x+sign*u),mm(j.y+v)])
    return {id:edge+'-L1',net,edge,layer:'top',width:.3,points,locked:false}
  })
}

export function usbReport(b){
  const c=ref=>b.components.find(t=>t.ref===ref)
  const wired=(id,...nets)=>same(c(id)?.pads.map(p=>p.net),nets)
  const traces=b.traces.filter(t=>isPair(t.net))
  function length(net){
    const p=traces.find(t=>t.net===net)?.points??[]
    return mm(p.slice(1).reduce((l,[x,y],i)=>l+Math.hypot(x-p[i][0],y-p[i][1]),0))
  }
  const n=length('USB_N'),p=length('USB_P')
  const music=b.stm32?.surface?.host==='midi'
  const split=!!b.stm32?.hub?.external5V
  const good=n>0&&n<16&&Math.abs(n-p)<.05&&traces.length===2&&
    usbTraces(b).every(t=>traces.some(a=>same({...a,locked:false},t)))&&!b.vias.some(v=>isPair(v.net))&&
    wired('J1',...usbPort.signals)&&(split?checkSeparate(b):music?wired('U9','GND',null,'MOUT','TX1','3V3','USB_P','USB_N','GND','USB_XI','USB_XO',
      null,null,null,null,null,null,'GND',null,'3V3',null):wired('U9','USB_P','USB_N','GND',null,'3V3','RX1','TX1','3V3'))&&
    (c('D4').source?.mpn===dataClamp.mpn?wired('D4','USB_N','USB_P','GND'):
      wired('D4','USB_N','GND','USB_P','USB_P','VBUS','USB_N'))&&(split||wired('U10','VBUS','GND','VBUS','RISE',null,'5V')&&
    (music?wired('C22','3V3','GND')&&wired('C23','GND','3V3'):wired('C22','GND','3V3')&&wired('C23','3V3','GND'))&&wired('C25','GND','VBUS')&&!c('J4'))&&wired('C24','VBUS','GND')&&wired('C26','RISE','GND')&&
    c('U1')?.pads[29].net==='TX1'&&c('U1')?.pads[30].net==='RX1'
  return {good,n,p,skew:mm(Math.abs(n-p))}
}
