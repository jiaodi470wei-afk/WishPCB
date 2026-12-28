import {routeLink} from '../auto/local-routes.mjs'
import {usbTraces,isPair} from '../auto/usb.mjs'
import {planeNet} from '../stack.mjs'
import {connectivity,bottomReach} from './return.mjs'
import {copper,obstacles,distance2,clear} from './geometry.mjs'
import {routeQuality,routeScore} from '../auto/quality.mjs'
import {smooth} from './polish.mjs'
import {checkMixed} from './check.mjs'
import {edgeDistance} from '../outline.mjs'

// Eight-direction routing at 1/8 mm. Only PTH pins and explicit drilled vias can change layer.
// A clearance halo accounts for the worst deviation between diagonal samples on the grid.
const scale=8,grid=mm=>Math.round(mm*scale),viaRadius=.325
const widths={EXT5V:.44,VIN_SAFE:.40,USB_V3:.24,VBUS:.34,'5V':.36,'3V3':.28,GND:.24,OSC_IN:.2,OSC_OUT:.2,VM:.4,VM_IN:.6,MA1:.4,MA2:.4,MB1:.4,MB2:.4}
const widthOf=net=>widths[net]??.18
const layerName=['top','bottom']
const ground='GND'
const osc=net=>net==='OSC_IN'||net==='OSC_OUT'||net==='USB_XI'||net==='USB_XO'
const length=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const via=(id,net,edge,x,y)=>({id,net,edge,x,y,diameter:viaRadius*2,drill:.3,locked:false})

class Queue{
  ids=[];cost=[]
  push(id,weight){
    let i=this.ids.length
    while(i>0){
      const p=(i-1)>>1
      if(this.cost[p]<=weight)break
      this.ids[i]=this.ids[p];this.cost[i]=this.cost[p];i=p
    }
    this.ids[i]=id;this.cost[i]=weight
  }
  take(){
    const first=this.ids[0],id=this.ids.pop(),c=this.cost.pop(),last=this.ids.length
    let i=0
    while(i*2+1<last){
      let p=i*2+1
      if(p+1<last&&this.cost[p+1]<this.cost[p])p++
      if(c<=this.cost[p])break
      this.ids[i]=this.ids[p];this.cost[i]=this.cost[p];i=p
    }
    if(last){this.ids[i]=id;this.cost[i]=c}
    return first
  }
}

