import {hubOrigin,arrangeHub} from '../hub/layout.mjs'
import {meterOrigin,arrangeMeter} from '../rail/layout.mjs'
import {captureOrigin,arrangeCapture} from '../capture/layout.mjs'
import {origin,arrangeSurface} from '../console/layout.mjs'
import {locatingHoles} from '../console/catalog.mjs'
import {arrangeDrive} from '../drive/layout.mjs'
import {linkOrigin,arrangeLink} from '../auto/link-layout.mjs'
import {innerStack} from '../stack.mjs'
import {part,byName,pinsFor,crystal} from './catalog.mjs'
import {auxiliaryParts} from './peripherals.mjs'
import {mounting} from './mechanics.mjs'
import {assignPins} from './config.mjs'
import {fabricationZones} from '../layout.mjs'
import {mm,body,smd,passive,header,button,ldo} from './parts.mjs'
import {bankHeight,bankLocation,bankParts} from '../auto/pwm.mjs'
import {matchCodes} from '../auto/ordering.mjs'
import {sensorParts} from '../auto/sensors.mjs'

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

function resonator(x,y){
  // YSX321SL top view. Pad 1 is bottom left, pad 3 upper right. Pins 2/4 ground the case.
  const rows=[['OSC_OUT',-1.1,.85],['GND',1.1,.85],['OSC_IN',1.1,-.85],['GND',-1.1,-.85]]
  return {ref:'Y1',kind:'crystal',value:'8MHz / 12pF',source:crystal,x,y,price:1.2,body:body(x,y,3.2,2.5),
    footprint:'YSX321SL_3225_4P',pads:rows.map(([net,a,b],i)=>smd(i+1,['OUT','GND','IN','GND'][i],net,x+a,y+b,1.4,1.2))}
}

