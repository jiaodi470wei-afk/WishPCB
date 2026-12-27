// 双层通孔载板。坐标为毫米、顶视图、向下为正。换层仅发生在通孔焊盘。
import {boxDistance,edgeDistance} from './outline.mjs'
import { checkFab } from './fab.mjs'

const profile=spec=>spec.cornerRadiusMm===undefined?{}:{cornerRadiusMm:spec.cornerRadiusMm}
const step = 0.254
const round = n => Math.round(n * 1000) / 1000
const point = p => [p.x,p.y]
const same = (a,b) => a[0] === b[0] && a[1] === b[1]
const clamp = (a,min,max) => Math.max(min,Math.min(max,a))
const pin = (ref, p) => ref + '.' + p.number
const locked = c => c.locked ?? ['U1','J1'].includes(c.ref)
const isHeader = c => c.kind==='header' || (c.pads.length===4 && c.body.width<4)
const power = name => /^(GND|3V3|VCC|5V|VBUS|\+?3\.3V)$/i.test(name)
const steel = board => board.holes.map(h => ({a:point(h),b:point(h),radius:h.drill/2 + (board.ground?.keepouts?.length ? .9 : .45)}))

// 实物的天线位置和外壳仍需用采购样板复核。两层均避让天线下方，底层另设禁铺区。
export function fabricationZones(board) {
  const keepouts=board.holes.map(h=>({name:h.id,x:h.x,y:h.y,circle:round(h.drill/2+.89)}))
  const probe=board.components.find(c=>c.footprint==='SHT4x_DFN4_1.5x1.5_P0.80')
  if(probe)keepouts.push({name:'U6',x:round(probe.x-1.125),y:round(probe.y-1.125),width:2.25,height:2.25})
  const radio=board.components.find(c=>c.kind==='controller'&&c.value==='ESP32-C3 SuperMini')
  if(radio){
    const y=round(radio.body.y+radio.body.height-6.1)
    keepouts.push({name:'RF',x:round(radio.x-5.28),y,width:10.56,height:round(Math.min(8.19,board.heightMm-y-.4))})
  }
  return {keepouts}
}

function exclusions(board) {
  const obstacles=steel(board)
  for(const zone of board.ground?.keepouts??[]){
    if(zone.circle)continue
    const {x,y,width,height}=zone,n=Math.ceil(height/.5)
    for(let i=0;i<=n;i++){
      const row=y+i*height/n
      obstacles.push({a:[x,row],b:[x+width,row],radius:.36})
    }
  }
  return obstacles
}

export function clearZones(board) {
  const zones=exclusions(board)
  return !strips(board.traces).some(s=>zones.some(ob=>hits(s.a,s.b,{...ob,radius:ob.radius+s.radius-.3}))) &&
    terminals(board.components).every(p=>zones.every(ob=>d2(p.x,p.y,ob)>=(p.diameter/2+ob.radius)**2))
}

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
  const clearance=boxDistance(board,b.x,b.y,maxX,maxY)
  if(clearance<0) return false
  if(board.artwork && c.kind!=='controller' && clearance<.54)return false
  if(board.ground&&c.kind!=='controller'&&board.ground.keepouts.some(z=>!z.circle&&
    b.x<z.x+z.width+.15&&maxX>z.x-.15&&b.y<z.y+z.height+.15&&maxY>z.y-.15))return false
  if(board.components.some(({body:o}) => maxX+1.65>o.x && o.x+o.width+1.65>b.x &&
    maxY+1.65>o.y && o.y+o.height+1.65>b.y)) return false
  if(board.holes.some(h => Math.hypot(h.x-clamp(h.x,b.x,maxX),h.y-clamp(h.y,b.y,maxY))<2.85))return false
  return c.pads.every(p => edgeDistance(board,p.x,p.y) >= p.diameter/2+.32 &&
    copper.every(ob=>d2(p.x,p.y,ob)>=(p.diameter/2+ob.radius)**2))
}

