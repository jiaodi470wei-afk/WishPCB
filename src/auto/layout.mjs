import {innerStack} from '../stack.mjs'
import {bankHeight,bankParts,bankLocation,bankWidth} from './pwm.mjs'
import {part} from '../stm32/catalog.mjs'
import {sensorRows,sensorParts} from './sensors.mjs'
import {mm,body,smd,th,passive,header,button,ldo} from '../stm32/parts.mjs'
import {mounting} from '../stm32/mechanics.mjs'
import {fabricationZones} from '../layout.mjs'
import {byMicro,parts} from './catalog.mjs'
import {matchCodes} from './ordering.mjs'
import {rowFit,rowSize,arrangeRow} from './arrange.mjs'
import {pinPlan} from './pins.mjs'

function mcu(x,y,d,map){
  const avr=d.family==='avr'
  const pads=d.pins.map((name,i)=>{
    const side=avr?Math.floor(i/8):i<10?0:2
    const p=avr?(i%8-3.5)*.8:(i%10-4.5)*.65
    const half=avr?4.2:2.95,length=avr?1.5:1.35,width=avr?.5:.4
    const [a,b]=[[-half,p],[p,half],[half,-p],[-p,-half]][side]
    return smd(i+1,name,map[name]?.net??null,x+a,y+b,side%2?width:length,side%2?length:width)
  })
  return {ref:'U1',value:d.model,x,y,kind:'mcu',pads,body:body(x,y,avr?7:4.4,avr?7:6.5),price:d.price,
    footprint:d.package,source:part(d.maker,d.model,d.package+'，圆点为 1 脚，核对容量与封装',d.url)}
}
function isp(p,x,y){
  return {ref:p.ref,value:p.label,kind:'isp',x,y,source:parts.isp,price:1.12,body:body(x,y,5.08,7.62),
    footprint:'HDR_2x3_P2.54',pads:p.signals.map((net,i)=>th(i+1,net,net,x+(i%2?1.27:-1.27),y+2.54*(Math.floor(i/2)-1)))}
}
// Allocate connector space separately on each edge. The sensor strip grows in
// rows, while the 5 V output stage gets its own bay below the sensor devices.
export function sizeFor(s,d,base){
  const avr=d.family==='avr'
  if(rowFit(s)){
    const {width,height}=rowSize(s)
    const w=s.widthMm??base?.board.widthMm??width+(s.compact?0:1)
    const h=s.heightMm??base?.board.heightMm??height+(s.compact?0:2)
    if(w<width||h<height||w>110||h>90||mm(w)!==w||mm(h)!==h)
      throw new Error('单排接口与装配至少需要 '+width+' × '+height+' mm，当前上限 110 × 90 mm。')
    return {widthMm:w,heightMm:h,bankSize:s.gpio}
  }
  const rows=sensorRows(s)
  const strip=rows||s.buzzer
  const left=avr?26:24
  const south=s.spi?17:0
  const north=(s.uart1?9:0)+(s.i2c?12:0)
  const bankSize=Math.min(8,s.gpio)
  const minW=Math.ceil(Math.max(s.expander?bankWidth(s):0,left+(s.buzzer?37:strip?33:avr?23:20),
    18+south+(bankSize?bankSize*2.54:0),18+north+(s.gpio-bankSize?2.54*(s.gpio-bankSize+1):0)))
  const minH=bankHeight(s)+Math.ceil(Math.max(avr?40:38,18+2.54*s.adc,s.expander?0:(avr?25:23)+2.54*s.pwm,
    (rows?6+rows*10:0)+(s.buzzer?20:7)))
  const w=s.widthMm??base?.board.widthMm??Math.max(minW,s.compact?0:strip?66:54)
  const h=s.heightMm??base?.board.heightMm??Math.max(minH,s.compact?0:strip?50:44)
  if(base&&(w!==base.board.widthMm||h!==base.board.heightMm))throw new Error('父版外形尺寸已锁定，请另建工程。')
  if(w<minW||h<minH||w>110||h>90||mm(w)!==w||mm(h)!==h)
    throw new Error('接口与装配至少需要 '+minW+' × '+minH+' mm，当前上限 110 × 90 mm。')
  return {widthMm:w,heightMm:h,bankSize}
}
export function populate(s){
  const {widthMm:w,heightMm:h,rail}=s,d=byMicro(s.mcu),avr=d.family==='avr'
  const {map,ports}=pinPlan(s)
  const loaded=sensorRows(s)>0||s.buzzer
  const x=Math.max(avr?26:24,Math.round(w*(loaded ? .42 : .5))),y=Math.round((h-bankHeight(s))/2)+1
  const components=[mcu(x,y,d,map)]
  const add=(...parts)=>components.push(...parts)
  const cap=(n,a,b,net=rail)=>add(passive('C'+n,'100nF',x+a,y+b,net,'GND',true))
  if(avr){
    // Leave the adjacent ADC6 and ADC7 escapes open between the horizontal bypasses.
    add(passive('C1','100nF',x-6.625,y-.375,'GND',rail),
      passive('C2','100nF',x-6.625,y+1.25,'GND',rail),
      passive('C3','100nF',x+6.625,y+2,rail,'GND'),
      passive('C4','100nF',x+6.625,y+.375,'AREF','GND'))
  }else cap(1,-4.875,3)
  add(passive('C7','10uF',x-3.75,y-7.5,rail,'GND'),
    passive('R1','10K',x-7.75,y-3.25,rail,'NRST',true),
    button('SW1',10,y,'NRST'))
  if(!avr)add(passive('C8','100nF',x-5.625,y-1,'GND','NRST'))
  if(s.inputV===5&&rail==='3V3')add(ldo(11,10),passive('C9','4.7uF',7.75,10,'5V','GND',true),
    passive('C10','4.7uF',14.25,10,'3V3','GND',true))
  if(s.i2c)add(passive('R4','4K7',x+2.5,8.25,rail,'SDA',true),passive('R5','4K7',x+5,8.25,rail,'SCL',true))
  if(s.spi)add(passive('R2','10K',w-20.75,h-7.5,rail,'CS'))
  if(s.statusLed)add(passive('R6','2K2',10,y-6.875,rail,'LED_A'),passive('D1','RED',10,y-4.875,'LED_N','LED_A'))
  if(s.powerLed)add(passive('R7','2K2',17,7.5,rail,'PWR_A',true),passive('D2','RED',17,11.125,'GND','PWR_A',true))
  if(s.userKey)add(button('SW2',10,y+9,'KEY_N'),passive('R8','10K',15,y+9,rail,'KEY_N',true))
  add(...sensorParts(s.expander?{...s,heightMm:h-bankHeight(s)}:s),...bankParts(s))
  const {drill,inset:q}=mounting(s)
  const anchors={
    J1:[9,3],J2:[w-3,8.5,true],J4:[18,3],J5:[s.uart1?28:18,3],J6:[w-21.25,h-3],
    J7:[3,h-8.5-s.adc*2.54,true],J8:[w-3,h-8.5-s.pwm*2.54,true],
    J10:[8.5,h-3],J11:[w-8.5-(s.gpio-s.bankSize)*2.54,3]
  }
  if(s.expander)Object.assign(anchors,bankLocation(s))
  for(const p of ports)add(p.ref==='J2'&&avr?isp(p,mm(w-4.25),11.5):header(p,...anchors[p.ref]))
  if(rowFit(s))arrangeRow(s,components,ports)
  if(s.tilt||s.tidy&&!s.keepPlacement)matchCodes(components)
  for(const c of components){
    c.locked=c.ref==='J1'
    c.feature='core'
    c.mount=c.pads[0].smd?'SMD':'THT'
  }
  const board={widthMm:w,heightMm:h,cornerRadiusMm:s.cornerRadiusMm,artwork:{version:1},
    core:{device:d,pinout:map,...(s.tidy?{tidy:true,...(rowFit(s)?{row:true}:{})}:{}),ports,clock:s.clock,inputV:s.inputV,rail,...(s.tilt?{tiltPart:s.tiltPart,zeroKey:s.zeroKey,holdMs:s.holdMs}:{}),...(s.expander?{expander:s.expander}:{}),alarm:s.alarm??null,accessories:s.accessories??null},components,traces:[],vias:[],
    holes:[[q,q],[w-q,q],[q,h-q],[w-q,h-q]].map(([a,b],i)=>({id:'H'+(i+1),x:mm(a),y:mm(b),drill}))}
  if(s.layerCount===4)board.stackup=innerStack(rail)
  board.ground=fabricationZones(board)
  return board
}
