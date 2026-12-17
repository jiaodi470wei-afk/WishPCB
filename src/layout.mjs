// 双层通孔载板。坐标为毫米、顶视图、向下为正。换层仅发生在通孔焊盘。
import { checkFab } from './fab.mjs'

const step = 0.254
const round = n => Math.round(n * 1000) / 1000
const point = p => [p.x,p.y]
const same = (a,b) => a[0] === b[0] && a[1] === b[1]
const clamp = (a,min,max) => Math.max(min,Math.min(max,a))
const pin = (ref, p) => ref + '.' + p.number
const locked = c => c.locked ?? ['U1','J1'].includes(c.ref)
const isHeader = c => c.kind==='header' || (c.pads.length===4 && c.body.width<4)
const power = name => /^(GND|3V3|VCC|5V|VBUS|\+?3\.3V)$/i.test(name)
const steel = board => board.holes.map(h => ({a:point(h),b:point(h),radius:h.drill/2 + .45}))

function translate(component, x, y) {
  const offset = o => ({ ...o, x:round(x + o.x - (component.x ?? 0)), y:round(y + o.y - (component.y ?? 0)) })
  return { ...component, x:round(x), y:round(y), body:offset(component.body), pads:component.pads.map(offset) }
}

function terminals(components) {
  return components.flatMap(c => c.pads.map(p => ({
    ...p, ref:c.ref, id:pin(c.ref,p), locked:locked(c)
  })))
}