export function place(spec){
  const d=byName(spec.mcu,!!(spec.capture||spec.meter),!!spec.hub),{map,ports}=assignPins(spec)
  const {widthMm:w,heightMm:h}=spec
  const localH=h-bankHeight(spec)
  const {x,y}=spec.hub?hubOrigin(spec):spec.meter?meterOrigin(spec):spec.capture?captureOrigin(spec):spec.surface?origin(spec):spec.usbLink?linkOrigin(spec,localH):{x:spec.application&&(spec.buzzer||spec.accessories||spec.tilt||spec.light||spec.humidity)?Math.max(28,Math.round(w*.42)):Math.round(w/2),y:Math.round(localH/2)}
  const components=[mcu(x,y,d,map)]
  const add=(...parts)=>components.push(...parts)
  const chip=(ref,val,a,b,n1='3V3',n2='GND',v=false)=>add(passive(ref,val,x+a,y+b,n1,n2,v))
  // Every VDD/VBAT has its own short bypass. C5 + C6 serve VDDA/VSSA.
  chip('C1','100nF',-6,-3.5,'GND','3V3',true)
  chip('C2','100nF',3.5,6.125)
  if(d.series!=='F030')chip('C3','100nF',6,-3.5,'GND','3V3',true)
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
  if(d.series!=='F030')chip('R3','10K',.75,9.25,'BOOT1','GND')
  add(button('SW1',10,y+6,'NRST'))
  if(spec.inputV===5)add(ldo(11,10),passive('C9','4.7uF',7.75,10,'5V','GND',true),
    passive('C10','4.7uF',14.25,10,'3V3','GND',true))
  const extra=ports.find(p=>p.ref==='J11')
  const i2cX=extra?x-3.5:x+1.25
  if(spec.i2c){
    add(passive('R4','4K7',i2cX+2.5,8.5,'3V3','SDA',true),passive('R5','4K7',i2cX+5,8.5,'3V3','SCL',true))
  }
  add(...(spec.application?sensorParts({...spec,heightMm:localH}):auxiliaryParts(spec,passive)),...bankParts(spec))
  if(spec.statusLed)add(passive('R6','2K2',10,y-3.75,'3V3','LED_A'),passive('D1','RED',10,y-1.25,'LED_N','LED_A'))
  if(spec.powerLed)add(passive('R7','2K2',17,8,'3V3','PWR_A',true),passive('D2','RED',17,12,'GND','PWR_A',true))
  if(spec.userKey){
    if(spec.application)add(button('SW2',19,localH-10,'KEY_N'),passive('R8','10K',13.75,localH-10,'3V3','KEY_N',true))
    else add(button('SW2',w-13,y+7,'KEY_N'),passive('R8','10K',w-13,y+2,'3V3','KEY_N'))
  }
  const low=spec.uart2?16.65:8.5,lo=spec.spi===1?low+15.75:low,hi=spec.spi===2?w-24.25:w-8.5
  const {drill,inset:q,swd}=mounting(spec)
  const anchors={
    J1:[9,3],J2:[w-3,swd,true],J3:[x-9.5,3],J4:[w-3,21,true],J5:[i2cX,3],
    J6:[spec.spi===1?low:w-21.2,h-3],J7:[3,h-8-spec.adc*2.54,true],J8:[w-3,h-8-spec.pwm*2.54,true],
    J9:[8.5,h-3],J13:[3,9,true],J10:[(lo+hi-2.54*((ports.find(p=>p.ref==='J10')?.signals.length??1)-1))/2,h-3],J11:[w-8.5-2.54*((extra?.signals.length??1)-1),3]
  }
  if(spec.expander){
    Object.assign(anchors,bankLocation(spec))
    anchors.J10=[low,h-3]
    anchors.J6=[w-21.25,h-3]
  }
  if(spec.hub)arrangeHub(spec,components,ports)
  else if(spec.meter)arrangeMeter(spec,components,ports)
  else if(spec.capture)arrangeCapture(spec,components,ports)
  else if(spec.surface)arrangeSurface(spec,components,ports)
  else if(spec.usbLink)arrangeLink(spec,localH,components,ports)
  else for(const p of ports)add(header(p,...anchors[p.ref]))
  if(spec.drive)arrangeDrive(spec,components,ports)
  if(spec.surface||spec.usbLink||spec.tilt)matchCodes(components)
  for(const c of components){
    c.locked=c.ref==='J1'||c.kind==='din'
    c.feature='stm32'
    c.mount=c.pads[0].smd?'SMD':'THT'
  }
  const board={widthMm:w,heightMm:h,cornerRadiusMm:spec.cornerRadiusMm,artwork:{version:1},
    stm32:{device:d,pinout:map,ports,clock:spec.clock,...(spec.hub?{hub:spec.hub}:{}),...(spec.meter?{meter:spec.meter}:{}),...(spec.capture?{capture:spec.capture}:{}),...(spec.surface?{surface:spec.surface}:{}),...(spec.drive?{drive:spec.drive}:{}),inputV:spec.inputV,...(spec.usbLink?{usbLink:true}:{}),
      ...(!spec.application&&spec.tidy?{tidy:true}:{}),
      ...(spec.application?{application:true,...(spec.tidy?{tidy:true}:{}),...(spec.tilt?{tiltPart:spec.tiltPart,zeroKey:spec.zeroKey,holdMs:spec.holdMs}:{}),rail:'3V3',alarm:spec.alarm,...(spec.expander?{expander:spec.expander}:{})}:{}),...(spec.accessories?{accessories:spec.accessories}:{})},components,traces:[],vias:[],
    holes:[[q,q],[w-q,q],[q,h-q],[w-q,h-q]].map(([a,b],i)=>({id:'H'+(i+1),x:mm(a),y:mm(b),drill}))}
  if(spec.surface?.din)board.holes.push(...locatingHoles(components.find(c=>c.kind==='din')))
  if(spec.layerCount===4)board.stackup=innerStack()
  board.ground=fabricationZones(board)
  return board
}
