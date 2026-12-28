import {qualified,electricalReason} from './electrical.mjs'
import {captureFamilies} from '../auto/catalog.mjs'
import {part,communicationDevices} from '../stm32/catalog.mjs'

export const families=[...captureFamilies,...communicationDevices.map(d=>({...d,family:'st',bits:12,nvm:0}))]
export const label={can:'CAN',485:'RS-485',422:'RS-422',232:'RS-232',uart:'UART'}
export const balanced=e=>['can','485','422'].includes(e.type)
export const titleFor=t=>t.io.length+' 口 · USB 通信调试台'
export const rateText=e=>e.type==='can'?e.rate/1000+' kbit/s':e.rate+' '+(e.format??'8N1')
export function linkDefaults(e){
  const result={...e}
  if(!Object.hasOwn(e,'rate'))result.rate=e.type==='can'?500000:e.type==='232'?9600:115200
  if(e.type==='uart'&&!Object.hasOwn(e,'level'))result.level='ref'
  return result
}
export function inferred(e,i){
  const defaults=linkDefaults(e),items=[]
  if(!Object.hasOwn(e,'rate'))items.push(rateText(defaults))
  if(e.type==='uart'&&!Object.hasOwn(e,'level'))items.push(levelText(defaults))
  return items.length?'P'+(i+1)+' 未指定的参数采用 '+items.join('、')+'。':''
}
export const usesReference=e=>e.type==='uart'&&(e.level!==3.3||e.targetRef===true)
export const levelText=e=>e.type==='uart'?(e.level==='ref'?'外部参考 1.8–5 V':e.targetRef?'3.3 V 目标板参考':e.level+' V'):''
export const ids=i=>({u:'U'+(11+i),j:'J'+(11+i),link:'J'+(21+i),led:'D'+(11+i),esd:'D'+(21+i),
  rxu:'U'+(21+i),gate:'R'+(81+i),limit:'R'+(21+i),bias:'R'+(31+i),term:'R'+(41+i),tx:'R'+(51+i),rx:'R'+(61+i),idle:'R'+(71+i),
  c:n=>'C'+(31+10*i+n)})
export const net=(e,key)=>'P'+(e.i+1)+'_'+key
export const bus=(e)=>({can:['L','H'],485:['A','B'],422:['Y','Z','B','A'],232:['TX','RX'],uart:['TX','RX',...(usesReference(e)?['REF']:[])]})[e.type]
export const lines=e=>[...bus(e).map(s=>net(e,s)),'GND']
export const jumper=e=>e.type==='uart'?[net(e,'JTX'),net(e,'TX')]:balanced(e)&&e.term?
  [net(e,e.type==='422'?'B':bus(e)[0]),net(e,'TERM')]:null
// Exact maker + order code, independent of shop price or current stock.
export const orderCodes={
  'TCAN330DR': 'C2652876',
  'TCAN332DR': 'C73651',
  'ESD2CAN24DBZRQ1': 'C5736151',
  'RC1206FR-07120RL': 'C114928',
  'THVD1410DR': 'C2671345',
  'THVD1450DR': 'C2671361',
  'THVD1452DR': 'C1850237',
  'THVD2410DR': 'C1849398',
  'THVD2450DR': 'C2672621',
  'SN65HVD1470DR': 'C2865785',
  'TRS3221EIPWR': 'C19901',
  'TRSF3221EIPWR': 'C206075',
  'TXU0202DCUR': 'C5186957',
  'TXU0101DBVR': 'C7136368',
  'RC0603FR-0747KL': 'C105579',
  'RC0603FR-07100RL': 'C105588'
}
const ti=(mpn,pdf,desc)=>part('Texas Instruments',mpn,desc,'https://www.ti.com/lit/ds/symlink/'+pdf+'.pdf',orderCodes[mpn])
export const tvs=ti('ESD2CAN24DBZRQ1','esd2can24-q1','SOT-23，1 和 2 接两条总线，3 接地。24 V 双向，CAN 口靠近排针。')
export const rx100=part('UNI-ROYAL','PS06W2F1000T5E','100 Ω ±1%，1206，0.5 W，RS-422 接收侧跳帽端接。按实际差分电压和温升降额。',
  'https://www.lcsc.com/datasheet/C2785576.pdf','C2785576')
export const terminator=part('YAGEO','RC1206FR-07120RL','120 Ω ±1%，1206，0.25 W，跳帽接入。只接在总线末端。',
  'https://www.yageogroup.com/download/specsheet/RC1206FR-07120RL')
