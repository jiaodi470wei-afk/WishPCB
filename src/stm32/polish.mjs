import {clear,obstacles,segment} from './geometry.mjs'
import {edgeDistance} from '../outline.mjs'

function redundant(t,lands,contacts,flip){
  const p=t.points,a=flip?p.at(-1):p[0],b=flip?p.at(-2):p[1]
  if(p.length<3||dist(a,b)>.5||t.layer!=='top')return false
  // Keep a 0.10 mm reserve inside each SMD land. No joint or via may
  // depend on the piece being clipped. Plated holes retain centre anchors.
  if(contacts.some(c=>c.t!==t&&c.t.net===t.net&&dist(c.p,a)<.65))return false
  return lands.some(l=>l.kind==='smd'&&l.net===t.net&&[a,b].every(([x,y])=>
    x>=l.x+.10&&x<=l.u-.10&&y>=l.y+.10&&y<=l.v-.10))
}
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
function lineCost(p){
  let n=0
  for(let i=1;i<p.length;i++){
    const a=p[i-1],b=p[i],d=dist(a,b)
    if(!d)return Infinity
    n+=d
    if(i<2)continue
    const x=a[0]-p[i-2][0],y=a[1]-p[i-2][1],dx=b[0]-a[0],dy=b[1]-a[1]
    if(x*dx+y*dy<=0||x*dy===y*dx)return Infinity
    n+=1.25
    if(i<p.length-1&&d<.75)n+=2.25
  }
  return n
}
// Shortest octilinear doglegs. Include straight/diagonal/straight and
// diagonal/straight/diagonal variants so adjacent traces can share a corridor.
function* corners([x,y],[u,v]){
  const ax=Math.abs(x-u),ay=Math.abs(y-v),sx=Math.sign(u-x),sy=Math.sign(v-y)
  if(!ax||!ay){
    yield []
    // Sister pins separated by an obstacle (for example VIN/GND/EN).
    // Symmetric 45° escapes keep the throat centred between the pads.
    const span=ax||ay
    if(span>=1.75)for(const side of [-1,1])for(const lead of [.375,.5,.625,.75,1])for(const cut of [.625,.75,1,.5]){
      if(span-2*cut<.5)continue
      const at=(a,b)=>[x+a*sx+b*side*sy,y+a*sy-b*side*sx]
      yield [at(0,lead),at(cut,lead+cut),at(span-cut,lead+cut),at(span,lead)]
    }
    return
  }
  if(ax===ay){yield [];return}
  const diagonal=Math.min(ax,ay),straight=Math.abs(ax-ay)
  const a=ax>ay?sx:0,b=ay>ax?sy:0
  yield [[x+a*straight,y+b*straight]]
  yield [[x+sx*diagonal,y+sy*diagonal]]
  for(const [span,i,j] of [[straight,a,b],[diagonal,sx,sy]]){
    if(span<1)continue
    const mid=Math.round(span*4)/8
    for(const t of new Set([mid,.875,span-.875,.5,span-.5,1.5,span-1.5])){
      if(t<.5||span-t<.5)continue
      yield [[x+i*t,y+j*t],[u-i*(span-t),v-j*(span-t)]]
    }
  }
}

export function smooth(board,parent){
  // Group endpoints can be inside an older segment. Do not move such a
  // segment, even if the copper of the other branch looks close enough.
  const contacts=board.traces.flatMap(t=>[t.points[0],t.points.at(-1)].map(p=>({p,t})))
  const fixed=obstacles(board).filter(o=>o.kind!=='track')
  const kept=new Set(parent?.traces.map(t=>t.id))
  const acc=board.components.find(c=>c.kind==='accelerometer')
  if(acc)fixed.push({x:acc.x-2,y:acc.y-3,u:acc.x+2,v:acc.y+3,r:0,rect:true,layers:2,kind:'zone'},
    {x:acc.x-.5,y:acc.y-1.5,u:acc.x+.5,v:acc.y+1.5,r:0,rect:true,layers:1,kind:'zone'})
  for(const z of board.ground?.keepouts??[])fixed.push(z.circle?
    segment(z.x,z.y,z.x,z.y,z.circle,null,3,'zone'):
    {x:z.x,y:z.y,u:z.x+z.width,v:z.y+z.height,r:0,rect:true,layers:3,kind:'zone'})
  const osc=board.components.find(c=>c.kind==='crystal')
  if(osc)fixed.push({x:osc.x-3.875,y:osc.y-2.875,u:osc.x+3.125,v:osc.y+1.875,r:0,rect:true,layers:3,kind:'zone'})
  const path=t=>t.points.slice(1).map((p,i)=>segment(...t.points[i],...p,t.width/2,t.net,t.layer==='top'?1:2,'track',t.id))
  const shapes=new Map(board.traces.map(t=>[t,path(t)]))
  for(const t of board.traces){
    if(board.stm32?.hub&&/^P\d+_(?:H|L|A|B|Y|Z|TERM)$/.test(t.net))continue
    if(board.stm32?.meter&&(/^(SRC|LOAD)\d+$/.test(t.net)||/^(SDA|SCL)\d+\|U\d+\.\d+\|U1\d\./.test(t.edge)))continue
    if(board.stm32?.capture&&/^D[0-2]$/.test(t.net)&&t.layer==='top'&&t.points.length===4&&
        t.points[0][1]===t.points[1][1]&&t.points.at(-2)[0]===t.points.at(-1)[0])continue
    if(board.stm32?.drive&&/^(M[AB][12]|VM(_IN)?|PUMP|VINT)$/.test(t.net))continue
    if(t.net.startsWith('USB_')||t.locked||kept.has(t.id)||t.points.length<3||t.net.startsWith('OSC'))continue
    if(redundant(t,fixed,contacts,false))t.points.shift()
    if(redundant(t,fixed,contacts,true))t.points.pop()
    shapes.set(t,path(t))
    if(t.points.length<4)continue
    const blocked=contacts.filter(c=>c.t!==t&&c.t.layer===t.layer&&c.t.net===t.net).map(c=>c.p)
    const others=[...fixed,...board.traces.flatMap(v=>v!==t?shapes.get(v):[])]
    const legal=points=>points.every(p=>edgeDistance(board,...p)>=.9)&&path({...t,points}).every(l=>others.every(o=>clear(l,o,.175)))
    for(let loop=0;loop<6;loop++){
      const p=t.points,initial=lineCost(p)
      let low=initial,choice
      for(let i=0;i<p.length-2;i++)for(let j=p.length-1;j>i+1;j--){
        let anchored=false
        for(let k=i;k<j;k++){
          const a=p[k],b=p[k+1]
          if(blocked.some(q=>(dist(q,a)+dist(q,b)-dist(a,b)<1e-6)&&dist(q,p[i])&&dist(q,p[j]))){anchored=true;break}
        }
        if(anchored)continue
        for(const turn of corners(p[i],p[j])){
          if(turn.length>=j-i)continue
          const next=[...p.slice(0,i+1),...turn,...p.slice(j)]
          const score=lineCost(next)
          if(score<low-.01&&legal([p[i],...turn,p[j]])){choice=next;low=score}
        }
      }
      if(!choice)break
      t.points=choice
      shapes.set(t,path(t))
    }
  }
}