// 用同一套器件外形、孔位和铜线净空规则筛选新功能区。仅返回临时摆放，不修改父版。
export function clusterFit(spec,placed,positioned,old){
  const w=spec.widthMm,h=spec.heightMm
  const holes=old?.holes??[[3,3],[w-3,3],[3,h-3],[w-3,h-3]].map(([x,y])=>({x,y,drill:2.7}))
  const board={widthMm:w,heightMm:h,...profile(spec),holes,artwork:{version:1},components:[...placed]}
  board.ground=fabricationZones(board)
  const keep=[...exclusions(board),...strips(old?.traces??[])]
  for(const [c,[x,y]] of positioned){
    const next=translate(c,x,y)
    if(!clearBody(next,board,keep))return null
    board.components.push(next)
  }
  return board.components
}

function place(c,board,gap,variant) {
  const {widthMm:w,heightMm:h,components}=board
  const copper=[...exclusions(board),...strips(board.traces)]
  const pins=terminals(components)
  const shared = c.pads.flatMap(p=>pins.filter(q=>p.net && p.net===q.net).map(q=>[p,q]))
  const candidates=[]
  const opticalPair=c.ref==='R2'&&c.kind==='photoresistor'?components.find(p=>p.ref==='D1'):
    c.ref==='D1'?components.find(p=>p.kind==='photoresistor'):null
  const header=isHeader(c)
  const consider=(x,y,cost)=>candidates.push({x:round(x),y:round(y),cost})
  if(c.feature==='pullups'){
    const ports=components.filter(p=>p.kind==='header'||p.kind==='upstream').sort((a,b)=>b.x-a.x)
    for(const [j,p] of ports.entries()){
      if(c.ref==='C3'){
        for(const [i,dx] of [5.08,-5.08,6.35,-6.35,7.62,-7.62].entries())
          consider(p.x+dx,p.y-2.54,-200+12*j+i)
      }else{
        const offset=c.ref==='R6'?4.1:9.18
        for(const [i,dx] of [8.89,10.16,11.43,12.7].entries())consider(p.x+dx,p.y+offset,-100+j*10+i)
        consider(p.x,p.y+offset+4.57,-96+j*10)
      }
    }
  }
  // 测温点优先远离主控热源，靠近板边。旁路电容紧贴温度计的电源脚和地脚。
  const sense=c.feature==='thermometer'&&components.find(part=>part.kind==='thermometer')
  if(c.kind==='thermometer'){
    for(const [i,ratio] of [.5,.62,.37,.7,.28].entries())consider(w-6.45,h*ratio,-200+i)
  }else if(sense){
    if(c.kind==='capacitor'){
      for(const [i,d] of [-6.32,6.32,-7.62,7.62].entries())consider(sense.x,sense.y+d,-140+i)
    }
    if(c.kind==='resistor')for(const [i,d] of [6.35,-6.35,7.62,-7.62].entries())
      consider(sense.x,sense.y+d,-120+i)
  }
  const adc=board.artwork&&c.feature==='ambient'&&pins.find(p=>p.ref==='U1'&&p.net==='LIGHT_ADC')
  if(adc&&adc.x<components[0].x&&variant!==2&&['R3','R4'].includes(c.ref)){
    // XIAO 的 ADC 在左排。优先把分压节点放在这一排下方，另一端再接光敏电阻。
    const pin=c.pads.find(p=>p.net==='LIGHT_ADC')
    for(const [i,dy] of [3.4,8.48,13.56].entries()){
      for(const dx of [0,1.27,-1.27,2.54,3.81]){
        consider(adc.x-pin.x+dx,components[0].body.height+dy,-80+5*i+Math.abs(dx))
      }
    }
  }
  if(adc&&c.ref==='C1'){
    if(c.pitchAxis==='y'){
      for(const offset of [0,1.27,2.54])consider(2.88,adc.y-c.pads[0].y+offset,-100+offset)
    }else{
      for(const offset of [0,1.27,-1.27,2.54,-2.54,3.81,-3.81,5.08,-5.08])
        consider(components[0].body.x+components[0].body.width+c.body.width/2+2.54,adc.y+offset,-100+Math.abs(offset))
    }
  }
  // I²C 端口与上游等节距排针尽量同向排齐。另排时让出对角扇出走廊。
  if(header){
    for (const source of components) {
      const i=c.pads.findIndex(p=>p.net && source.pads.some(q=>q.net===p.net))
      if(i<0)continue
      const q=source.pads.find(t=>t.net===c.pads[i].net)
      const x=source.body.x+source.body.width+(gap-c.body.width/2)
      const y=Math.max(q.y-c.pads[i].y,c.body.height/2+(board.artwork?2.55:0))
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
      const bias=c.kind==='thermometer'?2*(w-x):sense?2*Math.hypot(x-sense.x,y-sense.y):
        header?24:adc?Math.hypot(x-adc.x,y-adc.y)*(c.ref==='C1'?3:.68):
        (c.kind==='led'||c.kind==='button'?0.8*(h-y):0)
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
  const {widthMm:w,heightMm:h,components,modern}=spec
  const holes=previous ? structuredClone(previous.holes) : [[3,3],[w-3,3],[3,h-3],[w-3,h-3]].map(([x,y],i)=>
    ({id:'H'+(i+1),x:round(x),y:round(y),drill:2.7}))
  const board={widthMm:w,heightMm:h,...profile(spec),components:[],holes,traces:[]}
  if(modern)board.artwork={version:1}
  const todo=[]
  for (const c of components) {
    const old=previous?.components.find(o=>o.ref===c.ref)
    if(old) {
      const fixed=translate(c,old.x,old.y)
      if(old.footprint!==fixed.footprint || !clearBody(fixed,board,steel(board)))
        throw new Error('现有封装或安装位置冲突，无法保留 '+c.ref)
      board.components.push(fixed)
    } else if(c===components[0]){
      const x=round(6.38-c.body.x)
      const y=modern&&c.kind==='upstream'?round(h/2):round(-c.body.y)
      const first=translate(c,x,y)
      if(!clearBody(first,board,steel(board)))throw new Error('板框不足以安装主控或上游接口。')
      board.components.push(first)
    } else todo.push(c)
    if(modern&&c===components[0])board.ground=fabricationZones(board)
  }
  board.traces=retain(board,previous)
  const host=board.components[0].body
  // 首排按最多可用空间预留至少四路的节距，避免后续加接口时被锁定铜线隔开。
  const count=Math.max(modern?3:4,todo.filter(isHeader).length)
  const room=w-7.12-(host.x+host.width-1.27)
  const slots=Math.max(1,Math.min(count,Math.floor(room/4.3)))
  const pitch=clamp(Math.floor(room/slots/step)*step,4.318,modern?11.43:10.16)
  const gap=[pitch,7.62,6.35][variant]
  if(variant===2)todo.sort((a,b)=>Number(isHeader(a))-Number(isHeader(b)))
  if(modern&&todo.some(c=>c.feature==='ambient')){
    const priority=c=>isHeader(c)?(variant===2?8:0):c.feature==='ambient'?
      (c.ref==='C1'?-1:['R2','R3','R4'].indexOf(c.ref)+1):5
    todo.sort((a,b)=>priority(a)-priority(b))
  }
  if(modern&&todo.some(c=>c.feature==='thermometer')){
    const priority=c=>c.feature==='thermometer'?['U2','C2','R5'].indexOf(c.ref):isHeader(c)&&variant===1?-1:3
    todo.sort((a,b)=>priority(a)-priority(b))
  }
  if(modern&&todo.some(c=>c.feature==='pullups')){
    const priority=c=>isHeader(c)?0:c.feature==='pullups'?['C3','R6','R7'].indexOf(c.ref)+1:variant===2?0:5
    todo.sort((a,b)=>priority(a)-priority(b))
  }
  for(const c of todo)board.components.push(place(c,board,gap,variant))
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
  if(board.cornerRadiusMm){
    const r=board.cornerRadiusMm
    for(let j=0;j<ny;j++){
      const y=oy+j*step
      if(y>=r&&y<=board.heightMm-r)continue
      for(let i=0;i<nx;i++)if(edgeDistance(board,ox+i*step,y)<margin)dist[j*nx+i]=-1
    }
  }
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

// MCP3204 两列引脚之间、C6 两脚之间禁止穿线。保留连续地铜，数字时钟从右侧进入。
function converterObstacles(board){
  const adc=board.components.find(c=>c.kind==='converter')
  if(!adc)return []
  const cap=board.components.find(c=>c.ref==='C6')
  const bars=[]
  for(let i=-3;i<=3;i++){
    const x=adc.x+.84*i
    bars.push({a:[x,adc.y-9.45],b:[x,adc.y+9.45],radius:.49})
  }
  if(cap)for(let i=-1;i<=1;i++){
    const y=cap.y+1.04*i
    bars.push({a:[cap.x-1.65,y],b:[cap.x+1.65,y],radius:.54})
  }
  return bars
}
export function clearConverter(board){
  const zones=converterObstacles(board)
  return !strips(board.traces).some(s=>zones.some(ob=>hits(s.a,s.b,{...ob,radius:ob.radius+s.radius-.3})))
}

// 当前专业版的 GND 铺铜采用四向热焊。沿焊盘边缘向外越过隔离带，
// 再预留半个线宽的落铜空间。这里仅做几何预筛，最终仍以重铺和 Gerber 为准。
const spokeGap=.254,spokeRadius=.127,reach=spokeGap+spokeRadius
const directions=[[1,0],[-1,0],[0,1],[0,-1]]
export function blockedThermals(board){
  if(!board.ground)return []
  const pads=terminals(board.components)
  const zones=board.ground.keepouts
  const obstacles=[
    ...pads.filter(p=>p.net!=='GND').map(p=>({a:point(p),b:point(p),radius:p.diameter/2+reach})),
    ...board.traces.filter(t=>t.layer==='bottom'&&t.net!=='GND').flatMap(t=>t.points.slice(1).map((b,i)=>
      ({a:t.points[i],b,radius:t.width/2+reach})))
  ]
  return pads.filter(p=>p.net==='GND'&&!directions.some(([dx,dy])=>{
    const len=p.diameter/2+reach
    const x=p.x+dx*len,y=p.y+dy*len
    if(edgeDistance(board,x,y)<.62+spokeRadius)return false
    if(zones.some(z=>z.circle?Math.hypot(x-z.x,y-z.y)<z.circle+spokeRadius:
      x>z.x-spokeRadius&&x<z.x+z.width+spokeRadius&&y>z.y-spokeRadius&&y<z.y+z.height+spokeRadius))return false
    const a=point(p),b=[x,y]
    return !obstacles.some(o=>hits(a,b,o))
  }))
}

function branch(board,pads,a,b,thermal) {
  const net=a.net
  const loadReturn=board.components[0].feature==='instrument'&&net==='GND'&&
    [a,b].every(p=>['J4.2','C4.2','C5.2','U4.8'].includes(p.id))
  const width=loadReturn||/^FAN_(5V|NEG)$/.test(net) ? .5 : power(net) ? .4 : .3
  const start=point(a),end=point(b)
  const padsObs=pads.filter(p=>p!==a&&p!==b).map(p=>({a:point(p),b:point(p),radius:p.diameter/2+.3}))
  const paths=simplePaths(start,end)
  const tracks=strips(board.traces)
  const layers=power(net)&&!((['comparator','timer'].includes(board.components[0].kind)||board.components[0].feature==='panel')&&net==='5V')?['bottom','top']:['top','bottom']
  const limits=converterObstacles(board)
  if(limits.length&&/^(?:SPI_|(?:ADC|IN)[1-4]$)/.test(net)){
    const x=board.components.find(c=>c.kind==='converter').x
    limits.push({a:[x,0],b:[x,board.heightMm],radius:1})
  }
  const options=layers.map(layer=>{
    const relief=layer==='bottom'&&net!=='GND'?thermal:[]
    const obstacles=[...exclusions(board),...limits,...padsObs,...relief,...tracks.filter(o=>o.layer===layer && o.net!==net)]
      .map(o=>({...o,radius:o.radius+width/2}))
    const sameNet=tracks.filter(o=>o.layer===layer && o.net===net)
    const valid=path=>path?.every((pt,i)=>!i||(
      (!board.cornerRadiusMm||edgeDistance(board,...pt)>=.3+width/2)&&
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

function route(board,mode){
  // 首次保持原来的布线顺序。只对四向都受阻的地孔扩大底层避让区，
  // 放弃本次新增的路径后重试。所有父版保留线始终作为固定障碍物。
  const retained=board.traces.length,thermal=new Map()
  for(;;){
    routePass(board,mode,[...thermal.values()])
    const blocked=blockedThermals(board)
    if(!blocked.length)return
    if(blocked.every(p=>thermal.has(p.id)))
      throw new Error(blocked.map(p=>p.id).join('、')+' 的底层接地热焊空间不足，请调整板框或原有布线。')
    for(const p of blocked)thermal.set(p.id,{a:point(p),b:point(p),radius:p.diameter/2+2*reach})
    board.traces.length=retained
  }
}

function routePass(board,mode,thermal) {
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
  const converter=board.components.some(c=>c.kind==='converter')
  const bus=board.components.some(c=>c.kind==='transceiver')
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
    if(board.artwork&&edge.a.net==='LIGHT_ADC'&&edge.a.ref==='U1'&&edge.b.ref==='C1')
      edge.cost-=6*(board.widthMm+board.heightMm)
    if(edge.a.ref==='U2'&&edge.b.ref==='C2'&&board.components.some(c=>c.kind==='thermometer'))
      edge.cost=-5000
    if(edge.b.ref==='C3'&&edge.a.ref.startsWith('J')&&board.components.some(c=>c.feature==='pullups')){
      const toCap=p=>Math.hypot(p.x-edge.b.x,p.y-edge.b.y)
      const ports=groups.get(edge.a.net).filter(p=>p.ref.startsWith('J'))
      if(toCap(edge.a)===Math.min(...ports.map(toCap)))edge.cost=toCap(edge.a)-4400
    }
    if(board.components[0].feature==='instrument'){
      // 通孔换层前先完成电源旁路、低侧开关和 ADC 滤波，防止短连线被密集总线隔开。
      const direct=['U1.3-C1.1','U1.2-C1.2','U2.1-C2.1','U2.3-C2.2','U2.1-C2.2','U2.3-C2.1',
        'U3.8-C3.1','U3.4-C3.2','U3.7-C3.2','U4.16-J5.2','J4.1-C4.1','J4.2-C4.2','J4.1-C5.1','J4.2-C5.2',
        'U4.9-J4.1','J4.1-J5.1','U4.8-C5.2','U4.1-R5.1','U1.9-C11.1','U1.10-C12.1','U1.4-R5.1','U1.8-C13.1','U1.11-C14.1',
        'U5.14-C6.1','U5.12-C6.2','U5.13-U5.14','U5.1-C11.1','U5.2-C12.1','U5.3-C13.1','U5.4-C14.1',
        'U5.8-R6.2','U1.10-U5.11','U1.9-U5.8']
      // 片选和时钟先向左出线，给中间两个 I²C 引脚留出向右的连接，再接收发数据。
      if(converter)direct.push('U1.12-R1.2','U1.13-R2.2','U1.11-R3.2','U2.2-R3.2','U1.7-U5.10','U1.14-U5.9','U1.2-C6.2')
      if(bus)direct.unshift('U6.7-J6.1','U6.6-J6.2','U6.8-C7.1','U6.5-C7.2','U6.2-U6.3',
        'U6.1-R9.2','U6.3-R8.1','U1.8-U5.9','U1.5-U5.10','U1.5-R3.2')
      if(bus){
        const serial=['U1.6-R8.1','U1.7-R9.2','U1.14-U6.4']
        // UART 和 SPI 分处两侧时，先从两者中间穿出 I²C，避免跨越整个数字区。
        if(converter)direct.splice(7,0,'U1.13-R2.2','U1.12-R1.2')
        if(mode==='short')direct.splice(converter?11:7,0,...serial)
        if(mode==='signal')direct.splice(converter?11:7,0,...serial.slice(0,2))
        if(mode==='bus')direct.push(...serial)
      }
      const priority=direct.indexOf(edge.a.id+'-'+edge.b.id)
      if(priority>=0)edge.cost=-11000+priority
      else if(edge.a.net==='FAN_5V')edge.cost-=4500
    }
    if(board.components[0].kind==='comparator'){
      const pairs=['U1.8-C1.1','U1.4-C1.2','U1.2-R10.2','U1.3-R7.2','J1.1-C2.1','R10.1-C3.1','U1.3-U1.6']
      const priority=pairs.indexOf(edge.a.id+'-'+edge.b.id)
      if(priority>=0)edge.cost=-10000+priority
    }
    if(board.components[0].kind==='timer'){
      const samePins=['U1.8-C3.1','U1.1-C3.2','U1.5-C2.1','U1.2-U1.6','U1.6-C1.1','U1.6-R3.2','U1.7-R2.2','U1.8-C4.1']
      const priority=samePins.indexOf(edge.a.id+'-'+edge.b.id)
      if(priority>=0)edge.cost=-10000+priority
    }
  }
  const deferred=[]
  for(const {a,b,cost} of edges.sort((x,y)=>x.cost-y.cost)){
    if(roots.get(a)===roots.get(b))continue
    const trace=branch(board,pads,a,b,thermal)
    // 两点间电源线若绕行过远，先尝试同网的其他焊盘，最后再处理仍孤立的分支。
    if(trace&&bus&&converter&&cost>=0&&power(trace.net)){
      const length=trace.points.reduce((n,v,i,r)=>n+(i?Math.hypot(v[0]-r[i-1][0],v[1]-r[i-1][1]):0),0)
      if(length>Math.hypot(a.x-b.x,a.y-b.y)*1.6+6){
        deferred.push({a,b})
        continue
      }
    }
    if(trace){ board.traces.push(trace);unite(a,b) }
  }
  for(const {a,b} of deferred){
    if(roots.get(a)===roots.get(b))continue
    const trace=branch(board,pads,a,b,thermal)
    if(trace){board.traces.push(trace);unite(a,b)}
  }
  for(const group of groups.values()){
    if(group.some(p=>roots.get(p)!==roots.get(group[0])))throw new Error('网络 '+group[0].net+' 无可用走线通道，请增大板框或减少模块。')
  }
}

// 通孔焊盘允许换层。按布线端点求最短电气路径，不把焊盘间直线距离冒充铜线长度。
export function wireLength(board,net,start,end) {
  const distances=new Map([[start,0]])
  const edges=board.traces.filter(t=>t.net===net).map(t=>{
    let length=0
    for(let i=1;i<t.points.length;i++){
      const [x,y]=t.points[i],[a,b]=t.points[i-1]
      length+=Math.hypot(x-a,y-b)
    }
    return {from:t.from,to:t.to,length}
  })
  const d=id=>distances.get(id)??Infinity
  for(let i=0;i<edges.length;i++)for(const {from,to,length} of edges){
    if(d(from)+length<d(to))distances.set(to,d(from)+length)
    if(d(to)+length<d(from))distances.set(from,d(to)+length)
  }
  return d(end)
}

export function busPaths(board) {
  const ports=board.components.filter(c=>['header','upstream'].includes(c.kind))
  const leg=(net,ref,pin)=>Math.min(...ports.map(c=>wireLength(board,net,c.ref+'.'+pin,ref)))
  const supply=leg('3V3','C3.1',2),ground=leg('GND','C3.2',1)
  const sda=leg('SDA','R6.2',3),scl=leg('SCL','R7.2',4)
  return {supply,ground,sda,scl,ok:Math.max(supply,ground)<=13&&Math.max(sda,scl)<=30}
}

// 对定时器等有强位置约束的电路，布局器接受由电气功能计算出的相对锚点。
// 继续复用间距、锁定、走线和制造检查。只有新增器件能选择新位置。
export function anchoredLayout(spec,components,anchors,previous,validate) {
  const {widthMm:w,heightMm:h}=spec
  const holes=previous?structuredClone(previous.holes):[[3,3],[w-3,3],[3,h-3],[w-3,h-3]].map(([x,y],i)=>
    ({id:'H'+(i+1),x:round(x),y:round(y),drill:2.7}))
  let cause
  for(const positions of anchors){
    const source={widthMm:w,heightMm:h,...profile(spec),components:[],holes,traces:[],artwork:{version:1}}
    source.ground=fabricationZones(source)
    try{
      for(const c of components){
        const old=previous?.components.find(p=>p.ref===c.ref)
        if(old&&(old.footprint!==c.footprint||(old.locked&&(c.value!==old.value||!c.locked))))
          throw new Error(c.ref+' 的封装或锁定值冲突')
        const [x,y]=old?[old.x,old.y]:positions[c.ref]
        const next=translate(c,x,y)
        if(!clearBody(next,source,exclusions(source)))throw new Error('板框内没有足够空间安放 '+c.ref+'，请放宽尺寸。')
        source.components.push(next)
      }
      source.traces=retain(source,previous)
    }catch(e){cause=e;continue}
    for(const mode of ['short','signal','bus']){
      const board=structuredClone(source)
      try{
        route(board,mode)
        if(!previous)for(const t of board.traces)t.locked=true
        if(!clearZones(board))throw new Error('铜线或焊盘进入安装孔净空区')
        const failed=[...checkFab(board),...validate(board)].filter(c=>!c.ok)
        if(failed.length)throw new Error(failed.map(c=>c.label+'未通过。'+c.detail).join('。'))
        return board
      }catch(e){cause=e}
    }
  }
  throw cause
}

export function layout({widthMm,heightMm,cornerRadiusMm,components,modern=false},previous=null) {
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
  const spec={widthMm,heightMm,cornerRadiusMm,modern,components:components.map(c=>translate(c,0,0))}
  let cause
  for(const variant of [0,1,2]){
    let placed
    try{ placed=arrange(spec,previous,variant) }
    catch(e){ cause=e; continue }
    const short=modern&&(!placed.components.some(c=>isHeader(c))||placed.components.some(c=>c.kind==='thermometer'))
    const modes=short?['short','signal','bus']:['bus','short','signal']
    for(const mode of modes){
      const board=structuredClone(placed)
      try {
        route(board,mode)
        const adc=board.components[0].pads.find(p=>p.net==='LIGHT_ADC')
        if(board.components.some(c=>c.kind==='thermometer')&&(
          wireLength(board,'3V3','U2.3','C2.1')>11||wireLength(board,'GND','U2.1','C2.2')>11))
          throw new Error('温度计去耦路径过长，请放宽板框或调整已有布局。')
        if(board.components.some(c=>c.feature==='pullups')&&!busPaths(board).ok)
          throw new Error('排针附近没有足够的上拉与旁路空间，请放宽板框或减少模块。')
        if(modern&&adc&&(wireLength(board,'LIGHT_ADC','U1.'+adc.number,'C1.1')>12||
          wireLength(board,'LIGHT_ADC','U1.'+adc.number,'R3.2')>42))
          throw new Error('采样线过长，已有布局下无法让滤波电容靠近 ADC。请增大板框或减少外设。')
        if(modern&&!clearZones(board))throw new Error('铜线或焊盘进入安装孔或天线净空区。请先优化未锁定走线或回到锁定前的版本。')
        const failed=checkFab(board).filter(c=>!c.ok)
        if(failed.length)throw new Error('未通过布局检查。'+failed.map(c=>c.detail).join('。'))
        return board
      } catch(e){cause=e}
    }
  }
  throw cause
}
