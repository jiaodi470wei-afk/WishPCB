// Dimensions in mm. Origin on the TOP face at the lower-left of the
// bounding rectangle, like the mechanical DXF. A body is an envelope,
// not a manufacturer's 3D model. Holes and locations come from this board.
import {terminalAccess} from './tool-space.mjs'
import {fitModel} from './mechanical.mjs'
const n=x=>+x.toFixed(6)
const levels={terminal:9.78,usb:10.9,header:8.38,key:5}
const outside=(x,a,b)=>Math.max(a-x,0,x-b)
const side=(x,y,[a,b,c,d])=>Math.hypot(outside(x,a,c),outside(y,b,d))
const distance=(a,b)=>Math.hypot(Math.max(a[0]-b[2],b[0]-a[2],0),Math.max(a[1]-b[3],b[1]-a[3],0))

// Signed distance to a rounded rectangle, positive when inside. A circular
// support is fully backed iff its radius is no larger than this distance.
export function supportRadius({w,h,r},{x,y}){
  const u=Math.min(x,w-x),v=Math.min(y,h-y)
  if(u>=r||v>=r)return Math.min(u,v)
  return r-Math.hypot(r-u,r-v)
}
function basic(c){
  if(c.ref==='J1'){
    if(c.source.mpn!=='USB-B01')throw Error('USB 插座机械尺寸待更新。')
    return 'usb'
  }
  if(c.kind==='header'){
    if(/^JL102-3500[345]G01$/.test(c.source.mpn))return 'terminal'
    if(!/^TSW-10[2-5]-07-G-S$/.test(c.source.mpn))throw Error('排针机械尺寸待更新。')
    return 'header'
  }
  if(/^SW/.test(c.ref)){
    if(c.source.mpn!=='B3F-6020')throw Error('按键机械尺寸待更新。')
    return 'key'
  }
  if(c.mount==='THT')throw Error('待补充通孔器件外形 '+c.ref)
  return c.ref==='Y1'?'xtal':/^R/.test(c.ref)?'res':/^C/.test(c.ref)?'cap':
    /^D(?:1|1[1-4])$/.test(c.ref)?'led':c.ref==='U1'?'cpu':'ic'
}
function envelope(c,h,access){
  const kind=basic(c),t=c.body
  const box=[t.x,h-t.y-t.height,t.x+t.width,h-t.y].map(n)
  const pins=c.pads.map(p=>({n:String(p.number),x:n(p.x),y:n(h-p.y),w:p.width??p.diameter,h:p.height??p.diameter,
    d:p.drill??0,net:p.net||'',round:!!(p.diameter&&String(p.number)!=='1')}))
  const role=access?.role??c.value
  if(box[2]<=box[0]||box[3]<=box[1]||!pins.length||!pins.every(p=>p.w>0&&p.h>0&&p.d>=0))throw Error('无效机械外形 '+c.ref)
  if(kind==='header'&&(!pins.every(p=>p.d>=1)||box[2]-box[0]<pins.length*2.54-.01))throw Error('排针宽度或孔径异常 '+c.ref)
  if(kind==='key'&&pins.length!==2)throw Error('按键孔数不一致 '+c.ref)
  // Low components get a clearance budget. Do not infer actual component
  // height from the footprint or the LCSC part number.
  const allowance=kind==='res'||kind==='cap'||kind==='led'?2:3
  return {ref:c.ref,kind,part:c.source.mpn,role,box,x:n(c.x),y:n(h-c.y),
    top:levels[kind]??allowance,allocated:!levels[kind],pins}
}
const nearest=(list)=>list.reduce((a,b)=>b.gap<a.gap?b:a,{ref:'',gap:1e6})
function checkHole(model,hole){
  const {x,y}=hole,items=model.parts,vias=model.vias
  const obstacle=nearest(items.map(c=>({ref:c.ref,gap:side(x,y,c.box)})))
  const pad=nearest(items.flatMap(c=>c.pins.map(p=>({
    ref:c.ref+'.'+p.n,gap:p.round?Math.hypot(p.x-x,p.y-y)-p.w/2:
      side(x,y,[p.x-p.w/2,p.y-p.h/2,p.x+p.w/2,p.y+p.h/2])
  }))))
  const via=nearest(vias.map((p,i)=>({ref:'VIA'+(i+1),gap:Math.hypot(x-p.x,y-p.y)-p.d/2})))
  const outline=supportRadius(model,hole)
  const limit=Math.min(outline,obstacle.gap,pad.gap,via.gap)
  if(!(limit>hole.d/2))throw Error('安装孔边界待复核 '+hole.ref)
  const two=q=>({ref:q.ref,gap:n(q.gap)})
  return {...hole,edge:n(outline),obstacle:two(obstacle),pad:two(pad),
    via:vias.length?two(via):null,radius:n(limit),diameter:Math.floor(limit*200+1e-7)/100}
}
function headers(parts){
  return parts.filter(p=>p.kind==='header').map(p=>{
    const higher=parts.filter(q=>q!==p&&q.top>2.54)
    // Uniform expansion in X and Y. A Euclidean corner distance would
    // overestimate the allowable size for a rectangular mating housing.
    const nearestTall=nearest(higher.map(c=>{
      const a=p.box,b=c.box
      return {ref:c.ref,gap:Math.max(0,a[0]-b[2],b[0]-a[2],a[1]-b[3],b[1]-a[3])}
    }))
    const other=nearest(higher.filter(q=>q.kind==='header').map(c=>({
      ref:c.ref,gap:Math.max(0,p.box[0]-c.box[2],c.box[0]-p.box[2],p.box[1]-c.box[3],c.box[1]-p.box[3])/2
    })))
    const q=nearest([nearestTall,other])
    return {ref:p.ref,limit:n(q.gap),neighbor:q.ref}
  })
}
export function mountModel(v){
  const access=fitModel(v),b=v.board,{w,h,r}=access,thickness=b.stackup?.nominalMm??1.6
  const parts=b.components.map(c=>envelope(c,h,access.devices.find(p=>p.ref===c.ref)))
  const vias=b.vias.map(p=>({x:n(p.x),y:n(h-p.y),d:p.diameter}))
  const base={id:v.id,w,h,r,thickness,parts,vias}
  const holes=access.holes.map(o=>checkHole(base,o))
  const bores=parts.flatMap(c=>c.pins.filter(p=>p.d).map(p=>({ref:c.ref+'.'+p.n,x:p.x,y:p.y,d:p.d})))
  const contacts=[]
  for(const [i,c] of parts.entries()){
    if(c.kind!=='usb'&&c.box.some((a,j)=>a<0||a>(j%2?h:w)))throw Error('元件超出板框 '+c.ref)
    for(const p of parts.slice(0,i)){
      const width=Math.min(c.box[2],p.box[2])-Math.max(c.box[0],p.box[0])
      const height=Math.min(c.box[3],p.box[3])-Math.max(c.box[1],p.box[1])
      if(width>1e-5&&height>1e-5)contacts.push([c.ref,p.ref,n(width),n(height)])
    }
  }
  const switches=parts.filter(c=>c.kind==='key').map(c=>{
    const other=nearest(parts.filter(p=>p.top>=c.top&&p!==c).map(p=>({ref:p.ref,gap:side(c.x,c.y,p.box)})))
    return {ref:c.ref,neighbor:other.ref,free:n(other.gap)}
  })
  const usb=parts.find(c=>c.kind==='usb')
  const near=nearest(parts.filter(p=>p!==usb).map(c=>({ref:c.ref,gap:distance(c.box,usb.box)})))
  const accessTests=terminalAccess(parts)
  return {...base,holes,bores,contacts,switches,headers:headers(parts),...(accessTests.length?{accessTests}:{}),
    overhang:n(usb.box[2]-w),usbGap:n(near.gap),usbNext:near.ref,top:Math.max(...parts.map(p=>p.top))}
}