// Pad and pin tables are top views, pin 1 at the upper left before rotation.
export const packages={
  D8:[3.9,4.9,1.27,5.4,.60,1.55],D14:[3.9,8.65,1.27,5.4,.60,1.55],
  PW:[4.4,5,.65,5.8,.40,1.5],DCU:[2.3,2,.50,3.1,.30,.85],DBV:[1.75,3,.95,2.6,.60,1.10]
}
function phy(type,mpn,file,foot,pins,speed,price,fit,attrs={}){
  const pk={D8:'SOIC-8',D14:'SOIC-14',PW:'TSSOP-16',DCU:'VSSOP-8',DBV:'SOT-23-6'}[foot]
  return {type,source:ti(mpn,file,pk+'，'+packages[foot][2]+' mm，'+fit),foot,pins:pins.split(' '),speed,price,...attrs}
}
export const transceivers=[
  phy('can','TCAN330DR','tcan332','D8','TXD GND VCC RXD SHDN CANL CANH S',1000000,7.8,
    'S 高电平禁发保留接收，SHDN 接地。',{silent:true}),
  phy('can','TCAN332DR','tcan332','D8','TXD GND VCC RXD NC5 CANL CANH NC8',1000000,6.9,
    '5、8 悬空，无硬件静默。',{silent:false}),
  phy('485','THVD1410DR','thvd1450','D8','R RE_N DE D GND A B VCC',500000,4.6,'半双工，A 非反相，DE 与 /RE 并联，低电平接收。'),
  phy('485','THVD1450DR','thvd1450','D8','R RE_N DE D GND A B VCC',50000000,6.5,'半双工，高速，A 非反相，低电平接收。'),
  phy('422','THVD1452DR','thvd1450','D14','NC1 R RE_N DE D GND1 GND2 NC8 Y Z B A VCC1 VCC2',50000000,8.3,
    '全双工，发送 Y+、Z−，接收 A+、B−，/RE 接地，接收端可加终端。'),
  phy('232','TRS3221EIPWR','trs3221e','PW','EN_N C1P VP C1M C2P C2M VM RIN ROUT INVALID DIN FORCEON DOUT GND VCC OFF_N',
    250000,7.4,'单路，3.3 V，4 × 100 nF 电荷泵，/EN 接地。'),
  phy('232','TRSF3221EIPWR','trsf3221e','PW','EN_N C1P VP C1M C2P C2M VM RIN ROUT INVALID DIN FORCEON DOUT GND VCC OFF_N',
    1000000,11.9,'高速单路，3.3 V，4 × 100 nF 电荷泵。'),
  phy('uart','TXU0202DCUR','txu0202','DCU','B2 GND VCCA A2Y A1 OE VCCB B1Y',
    2000000,3.65,'双向各一通道，OE 接 3V3，外部参考电源只供 B 侧。',{ref:true}),
  {type:'uart',speed:1000000,price:0,source:{mpn:'3V3'},pins:[],ref:false}
]
// Add the more expensive variants only for explicitly requested electrical
// criteria. Old jobs retain their original option list, BOM and evidence.
export const extendedDrivers=[
  phy('485','THVD2410DR','thvd2450','D8','R RE_N DE D GND A B VCC',500000,13.90,
    '半双工，DE 与 /RE 共控。器件共模范围 ±25 V。整板只用于低压共地台架。'),
  phy('485','THVD2450DR','thvd2450','D8','R RE_N DE D GND A B VCC',50000000,16.90,
    '高速半双工。器件共模范围 ±25 V。整板只用于低压共地台架。'),
  phy('422','SN65HVD1470DR','sn65hvd1473','D14','NC1 R RE_N DE D GND1 GND2 NC8 Y Z B A VCC1 VCC2',400000,17.30,
    '全双工，接收常开。差分输出边沿 100 至 750 ns（54 Ω，50 pF）。')
]
// Pin table 4-1 and DBV0006A (2.60 mm row spacing). When reception must
// remain active with TX disabled, use separate enables. Only a direct,
// synchronously powered 3.3 V peer can omit the receive buffer.
export const independent=phy('uart','TXU0101DBVR','txu0101','DBV','VCCA GND A BY OE VCCB',2000000,3.2,
  '独立方向。发送 OE 下拉，接收 OE 常开。每侧就近 100 nF。',{ref:true,txHiZ:true})
const partsByNumber=new Map([...transceivers,independent,...extendedDrivers].map(p=>[p.source.mpn,p]))
export const partOf=e=>partsByNumber.get(e.part)
export const splitRx=e=>e.txHiZ&&usesReference(e)
export const rxNets=e=>[net(e,'REF'),'GND',net(e,'BIN'),net(e,'DOUT'),net(e,'REF'),'3V3']
export function alternatives(e,silent){
  const parts=e.txHiZ?[...transceivers,independent]:qualified(e)?[...transceivers,...extendedDrivers]:transceivers
  return parts.filter(d=>d.type===e.type).map(d=>{
    const reason=d.speed<e.rate?'额定速率不足':e.type==='can'&&silent&&!d.silent?'缺独立的硬件静默脚':
      e.txHiZ&&!d.txHiZ?'需要独立关闭 TX，RX 必须常开':
      !d.ref&&usesReference(e)?(e.targetRef?'目标板单独供电，须使用目标板 VIO 作为参考':'需要目标板电平转换'):electricalReason(e,d.source.mpn)
    const count=d.txHiZ&&splitRx(e)?2:1
    return {part:d.source.mpn,speed:d.speed,price:d.price*count,reason,...(d.txHiZ?{count}:{})}
  }).sort((a,b)=>Number(!!a.reason)-Number(!!b.reason)||a.price-b.price)
}

export function pinNets(e){
  const f=k=>net(e,k),tx=f('DIN'),rx=f('DOUT'),en=f('EN')
  if(e.txHiZ)return ['3V3','GND',tx,f('BOUT'),en,splitRx(e)?f('REF'):'3V3']
  const sets={
    can:[tx,'GND','3V3',rx,e.hwSilent?'GND':null,f('L'),f('H'),e.hwSilent?f('S'):null],
    485:[rx,en,en,tx,'GND',f('A'),f('B'),'3V3'],
    422:[null,rx,'GND',en,tx,'GND','GND',null,f('Y'),f('Z'),f('B'),f('A'),'3V3','3V3'],
    232:['GND',f('C1P'),f('VP'),f('C1M'),f('C2P'),f('C2M'),f('VM'),f('RX'),rx,null,tx,'3V3',f('TX'),'GND','3V3',en],
    uart:[f('BIN'),'GND','3V3',rx,tx,'3V3',f('REF'),f('BOUT')]
  }
  return sets[e.type]
}