function navigator(board,variant=0,standard=false){
  const tidy=!standard&&(board.core?.tidy||board.stm32?.tidy)
  const {widthMm:w,heightMm:h}=board
  const cols=grid(w)+1,rows=grid(h)+1,size=cols*rows
  const rim=new Uint8Array(size),blocked=new Uint8Array(size)
  const flags=new Uint8Array(size*2),cost=new Int32Array(size*2),prev=new Int32Array(size*2)
  const point=k=>[(k%cols)/scale,Math.floor((k%size)/cols)/scale]
  const index=(p,l=0)=>grid(p.x)+grid(p.y)*cols+l*size
  const centers=p=>p.smd?[index(p)]:[index(p),index(p,1)]
  const steps=[1,-1,cols,-cols,cols+1,cols-1,-cols+1,-cols-1]
  for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
    const edge=edgeDistance(board,x/scale,y/scale)
    if(edge<.9)rim[x+y*cols]=7
    else if(edge<1.15)rim[x+y*cols]=4
  }
  const climate=board.ground?.keepouts?.find(z=>z.name==='U6')
  if(climate){
    const cx=grid(climate.x+climate.width/2),cy=grid(climate.y+climate.height/2)
    // No copper beneath the open-cavity sensor apart from the four pads.
    // Only the outboard toe of each land can be entered from the top.
    for(let j=-14;j<=14;j++)for(let i=-14;i<=14;i++){
      const k=cx+i+(cy+j)*cols,n=Math.max(Math.abs(i),Math.abs(j))
      rim[k]|=n<=10?6:4
      if(n<=7&&!(Math.abs(i)===7&&Math.abs(j)===3))rim[k]|=1
    }
  }
  if(board.stm32?.meter){
    // Do not use the protected analog corridor for digital shortcuts on
    // either layer. Kelvin and force pairs have already been reserved.
    for(const c of board.components.filter(c=>c.footprint==='R_2512_SENSE_H')){
      for(let y=grid(c.y-4.625);y<rows;y++)rim.fill(7,y*cols+grid(c.x-4),y*cols+grid(c.x+4)+1)
    }
  }
  const inertial=board.components.find(c=>c.kind==='accelerometer')
  if(inertial){
    // Preserve a solid return plane below the accelerometer. Do not drill
    // through the package, or allow shortcuts across the inner land edges.
    const {x,y}=inertial
    for(let j=grid(y-3.125);j<=grid(y+3.125);j++)for(let i=grid(x-2.125);i<=grid(x+2.125);i++){
      rim[i+j*cols]|=6
      if(Math.abs(i/scale-x)<.75&&Math.abs(j/scale-y)<1.75)rim[i+j*cols]|=1
    }
  }
  const mcu=board.components[0]
  const leadLength=[2.25,2.25,3.125,1.25,2.75,3.625,2.0,2.625][variant]??2.25
  const leads=mcu.pads.filter(p=>p.net&&p.net!==board.core?.rail&&!['3V3','GND','OSC_IN','OSC_OUT','NRST','LED_N'].includes(p.net)).map(p=>{
    const horizontal=p.width>p.height,dx=horizontal?Math.sign(p.x-mcu.x):0,dy=horizontal?0:Math.sign(p.y-mcu.y)
    return {net:p.net,kind:'lead',layers:1,r:widthOf(p.net)/2,x:p.x,y:p.y,u:p.x+dx*leadLength,v:p.y+dy*leadLength}
  })
  const resonator=board.components.find(c=>c.ref==='Y1')
  const bridgeCrystal=board.components.find(c=>c.ref==='Y2'&&c.kind==='crystal')
  const initialTraces=board.traces.length,initialVias=board.vias.length
  // Copper is append-only within an attempt. Raster each primitive once per
  // trace width. A blocked cell can be reopened only if every obstruction on
  // that specific layer belongs to the active net. Holes and the edge never
  // clear. Own traces may be traversed, own pads still forbid a drilled via.
  const masks=new Map()
  const fixed=[...obstacles(board),...leads]
  function paint(state,obj){
    const {mask,owners,radius,netList}=state
    const one=state.only===obj.net
    if(one&&obj.kind==='track')return
    let member
    if(owners&&obj.net){
      member=netList.get(obj.net)
      if(!member){member={id:netList.size+1,sites:[]};netList.set(obj.net,member)}
    }
    const clip=(k,layer,plane,canLift)=>{
      if(owners){
        const i=k+plane*size
        const id=canLift&&member?member.id:-1
        if(mask[k]&layer){
          if(owners[i]!==id)owners[i]=-1
        }else{
          owners[i]=id
          if(id>0)member.sites.push(i)
        }
      }
      mask[k]|=layer
    }
    const d=obj.r+radius+.183,vd=obj.r+viaRadius+.205
    const left=Math.max(0,Math.floor((Math.min(obj.x,obj.u)-vd)*scale))
    const right=Math.min(cols-1,Math.ceil((Math.max(obj.x,obj.u)+vd)*scale))
    const top=Math.max(0,Math.floor((Math.min(obj.y,obj.v)-vd)*scale))
    const bottom=Math.min(rows-1,Math.ceil((Math.max(obj.y,obj.v)+vd)*scale))
    for(let j=top;j<=bottom;j++)for(let i=left;i<=right;i++){
      const k=i+j*cols,dist=distance2(i/scale,j/scale,obj)
      if(dist<vd*vd)clip(k,4,2,obj.kind==='track')
      if(!one&&dist<d*d){
        if(obj.layers&1)clip(k,1,0,true)
        if(obj.layers&2)clip(k,2,1,true)
      }
    }
  }
  function raster(net){
    const width=widthOf(net)
    let state=masks.get(width)
    if(!state){
      const shared=width===.18||width===.2||width===.4
      state={mask:rim.slice(),owners:shared?new Int16Array(size*3):null,netList:new Map(),radius:width/2,
        only:shared?'':net,traces:initialTraces,vias:initialVias}
      for(const o of fixed)paint(state,o)
      masks.set(width,state)
    }
    if(state.traces<board.traces.length||state.vias<board.vias.length){
      const added=copper({components:[],traces:board.traces.slice(state.traces),vias:board.vias.slice(state.vias)})
      for(const o of added)paint(state,o)
      state.traces=board.traces.length
      state.vias=board.vias.length
    }
    blocked.set(state.mask)
    const member=state.netList.get(net)
    if(member)for(const i of member.sites){
      if(state.owners[i]===member.id)blocked[i%size]&=~(1<<Math.floor(i/size))
    }
    if(bridgeCrystal&&!osc(net)&&net!==ground){
      const {x,y}=bridgeCrystal
      for(let j=grid(y-2.125);j<=grid(y+2.125);j++)for(let i=grid(x-2.5);i<=grid(x+2.5);i++)blocked[j*cols+i]|=7
    }
    if(resonator&&!osc(net)&&net!==ground){
      // No digital crossings under the resonator. The underside is reserved for the GND return.
      const {x,y}=resonator
      for(let j=grid(y-2.875);j<=grid(y+1.875);j++)for(let i=grid(x-3.875);i<=grid(x+3.125);i++)
        blocked[j*cols+i]|=7
    }
  }
  // Some dense I/O assignments leave a destination land in a sealed
  // pocket. A small reverse search can prove that it has no exit before
  // we expand the entire plane. Reaching the limit proves nothing, so in
  // that case keep the normal router and its original solution ordering.
  const fringe=board.stm32?.surface?new Int32Array(1536):null
  function sealed(ends,net){
    let first=0,count=0
    if(ends.size>=fringe.length)return false
    for(const k of ends){
      if(blocked[k%size]&(k<size?1:2))continue
      if(flags[k]&2)return false
      flags[k]|=8
      fringe[count++]=k
    }
    const topOnly=osc(net)
    while(first<count){
      const k=fringe[first++],bottom=k>=size,layer=bottom?2:1,z=k%size
      for(let i=0;i<=8;i++){
        const step=i===8?(bottom?-size:size):steps[i],to=k+step
        if(flags[to]&8)continue
        if(i===8?(topOnly||blocked[z]&7):blocked[z+step]&layer)continue
        if(flags[to]&2||count>=fringe.length)return false
        flags[to]|=8
        fringe[count++]=to
      }
    }
    return true
  }
  function path(net,starts,ends,groundTap=false,reached){
    raster(net)
    const q=new Queue()
    flags.fill(0)
    let l=cols,r=0,t=rows,b=0
    for(const k of ends){
      flags[k]=1
      const x=k%cols,y=Math.floor((k%size)/cols)
      l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
    }
    function estimate(k){
      if(groundTap)return 0
      const x=k%cols,y=Math.floor((k%size)/cols)
      const dx=Math.max(l-x,x-r,0),dy=Math.max(t-y,y-b,0)
      return 10*Math.max(dx,dy)+4*Math.min(dx,dy)
    }
    for(const k of starts){
      if(blocked[k%size]&(k<size?1:2))continue
      flags[k]|=2;prev[k]=-1;cost[k]=0
      q.push(k,estimate(k))
    }
    if(!groundTap&&fringe&&sealed(ends,net))return null
    let best=-1,score=Infinity
    while(q.ids.length){
      if(q.cost[0]>=score)break
      const k=q.take()
      if(flags[k]&4)continue
      flags[k]|=4
      const bottom=k>=size,z=k%size,layer=bottom?2:1
      if(flags[k]&1){best=k;break}
      if(groundTap&&!(blocked[z]&4)&&cost[k]+42<score&&(!reached||reached(...point(k)))){
        best=k;score=cost[k]+42
      }
      if(groundTap&&cost[k]>(reached?2000:300))break
      const from=prev[k],dir=from===-1||Math.abs(k-from)===size?0:k-from
      for(let i=0;i<9;i++){
        const change=i===8,step=change?(bottom?-size:size):steps[i],to=k+step
        if(flags[to]&4)continue
        if(change){
          if(groundTap||osc(net)||blocked[z]&7)continue
        }else if(blocked[z+step]&layer)continue
        const turn=!change&&dir&&dir!==step
        // Favor straight runs, then 45° bends. Bottom copper is primarily the return plane.
        const bend=turn?(Math.abs(dir%cols)===1&&Math.abs(step%cols)===1&&Math.abs(dir)>1&&Math.abs(step)>1?20:
          (Math.abs(dir)===1||Math.abs(dir)===cols)===(i<4)?22:9):0
        const corner=tidy&&bend?(bend===9?48:290):bend
        const g=cost[k]+(change?(tidy?900:660):(i<4?10:14)+corner+(bottom?4:0))
        if((flags[to]&2)&&cost[to]<=g)continue
        cost[to]=g;prev[to]=k;flags[to]|=2
        q.push(to,g+estimate(to))
      }
    }
    if(best===-1){
      return null
    }
    const nodes=[]
    for(let k=best;k!==-1;k=prev[k])nodes.push(k)
    return {nodes:nodes.reverse(),tap:groundTap&&!(flags[best]&1)}
  }
  function store(route,net,edge){
    const {nodes,tap}=route
    let i=0,branch=0,v=0
    const stop=j=>{
      const points=[]
      for(let n=i;n<=j;n++)if(n===i||n===j||nodes[n]-nodes[n-1]!==nodes[n+1]-nodes[n])points.push(point(nodes[n]))
      if(points.length>=2)board.traces.push({id:edge+'-L'+(++branch),net,edge,layer:layerName[Number(nodes[i]>=size)],
        width:widthOf(net),points,locked:false})
    }
    for(let j=1;j<nodes.length;j++){
      if(Math.abs(nodes[j]-nodes[j-1])===size){
        stop(j-1)
        board.vias.push(via(edge+'-V'+(++v),net,edge,...point(nodes[j])))
        i=j
      }
    }
    stop(nodes.length-1)
    if(tap)board.vias.push(via(edge+'-V'+(++v),net,edge,...point(nodes.at(-1))))
    return nodes
  }
  function along(trace){
    const set=[]
    for(let j=1;j<trace.points.length;j++){
      const [x,y]=trace.points[j-1],[u,v]=trace.points[j]
      const dx=Math.sign(u-x)/scale,dy=Math.sign(v-y)/scale
      const count=grid(Math.max(Math.abs(u-x),Math.abs(v-y)))
      for(let n=0;n<=count;n++)set.push(index({x:x+n*dx,y:y+n*dy},Number(trace.layer==='bottom')))
    }
    return set
  }
  return {centers,path,store,along,size}
}

