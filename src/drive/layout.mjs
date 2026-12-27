import {mm,header,passive} from '../stm32/parts.mjs'
import {terminal,bridge,latch,schmitt,isolator,motorSupply,driverCaps} from './catalog.mjs'

// Reserve the south edge for the four field wire openings. Locate electronics
// from their connection, keeping control and high-current terminals separate.
export function arrangeDrive(s,parts,ports){
  const d=s.drive,w=s.widthMm,h=s.heightMm,p=s.placement
  const get=ref=>parts.find(c=>c.ref===ref)
  const move=(ref,x,y)=>{
    const t=get(ref)
    const a=x-t.x,b=y-t.y
    for(const k of [t,t.body,...t.pads]){k.x=mm(k.x+a);k.y=mm(k.y+b)}
  }
  const {x,y}=get('U1')
  const dx=p.bridge??0,D=Math.round((w-9)/2)+dx,H=h-21+(p.south??0),south=h-5.25
  const add=(...items)=>parts.push(...items)
  const port=(ref,label,signals)=>{const row={ref,label,signals};ports.push(row);return row}
  const block=(id,label,a,n1,n2)=>{
    port(id,label,[n1,n2])
    add(terminal(id,label,a,south,n1,n2))
  }
  move('SW1',9.5,11)
  move('R6',16.75,8.5)
  move('D1',16.75,11)
  if(get('R3')){
    if(s.tidy)Object.assign(get('R3'),passive('R3','10K',x+.375,y+9.625,'BOOT1','GND',true))
    else move('R3',x+3.625,y+8.375)
  }
  if(s.tidy){
    move('C5',x-6.875,y+.375)
    move('C6',x-10.375,y+.375)
    move('C7',x-6.5,y-9)
    move('R2',x-2.5,y-9.25)
    move('R8',x+2,y-9.25)
  }
  // The same 4-way pin sequence is used at both feedback connectors.
  for(let axis=1;axis<=d.axes;axis++){
    const second=axis===2
    const a='H'+axis+'A',b='H'+axis+'B'
    const row=port('J'+(10+axis),'ENC'+axis,['GND',a,b,'3V3'])
    // The nearest SWD pad can move closer to the feedback port when a
    // single-axis outline is retained. Keep one full header pitch and gap.
    const swd=Math.min(...get('J2').pads.map(q=>q.x))
    const encX=Math.min(x-9.5+(p.enc??0),swd-7.62-2.9)
    const jack=second?header(row,encX,3):header(row,3,y+(d.axes===2?-1.5:2.5),true)
    if(second){
      for(const pad of jack.pads)pad.x=mm(jack.x*2-pad.x)
      jack.footprint+='_R180'
    }
    add(jack)
    for(let j=0;j<2;j++){
      const i=(axis-1)*2+j,line=row.signals[j+1],sig='E'+line.slice(1)
      const q=jack.pads[j+1],pos=(v,z=0)=>second?[q.x+z,v]:[v,q.y+z]
      add(passive('R'+(30+i),'4K7',...pos(7.5,-.75),'3V3',line,!second),
        passive('R'+(34+i),'1K',...pos(11.25),line,sig,second),
        passive('C'+(60+i),'1nF',...pos(14.375,.75),sig,'GND',!second))
    }
  }
  const tb=d.driver==='TB6612FNG'
  const run=p.offset??0
  const lockX=D-18.5+run,lockY=H-5
  const optX=D-24.5+run,optY=H+4
  add(bridge(D,H,d),...driverCaps(D,H,d))
  add(latch(lockX,lockY),passive('C46','100nF',lockX+1.125,lockY-2.875,'GND','3V3'),
    passive('R40','10K',lockX-3.75,lockY-1.75,'GND','ARM_CLK',true),
    passive('R41','10K',lockX-2.875,lockY+4,'PERMIT','GND'),
    schmitt(lockX+2,optY),
    passive('C47','100nF',lockX+.25,optY-3.125,'GND','3V3'),
    passive('R42','10K',lockX+2.75,optY+3.75,'STOP_IN','GND'),
    passive('C48','1nF',lockX+2.75,optY+5.75,'STOP_IN','GND'),
    passive('R43','10K',lockX+.75,lockY+3.625,'GND','DRIVE_GO'),
    isolator(optX,optY),
    passive('R44','1K',optX+(p.south?5.625:4.625),optY+(p.south?3.125:4.25),'LOOP_SRC','LOOP_O',true),
    passive('R46','330R',D-9,H+2.25,'VM','SENSE_M',true),
    passive('R47','330R',D-9,H+5.75,'SENSE_M','VM_LED',true))
  const supplyX=Math.min(w-12.5,D+26)
  add(...motorSupply(supplyX-2.5,H+4.25))
  block('J13','NC STOP',Math.max(12.75,D-23),'LOOP_O','STOP_IN')
  block('J14','POWER',supplyX,'VM_IN','GND')
  const spacing=p.out??7.25
  block('J15','MOTOR A',D-(d.axes===2?spacing:tb?3:1.25),'MA1','MA2')
  if(d.axes===2)block('J16','MOTOR B',D+spacing,'MB2','MB1')
}

export function drivePlacements(s,base){
  if(base)return [base.spec.placement]
  const boot={boot:true,keyNorth:6.125,swd:-6,y:-3,enc:4}
  if(!s.tidy)return [{...boot,y:-4,bridge:1,keyNorth:5,enc:0}]
  // Cover every permutation of the three interlock GPIOs. Pair two orders
  // with each mechanical position to bound the routing time on each stack.
  const poses=[boot,{...boot,x:1,enc:3,out:6.5,bridge:1},
    {...boot,y:-4,enc:3.5,offset:-1,south:1}]
  const orders=s.axes===1?[2,5,0,3,1,4]:[2,5,3,0,1,4]
  return orders.map((controls,i)=>({...poses[i%3],controls}))
}
