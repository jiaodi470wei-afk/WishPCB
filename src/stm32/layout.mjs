import {part,byName,pinsFor,regulator,crystal,headerSource,passiveSource} from './catalog.mjs'
import {auxiliaryParts} from './peripherals.mjs'
import {mounting} from './mechanics.mjs'
import {assignPins} from './config.mjs'
import {fabricationZones} from '../layout.mjs'
import {sourceFor} from '../sourcing.mjs'

const mm=x=>Math.round(x*1000)/1000
const body=(x,y,w,h)=>({x:mm(x-w/2),y:mm(y-h/2),width:mm(w),height:mm(h)})
const smd=(n,name,net,x,y,width,height)=>({number:String(n),name,net,x:mm(x),y:mm(y),width,height,smd:true,drill:0})
const th=(n,name,net,x,y,drill=1.02)=>({number:String(n),name,net,x:mm(x),y:mm(y),drill,diameter:1.75})
const chipSizes={'0603':[1.6,.8,1.5,.85,.95],'0805':[2,1.25,1.9,1,1.4],'1206':[3.2,1.6,2.8,1.3,1.8]}

function mcu(x,y,d,map){
  const pads=pinsFor(d).map((name,i)=>{
    const side=Math.floor(i/12),p=i%12*.5-2.75
    const [dx,dy]=[[-4.25,p],[p,4.25],[4.25,-p],[-p,-4.25]][side]
    return smd(i+1,name,map[name]?.net??null,x+dx,y+dy,side%2?.3:1.2,side%2?1.2:.3)
  })
  return {ref:'U1',value:d.model,x,y,kind:'mcu',pads,body:body(x,y,7,7),price:d.price,
    footprint:'LQFP-48_7x7_P0.50',source:part('STMicroelectronics',d.model,
      'LQFP48，7 × 7 mm，0.50 mm 脚距，圆点对应 1 脚。核对系列及容量',d.url,d.lcsc)}
}

function passive(ref,value,x,y,net1,net2,vertical=false){
  const kind={C:'capacitor',R:'resistor',D:'led'}[ref[0]]
  const size=value==='10uF'?'1206':value==='4.7uF'?'0805':'0603'
  const [w,h,pitch,a,b]=chipSizes[size]
  const pads=[net1,net2].map((net,i)=>{
    const off=(i-.5)*pitch
    return smd(i+1,kind==='led'?['K','A'][i]:String(i+1),net,x+(vertical?0:off),y+(vertical?off:0),vertical?b:a,vertical?a:b)
  })
  const price=kind==='led'?.12:size==='1206'?.45:size==='0805'?.2:kind==='resistor'?.03:.08
  return {ref,value,x:mm(x),y:mm(y),kind,pads,price,body:body(x,y,vertical?h:w,vertical?w:h),
    footprint:ref[0]+'_'+size+(vertical?'_V':'_H'),source:passiveSource(kind,value)}
}

function header({ref,label,signals},x,y,vertical=false){
  const pads=signals.map((net,i)=>th(i+1,net,net,x+(vertical?0:2.54*i),y+(vertical?2.54*i:0)))
  const len=signals.length*2.54
  x=mm((x+pads.at(-1).x)/2);y=mm((y+pads.at(-1).y)/2)
  return {ref,value:label,kind:'header',x,y,pads,pitchAxis:vertical?'y':'x',price:mm(.15+signals.length*.08),
    body:body(x,y,vertical?2.54:len,vertical?len:2.54),footprint:'HDR_1x'+signals.length+'_P2.54_'+(vertical?'V':'H'),
    source:headerSource(signals.length)}
}
function button(ref,x,y,net){
  return {ref,x,y,kind:'button',value:'B3F-6020',price:1.65,footprint:'SW_6x6_P5.00',body:body(x,y,6,6),
    pads:[th(1,'1',net,x-2.5,y,1.05),th(2,'2','GND',x+2.5,y,1.05)],source:sourceFor({kind:'button'})}
}

function ldo(x,y){
  const rows=[['VIN','5V',-1.2,-.95],['GND','GND',-1.2,0],['EN','5V',-1.2,.95],['NC',null,1.2,.95],['VOUT','3V3',1.2,-.95]]
  return {ref:'U2',kind:'ldo',value:'AP2112K-3.3',source:regulator,x,y,price:1.4,body:body(x,y,1.6,3),
    footprint:'SOT-25_P0.95',pads:rows.map(([name,net,a,b],i)=>smd(i+1,name,net,x+a,y+b,.8,.55))}
}

function resonator(x,y){
  // YSX321SL top view. Pad 1 is bottom left, pad 3 upper right. Pins 2/4 ground the case.
  const rows=[['OSC_OUT',-1.1,.85],['GND',1.1,.85],['OSC_IN',1.1,-.85],['GND',-1.1,-.85]]
  return {ref:'Y1',kind:'crystal',value:'8MHz / 12pF',source:crystal,x,y,price:1.2,body:body(x,y,3.2,2.5),
    footprint:'YSX321SL_3225_4P',pads:rows.map(([net,a,b],i)=>smd(i+1,['OUT','GND','IN','GND'][i],net,x+a,y+b,1.4,1.2))}
}

