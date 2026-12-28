import {mm,passive,header,button} from '../stm32/parts.mjs'
import {linkParts} from '../auto/usb.mjs'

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
export function arrangeBench(s,parts,ports,t){
  const w=s.widthMm
  const ref=id=>parts.find(c=>c.ref===id),port=id=>ports.find(p=>p.ref===id)
  const add=(...items)=>parts.push(...items)
  const {x,y}=ref('U1')
  move(ref('C1'),x-6,y-4.5)
  move(ref('C5'),x-7.125,y+(s.tidy?1:.875))
  move(ref('C6'),x-11.375,y+1.75)
  const row=s.hub&&s.placement.fan>=5
  move(ref('C7'),row?x-10:x-5.5,row?y-8.625:y-9.25)
  const reset=y+(s.meter ? .25 : .125)
  if(s.tidy){
    move(ref('C8'),x-15.75,reset+.75)
    move(ref('R1'),x-18,reset-.75)
    move(ref('C11'),x-9.375,y-5.25)
    move(ref('C12'),x-13.75,y-2.125,true)
  }else{
    move(ref('C8'),x-15.75,y+3.25)
    move(ref('R1'),x-18,y+3.25)
  }
  move(ref('R2'),row?x-6.25:x-1.875,row?y-8.625:y-9.25,true)
  if(ref('R3'))Object.assign(ref('R3'),passive('R3','10K',x+1.375,y+8.125,'BOOT1','GND',true))
  if(s.meter&&s.placement.split||s.hub&&s.tidy){
    // Widen the escape on both sides of PB2. U1.24 remains within
    // 2 mm of its supply capacitor. PB2 has no strap on the F030.
    move(ref('C2'),x+4,y+6.125)
    if(ref('R3'))move(ref('R3'),x+.75,y+9.375)
  }
  // A deeper connector row leaves room for a compact bank of controls.
  // Move RESET beside its pull-up and BOOT nearer the strap resistor.
  const controls=row&&s.tidy&&[8,9].includes(s.placement.fan)
  move(ref('SW1'),controls?x-24.5:s.tidy?6.25:7,s.tidy?reset:12.5,s.tidy)
  const swd=header(port('J2'),x+(row?10.17:4),3.25)
  add(move(swd,swd.x,swd.y,true),header(port('J3'),x-(controls?14.5:row?16.5:12),3.25),...linkParts(s,s.hub?s.usbCenterY??12.5:12.5))
  move(ref('U2'),w-28,10,true)
  move(ref('C9'),w-24.75,10,true)
  move(ref('C10'),w-31.25,10,true)
  if(t.armKey)add(button('SW2',w-27,24,'ARM_N'),s.meter&&s.tidy?
    passive('R8','10K',w-32,21.5,'3V3','ARM_N'):passive('R8','10K',w-29.5,19.25,'3V3','ARM_N',true))
  if(t.indicator)add(passive('D1','RED',w-37,24,'RUN_N','LED_A'),passive('R6','2K2',w-37,21.5,'3V3','LED_A'))
  if(row||t.external5V){
    const plus=s.placement.fan===6
    // On a compact panel PA8 escapes above PB15. Put the run lamp to
    // the right of the push button so the two traces can stay in order.
    const stagger=t.external5V||s.placement.fan===7||controls
    // Leave the bridge decoupling and pull-ups clear even on non-tidy builds.
    const inward=t.external5V&&!controls?3.5:controls?Math.max(0,Math.min(s.placement.fan===8?3.5:6,w-33-x-14)):0
    const keyX=stagger?w-33-inward:plus?w-27:w-29,keyY=stagger?25.75:plus?26.25:25
    if(t.armKey){
      move(ref('SW2'),keyX,keyY)
      move(ref('R8'),keyX-2.5,keyY-4.75)
    }
    if(t.indicator){
      const lampX=stagger?w-26.5-inward:w-34,lampY=stagger?24.5:plus?29:28.5
      move(ref('D1'),lampX,lampY)
      move(ref('R6'),lampX,lampY-2.5)
    }
  }
  for(const c of parts)if(c.source.mpn==='CC0603JRNPO9BN180')c.source={...c.source,lcsc:'C107040'}
}