// 点到圆头线段中心线的平方距离。
function d2(x,y,{a,b}) {
  const dx=b[0]-a[0], dy=b[1]-a[1]
  const t=clamp(((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy || 1),0,1)
  return (x-a[0]-t*dx)**2+(y-a[1]-t*dy)**2
}

function side(a,b,c) {
  return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
}

function hits(a,b,ob) {
  const c=ob.a, d=ob.b, r=ob.radius**2
  return d2(a[0],a[1],ob)<r || d2(b[0],b[1],ob)<r ||
    d2(c[0],c[1],{a,b})<r || d2(d[0],d[1],{a,b})<r ||
    (side(a,b,c)*side(a,b,d)<0 && side(c,d,a)*side(c,d,b)<0)
}

function overlap(a,b,{a:c,b:d}) {
  if(Math.abs(side(a,b,c))>1e-7 || Math.abs(side(a,b,d))>1e-7)return false
  const i=a[0]===b[0]?1:0
  return Math.max(Math.min(a[i],b[i]),Math.min(c[i],d[i])) <
    Math.min(Math.max(a[i],b[i]),Math.max(c[i],d[i]))
}

function strips(traces) {
  return traces.flatMap(t => t.points.slice(1).map((b,i) => ({
    a:t.points[i],b,net:t.net,layer:t.layer,radius:t.width/2+.3
  })))
}

function findTerminal(pads,net,endpoint) {
  return pads.find(p => p.net === net && same(point(p),endpoint))
}

function retain(board, previous) {
  if (!previous) return []
  const pads=terminals(board.components)
  const result=[]
  for(const trace of previous.traces) {
    // 历史快照没有 from / to。由几何坐标识别网络，不向原对象补写字段。
    const a=findTerminal(pads,trace.net,trace.points[0])
    const b=findTerminal(pads,trace.net,trace.points.at(-1))
    if (a && b && (!trace.from || a.id===trace.from) && (!trace.to || b.id===trace.to))
      result.push(structuredClone(trace))
    else if(trace.locked ?? trace.id.startsWith('J1-'))
      throw new Error('不能切断已锁定的走线 '+trace.id)
  }
  return result
}

function clearBody(c, board, copper) {
  const b=c.body, maxX=b.x+b.width, maxY=b.y+b.height
  if(b.x<0 || maxX>board.widthMm || b.y<0 || maxY>board.heightMm) return false
  if(board.components.some(({body:o}) => maxX+1.65>o.x && o.x+o.width+1.65>b.x &&
    maxY+1.65>o.y && o.y+o.height+1.65>b.y)) return false
  if(board.holes.some(h => Math.hypot(h.x-clamp(h.x,b.x,maxX),h.y-clamp(h.y,b.y,maxY))<2.85))return false
  return c.pads.every(p => Math.min(p.x,p.y,board.widthMm-p.x,board.heightMm-p.y) >= p.diameter/2+.32 &&
    copper.every(ob=>d2(p.x,p.y,ob)>=(p.diameter/2+ob.radius)**2))
}

function place(c,board,gap) {
  const {widthMm:w,heightMm:h,components}=board
  const copper=[...steel(board),...strips(board.traces)]
  const pins=terminals(components)
  const shared = c.pads.flatMap(p=>pins.filter(q=>p.net && p.net===q.net).map(q=>[p,q]))
  const candidates=[]
  const opticalPair=c.ref==='R2'&&c.kind==='photoresistor'?components.find(p=>p.ref==='D1'):
    c.ref==='D1'?components.find(p=>p.kind==='photoresistor'):null
  const header=isHeader(c)
  const consider=(x,y,cost)=>candidates.push({x:round(x),y:round(y),cost})
  // I²C 端口与上游等节距排针尽量同向排齐。另排时让出对角扇出走廊。
  if(header){
    for (const source of components) {
      const i=c.pads.findIndex(p=>p.net && source.pads.some(q=>q.net===p.net))
      if(i<0)continue
      const q=source.pads.find(t=>t.net===c.pads[i].net)
      const x=source.body.x+source.body.width+(gap-c.body.width/2)
      const y=Math.max(q.y-c.pads[i].y,c.body.height/2)
      for(const dx of [0,-2.54,-5.08,2.54]) {
        consider(x+dx,y,Math.abs(dx))
        consider(x+dx,y+13.97,12+Math.abs(dx))
        consider(x+dx,y-13.97,14+Math.abs(dx))
      }
    }
  }
  // 通用退路：在 1.27 mm 网格上最小化新引脚至同网焊盘距离。
  const atTop=components[0].body
  const x0=round(atTop.x+atTop.width+c.body.width/2+2.54)
  const y0=round(c.body.height/2+2.54)
  const startX=x0-Math.floor((x0-c.body.width/2-.8)/1.27)*1.27
  for(let y=y0;y<=h-c.body.height/2-1;y+=1.27) {
    for(let x=startX;x<=w-c.body.width/2-1;x+=1.27) {
      if(opticalPair&&Math.hypot(x-opticalPair.x,y-opticalPair.y)<15)continue
      let distance=0
      for(const p of c.pads) {
        let nearest=w+h
        for(const [p1,q] of shared) if(p1===p) {
          nearest=Math.min(nearest,Math.hypot(x+p.x-q.x,y+p.y-q.y))
        }
        distance+=nearest
      }
      const bias=header?24:(c.kind==='led'||c.kind==='button'?0.8*(h-y):0)
      consider(x,y,bias+distance/c.pads.length)
    }
  }
  candidates.sort((a,b)=>a.cost-b.cost)
  for(const {x,y} of candidates) {
    const next=translate(c,x,y)
    if(clearBody(next,board,copper))return next
  }
  throw new Error('无法放置 '+c.ref+'，请放宽板框尺寸或减少模块。')
}

function arrange(spec,previous,variant) {
  const {widthMm:w,heightMm:h,components}=spec
  const holes=previous ? structuredClone(previous.holes) : [[3,3],[w-3,3],[3,h-3],[w-3,h-3]].map(([x,y],i)=>
    ({id:'H'+(i+1),x:round(x),y:round(y),drill:2.7}))
  const board={widthMm:w,heightMm:h,components:[],holes,traces:[]}
  const todo=[]
  for (const c of components) {
    const old=previous?.components.find(o=>o.ref===c.ref)
    if(old) {
      const fixed=translate(c,old.x,old.y)
      if(old.footprint!==fixed.footprint || !clearBody(fixed,board,steel(board)))
        throw new Error('现有封装或安装位置冲突，无法保留 '+c.ref)
      board.components.push(fixed)
    } else if(c===components[0]){
      const x=round(6.38-c.body.x), y=round(-c.body.y)
      const first=translate(c,x,y)
      if(!clearBody(first,board,steel(board)))throw new Error('板框不足以安装主控或上游接口。')
      board.components.push(first)
    } else todo.push(c)
  }
  board.traces=retain(board,previous)
  const host=board.components[0].body
  // 首排按最多可用空间预留至少四路的节距，避免后续加接口时被锁定铜线隔开。
  const count=Math.max(4,todo.filter(isHeader).length)
  const room=w-7.12-(host.x+host.width-1.27)
  const slots=Math.max(1,Math.min(count,Math.floor(room/4.3)))
  const pitch=clamp(Math.floor(room/slots/step)*step,4.318,10.16)
  const gap=[pitch,7.62,6.35][variant]
  if(variant===2)todo.sort((a,b)=>Number(isHeader(a))-Number(isHeader(b)))
  for(const c of todo)board.components.push(place(c,board,gap))
  const order=components.map(c=>c.ref)
  board.components.sort((a,b)=>order.indexOf(a.ref)-order.indexOf(b.ref))
  return board
}

function simplePaths(a,b) {
  const dx=b[0]-a[0], dy=b[1]-a[1]
  const d=Math.min(Math.abs(dx),Math.abs(dy))
  if(!d || Math.abs(dx)===Math.abs(dy))return [[a,b]]
  const stepX=Math.sign(dx)*d,stepY=Math.sign(dy)*d
  const paths=[]
  for(const k of [.5,0,1]) {
    const p=[round(a[0]+(dx-stepX)*k),round(a[1]+(dy-stepY)*k)]
    const q=[round(p[0]+stepX),round(p[1]+stepY)]
    paths.push([a,p,q,b].filter((v,i,all)=>!i||!same(v,all[i-1])))
  }
  return paths
}

function compact(points){
  const answer=[]
  for(const p of points){
    if(answer.length && same(answer.at(-1),p))continue
    if(answer.length>=2 && Math.abs(side(answer.at(-2),answer.at(-1),p))<1e-7)answer.pop()
    answer.push(p)
  }
  return answer
}

// A* 优先队列。二叉堆以 f 小者优先。
class Frontier {
  heap=[]
  push(item) {
    const h=this.heap
    let i=h.length
    while(i>0 && h[(i-1)>>1].f>item.f){ h[i]=h[(i-1)>>1];i=(i-1)>>1 }
    h[i]=item
  }
  pop(){
    const h=this.heap, first=h[0], last=h.pop()
    if(h.length){
      let i=0
      while(i*2+1<h.length){
        let child=i*2+1
        if(child+1<h.length && h[child+1].f<h[child].f)child++
        if(last.f<=h[child].f)break
        h[i]=h[child];i=child
      }
      h[i]=last
    }
    return first
  }
}

const dirs=[[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]]
function gridPath(board,start,end,obs,width,valid) {
  const margin=.4+width/2
  const ox=start[0]-Math.floor((start[0]-margin)/step)*step
  const oy=start[1]-Math.floor((start[1]-margin)/step)*step
  const nx=Math.floor((board.widthMm-ox-margin)/step)+1
  const ny=Math.floor((board.heightMm-oy-margin)/step)+1
  const index=p=>Math.round((p[1]-oy)/step)*nx+Math.round((p[0]-ox)/step)
  const from=index(start), to=index(end)
  const dist=new Float64Array(nx*ny).fill(Infinity)
  const parent=new Int32Array(nx*ny).fill(-1)
  for (const ob of obs) {
    const {a,b}=ob,r=ob.radius+.04
    const i0=Math.max(0,Math.ceil((Math.min(a[0],b[0])-r-ox)/step))
    const i1=Math.min(nx-1,Math.floor((Math.max(a[0],b[0])+r-ox)/step))
    const j0=Math.max(0,Math.ceil((Math.min(a[1],b[1])-r-oy)/step))
    const j1=Math.min(ny-1,Math.floor((Math.max(a[1],b[1])+r-oy)/step))
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++)
      if(d2(ox+i*step,oy+j*step,ob)<r*r)dist[j*nx+i]=-1
  }
  if(dist[to]===-1 || dist[from]===-1)return
  const queue=new Frontier()
  dist[from]=0
  queue.push({node:from,g:0,f:0,dir:-1})
  while(queue.heap.length) {
    const {node,g,dir}=queue.pop()
    if(g!==dist[node])continue
    if(node===to){
      const rev=[]
      for(let v=node;v!==-1;v=parent[v])
        rev.push([round(ox+v%nx*step),round(oy+Math.floor(v/nx)*step)])
      // 目标不一定落在栅格上。从转角重新计算末段，避免在焊盘内回折。
      const path=compact(rev.reverse())
      for(let i=0;i<path.length;i++){
        for(const tail of simplePaths(path[i],end)){
          if(!valid(tail))continue
          const joined=compact(path.slice(0,i).concat(tail))
          if(valid(joined))return joined
        }
      }
      return
    }
    const x=node%nx,y=Math.floor(node/nx)
    for(let d=0;d<8;d++) {
      const ix=x+dirs[d][0],iy=y+dirs[d][1]
      if(ix<0||ix>=nx||iy<0||iy>=ny)continue
      const next=iy*nx+ix
      const turn=Math.abs(d-dir)
      const cost=g+(d%2?Math.SQRT2:1)+(dir<0||dir===d?0:turn===1||turn===7?3:8)
      if(cost>=dist[next])continue
      dist[next]=cost
      parent[next]=node
      const dx=Math.abs(ix-to%nx),dy=Math.abs(iy-Math.floor(to/nx))
      const h=Math.max(dx,dy)+(Math.SQRT2-1)*Math.min(dx,dy)
      queue.push({node:next,g:cost,f:cost+1.04*h,dir:d})
    }
  }
}

