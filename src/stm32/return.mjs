import {planeNet} from '../stack.mjs'
import {edgeDistance} from '../outline.mjs'
import {obstacles,distance2,gap} from './geometry.mjs'

// Conservative topology estimate, not a replacement for rebuilding in the professional edition.
// Erode available bottom copper by the clearance plus half the minimum fill width. Flood from
// the power header's actual ground pad. A via by itself does not prove connectivity.
export function bottomReach(board,all=obstacles(board),clearance=.40,net='GND'){
  const scale=8,w=Math.round(board.widthMm*scale)+1,h=Math.round(board.heightMm*scale)+1
  const idx=(x,y)=>Math.round(y*scale)*w+Math.round(x*scale)
  const occupied=new Uint8Array(w*h)
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    if(edgeDistance(board,i/scale,j/scale)<.85)occupied[j*w+i]=1
  }
  for(const z of board.ground?.keepouts??[])if(z.name==='U6'){
    for(let j=Math.floor((z.y-clearance)*scale);j<=Math.ceil((z.y+z.height+clearance)*scale);j++)
      for(let i=Math.floor((z.x-clearance)*scale);i<=Math.ceil((z.x+z.width+clearance)*scale);i++)occupied[j*w+i]=1
  }
  for(const o of all){
    if(!(o.layers&2)||o.net===net||board.stackup&&o.kind==='track')continue
    const r=o.r+(o.kind==='hole'?.16:clearance)
    const a=Math.max(0,Math.floor((Math.min(o.x,o.u)-r)*scale)),b=Math.min(w-1,Math.ceil((Math.max(o.x,o.u)+r)*scale))
    const c=Math.max(0,Math.floor((Math.min(o.y,o.v)-r)*scale)),d=Math.min(h-1,Math.ceil((Math.max(o.y,o.v)+r)*scale))
    for(let y=c;y<=d;y++)for(let x=a;x<=b;x++){
      if(distance2(x/scale,y/scale,o)<r*r)occupied[y*w+x]=1
    }
  }
  const queue=new Int32Array(w*h)
  let end=0
  const add=n=>{if(!occupied[n]){occupied[n]=2;queue[end++]=n}}
  const p=net==='GND'?board.components.find(c=>c.ref==='J1').pads.find(p=>p.net==='GND'):
    board.components.flatMap(c=>c.pads).find(p=>p.net===net&&!p.smd)??board.vias.find(v=>v.net===net)
  if(p)add(idx(p.x,p.y))
  for(let n=0;n<end;n++){
    const pos=queue[n]
    add(pos+1);add(pos-1);add(pos+w);add(pos-w)
  }
  return {reached:(x,y)=>occupied[idx(x,y)]===2,area:end/(scale*scale)}
}

// Union only copper that physically touches on a common layer. This also finds orphaned partial
// segments, a missing via or a bottom track ending under a top-only pin.
export function connectivity(board,all=obstacles(board)){
  const nets=new Map(),broken=[],isolated=[]
  const plane=bottomReach(board,all),rail=planeNet(board)
  const power=rail?bottomReach(board,all,.40,rail):null
  for(const obj of all){
    if(!obj.net)continue
    if(!nets.has(obj.net))nets.set(obj.net,[])
    nets.get(obj.net).push(obj)
  }
  for(const [net,parts] of nets){
    const groups=parts.map((_,i)=>i)
    const root=i=>groups[i]===i?i:groups[i]=root(groups[i])
    for(let i=0;i<parts.length;i++){
      const a=parts[i]
      for(let j=0;j<i;j++){
        const b=parts[j]
        if((a.layers&b.layers)&&gap(a,b)<=.00001)groups[root(j)]=root(i)
      }
    }
    const cc=new Map()
    for(const [i,p] of parts.entries()){
      const g=root(i)
      if(!cc.has(g))cc.set(g,[])
      cc.get(g).push(p)
    }
    if(net!=='GND'&&net!==rail){
      if(cc.size!==1||parts.filter(p=>p.kind==='smd'||p.kind==='pth').length<2)broken.push(net)
      continue
    }
    const target=net===rail?power:plane
    if(net===rail&&parts.filter(p=>p.kind==='smd'||p.kind==='pth').length<2)broken.push(net)
    for(const group of cc.values()){
      const anchors=group.filter(p=>p.kind==='via'||p.kind==='pth')
      if(!anchors.some(p=>target.reached(p.x,p.y))||board.stackup&&anchors.some(p=>!target.reached(p.x,p.y)))isolated.push(group)
    }
  }
  return {broken,isolated,plane,power}
}
