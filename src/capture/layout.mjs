import {mm,passive,header,button} from '../stm32/parts.mjs'
import {linkParts} from '../auto/usb.mjs'
import {network,shunt,frontend,gates,series,bias,damp,inNet,gateNet,buffered,sampleNet} from './catalog.mjs'

export function captureOrigin(s){
  return {x:Math.round(s.widthMm/2)-9+s.placement.offset,y:18}
}
function move(c,x,y,flip=false){
  const dx=x-c.x,dy=y-c.y
  for(const p of [c,c.body,...c.pads]){
    p.x=mm(p.x+dx);p.y=mm(p.y+dy)
  }
  if(flip){
    for(const p of c.pads){p.x=mm(2*x-p.x);p.y=mm(2*y-p.y)}
    c.footprint+='_R180'
  }
  return c
}
function probes(s,add,port){
  const t=s.capture,h=s.heightMm
  const pitch=6.25
  const origin=Math.round(s.widthMm/2)-10-pitch*(t.channels-1)/2+(s.tidy?.375:0)
  const line=i=>origin+pitch*i
  for(const e of t.io){
    const {i}=e,x=line(i)
    add(header(port(e.ref),x,h-3.75),shunt(i,x+1.125,h-8.25),
      network(series(i),'330R',x,h-11.5,gateNet(i),inNet(i),true),
      network(bias(i),'47K',x+.75,h-14.875,gateNet(i),'GND'))
  }
  for(const part of t.banks){
    const lanes=gates[part.type].lanes
    const x=line(part.start+(part.count-1)/2)
    const y=h-(lanes===8?26:21)+s.placement.fan
    add(...frontend(part,x,y))
    for(let k=0;k<part.count;k++){
      const i=part.start+k
      const offset=lanes===1?1:lanes===2?2*k*2-2:(k-(part.count-1)/2)*2.25
      add(network(damp(i),'33R',x+offset,y-(lanes===8?8:4.375),sampleNet(i),buffered(i),true))
    }
  }
}
export function arrangeCapture(s,parts,ports){
  const t=s.capture,w=s.widthMm
  const ref=id=>parts.find(c=>c.ref===id),port=id=>ports.find(p=>p.ref===id)
  const add=(...items)=>parts.push(...items)
  const {x,y}=ref('U1')
  move(ref('C1'),x-6,y-4.5)
  move(ref('C5'),x-7.125,y+(s.tidy?1:.875))
  move(ref('C6'),x-11.375,y+1.75)
  move(ref('C7'),x-5.5,y-9.25)
  if(s.tidy){
    move(ref('C8'),x-15.75,y+.875)
    move(ref('R1'),x-18,y-.625)
    move(ref('C11'),x-9.375,y-5.25)
    move(ref('C12'),x-13.75,y-2.125,true)
  }else{
    move(ref('C8'),x-15.75,y+3.25)
    move(ref('R1'),x-18,y+3.25)
  }
  move(ref('R2'),x-1.875,y-9.25,true)
  if(ref('R3'))Object.assign(ref('R3'),passive('R3','10K',x+1.375,y+8.125,'BOOT1','GND',true))
  move(ref('SW1'),s.tidy?6.25:7,s.tidy?y+.125:12.5,s.tidy)
  const swd=header(port('J2'),x+4,3.25)
  add(move(swd,swd.x,swd.y,true),header(port('J3'),x-12,3.25),...linkParts(s,12.5))
  move(ref('U2'),w-28,10,true)
  move(ref('C9'),w-24.75,10,true)
  move(ref('C10'),w-31.25,10,true)
  if(t.armKey)add(button('SW2',w-27,24,'ARM_N'),passive('R8','10K',w-29.5,19.25,'3V3','ARM_N',true))
  if(t.indicator)add(passive('D1','RED',w-37,24,'RUN_N','LED_A'),passive('R6','2K2',w-37,21.5,'3V3','LED_A'))
  if(t.testHz)add(header(port('J12'),w-13,42),network('R9','330R',w-23,34,'TEST','CAL'))
  probes(s,add,port)
  for(const c of parts)if(c.source.mpn==='CC0603JRNPO9BN180')c.source={...c.source,lcsc:'C107040'}
}