function terminals(b){
  const nets=new Map()
  for(const c of b.components)for(const p of c.pads){
    if(!p.net)continue
    if(!nets.has(p.net))nets.set(p.net,[])
    const toe=c.footprint==='SHT4x_DFN4_1.5x1.5_P0.80'?{x:c.x+Math.sign(p.x-c.x)*.875,y:c.y+Math.sign(p.y-c.y)*.375}:{}
    nets.get(p.net).push({...p,...toe,key:c.ref+'.'+p.number})
  }
  return nets
}

function retain(board,old,nets,lockedOnly){
  if(!old)return
  const current=obstacles(board)
  const before=obstacles(old)
  const copper=before.filter(o=>o.kind==='track'||o.kind==='via')
  const kept=new Set()
  for(const [net,prior] of terminals(old)){
    const locked=old.traces.some(t=>t.net===net&&t.locked)||old.vias.some(v=>v.net===net&&v.locked)
    if(!locked&&lockedOnly)continue
    if(planeNet(board)!==planeNet(old)&&[planeNet(board),planeNet(old)].includes(net)){
      if(locked)throw new Error('改层会改变已锁线的供电路径。请在锁线前另建分支。')
      continue
    }
    const present=nets.get(net)
    if(!present||prior.some(p=>!present.some(q=>q.key===p.key&&p.x===q.x&&p.y===q.y))||
        copper.some(a=>a.net===net&&current.some(b=>!clear(a,b,.16)))){
      if(locked)throw new Error('原有锁线与 '+net+' 的焊盘变化冲突，请从锁定前的版本另开分支。')
      continue
    }
    kept.add(net)
  }
  board.traces=structuredClone(old.traces.filter(t=>kept.has(t.net)))
  board.vias=structuredClone(old.vias.filter(v=>kept.has(v.net)))
}

