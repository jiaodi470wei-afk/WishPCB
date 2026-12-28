import {hubLanes} from '../hub/lanes.mjs'
import {meterLanes} from '../rail/lanes.mjs'
import {captureLanes} from '../capture/lanes.mjs'
import {surfaceLanes} from '../console/lanes.mjs'
import {motorLanes} from '../drive/lanes.mjs'
import {copper,obstacles,clear} from '../stm32/geometry.mjs'

// Reserve short lanes before A*. A group is accepted atomically, and only
// if both ends still refer to the selected pads, have the same net, and
// every segment clears the filled geometry. Do not replace inherited copper.
export function routeLink(b,mode=0){
  const byId=new Map(b.components.map(c=>[c.ref,c]))
  const kept=new Set(b.traces.map(t=>t.net))
  const round=n=>Math.round(n*8)/8
  const point=p=>[round(p.x),round(p.y)]
  const pad=k=>{
    const [id,i]=k.split('.')
    return byId.get(id)?.pads[i-1]
  }
  const occupied=obstacles(b)
  function lane(a,z,bends=[],width=.18,end){
    const p=pad(a),q=pad(z),net=p?.net
    if(!net||net!==q?.net||kept.has(net))return
    const edge=[net,a,z].join('|')
    const traces=[],vias=[]
    // A branch may terminate at an existing node of the same pad.
    if(end&&!b.traces.some(t=>t.net===net&&t.edge.split('|').includes(z)&&t.layer==='top'&&
      t.points.some(([x,y])=>end[0]===x&&end[1]===y)))return
    let points=[point(p)],layer='top'
    for(const [x,y,turn,widen] of [...bends,end??point(q)]){
      const [u,v]=points.at(-1)
      if(x!==u&&y!==v&&Math.abs(x-u)!==Math.abs(y-v))return
      if(x!==u||y!==v)points.push([x,y])
      if(widen){
        finish()
        width=widen
        points=[[x,y]]
      }
      if(turn){
        const id=edge+'-V'+(vias.length+1)
        vias.push({id,edge,net,x,y,diameter:.65,drill:.3,locked:false})
        finish()
        layer=layer==='top'?'bottom':'top'
        points=[[x,y]]
      }
    }
    function finish(){
      if(points.length>=2)traces.push({id:edge+'-L'+(traces.length+1),edge,net,layer,width,points,locked:false})
    }
    finish()
    if(layer==='bottom'&&q.smd||!traces.length)return
    const shapes=copper({components:[],traces,vias})
    if(shapes.some(o=>occupied.some(p=>!clear(o,p,.18))))return
    occupied.push(...shapes)
    b.traces.push(...traces)
    b.vias.push(...vias)
    return true
  }

  if(b.stm32.hub)hubLanes(b,{lane,pad,point,kept},mode)
  if(b.stm32.meter)meterLanes(b,{lane,pad,point,kept},mode)
  if(b.stm32.capture&&b.stm32.tidy)captureLanes(b,{lane,pad,point},mode)
  if(b.stm32.surface)surfaceLanes(b,{lane,pad,point},mode)
  if(b.stm32.surface&&!b.stm32.usbLink)return
  if(b.stm32.drive)motorLanes(b,{lane,pad,point,kept,occupied})
  for(const id of ['U10','U2']){
    const [x,y]=point(pad(id+'.1')),[,v]=point(pad(id+'.3'))
    const z=x+(id==='U2'?.875:1)
    lane(id+'.1',id+'.3',[[z-.625,y],[z,y-.625],[z,v+.625],[z-.625,v]],id==='U10'?.34:.36)
  }
  if(pad('D4.5')){
    const [x,y]=point(pad('D4.5'))
    const [cx,cy]=point(pad('C24.1'))
    // The local bypass reaches the TVS without routing between the USB pads.
    lane('D4.5','C24.1',[[x,y-1.25,1],[x-.875,y-1.25],[x-2.5,cy+1,1],[cx+1,cy+1]],.34)
  }
  if(b.stm32.capture||b.stm32.surface||b.stm32.meter||b.stm32.hub||!b.stm32.tidy)return
  if(b.stackup&&pad('BZ1.1')){
    // A single backside trunk feeds the sounder without a pair of UART
    // detours through the switching loop. Its positive pin is plated.
    const [u,v]=point(pad('U10.6'))
    const [s]=point(pad('BZ1.1'))
    lane('U10.6','BZ1.1',[[s,v+u-s,1]],.36)
  }
  if(b.stackup){
    const [a,z]=point(pad('J2.5'))
    // Leave reset near its RC network. Prefer an escape on the processor
    // side of C8. A through-hole debug header needs no via at the far end.
    for(const [id,dx] of [['C8.1',1.25],['R1.2',-1.25]]){
      if(pad(id)?.net!=='NRST')continue
      const [u,v]=point(pad(id)),viaX=u+dx
      if(v-z>a-viaX&&a>viaX&&lane(id,'J2.5',[[viaX,v,1],[a,v-a+viaX]]))break
    }
    // Maintain parallel northbound SWD exits in the gap between the key
    // and the regulator when the available space admits two .18 mm lanes.
    const key=byId.get('SW2'),cap=byId.get('C10')
    if(key&&cap&&key.y<byId.get('U1').y-12){
      const slot=round(cap.x-1)
      const [cx,cy]=point(pad('U1.37')),[tx,ty]=point(pad('J2.3'))
      const [u,v]=point(pad('U1.34')),[end]=point(pad('J2.2'))
      const clk=slot-.625
      if(ty===z&&clk>key.x+3.75&&clk>cx+1&&tx>=clk&&end>slot&&slot>u+1.25){
        lane('U1.37','J2.3',[[cx,cy-.875],[clk,cy-.875-clk+cx],[clk,z+tx-clk]])
        lane('U1.34','J2.2',[[u+1,v],[slot,v-slot+u+1],[slot,z+end-slot]])
      }
    }
  }
  // Two parallel UART lines exit the right side of the MCU and enter
  // the bridge from below. The generator can reject either escape.
  for(const [i,a,z] of [[0,'U1.31','U9.6'],[1,'U1.30','U9.7']]){
    const [sx,sy]=point(pad(a)),[ex,ey]=point(pad(z))
    const ty=ey+1.5+.5*i
    const knee=sx+6-.375*i
    if(ty>sy&&ex-knee>ty-sy+4)
      lane(a,z,[[knee,sy],[knee+ty-sy,ty],[ex-.625,ty],[ex,ty-.625]])
  }
  // Short direct runs at matched channel pitch. No layer transitions.
  for(let i=0;i<10;i++){
    const r='R'+(20+i),c='C'+(30+i)
    if(!byId.has(r))break
    lane(r+'.2',c+'.1')
    const a='J7.'+(i+2)
    const [u,v]=point(pad(a)),[cx,cy]=point(pad(r+'.1'))
    lane(a,r+'.1',cy>v&&cx-u>cy-v+2?[[cx-1.5-cy+v,v],[cx-1.5,cy]]:[])
  }
}
