import {passive,header} from '../stm32/parts.mjs'
import {arrangeBench} from '../auto/bench-layout.mjs'
import {network,shunt,frontend,gates,series,bias,damp,inNet,gateNet,buffered,sampleNet} from './catalog.mjs'

export function captureOrigin(s){
  return {x:Math.round(s.widthMm/2)-9+s.placement.offset,y:18}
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
  const port=id=>ports.find(p=>p.ref===id)
  const add=(...items)=>parts.push(...items)
  arrangeBench(s,parts,ports,t)
  if(t.testHz)add(header(port('J12'),w-13,42),network('R9','330R',w-23,34,'TEST','CAL'))
  probes(s,add,port)
}