function branch(board,pads,a,b) {
  const net=a.net, width=power(net) ? .4 : .3
  const start=point(a),end=point(b)
  const padsObs=pads.filter(p=>p!==a&&p!==b).map(p=>({a:point(p),b:point(p),radius:p.diameter/2+.3}))
  const paths=simplePaths(start,end)
  const tracks=strips(board.traces)
  const layers=power(net)?['bottom','top']:['top','bottom']
  const options=layers.map(layer=>{
    const obstacles=[...steel(board),...padsObs,...tracks.filter(o=>o.layer===layer && o.net!==net)]
      .map(o=>({...o,radius:o.radius+width/2}))
    const sameNet=tracks.filter(o=>o.layer===layer && o.net===net)
    const valid=path=>path?.every((pt,i)=>!i||(
      !obstacles.some(o=>hits(path[i-1],pt,o)) &&
      !sameNet.some(o=>overlap(path[i-1],pt,o))
    ))
    return {layer,obstacles,valid}
  })
  for(const simple of [true,false])for(const {layer,obstacles,valid} of options) {
    const points=simple?paths.find(valid):gridPath(board,start,end,obstacles,width,valid)
    if(!valid(points))continue
    return {id:a.id+'-'+b.id+'-'+net, from:a.id,to:b.id, net,width,layer,points,locked:a.locked&&b.locked}
  }
}

