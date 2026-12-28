import {separateSupply} from './supply.mjs'
import {screw,terminal,shiftRows} from './connection.mjs'
import {arrangeBench} from '../auto/bench-layout.mjs'
import {body,mm,smd,passive,header} from '../stm32/parts.mjs'
import {ids,net,orderCodes,packages,partOf,pinNets,splitRx,rxNets,terminator,rx100,tvs} from './catalog.mjs'

const snap=n=>Math.round(n*8)/8
export const hubOrigin=s=>{
  const x=Math.round(s.widthMm/2)-10+s.placement.offset
  // SWD and the activity row travel together. Keep room for both mating
  // plugs when the external feed sits next to the reversed SWD header.
  return {x:s.hub.external5V&&s.placement.fan>=5?Math.min(x,s.widthMm-55):x,y:18}
}
export function slotCenter(w,n,slot){
  const pitch=Math.min(32,Math.floor((w-16)*4/n)/4)
  return snap(w/2+(slot-(n-1)/2)*pitch)
}
function chip(e,x,y,rx=false){
  const d=partOf(e),[w,h,p,rows,pw,pl]=packages[d.foot],count=d.pins.length/2
  const rot=e.txHiZ?(rx?270:90):e.type==='232'?270:e.type==='uart'?180:90
  const nets=rx?rxNets(e):pinNets(e)
  const pads=d.pins.map((name,i)=>{
    const a=i<count?-rows/2:rows/2
    const b=(i<count?i-(count-1)/2:(3*count-1)/2-i)*p
    const [u,v]=rot===270?[b,-a]:rot===90?[-b,a]:rot===180?[-a,-b]:[a,b]
    return smd(i+1,name,nets[i],x+u,y+v,rot%180?pw:pl,rot%180?pl:pw)
  })
  return {ref:rx?ids(e.i).rxu:ids(e.i).u,kind:'interface',value:e.part,source:d.source,price:d.price,x,y,pads,
    footprint:'LINK_'+d.foot+'_R'+rot,body:body(x,y,...(rot%180?[h,w]:[w,h]))}
}
function protection(ref,e,x,y){
  // Top view, rotated counterclockwise so 1,2 face the connector.
  return {ref,kind:'can-esd',source:tvs,value:tvs.mpn,x,y,price:1.45,footprint:'SOT23_IO_S',
    body:body(x,y,2.92,1.3),pads:[['IO1','L',-.95,1.05],['IO2','H',.95,1.05],['GND',null,0,-1.05]]
      .map(([name,k,a,b],i)=>smd(i+1,name,k?net(e,k):'GND',x+a,y+b,.62,1.05))}
}

