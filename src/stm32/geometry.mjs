// Copper primitives use the same millimetre top view as the PCB. A disc is a zero-length
// segment, a rectangular land has square corners, and through copper participates on both layers.
export const segment=(x,y,u,v,r,net,layers,kind,ref)=>({x,y,u,v,r,net,layers,kind,ref})
const disc=(p,r,kind,ref)=>segment(p.x,p.y,p.x,p.y,r,p.net,3,kind,ref)
export function land(p,ref){
  if(!p.smd)return disc(p,p.diameter/2,'pth',ref)
  return {...segment(p.x-p.width/2,p.y-p.height/2,p.x+p.width/2,p.y+p.height/2,0,p.net,1,'smd',ref),rect:true}
}
export function copper(board){
  const out=[]
  for(const c of board.components)for(const p of c.pads)out.push(land(p,c.ref+'.'+p.number))
  for(const v of board.vias)out.push(disc(v,v.diameter/2,'via',v.id))
  for(const t of board.traces){
    for(let i=1;i<t.points.length;i++){
      out.push(segment(...t.points[i-1],...t.points[i],t.width/2,t.net,t.layer==='top'?1:2,'track',t.id))
    }
  }
  return out
}
export function obstacles(board){
  return [...copper(board),...board.holes.map(p=>disc(p,p.drill/2+.93,'hole',p.id))]
}
export function distance2(x,y,a){
  if(a.rect){
    const dx=Math.max(a.x-x,x-a.u,0),dy=Math.max(a.y-y,y-a.v,0)
    return dx*dx+dy*dy
  }
  const dx=a.u-a.x,dy=a.v-a.y
  x-=a.x;y-=a.y
  const den=dx*dx+dy*dy
  if(den){
    const t=Math.max(0,Math.min(1,(dx*x+dy*y)/den))
    x-=dx*t;y-=dy*t
  }
  return x*x+y*y
}
const cross=(a,x,y)=>(a.u-a.x)*(y-a.y)-(a.v-a.y)*(x-a.x)
const opposite=(a,b)=>cross(a,b.x,b.y)*cross(a,b.u,b.v)<0
function dist2(a,b){
  if(b.rect&&!a.rect)return dist2(b,a)
  if(a.rect&&b.rect){
    const dx=Math.max(a.x-b.u,b.x-a.u,0),dy=Math.max(a.y-b.v,b.y-a.v,0)
    return dx*dx+dy*dy
  }
  if(a.rect){
    // Slab intersection first. Endpoint/corner distances alone miss a segment across the land.
    let lo=0,hi=1
    for(const [p,q,m,n] of [[b.x,b.u,a.x,a.u],[b.y,b.v,a.y,a.v]]){
      if(p===q){if(p<m||p>n){hi=-1;break}}
      else{
        const s=(m-p)/(q-p),t=(n-p)/(q-p)
        lo=Math.max(lo,Math.min(s,t));hi=Math.min(hi,Math.max(s,t))
      }
    }
    if(hi>=lo)return 0
    return Math.min(distance2(b.x,b.y,a),distance2(b.u,b.v,a),distance2(a.x,a.y,b),
      distance2(a.x,a.v,b),distance2(a.u,a.y,b),distance2(a.u,a.v,b))
  }
  if(opposite(a,b)&&opposite(b,a))return 0
  return Math.min(distance2(b.x,b.y,a),distance2(b.u,b.v,a),distance2(a.x,a.y,b),distance2(a.u,a.v,b))
}
export const gap=(a,b)=>Math.sqrt(dist2(a,b))-a.r-b.r
export function clear(a,b,margin=.16){
  if(!(a.layers&b.layers))return true
  if(a.net&&a.net===b.net&&(a.kind==='track'||b.kind==='track'))return true
  const r=a.r+b.r+margin
  if(Math.max(a.x,a.u)+r<Math.min(b.x,b.u)||Math.max(b.x,b.u)+r<Math.min(a.x,a.u)
    ||Math.max(a.y,a.v)+r<Math.min(b.y,b.v)||Math.max(b.y,b.v)+r<Math.min(a.y,a.v))return true
  return gap(a,b)>=margin-1e-7
}