// Grow a minimum spanning forest. A new branch may terminate anywhere on an already connected
// segment of the same layer. It cannot teleport through a surface pad to the other side.
function forest(net,pads,nav,board){
  const old=board.traces.filter(t=>t.net===net)
  const group=new Map(pads.map(p=>[p.key,{members:[p.key],points:new Set(nav.centers(p))}]))
  let count=0
  const merge=(a,b,nodes)=>{
    const src=group.get(a),dest=group.get(b)
    for(const node of nodes)src.points.add(node)
    if(src===dest)return
    for(const k of dest.members){group.set(k,src);src.members.push(k)}
    for(const node of dest.points)src.points.add(node)
  }
  for(const t of old){
    const [,a,b]=t.edge.split('|')
    merge(a,b,nav.along(t))
  }
  const pairs=[]
  for(const [i,a] of pads.entries())for(const b of pads.slice(i+1))pairs.push({a,b,weight:length(a,b)})
  pairs.sort((a,b)=>a.weight-b.weight)
  return function connect(max=Infinity){
    for(const {a,b,weight} of pairs){
      if(weight>max)break
      const p=group.get(a.key),q=group.get(b.key)
      if(p===q)continue
      const route=nav.path(net,p.points,q.points)
      if(!route)throw Object.assign(new Error('未能布通 '+net+' 的 '+a.key+' 到 '+b.key+'。'),{failed:net})
      const edge=[net,a.key,b.key].join('|')
      merge(a.key,b.key,nav.store(route,net,edge))
      count++
    }
    if(max===Infinity&&(!count&&!old.length||new Set(group.values()).size!==1))throw new Error('网络没有形成有效连接 '+net)
  }
}
function groundTaps(pads,nav,board,ground='GND'){
  const attached=new Set()
  const taps=board.traces.filter(t=>t.net===ground)
  for(const p of pads)if(!p.smd)attached.add(nav.centers(p)[0])
  for(const t of taps)for(const n of nav.along(t))attached.add(n)
  const local=board.stackup&&board.stm32?.tidy&&ground==='3V3'
  const bypass={'U1.1':'C1','U1.9':'C5','U1.24':'C2','U1.36':'C3','U1.48':'C4'}
  if(local&&board.stm32.usbLink)Object.assign(bypass,{'U2.5':'C10','U3.8':'C13','U4.8':'C14',
    'U5.2':'C15','U6.3':'C16','U9.5':'C22','U9.8':'C23'})
  if(local&&board.stm32.surface){
    Object.assign(bypass,{'U11.24':'C40','U12.24':'C41','U13.5':'C43','U14.5':'C44','U15.1':'C42'})
    if(board.stm32.surface.host==='midi'){
      delete bypass['U9.8']
      bypass['U9.19']='C23'
    }
  }
  if(local&&board.stm32.hub)for(const c of board.components.filter(c=>c.kind==='interface'))
    for(const p of c.pads.filter(p=>p.net==='3V3'&&/^VCC/.test(p.name)))
      bypass[c.ref+'.'+p.number]=c.ref==='U8'?'C27':'C'+(c.value==='TXU0101DBVR'?
        31+10*(+c.ref.at(-1)-1)+(c.ref[1]==='2'?3:p.number==='6'?1:0):31+10*(+c.ref.slice(1)-11))
  if(local&&board.stm32.meter)for(const c of board.components.filter(c=>c.kind==='current-monitor'))
    bypass[c.ref+'.'+c.pads.find(p=>p.name==='VS').number]='C'+(+c.ref.slice(1)+20)
  if(local&&board.stm32?.capture)for(const g of board.stm32.capture.banks){
    const ic=board.components.find(c=>c.ref===g.ref)
    bypass[g.ref+'.'+ic.pads.find(p=>p.name==='VCC').number]=g.cap
  }
  if(local&&board.stm32?.drive)Object.assign(bypass,{'U11.20':'C43','U12.8':'C46','U14.5':'C47'})
  const rank=p=>p.key.startsWith('U1.')?2:local&&bypass[p.key]?1:0
  // Start from each local bypass capacitor; nearby ground pins can share its short return.
  for(const p of pads.filter(p=>p.smd).sort((a,b)=>rank(a)-rank(b))){
    const edge=ground+'|'+p.key
    if(taps.some(t=>t.edge===edge))continue
    // On LQFP-48 boards join each supply pin to its actual local bypass
    // before dropping into L3. Its capacitor has already reached the plane.
    const closest=local&&bypass[p.key]
    const cap=closest&&pads.find(v=>v.key.startsWith(closest+'.'))
    const direct=cap&&nav.path(ground,nav.centers(p),nav.centers(cap))
    const route=direct&&direct.nodes.length<=21&&direct.nodes.every((n,i)=>!i||Math.abs(n-direct.nodes[i-1])<nav.size)
      ?direct:nav.path(ground,nav.centers(p),attached,true)
    if(!route)throw new Error('缺少地回流路径 '+p.key)
    for(const n of nav.store(route,ground,edge))attached.add(n)
  }
}