function route(board,mode) {
  const pads=terminals(board.components)
  const groups=new Map()
  for(const p of pads) {
    if(!p.net)continue
    if(!groups.has(p.net))groups.set(p.net,[])
    groups.get(p.net).push(p)
  }
  const roots=new Map(pads.map(p=>[p,p]))
  const unite=(a,b)=>{
    const left=roots.get(a),right=roots.get(b)
    for(const p of groups.get(a.net))if(roots.get(p)===right)roots.set(p,left)
  }
  // 跨网按器件间的共享网络数、距离排序，先布成组的平行总线。
  const edges=[],bundles=new Map()
  for(const group of groups.values()){
    for(const trace of board.traces.filter(t=>t.net===group[0].net))
      unite(findTerminal(group,trace.net,trace.points[0]),findTerminal(group,trace.net,trace.points.at(-1)))
    for(let j=1;j<group.length;j++)for(let i=0;i<j;i++){
      const a=group[i],b=group[j],dx=Math.abs(b.x-a.x),dy=Math.abs(b.y-a.y)
      const pair=a.ref+'-'+b.ref
      bundles.set(pair,(bundles.get(pair)??0)+1)
      edges.push({a,b,pair,cost:Math.hypot(dx,dy)+(dx<3 && dy>5 ? 6:0)})
    }
  }
  for(const edge of edges){
    if(mode==='bus')edge.cost-=bundles.get(edge.pair)*(board.widthMm+board.heightMm)
    if(mode==='signal' && power(edge.a.net))edge.cost+=board.widthMm+board.heightMm
  }
  for(const {a,b} of edges.sort((x,y)=>x.cost-y.cost)){
    if(roots.get(a)===roots.get(b))continue
    const trace=branch(board,pads,a,b)
    if(trace){ board.traces.push(trace);unite(a,b) }
  }
  for(const group of groups.values()){
    if(group.some(p=>roots.get(p)!==roots.get(group[0])))throw new Error('网络 '+group[0].net+' 无可用走线通道，请增大板框或减少模块。')
  }
}

export function layout({widthMm,heightMm,components},previous=null) {
  if(![widthMm,heightMm].every(n=>Number.isFinite(n)&&n>=12&&n<=200))
    throw new Error('布板尺寸超出 12–200 mm 范围。')
  if(!Array.isArray(components)||!components.length||new Set(components.map(c=>c.ref)).size!==components.length)
    throw new Error('请提供器件，且位号不能重复。')
  if(previous && (widthMm!==previous.widthMm || heightMm!==previous.heightMm))
    throw new Error('改版时板框尺寸已锁定。')
  for(const old of previous?.components??[]) {
    if(!locked(old))continue
    const current=components.find(c=>c.ref===old.ref)
    if(!current || !locked(current))throw new Error('不能删除或解锁已锁定的器件 '+old.ref)
  }
  const spec={widthMm,heightMm,components:components.map(c=>translate(c,0,0))}
  let cause
  for(const variant of [0,1,2]){
    let placed
    try{ placed=arrange(spec,previous,variant) }
    catch(e){ cause=e; continue }
    for(const mode of ['bus','short','signal']){
      const board=structuredClone(placed)
      try {
        route(board,mode)
        const failed=checkFab(board).filter(c=>!c.ok)
        if(failed.length)throw new Error('未通过布局检查。'+failed.map(c=>c.detail).join('。'))
        return board
      } catch(e){cause=e}
    }
  }
  throw cause
}
