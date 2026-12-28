// A shaft approaching the inclined screw face must clear adjacent components.
// Top view coordinates, Y increases toward the rear of the board. Model one
// shaft at a time. Do not assume that the terminal itself is accessible to a
// particular screwdriver, or that the enclosure and harness are absent.
const n=x=>+x.toFixed(5)
export const toolRadius=2
export const approachSlope=.5
// JST XH, top entry. Mated height and maximum insulation OD follow
// https://www.jst-mfg.com/product/pdf/eng/eXH.pdf . The 1 mm skirt and
// 10 mm straight lead length are design allowances, not mating tolerances.
// Sweep the full expanded rectangle down to the PCB for a conservative
// access check, including low components and the rounded board edge.
export function xhAccess(parts,edgeDistance){
  const j=parts.find(p=>p.kind==='xh')
  if(!j)return
  const margin=1,mated=9.8,straight=10,wire=1.9
  const [a,b,c,d]=j.box.map((v,i)=>n(v+(i<2?-margin:margin)))
  const edge=Math.min(...[a,c].flatMap(x=>[b,d].map(y=>edgeDistance({x,y}))))
  let nearest,spare=Infinity
  for(const q of parts){
    if(q===j)continue
    const [l,u,r,v]=q.box
    const gap=Math.max(a-r,l-c,b-v,u-d)
    if(gap<spare){nearest=q.ref;spare=gap}
  }
  if(!Number.isFinite(spare)||!Number.isFinite(edge))throw Error('J4 插拔空间无法计算。')
  return {ref:j.ref,center:[n((a+c)/2),n((b+d)/2)],box:[a,b,c,d],margin,mated,straight,wire,top:n(mated+straight),
    nearest,spare:n(spare),edge:n(edge),clear:Math.min(spare,edge)>=-1e-7}
}
export function rayClearance(point,item,slope=approachSlope){
  const [x,y,z]=point,[a,b,c,d]=item.box
  const dx=Math.max(a-x,x-c,0),dz=z-item.top
  // For any rise >= slope, every centre lies above z+slope*(Y-y).
  // Bound distance from below by projecting on that supporting plane.
  // For a box wholly behind the start use the distance to the endpoint.
  const side=d<y?Math.hypot(y-d,Math.max(0,dz)):
    Math.max(0,dz+slope*(b-y),dz)/Math.hypot(1,slope)
  return Math.hypot(dx,side)
}
export function terminalAccess(parts){
  return parts.filter(c=>c.kind==='terminal').flatMap(c=>c.pins.map(p=>{
    // Nominal screw centre and slope from the schematic housing model.
    // Keep the shaft diameter and the conservative angle bound separate.
    const point=[p.x,n(p.y+2.91),7.86]
    let closest={distance:Infinity}
    for(const q of parts){
      if(q===c)continue
      const distance=rayClearance(point,q)
      if(distance<closest.distance)closest={ref:q.ref,distance}
    }
    if(!Number.isFinite(closest.distance))throw Error('缺少相邻器件。')
    return {ref:c.ref,pin:p.n,net:p.net,point,nearest:closest.ref,
      radius:toolRadius,slope:approachSlope,spare:Math.floor((closest.distance-toolRadius)*1000)/1000}
  }))
}