function stitch(board,nav){
  const {broken,isolated,plane}=connectivity(board)
  if(broken.length)throw new Error('布线连通性异常 '+broken.join('、'))
  if(board.stackup){
    if(isolated.length)throw new Error('地平面或电源平面未连接 '+isolated[0][0].ref)
    return {narrow:0,split:0}
  }
  const main=board.vias.filter(v=>v.net===ground&&plane.reached(v.x,v.y))
  const destinations=new Set(main.map(v=>nav.centers(v)[0]))
  for(const group of isolated){
    const nodes=new Set()
    for(const o of group){
      if(o.kind==='track')for(const key of nav.along(board.traces.find(t=>t.id===o.ref)))nodes.add(key)
      if(o.kind==='via'||o.kind==='pth')nodes.add(nav.centers(o)[0])
    }
    const path=nav.path(ground,nodes,destinations,true,plane.reached)
    if(!path)throw new Error('受底层走线阻隔，无法接回主地平面 '+group[0].ref)
    let key='GND|bridge|'+group[0].ref
    while(board.traces.some(t=>t.edge===key)||board.vias.some(v=>v.edge===key))key+='-next'
    nav.store(path,ground,key)
  }
  if(isolated.length&&connectivity(board).isolated.length)throw new Error('局部地铜仍未接回供电口。')
  const contacts=[...board.vias,...board.components.flatMap(c=>c.pads)].filter(p=>!p.smd&&p.net==='GND')
  const separated=g=>contacts.filter(p=>!g.reached(p.x,p.y)).length
  const narrow=separated(plane)
  // A soldered jumper between two ground pours may pass DRC. Prefer a single,
  // continuous return even at 0.40 mm erosion. The independent Gerber check
  // still flood-fills the entire bottom layer from one real plated pad.
  return narrow?{narrow,split:separated(bottomReach(board,undefined,.29))}:{narrow:0,split:0}
}

