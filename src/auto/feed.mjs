// Planar distance along actual power copper, never inferred from the names
// of the two endpoints that seeded a branch. A tree may join mid-segment.
// This is a ranking metric, not a DC drop/impedance or connectivity check.
export function coreFeed(b){
  const rail=b.core?.rail??'3V3'
  const part=k=>b.components.find(c=>c.kind===k)
  const pads=c=>c?.pads.filter(p=>p.net===rail)??[]
  const source=pads(part('ldo'))[0]??pads(b.components.find(c=>c.ref==='J1'))[0]
  const loads=pads(part('mcu'))
  if(!source||!loads.length)return {}
  const contacts=[source,...loads,...b.vias.filter(v=>v.net===rail),
    ...b.components.flatMap(c=>pads(c)).filter(p=>p!==source&&!loads.includes(p))]
  // The autorouter, including its 45° chamfers, uses an eighth-mm lattice.
  const edges=new Map()
  function link(a,c,d){
    for(const [u,v] of [[a,c],[c,a]]){
      if(!edges.has(u))edges.set(u,new Map())
      const m=edges.get(u)
      if(!m.has(v)||m.get(v)>d)m.set(v,d)
    }
  }
  function node(layer,x,y){
    const key=(layer==='top'?1:-1)*(1+x+4096*y)
    if(!edges.has(key)){
      edges.set(key,new Map())
      for(const p of contacts){
        if(p.smd&&layer!=='top')continue
        const dx=x/8-p.x,dy=y/8-p.y
        if(p.smd?Math.abs(dx)>p.width/2||Math.abs(dy)>p.height/2:dx*dx+dy*dy>(p.diameter/2)**2)continue
        link(key,p,Math.hypot(dx,dy))
      }
    }
    return key
  }
  for(const t of b.traces)if(t.net===rail){
    const ps=t.points
    for(let i=1;i<ps.length;i++){
      const [x,y]=ps[i-1].map(q=>q*8),[u,v]=ps[i].map(q=>q*8)
      if(![x,y,u,v].every(Number.isInteger))return {}
      const dx=Math.sign(u-x),dy=Math.sign(v-y),count=Math.max(Math.abs(u-x),Math.abs(v-y))
      if(dx&&dy&&Math.abs(u-x)!==Math.abs(v-y))return {}
      let a=node(t.layer,x,y)
      for(let j=1;j<=count;j++){
        const c=node(t.layer,x+dx*j,y+dy*j)
        link(a,c,dx&&dy?Math.SQRT2/8:1/8)
        a=c
      }
    }
  }
  // With a supply plane measure only the real copper from each load
  // to an L3 entry. A distance across a filled plane has no unique path.
  const roots=b.stackup?contacts.filter(p=>!p.smd):[source]
  const seen=new Map(roots.map(p=>[p,0])),queue=[...seen]
  while(queue.length){
    queue.sort((a,b)=>b[1]-a[1])
    const [k,dist]=queue.pop()
    if(seen.get(k)<dist)continue
    for(const [n,cost] of edges.get(k)??[]){
      const next=dist+cost
      if(next>=(seen.get(n)??Infinity))continue
      seen.set(n,next)
      queue.push([n,next])
    }
  }
  if(loads.some(p=>!seen.has(p)))return {}
  const direct=p=>Math.hypot(p.x-source.x,p.y-source.y)
  const mm=x=>Math.round(x*100)/100
  if(b.stackup)return {entry:mm(Math.max(...loads.map(p=>seen.get(p))))}
  return {feed:mm(Math.max(...loads.map(p=>seen.get(p)))),
    detour:mm(Math.max(0,...loads.map(p=>seen.get(p)-direct(p))))}
}
