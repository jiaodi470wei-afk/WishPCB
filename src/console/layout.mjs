import {mm,passive,header,button} from '../stm32/parts.mjs'
import {auxiliaryParts,memories} from '../stm32/peripherals.mjs'
import {linkParts} from '../auto/usb.mjs'
import {catalog,rotary,expander,converter,logicGate,loopResistor,musicBridge,bridgeClock,bridgeCap,dinJack} from './catalog.mjs'
const snap=x=>Math.round(x*8)/8

export function origin(s){
  const {left,right,head}=s.surface.size
  // The last preset key sits next to the crystal load capacitors.
  // Reserve the complete HSE network even when the panel has few strips.
  const margin=s.surface.scenes&&s.clock.source==='HSE'?15:12
  return {x:Math.round(Math.min(s.widthMm-right-12,Math.max(left+margin,s.widthMm/2+s.placement.offset))),y:head/2+1}
}
function move(c,x,y,...others){
  const dx=x-c.x,dy=y-c.y
  for(const a of [c,...others])for(const p of [a,a.body,...a.pads]){
    p.x=mm(p.x+dx);p.y=mm(p.y+dy)
  }
}
function flip(...list){
  for(const c of list){
    for(const p of c.pads){p.x=mm(2*c.x-p.x);p.y=mm(2*c.y-p.y)}
    c.footprint+='_R180'
  }
}

function power(s,add,part,port){
  const t=s.surface,w=s.widthMm
  if(!s.usbLink){
    add(header(port('J1'),w-14,3))
    move(part('U2'),w-12,12)
    move(part('C9'),w-15.25,12)
    move(part('C10'),w-8.75,12)
    return
  }
  const side=12.5
  const music=t.host==='midi'
  add(...linkParts(s,side).filter(c=>!music||!['U9','C22','C23'].includes(c.ref)))
  move(part('U2'),w-28,side-2.5)
  move(part('C9'),w-24.75,side-2.5)
  move(part('C10'),w-31.25,side-2.5)
  flip(part('U2'),part('C9'),part('C10'))
  if(music){
    const x=mm(w-11.25+.65),y=mm(side+17.2)
    add(musicBridge(x,y),passive('C22','100nF',x+2.65,y-5.75,'3V3','GND'),
      passive('C23','100nF',x+4.875,y+2.75,'GND','3V3',true),
      bridgeClock(x-7,y-3.2),bridgeCap('C27',x-5.9,y-6.75,'GND','USB_XI',true),
      bridgeCap('C28',x-8.1,y+.25,'USB_XO','GND',true),
      ...logicGate('U13','inv',snap(x-15),snap(y+1),'MOUT','RX1'))
  }
}

function led(add,d,r,x,y,net,green=false){
  const a='A_'+net
  const lamp=passive('D'+d,'RED',x,y,net,a)
  if(green)Object.assign(lamp,{source:catalog.green,value:'GREEN'})
  add(lamp,passive('R'+r,'2K2',x,y-2.25,'3V3',a))
}
function service(s,add,port,x){
  const t=s.surface
  if(t.din){
    add(dinJack(port('J11')),
      loopResistor('R15','feed',14,19,'3V3','MIDI_4'),
      loopResistor('R16','sink',22.5,19,'MIDI_5','EXT_BUF'),
      ...logicGate('U14','buf',25.75,24,'EXT_TX','EXT_BUF'),
      passive('R17','10K',21.5,24,'3V3','EXT_TX'))
  }
  if(t.scenes){
    const [u,c]=auxiliaryParts({accessories:{memory:memories[0].name},widthMm:s.widthMm},passive)
    move(u,x+19,10.25,c)
    flip(u,c)
    move(c,u.x-4.875,u.y+1.155)
    add(u,c)
    for(let i=0;i<t.scenes;i++){
      const sx=t.size.left-4-14*(t.scenes-1-i)
      add(button('SW'+(21+i),sx,16,'BANK'+(i+1)))
      led(add,31+i,70+i,sx,8,'SAVE'+(i+1),true)
    }
  }
}