function bank(s,e,x,y,add,port){
  const f=k=>net(e,k),id=ids(e.i),h=s.heightMm
  const conn=port(id.j)
  const linkY=h-14.5-shiftRows(s.hub)
  // Keep A/B and CAN centred between pins 1 and 2. On a 422 port
  // the receiver pair (pins 3,4) is centred 1.25 mm right of x.
  if(screw(e)){
    const offset=e.type==='422'?7.5:conn.signals.length===4?3.5:1.75
    add(terminal(conn,x-offset,h-8))
  }else add(header(conn,x-(e.type==='422'?5.08:1.27),h-3.25))
  if(e.type==='422')x+=.625
  const cap=(i,a,b,l,r,v=false)=>add(passive(id.c(i),'100nF',x+a,y+b,l,r,v))
  if(e.part!=='3V3'&&!e.txHiZ)add(chip(e,x,y))
  if(e.type==='can'){
    cap(0,-1.375,-4.75,'GND','3V3')
    if(e.hwSilent)add(passive(id.bias,'10K',x+4.375,y+2.75,f('S'),'3V3'))
    add(protection(id.esd,e,x,h-(screw(e)?16:8.5)))
  }else if(e.type==='485'||e.type==='422'){
    const full=e.type==='422'
    cap(0,full?6.125:4.125,2.75,'3V3','GND')
    add(passive(id.bias,'10K',x+(full?5.875:4.25),y-2.75,f('EN'),'GND'))
  }else if(e.type==='232'){
    // C1 / C2 close the flying loops. V+ and V- escape inwards
    // between the rows to avoid crossing either capacitor.
    cap(0,-1.625,-5.125,'GND','3V3',true)
    cap(1,-1.625,5.125,f('C1P'),f('C1M'))
    cap(2,1.25,5.125,f('C2P'),f('C2M'))
    cap(3,-4.25,.875,'GND',f('VP'),true)
    cap(4,4.25,.875,'GND',f('VM'),true)
    add(passive(id.bias,'10K',x-4.25,y-3.625,'GND',f('EN'),true))
  }else if(e.txHiZ){
    // The two channels face in opposite directions. Their 3V3 bypass
    // capacitors face north, the target-side bypass bank faces south.
    const remote=splitRx(e),ref=remote?f('REF'):'3V3'
    add(chip(e,x-3.875,y))
    cap(0,-1.125,-2,'GND','3V3',true)
    cap(1,-1.125,2,ref,'GND',true)
    if(remote){
      add(chip(e,x+3.875,y,true))
      cap(2,1.125,2,ref,'GND',true)
      cap(3,1.125,-2,'GND','3V3',true)
    }
    add(passive(id.bias,'10K',x-5.625,y-3.75,'3V3',f('DIN')),
      passive(id.gate,'10K',x-2.75,y+4.5,f('EN'),'GND'),
      passive(id.idle,'47K',x+6.875,y+.5,ref,remote?f('BIN'):f('DOUT'),true),
      passive(id.tx,'100R',x-4.875,y+5,f('BOUT'),f('JTX'),true),
      passive(id.rx,'100R',x+(remote?4.875:1.625),y+5,remote?f('BIN'):f('DOUT'),f('RX'),true),
      header(port(id.link),x-3.81,linkY))
  }else{
    const low=e.part==='3V3'
    if(!low){
      cap(0,3.75,-.25,'3V3','GND')
      cap(1,-3.75,.25,'GND',f('REF'))
      add(passive(id.idle,'47K',x+4.5,y+2.5,f('BIN'),f('REF')))
    }
    add(passive(id.tx,'100R',x-1.625,y+5,low?f('DIN'):f('BOUT'),f('JTX'),true),
      passive(id.rx,'100R',x+1.625,y+5,low?f('DOUT'):f('BIN'),f('RX'),true),
      header(port(id.link),x-3.81,linkY))
  }
  if(e.type==='232')add(passive(id.idle,'10K',x+.875,y-5.125,'3V3',f('DIN'),true))
  else if(e.type!=='uart'){
    const a=e.type==='can'?4.25:e.type==='422'?-6.125:-4.25
    add(a>0?passive(id.idle,'10K',x+a,y-2.75,f('DIN'),'3V3'):passive(id.idle,'10K',x+a,y-2.75,'3V3',f('DIN')))
  }
  else if(!e.txHiZ)add(passive(id.bias,'10K',x-3.75,y-2.75,'3V3',f('DIN')))
  if(e.term){
    const mid=x+(e.type==='422'?.625:0)
    const cy=linkY
    add(header(port(id.link),mid-4.25,cy))
    const a=mid+2.875,b=net(e,e.type==='can'?'H':e.type==='422'?'A':'B')
    const match=e.terminationOhm===100
    add({ref:id.term,kind:'resistor',value:match?'100R':'120R',source:match?rx100:terminator,x:a,y:cy,price:match?.18:.14,footprint:'R_1206_H',
      body:body(a,cy,3.2,1.6),pads:[f('TERM'),b].map((n,i)=>smd(i+1,String(i+1),n,a+(i-.5)*2.75,cy,1.25,1.75))})
  }
  if(e.led&&([2,3].includes(s.placement.fan)||s.placement.fan>=5)){
    const row=s.placement.fan>=5
    const xpos=row?snap(hubOrigin(s).x+.5+(e.slot-(s.hub.io.length-1)/2)*4.5):8.875+4*e.slot
    const lamp=passive(id.led,'RED',xpos,row?6.125:6.25,f('LED'),f('ALED'),true)
    lamp.footprint+='_R180'
    for(const p of lamp.pads)p.y=mm(2*lamp.y-p.y)
    add(passive(id.limit,'2K2',xpos,3,'3V3',f('ALED'),true),lamp)
  }else if(e.led){
    const level=h-36.5-shiftRows(s.hub)
    const strip=passive(id.limit,'2K2',x+1.875,level,'3V3',f('ALED'))
    strip.footprint+='_R180'
    for(const p of strip.pads)p.x=mm(2*strip.x-p.x)
    add(strip,passive(id.led,'RED',x-1.875,level,f('LED'),f('ALED')))
  }
}

export function arrangeHub(s,parts,ports){
  const t=s.hub
  arrangeBench(s,parts,ports,t)
  if(t.external5V)separateSupply(s,parts)
  for(const e of t.io)bank(s,e,slotCenter(s.widthMm,t.io.length,e.slot),s.heightMm-26-shiftRows(t)+s.placement.depth,
    (...more)=>parts.push(...more),id=>ports.find(p=>p.ref===id))
  for(const c of parts)if(!c.source.lcsc&&c.source.maker==='YAGEO'&&orderCodes[c.source.mpn])
    c.source={...c.source,lcsc:orderCodes[c.source.mpn]}
}