function build(board,old,nets,mode,priority=[],lockedOnly=false,standard=false){
  board.traces=[];board.vias=[]
  retain(board,old,nets,lockedOnly)
  if(board.stm32?.usbLink)for(const t of usbTraces(board))if(!board.traces.some(c=>c.net===t.net))board.traces.push(t)
  if(board.stm32?.usbLink||board.stm32?.surface)routeLink(board,mode)
  const nav=navigator(board,mode,standard)
  const todo=new Map()
  const power=planeNet(board)
  for(const [net,pads] of nets)if(net!==ground&&net!==power&&!isPair(net))todo.set(net,forest(net,pads,nav,board))
  function finish(net){
    if(!todo.has(net))return
    todo.get(net)()
    todo.delete(net)
  }
  groundTaps(nets.get(ground).filter(p=>p.key==='Y1.2'),nav,board)
  finish('OSC_IN');finish('OSC_OUT')
  if(board.stm32?.surface){finish('USB_XI');finish('USB_XO')}
  const rail=board.core?.rail??'3V3'
  if(board.stm32?.drive)for(const net of ['VM_IN','MA1','MA2','MB2','MB1','B1_FREE','B2_FREE','VINT','PUMP','VM'])finish(net)
  if(!power)todo.get(rail)(3.2)
  if(board.stm32?.hub?.external5V){finish('EXT5V');finish('VIN_SAFE');finish('USB_V3')}
  finish('VBUS');finish('RISE')
  if(rail!=='5V')finish('5V')
  if(power&&mode%2)groundTaps(nets.get(power),nav,board,power)
  groundTaps(nets.get(ground),nav,board)
  if(power&&!(mode%2))groundTaps(nets.get(power),nav,board,power)
  for(const net of ['LED_A','PWR_A','BOOT1','BOOT0'])finish(net)
  if(mode===0&&!nets.has('AIN1')){
    for(const n of ['AIN0','PA0'])finish(n)
    if(!power)todo.get(rail)(8.8)
  }
  for(const net of priority)finish(net)
  if(mode>=2){
    const pins=nets.get(rail)
    const rank=name=>{
      const pin=+nets.get(name)[0].key.split('.')[1]
      return (pin*(mode===2?7:mode===3?13:mode===4?23:mode===5?1:mode===6?11:17)+mode*5)%47
    }
    if(pins.length&&mode===4)finish(rail)
    for(const n of [...todo.keys()].filter(n=>n!==rail).sort((a,b)=>rank(a)-rank(b)))finish(n)
  }else{
    for(const net of ['AIN0','AIN1','AIN2','AIN3','RX1','TX1','SWCLK','SWDIO','SCK','SCL','SDA'])finish(net)
    if(mode===1)finish(rail)
  }
  const rest=[...todo.keys()].sort((a,b)=>{
    const span=net=>length(nets.get(net)[0],nets.get(net)[1])
    if(a===rail||b===rail)return a===rail?1:-1
    return (mode%2===0?1:-1)*(span(a)-span(b))
  })
  for(const net of rest)finish(net)
  return stitch(board,nav)
}
// Compare actual completed routes. A signal via costs more than a small
// detour. Ground returns are never removed to make the via count look low.
function compareRoutes(board,old,nets,report,refine){
  const local=['ACC_VS','GATE','BZ_N']
  const serial=['TX1','RX1','SWIO','SWDIO','SWCLK']
  const bus=['SCL','SDA']
  const controls=['KEY_N','BEEP','NRST']
  const groups=[[],[...local,...serial,...controls,...bus],[...local,...bus,...serial,...controls],
    [...local,...controls,...serial,...bus],['NRST',...controls.slice(0,-1),'3V3',...serial]]
  if(board.stm32?.drive){
    const feedback=['E1A','E1B','E2A','E2B','H1A','H1B','H2A','H2B']
    const bridge=['PWM_A','DA2','DA1','DB1','DB2','PWM_B','FAULT_N']
    const latch=['DRIVE_GO','PERMIT','ARM_CLK','CLEAR_N','STOP_IN','LOOP_O']
    groups.splice(1,4,[...feedback,...bridge,...latch,...serial],[...bridge,...latch,...serial,...feedback],
      [...serial,...latch,...feedback,...bridge],[...latch,...bridge,...feedback,...serial])
  }
  if(board.stm32?.meter){
    const row=[...nets.keys()].filter(n=>/^TRIP\d+$/.test(n))
    const i2c=['SCL1','SDA1','SCL2','SDA2','MEM_CK','MEM_DA']
    groups.splice(1,4,[...row,...i2c,...serial],[...i2c,...row,...serial],[...serial,...i2c,...row],[...row.reverse(),...serial,...i2c])
  }
  if(board.stm32?.hub){
    const list=[...nets.keys()]
    const data=list.filter(n=>/^P\d+_D(IN|OUT)$/.test(n))
    const lamps=list.filter(n=>/^P\d+_LED$/.test(n))
    const enable=list.filter(n=>/^P\d+_(S|EN)$/.test(n))
    groups.splice(1,4,[...data,...lamps,...enable,...serial],[...enable,...data,...serial,...lamps],
      [...serial,...lamps,...data,...enable],[...data.reverse(),...enable,...lamps,...serial])
    groups.push([...data.filter(n=>n.endsWith('DOUT')),...data.filter(n=>n.endsWith('DIN')),...enable,...lamps,...serial])
  }
  if(board.stm32?.surface){
    const row=[...nets.keys()].filter(n=>/^(WAIT|STAT|KEY|BANK|SAVE)\d+$/.test(n))
    groups.splice(1,4,[...row,...bus,...serial],[...bus,...row,...serial],[...serial,...bus,...row],[...row.reverse(),...serial,...bus])
  }
  const offers=board.stm32?.surface?[[0,0],[1,3],[2,0],[3,5],[4,4],[0,3]]:[[0,0],[1,7],[2,3],[0,5],[0,2],[3,7],[4,3],[0,7],[1,3]]
  const small=board.stm32?.hub&&(board.stm32.hub.compact||board.heightMm<72)
  if(board.stm32?.hub){
    // When a bundle fails, try its order first in a fresh A* pass.
    offers.splice(0,offers.length,[5,0],[5,7],[1,2],[3,6],[2,4],[4,5],[4,7],[0,1])
    // The short panel brings the USB UART escape close to the direction
    // controls. Compare additional data-first paths before changing layers.
    if(small&&board.stackup)
      offers.push([5,1],[5,2],[5,3],[5,5],[1,1],[3,3],[4,1],[1,5])
  }
  // On the 48-pin base board also try lower bend penalties before smoothing.
  // Dense fanout can otherwise push a long supply branch onto the bottom.
  if(board.stm32&&!board.stm32.application)offers.push([0,1],[0,4],[0,6],[0,0,true],[0,2,true],[0,3,true],[0,7,true])
  // A separate VIO rail adds one or two closely spaced supply pins,
  // a pull-up and a fourth connector pad. Compare pin-escape orders with
  // local REF/BIN/BOUT first as well as the usual controller-first orders.
  const independent=board.stm32?.hub?.io?.filter(e=>e.targetRef)
  const reroute=old&&refine&&independent?.length
  if(reroute){
    const prefix=independent.map(e=>'P'+(e.i+1)+'_')
    const local=prefix.flatMap(n=>['REF','BIN','BOUT','RX','TX','JTX'].map(pin=>n+pin))
    const first=groups.push([...local,...groups[5]])-1
    const reverse=groups.push([...local,...groups[2]])-1
    for(const k of [first,reverse])offers.push([k,0],[k,1],[k,2],[k,7])
    offers.push([5,0,true],[5,7,true],[2,3,true],[4,5,true])
  }
  const guardRevision=old&&refine&&(board.stm32?.hub?.txHiZ||reroute)
  if(guardRevision)offers.splice(1,0,[5,1],[5,2],[5,3])
  const seen=new Set()
  let best
  report.attempts=0
  report.complete=0
  const urgent=[]
  for(const [group,mode,standard=false] of offers){
    const seed=[...urgent,...groups[group]].filter(n=>nets.has(n))
    const lockedOnly=!!(old&&refine&&report.attempts>=(guardRevision?4:1))
    const key=JSON.stringify([mode,seed,lockedOnly,standard])
    if(seen.has(key))continue
    seen.add(key)
    report.attempts++
    try{
      const result=build(board,old,nets,mode,seed,lockedOnly,standard)
      if(result.narrow)continue
      const raw=board.traces
      board.traces=structuredClone(raw)
      smooth(board,old)
      // A branch or a change in the return plane vetoes smoothing.
      if(checkMixed(board).some(t=>!t.ok)||stitchCheck(board))board.traces=raw
      if(checkMixed(board).some(t=>!t.ok))continue
      const q=routeQuality(board),score=routeScore(q)+(small?26*q.changes:0)+
        (reroute?100*q.sharp+2*q.short:0)
      report.complete++
      if(!best||score<best.score)best={score,traces:board.traces,vias:board.vias}
      // In incremental mode preserve parent routing before changing the score.
      if(old&&!refine)break
    }catch(e){
      if(board.stm32?.hub&&e.failed&&!urgent.includes(e.failed))urgent.unshift(e.failed)
      if(board.stm32?.hub||board.stm32?.surface||board.stm32?.meter)report.issue??=e.message
      if(e.message.includes('锁线'))throw e
      if(!e.failed&&!/地回流|地平面|地铜|连通性/.test(e.message))throw e
    }
  }
  if(!best)return false
  board.traces=best.traces
  board.vias=best.vias
  return true
}
function stitchCheck(board){
  const plane=bottomReach(board)
  return [...board.vias,...board.components.flatMap(c=>c.pads)].some(p=>!p.smd&&p.net===ground&&!plane.reached(p.x,p.y))
}
export function routeBoard(board,old,order=0,report={},refine=false){
  const nets=terminals(board)
  const tidy=board.core?.tidy||board.stm32?.tidy
  if(tidy&&!order&&compareRoutes(board,old,nets,report,refine))return board
  // On a new automatic panel the outer solver also searches placements
  // and stacks. Limit retries on the same exhausted two-layer geometry.
  if(!old&&tidy&&!order&&!board.stackup&&(board.stm32?.hub?.layerCount==='auto'||board.stm32?.surface?.layerCount==='auto'||board.stm32?.meter?.layerCount==='auto'))
    throw Error(report.issue||'当前试排未能兼顾走线与连续地铜。')
  let failure,best,solutions=0
  // A stitched return may pass electrical DRC but divide the bottom pour.
  // Reroute a conflicting bus first in that case and require one continuous pour.
  const continuous=board.core||board.stm32?.application
  const seeds=continuous?[[[],['SCL'],['SDA'],['TX1','RX1'],['SWIO'],['AIN0','AIN1']][order].filter(n=>nets.has(n))]:[[]]
  attempts:for(const lockedOnly of old?[false,true]:[false])for(const seed of seeds)for(let i=0;i<(old&&!lockedOnly?2:8);i++){
    const priority=seed.slice()
    for(let j=0;j<8;j++){
      try{
        if(!tidy&&board.stm32?.hub)report.attempts=(report.attempts??0)+1
        const {narrow,split}=build(board,old,nets,i,priority,lockedOnly)
        if(!narrow){
          if(!tidy&&board.stm32?.hub)report.complete=1
          if(tidy){report.complete=1;report.fallback=true}
          return board
        }
        const score=split*10000+narrow*100+board.vias.length
        if(!best||score<best.score)best={score,traces:board.traces,vias:board.vias}
        solutions++
        break
      }catch(e){
        failure??=e
        if(e.message.includes('锁线'))throw e
        if(!e.failed||priority.includes(e.failed))break
        priority.unshift(e.failed)
      }
    }
    if(!continuous&&best&&((best.score<10000&&(old||solutions>=2||i>=2))||solutions>=5))break attempts
  }
  if(!best)throw failure
  if(continuous)throw new Error('底层地铜可用回流宽度不足，无法让全部地焊盘经过同一连续平面。')
  if(tidy){report.complete=1;report.fallback=true}
  board.traces=best.traces
  board.vias=best.vias
  return board
}
