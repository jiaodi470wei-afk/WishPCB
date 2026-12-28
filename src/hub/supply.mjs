// Optional two-source topology. USB powers the bridge and B supply only.
// A shared ground provides a reference. There is no galvanic isolation.
import {body,mm,smd,th,passive} from '../stm32/parts.mjs'
import {part} from '../stm32/catalog.mjs'
import {partOf} from './catalog.mjs'
const jack=part('JST','B2B-XH-A(LF)(SN)','XH 2 位正插，2.50 mm，成品孔 1.00 mm。元件面朝上、USB 向右时，右侧 1 脚接外部 5 V，左侧 2 脚接地。请核对线束极性。',
  'https://www.jst-mfg.com/product/pdf/eng/eXH.pdf#page=2','C158012')
const diode=part('Diodes Incorporated','B240A-13-F','SMA，1 脚阴极条纹朝右，2 脚阳极接 J4 正端。不能限流，不能保护经共地形成的反接短路。',
  'https://www.diodes.com/datasheet/download/B240A.pdf#page=4','C92506')
const translator=partOf({part:'TXU0202DCUR'})
export const supplyChoices=[
  {ref:'J4',model:jack.mpn,reason:'主板单独取稳压限流 5 V，采用有方向的两芯 XH 线束。'},
  {ref:'D5',model:diode.mpn,reason:'正端串联肖特基。带载测 J4 及 U2 输入电压，确认压降与温升。'},
  {ref:'U8',model:translator.source.mpn,reason:'USB 和主控电源不同步。串口两个方向各经独立电源域的转换通道，所有上拉回各自的电源。'}]
function input(x,y){
  // 180°: keyed side faces the upper edge. Use a round 1.8 mm land
  // (0.4 annulus) and the normal square pin-one marker in the editor.
  return {ref:'J4',value:'EXT 5V',kind:'header',x,y,price:1.85,source:jack,
    footprint:'XH_1x02_P2.50_R180',pitchAxis:'x',body:body(x,y-.525,7.4,5.75),
    pads:['EXT5V','GND'].map((net,i)=>({...th(i+1,net,net,x+(i?-1.25:1.25),y,1),diameter:1.8}))}
}
function blocking(x,y){
  return {ref:'D5',value:'B240A',kind:'diode',x,y,price:.68,source:diode,footprint:'SMA_K_EAST',
    body:body(x,y,4.6,2.92),pads:[smd(1,'K','VIN_SAFE',x+2,y,2.5,1.7),smd(2,'A','EXT5V',x-2,y,2.5,1.7)]}
}
export const bridgePins=['BR_TX','GND','3V3','RX1','TX1','3V3','VBUS','BR_RX']
function shift(x,y){
  const d=translator
  const pads=d.pins.map((p,i)=>smd(i+1,p,bridgePins[i],x+(.75-.5*(i<4?i:7-i)),y+(i<4?-1.55:1.55),.3,.85))
  return {ref:'U8',value:d.source.mpn,kind:'interface',x,y,price:d.price,footprint:'LINK_DCU_R90',
    source:{...d.source,fit:'DCU-8，A 侧接主控 3V3，B 侧接 USB VBUS。共地，OE 随 A 侧。'},body:body(x,y,2,2.3),pads}
}
export function separateSupply(s,items){
  const w=s.widthMm
  const ref=id=>items.find(c=>c.ref===id)
  const net=(id,n,value)=>{ref(id).pads[n-1].net=value}
  for(const i of [1,3])net('U10',i,'VIN_SAFE')
  net('C25',2,'VIN_SAFE')
  for(const [i,value] of ['VBUS','BR_TX','BR_RX','USB_V3'].entries())net('U9',i+5,value)
  net('C22',2,'VBUS')
  net('C23',1,'USB_V3')
  ref('U9').source={...ref('U9').source,fit:'SOP8，5 V 模式。VCC 接 USB VBUS，V3 只接 100 nF 到地，严禁短接 VCC。'}
  const x=mm(w-21.25),y=18.75
  items.push(input(w-27.625,4.75),blocking(w-19.625,4.5),shift(x,y),
    passive('C27','100nF',x-.25,y-3.125,'3V3','GND'),
    passive('C28','100nF',x+.25,y+3.125,'VBUS','GND'),
    passive('R10','47K',x-2.5,y+2,'TX1','3V3',true),
    passive('R11','47K',x-2.5,y-2,'RX1','3V3',true),
    passive('R12','47K',x+2.5,y+2,'BR_RX','VBUS',true),
    passive('R13','47K',x+2.5,y-2,'BR_TX','VBUS',true))
}
export function checkSeparate(b){
  const part=id=>b.components.find(c=>c.ref===id)
  const wired=(id,...nets)=>{
    const pads=part(id)?.pads
    return pads?.length===nets.length&&pads.every((p,i)=>p.net===nets[i])
  }
  const link=(id,code,...nets)=>part(id)?.source?.mpn===code&&wired(id,...nets)
  const near=(a,i,z,k)=>{const p=part(a).pads[i-1],q=part(z).pads[k-1];return Math.hypot(p.x-q.x,p.y-q.y)<2.75}
  const only=(net,...refs)=>{
    const actual=b.components.flatMap(c=>c.pads.filter(p=>p.net===net).map(p=>c.ref+'.'+p.number))
    return actual.length===refs.length&&refs.every(key=>actual.includes(key))
  }
  return only('EXT5V','J4.1','D5.2')&&only('VIN_SAFE','D5.1','U10.1','U10.3','C25.2')&&
    only('VBUS','J1.1','C24.1','U9.5','C22.2','U8.7','C28.1','R12.2','R13.2',...(part('D4')?.pads.length===6?['D4.5']:[]))&&
    only('BR_TX','U9.6','U8.1','R13.1')&&only('BR_RX','U9.7','U8.8','R12.1')&&
    link('J4',jack.mpn,'EXT5V','GND')&&link('D5',diode.mpn,'VIN_SAFE','EXT5V')&&
    link('U10','TPS22918DBVR','VIN_SAFE','GND','VIN_SAFE','RISE',null,'5V')&&wired('C25','GND','VIN_SAFE')&&
    link('U2','AP2112K-3.3TRG1','5V','GND','5V',null,'3V3')&&
    link('U9','CH340N','USB_P','USB_N','GND',null,'VBUS','BR_TX','BR_RX','USB_V3')&&
    link('U8','TXU0202DCUR',...bridgePins)&&['C22','C23','C27','C28'].every(ref=>part(ref)?.value==='100nF')&&
    wired('C22','GND','VBUS')&&wired('C23','USB_V3','GND')&&wired('C27','3V3','GND')&&wired('C28','VBUS','GND')&&
    near('U8',3,'C27',1)&&near('U8',7,'C28',1)&&near('U9',5,'C22',2)&&near('U9',8,'C23',1)&&
    ['TX1','RX1','BR_RX','BR_TX'].every((n,i)=>part('R'+(10+i))?.value==='47K'&&wired('R'+(10+i),n,i<2?'3V3':'VBUS'))&&
    b.components.flatMap(c=>c.pads).filter(p=>p.net==='USB_V3').length===2
}