export function place(spec){
  const d=byName(spec.mcu),{map,ports}=assignPins(spec)
  const {widthMm:w,heightMm:h}=spec
  const x=Math.round(w/2),y=Math.round(h/2)
  const components=[mcu(x,y,d,map)]
  const add=(...parts)=>components.push(...parts)
  const chip=(ref,val,a,b,n1='3V3',n2='GND',v=false)=>add(passive(ref,val,x+a,y+b,n1,n2,v))
  // Every VDD/VBAT has its own short bypass. C5 + C6 serve VDDA/VSSA.
  chip('C1','100nF',-6,-3.5,'GND','3V3',true)
  chip('C2','100nF',3.5,6.125)
  if(d.series==='F103')chip('C3','100nF',6,-3.5,'GND','3V3',true)
  chip('C4','100nF',-3.5,-6.125,'GND','3V3')
  chip('C5',d.series==='F103'?'100nF':'10nF',-6.875,.875,'GND','3V3')
  chip('C6','1uF',-10.375,1.625,'GND','3V3')
  chip('C7','10uF',-5.5,-9)
  if(spec.clock.source==='HSE'){
    add(resonator(x-10.5,y-2.25))
    chip('C11','18pF',-9.5,-5.25,'GND','OSC_IN',true)
    chip('C12','18pF',-13.75,-.625,'OSC_OUT','GND',true)
  }
  // The reset capacitor returns directly to a local ground via, SW1 remains finger accessible.
  chip('C8','100nF',-12.25,4.5,'NRST','GND',true)
  chip('R1','10K',-10,4.5,'3V3','NRST',true)
  chip('R2','10K',-.25,-9.25,'BOOT0','GND')
  if(d.series==='F103')chip('R3','10K',.75,9.25,'BOOT1','GND')
  add(button('SW1',10,y+6,'NRST'))
  if(spec.inputV===5)add(ldo(11,10),passive('C9','4.7uF',7.75,10,'5V','GND',true),
    passive('C10','4.7uF',14.25,10,'3V3','GND',true))
  const extra=ports.find(p=>p.ref==='J11')
  const i2cX=extra?x-3.5:x+1.25
  if(spec.i2c){
    add(passive('R4','4K7',i2cX+2.5,8.5,'3V3','SDA',true),passive('R5','4K7',i2cX+5,8.5,'3V3','SCL',true))
  }
  add(...auxiliaryParts(spec,passive))
  if(spec.statusLed)add(passive('R6','2K2',10,y-3.75,'3V3','LED_A'),passive('D1','RED',10,y-1.25,'LED_N','LED_A'))
  if(spec.powerLed)add(passive('R7','2K2',17,8,'3V3','PWR_A',true),passive('D2','RED',17,12,'GND','PWR_A',true))
  if(spec.userKey)add(button('SW2',w-13,y+7,'KEY_N'),passive('R8','10K',w-13,y+2,'3V3','KEY_N'))
  const low=spec.uart2?16.65:8.5,lo=spec.spi===1?low+15.75:low,hi=spec.spi===2?w-24.25:w-8.5
  const {drill,inset:q,swd}=mounting(spec)
  const anchors={
    J1:[9,3],J2:[w-3,swd,true],J3:[x-9.5,3],J4:[w-3,21,true],J5:[i2cX,3],
    J6:[spec.spi===1?low:w-21.2,h-3],J7:[3,h-8-spec.adc*2.54,true],J8:[w-3,h-8-spec.pwm*2.54,true],
    J9:[8.5,h-3],J10:[(lo+hi-2.54*((ports.find(p=>p.ref==='J10')?.signals.length??1)-1))/2,h-3],J11:[w-8.5-2.54*((extra?.signals.length??1)-1),3]
  }
  for(const p of ports)add(header(p,...anchors[p.ref]))
  for(const c of components){
    c.locked=c.ref==='J1'
    c.feature='stm32'
    c.mount=c.pads[0].smd?'SMD':'THT'
  }
  const board={widthMm:w,heightMm:h,cornerRadiusMm:spec.cornerRadiusMm,artwork:{version:1},
    stm32:{device:d,pinout:map,ports,clock:spec.clock,inputV:spec.inputV,...(spec.accessories?{accessories:spec.accessories}:{})},components,traces:[],vias:[],
    holes:[[q,q],[w-q,q],[q,h-q],[w-q,h-q]].map(([a,b],i)=>({id:'H'+(i+1),x:mm(a),y:mm(b),drill}))}
  board.ground=fabricationZones(board)
  return board
}
