import {arrangeBench} from '../auto/bench-layout.mjs'
import {mm,body,smd,passive,header} from '../stm32/parts.mjs'
import {terminal} from '../drive/catalog.mjs'
import {monitorFor,shuntFor,memoryFor,monitorMap,signals,ids,busNet,pullRefs} from './catalog.mjs'
import {channelBuses} from './resources.mjs'

const snap=n=>Math.round(n*8)/8
const pitchFor=(w,n)=>Math.min(20,Math.floor((w-20)*4/n)/4)
const gapFor=(w,n)=>snap(w/2-(n%2)*pitchFor(w,n)/2)
export const meterOrigin=({widthMm:w,meter:{channels:n},placement:p})=>
  ({x:(p.split?gapFor(w,n):Math.round(w/2)-9)+p.offset,y:18})
function frontend(e,cx,top){
  const ref=ids(e.i)
  const part=monitorFor(e),nets=monitorMap(e)
  const {pins,land:[w,h,pitch,rows,width,length]}=part
  const side=pins.length/2
  // Clockwise quarter turn from a conventional top view. Centre the
  // differential pair, not the package, on the shunt's centre line.
  const x=mm(cx-(side-2)*pitch/2),y=mm(top+rows/2)
  const pads=pins.map((name,i)=>{
    const offset=i<side?(side-1)/2-i:i-(3*side-1)/2
    return smd(i+1,name,nets[name],x+offset*pitch,i<side?top:top+rows,width,length)
  })
  const cap=pads[side]
  return [{ref:ref.monitor,x,y,kind:'current-monitor',value:part.source.mpn,footprint:part.packageId,
    source:part.source,price:part.price,pads,body:body(x,y,w,h)},
    passive(ref.cap,'100nF',snap(cap.x)-2.375,snap(cap.y),'GND','3V3')]
}

function shunt(e,x,y){
  const d=shuntFor(e),{out,input}=signals(e.i)
  // 2512 with 5 mm pad pitch. Wide vertical traces meet the south
  // side of each land. High-impedance sense lines exit to the north.
  return {ref:ids(e.i).shunt,x,y,kind:'resistor',value:e.mOhm+'mR',price:d.price,source:d.source,
    footprint:'R_2512_SENSE_H',body:body(x,y,6.35,3.2),
    pads:[out,input].map((net,i)=>smd(i+1,String(i+1),net,x+(i-.5)*5,y,2.15,3.6))}
}

function memory(t,x,y){
  const d=memoryFor(t),[ck,da]=busNet(2)
  const nets=['GND','GND','GND','GND',da,ck,'GND','3V3']
  const pins=['A0','A1','A2','GND','SDA','SCL','WP','VDD']
  return [{ref:'U4',kind:'fram',x,y,price:d.price,source:d.source,value:d.source.mpn,
    footprint:'SOIC8_3.9x4.9_P1.27_S',body:body(x,y,4.9,3.9),
    pads:pins.map((name,i)=>smd(i+1,name,nets[i],x+(i<4?i-1.5:5.5-i)*1.27,y+(i<4?2.7:-2.7),.6,1.55))},
    passive('C14','100nF',x-4.25,y-2.75,'GND','3V3')]
}

export function arrangeMeter(s,parts,ports){
  const {meter:t,heightMm:h,widthMm:w,placement:p}=s
  const add=(...items)=>parts.push(...items)
  arrangeBench(s,parts,ports,t)
  const {x}=parts[0]
  const center=w/2
  const pitch=pitchFor(w,t.channels)
  const at=i=>snap(center+(i-(t.channels-1)/2)*pitch)
  const top=h-26+p.bank
  for(const e of t.io){
    const cx=at(e.i),ref=ids(e.i),n=signals(e.i)
    add(terminal(ref.port,'CH'+(e.i+1),cx,h-4.75,n.out,n.input),
      shunt(e,cx,h-14),...frontend(e,cx,top))
    if(t.faultLeds){
      const limit=passive(ref.limit,'2K2',cx+1.75,top-5.125,'3V3',n.anode)
      for(const pad of limit.pads)pad.x=mm(2*limit.x-pad.x)
      limit.footprint+='_R180'
      add(limit,passive(ref.led,'RED',cx-1.75,top-5.125,n.alarm,n.anode))
    }
  }
  // J10 is a reference connection. The PCB has no load return pins in
  // the bank of pass-through terminals.
  add(header(ports.find(a=>a.ref==='J10'),3.5,29.25,true))
  const memX=x+(p.split?14.25+p.fan:11+p.fan),memY=p.split?26:36.5
  if(t.record)add(...memory(t,memX,memY))
  for(const n of channelBuses(t)){
    const nets=busNet(n)
    const cx=n===2?memX+5.5:p.split?gapFor(w,t.channels)+(n?1.25:-1.25):n===1?at(4)+4:x-1.875+p.fan*.875
    const y=n===2?memY-2.5:35.75
    const step=p.split&&n!==2?(n?2.5:-2.5):2.375
    pullRefs(n).forEach((id,i)=>add(passive(id,'2K2',cx+step*i,y,'3V3',nets[i],true)))
  }
}