function strips(s,add){
  const t=s.surface,{pitch,strips,head,controls}=t.size
  const start=(s.widthMm-(strips-1)*pitch)/2
  const under=s.heightMm-t.size.height
  const first=head+Math.floor(under/2)
  const bankY=first+(t.knobs?28:0)+7
  for(let i=0;i<strips;i++){
    const x=start+pitch*i,n=i+1
    if(i<t.knobs){
      const y=first+15
      add(rotary(i,x,y),passive('R'+(20+i),'1K',x,y-10,'AIN'+i,'IN'+i,true),
        passive('C'+(30+i),'100nF',x+2.25,y-10,'AIN'+i,'GND',true))
    }
    if(i<t.indicators)led(add,11+i,40+i,x-(t.pickup?2:0),bankY,'STAT'+n)
    if(t.pickup&&i<t.knobs)led(add,41+i,80+i,x+(i<t.indicators?2:0),bankY,'WAIT'+n,true)
    if(i<t.keys)add(button('SW'+(3+i),x,first+controls-5,'KEY'+n))
  }
  for(const [i,bank]of t.banks.entries()){
    const at=t.banks.length===1?Math.floor(strips/2)-.5:1.5+4*i
    const x=strips>1?Math.min(s.widthMm-12,start+at*pitch):s.widthMm/2
    add(...expander(bank,x,bankY))
  }
}

// One 2-pin pair per field channel prevents a disconnected return when
// unplugging any other channel. Headers share the front edge and polarity.
function terminals(s,add,port){
  const t=s.surface,{terminals}=t.size
  const y=s.heightMm-3.5
  let x=(s.widthMm-(terminals-1)*8)/2
  for(const [base,count]of [[20,t.analogInputs],[30,t.contacts],[40,t.analogOutputs],[50,t.logicOutputs]]){
    if(base===40&&count)add(...converter(t,x+4*(count-1),y-13.5))
    for(let i=0;i<count;i++,x+=8){
      const p=port('J'+(base+i)),a=snap(x-1.27),net=p.signals[0],n=i+1
      add(header(p,mm(x-1.27),y))
      const series=(id,b)=>add(passive('R'+id,'1K',a,y-5,b,net,true))
      if(base===20){
        const j=t.knobs+i
        series(20+j,'AIN'+j)
        add(passive('C'+(30+j),'100nF',a+2.5,y-5,'AIN'+j,'GND',true))
      }
      if(base===30){
        series(100+i,'SENSE'+n)
        add(passive('C'+(50+i),'100nF',a+2.5,y-5,'SENSE'+n,'GND',true),
          passive('R'+(110+i),'10K',a,y-8.5,'3V3','SENSE'+n,true))
      }
      if(base===40)series(120+i,'DAC'+n)
      if(base===50){
        series(130+i,'BIT'+n)
        add(passive('R'+(140+i),'10K',a+2.5,y-5,'BIT'+n,'GND',true))
      }
    }
  }
}
export function arrangeSurface(s,parts,ports){
  const add=(...items)=>parts.push(...items)
  const part=id=>parts.find(c=>c.ref===id),port=id=>ports.find(p=>p.ref===id)
  const {x,y}=part('U1')
  move(part('R2'),x-1.875,y-9.25)
  flip(part('R2'))
  move(part('C1'),x-6,y-4.5)
  move(part('SW1'),8,24)
  move(part('C7'),x-5.5,y-9.25)
  if(s.clock.source==='HSE'){
    move(part('C5'),x-7.25,y+.875)
    move(part('C6'),x-11.375,y+1.75)
  }
  if(part('R3'))Object.assign(part('R3'),passive('R3','10K',x+1.375,y+8.125,'BOOT1','GND',true))
  if(s.i2c){
    move(part('R4'),x+.5,y-9.25)
    move(part('R5'),x+2.75,y-9.25)
  }
  const swd=header(port('J2'),x+4,3.25)
  flip(swd)
  add(swd,header(port('J3'),x-12,3.25))
  power(s,add,part,port)
  service(s,add,port,x)
  strips(s,add)
  terminals(s,add,port)
  for(const c of parts){
    if(c.source.mpn==='CC0603JRNPO9BN180')c.source={...c.source,lcsc:'C107040'}
    if(c.source.mpn==='RC0603FR-071KL')c.source={...c.source,lcsc:'C22548'}
    if(c.source.mpn==='CC0603KRX7R7BB105')c.source={...c.source,lcsc:'C106248'}
    if(c.source.mpn==='CC0603KRX7R9BB103')c.source={...c.source,lcsc:'C100042'}
    if(c.ref==='J2')c.source={...c.source,lcsc:'C5993812'}
  }
}
