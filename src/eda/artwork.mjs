import {planeSources} from './planes.mjs'
// 顶视毫米坐标。器件图形和引脚名称写入封装，位号仍由可编辑的 Designator 属性管理。
import {makeSilk} from '../stm32/silk.mjs'
import { boxDistance } from '../outline.mjs'
import { id } from './records.mjs'
import { topLegend } from './silk.mjs'

const round=n=>+n.toFixed(5)
const mil=n=>+(n/.0254).toFixed(6)
const base={groupId:0,locked:false,zIndex:-1,layerId:3}
const silk=.16
const deg=Math.PI/180

export function partGraphics(c,legend,board,refs) {
  const {x,y,kind,body}=c
  const paths=[],labels=[]
  const line=(points,width=silk)=>paths.push({points:points.map(([u,v])=>{
    const [a,b]=c.pitchAxis==='y'?[-v,u]:[u,v]
    return [round(x+a),round(y+b)]
  }),width})
  const circle=(a,b,r,width=silk)=>paths.push({circle:[x+a,y+b,r],width})
  const box=(w,h,k=.35,dx=0,dy=0,width=silk)=>{
    const a=w/2,b=h/2
    line([[-a+k,-b],[a-k,-b],[a,-b+k],[a,b-k],[a-k,b],[-a+k,b],[-a,b-k],[-a,-b+k],[-a+k,-b]].map(([s,t])=>[s+dx,t+dy]),width)
  }
  const text=(a,b,value,size=1,stroke=.15)=>labels.push({x:x+a,y:y+b,value,size,stroke})
  // 小标记优先靠近对应的引脚。检查附近外框、孔与位号，密集位置只保留极性和 1 脚。
  function clear(dx,dy,a=.79,b=a){
    if(!board)return true
    const cx=x+dx,cy=y+dy
    if(boxDistance(board,cx-a,cy-b,cx+a,cy+b)<.29)return false
    if(board.holes.some(h=>Math.hypot(Math.max(0,Math.abs(cx-h.x)-a),Math.max(0,Math.abs(cy-h.y)-b))<h.drill/2+.96))return false
    return board.components.every(p=>{
      const box=p.body,t=refs?.get(p.ref)?.label
      if(t&&Math.abs(t.x-cx)<p.ref.length*.47+a+.21&&Math.abs(t.y-cy)<.63+b+.19)return false
      if(p.ref===c.ref)return true
      return cx+a+.62<box.x||cx-a-.62>box.x+box.width||cy+b+.62<box.y||cy-b-.62>box.y+box.height
    })
  }
  if(kind==='controller'){
    const a=body.width/2,b=body.height/2,t=-b+.55
    const cpu=c.value.includes('ESP32')?'ESP32-C3':'RP2040'
    line([[-3.73,t],[-a+.7,t],[-a,t+.7],[-a,b-.7],[-a+.7,b],[a-.7,b],[a,b-.7],[a,t+.7],[a-.7,t],[3.73,t]],.19)
    line([[-3.48,t],[-3.48,t+2.65],[-3.12,t+3.01],[3.12,t+3.01],[3.48,t+2.65],[3.48,t]],.18)
    text(0,t+1.48,'USB-C',1.14,.17)
    const first=c.pads[0]
    line([[a-.12,first.y-y-1.37],[a-.84,first.y-y-1.37],[a-.48,first.y-y-.85],[a-.12,first.y-y-1.37]],.15)
    for(const p of c.pads)text(Math.sign(p.x-x)*5.04,p.y-y,p.name.replace('GPIO','IO'),.94,.145)
    text(0,-.45,cpu,1.09,.16)
    text(0,1.26,cpu==='RP2040'||c.feature==='instrument'?'XIAO':'SUPERMINI',.88,.13)
    line([[-2.6,-1.8],[2.6,-1.8]],.15)
    line([[-2.6,2.55],[2.6,2.55]],.15)
  }else if(kind==='humidity'){
    box(13,6.25,.55)
    line([[-6.42,-.54],[-5.51,0],[-6.42,.54]],.18)
    for(const p of c.pads)text(p.x-x,-1.90,p.number,.94,.14)
    for(let i=-4;i<=4;i++)line([[i*1.03,1.50],[i*1.03,2.34]],.22)
    line([[-5.05,1.45],[-5.05,2.36],[5.05,2.36],[5.05,1.45]])
  }else if(kind==='memory'||kind==='sink'||kind==='converter'||kind==='transceiver'){
    const edge=kind==='memory'||kind==='transceiver'?5.06:kind==='converter'?8.89:10.16
    line([[-1.3,-edge],[-4.56,-edge],[-5.14,-edge+.58],[-5.14,edge],[5.14,edge],[5.14,-edge],[1.3,-edge]],.18)
    line(Array.from({length:25},(_,i)=>[1.3*Math.cos(i*Math.PI/24),-edge+1.3*Math.sin(i*Math.PI/24)]),.18)
    circle(-2.11,1.27-edge,.33,.21)
    text(1.96,1.27-edge,String(c.pads.length),.91,.14)
    text(-1.98,edge-1.27,String(c.pads.length/2),.91,.14)
    text(1.98,edge-1.27,String(c.pads.length/2+1),.91,.14)
    line([[-2.26,-1.87],[2.26,-1.87]])
    text(0,-.8,kind==='transceiver'?'RS':kind==='memory'?'24LC':kind==='converter'?'MCP':'TBD',1,.15)
    text(0,.84,kind==='transceiver'?'485':kind==='memory'?'LOG':kind==='converter'?'3204':'62003',1,.15)
    line([[-2.26,1.87],[2.26,1.87]])
  }else if(kind==='thermometer'){
    const outline=Array.from({length:41},(_,i)=>{
      const t=(-13+206*i/40)*deg
      return [2.86*Math.cos(t),-2.65*Math.sin(t)]
    })
    line([[-2.79,.57],[-2.12,2.56],[2.12,2.56],[2.79,.57]],.18)
    line(outline,.18)
    line([[-2.23,2.83],[2.23,2.83]],.15)
    text(0,-1.56,'TEMP',.91,.145)
    if(clear(-3.49,.06,.42,.55))text(-3.49,.06,'1',.96,.15)
  }else if(kind==='timer'||kind==='comparator'){
    // DIP-8 顶视，凹口朝上，1 脚在左上方。
    line([[-1.18,-5],[-4.6,-5],[-5.15,-4.45],[-5.15,5],[5.15,5],[5.15,-5],[1.18,-5]],.18)
    line(Array.from({length:25},(_,i)=>[1.18*Math.cos(i*Math.PI/24),-5+1.18*Math.sin(i*Math.PI/24)]),.19)
    circle(-2.05,-3.81,.33,.23)
    line([[-2.25,-1.38],[2.25,-1.38]])
    text(0,-.27,kind==='timer'?'TLC555':'LM393',1.02,.15)
    text(0,1.22,kind==='timer'?'CP':'P',.95,.14)
    line([[-2.25,2.35],[2.25,2.35]])
    text(-1.98,3.81,'4',.91,.14)
    text(1.98,3.81,'5',.91,.14)
    text(1.98,-3.81,'8',.91,.14)
  }else if(kind==='polar'){
    circle(0,0,2.73,.18)
    line([[-1.3,-1.55],[-.47,-1.55]],.18)
    line([[-.89,-1.97],[-.89,-1.13]],.18)
    line([[.48,-1.55],[1.34,-1.55]],.18)
    for(const a of [2.09,2.30])line([[a,-1.14],[a,1.14]],.18)
  }else if(kind==='resistor'){
    box(5.02,2.22,.31)
    const r=board?.components[0]?.kind==='comparator'&&c.ref==='R1'?parseInt(c.value,10):0
    const value=r>=1000?((r/1000).toString().includes('.')?String(r/1000).replace('.','K'):r/1000+'K'):c.value==='1800R'?'1K8':c.value.replace(/000R$/,'K')
    text(0,0,value,value.length>4?.90:1.08,.15)
  }else if(kind==='led'){
    // 标记跟随实物焊盘，阴极平边可以朝左或朝右。文字始终正读。
    const direction=Math.sign(c.pads.find(p=>p.number==='2').x-c.x)
    const orient=([a,b])=>[direction*a,b]
    line([[-2.6,-.77],[-2.6,.77]].map(orient),.21)
    for(const s of [-1,1])line(Array.from({length:25},(_,i)=>{
      const t=(21+138*i/24)*deg
      return [2.79*Math.cos(t),s*1.98*Math.sin(t)]
    }),.16)
    const plus=[[3.84,0],[2.88,-1.94],[2.88,1.94],[2.2,-2.56],[2.2,2.56],[1.55,-3.14],[1.55,3.14]].map(orient)
      .find(([a,b])=>clear(a,b))
    if(plus){
      const [a,b]=plus
      line([[a-.58,b],[a+.58,b]],.2)
      line([[a,b-.58],[a,b+.58]],.2)
    }
    const cathode=[[-3.58,0],[-2.84,-2.35],[-2.84,2.35],[-1.8,-3],[-1.8,3]].map(orient)
      .find(([a,b])=>clear(a,b,.55,.69))
    if(cathode)text(...cathode,'K',1.12,.16)
  }else if(kind==='button'&&c.feature==='panel'){
    box(7.68,6.56,.48)
    circle(0,0,1.2,.18)
    for(const a of [-1,1])for(const b of [-1,1])circle(2.47*a,2.15*b,.20,.15)
  }else if(kind==='button'){
    box(9.28,6.05,.65,0,0,.19)
    circle(0,0,1.89,.22)
    for(const a of [-1,1])for(const b of [-1,1])circle(3.2*a,2.02*b,.23,.14)
    text(0,0,c.value==='HOLD'?'HOLD':'KEY',c.value==='HOLD'?.91:1.05,.15)
  }else if(kind==='capacitor'){
    if(c.footprint==='Ceramic-P5.08-V')box(7.5,4.1,.5)
    else box(7.9,c.footprint.startsWith('Film')?5.4:3.15,.5)
    line([[-.27,-.87],[-.27,.87]],.22)
    line([[.27,-.87],[.27,.87]],.22)
    line([[-1.14,0],[-.27,0]])
    line([[.27,0],[1.14,0]])
  }else if(kind==='thermistor'){
    circle(0,0,2.54,.17)
    line([[-.93,1.33],[-.37,1.33],[.37,-1.33]],.16)
    line([[-1.23,-1.45],[-.62,-1.45]],.16)
  }else if(kind==='photoresistor'){
    circle(0,0,3.04,.18)
    line([[0,-1.95],[-.41,-1.37],[.41,-.68],[-.41,0],[.41,.68],[-.41,1.37],[0,1.95]],.16)
    const rays=[[1,-1],[-1,-1],[1,1],[-1,1]].find(([s,t])=>clear(s*2.85,t*3.5,1.6,1.3))
    if(rays)for(const a of [1.52,2.98]){
      const [s,t]=rays,k=3.42-(a-1.52)*.58
      line([[s*(a+1.18),t*(k+1.18)],[s*a,t*k]])
      line([[s*(a+.67),t*k],[s*a,t*k],[s*a,t*(k+.67)]])
    }
  }else if(['header','upstream','power','terminal'].includes(kind)){
    const w=1.38,h=body.height/2+.05
    line([[-w,-h+.54],[-w+.54,-h],[w,-h],[w,h],[-w,h],[-w,-h+.54]],.15)
    line([[-w,-h+2.54],[w,-h+2.54]],.13)
  }else return {...legend,labels}
  return {paths,labels,label:legend.label}
}

// 这里的坐标变换也用于封装局部坐标。POLY 才能在当前专业版的封装中稳定输出线条。
export function drawGraphics(doc,key,graphics,X,Y) {
  for(const [i,s] of graphics.paths.entries()){
    const [x,y,r]=s.circle??[]
    const path=s.circle?['CIRCLE',X(x),Y(y),mil(r)]:
      s.points.flatMap(([a,b],j)=>j===0?[X(a),Y(b)]:j===1?['L',X(a),Y(b)]:[X(a),Y(b)])
    doc.add('POLY',id(key,'outline',i),{...base,netName:'',width:mil(s.width),path,polyType:'NORMAL'})
  }
  for(const [i,t] of graphics.labels.entries()){
    doc.add('STRING',id(key,'text',i),{...base,x:X(t.x),y:Y(t.y),text:t.value,
      fontFamily:'default',fontSize:mil(t.size),strokeWidth:mil(t.stroke),bold:false,italic:false,
      origin:'CENTER_MIDDLE',angle:t.angle??0,reverse:false,expansion:0,mirror:false})
  }
}

export function boardGraphics(board,legend=new Map()) {
  if(board.stm32||board.core)return legend.get('board')??makeSilk(board).get('board')
  const {widthMm:w,heightMm:h}=board
  const paths=[],labels=[]
  const line=(points,width=.16)=>paths.push({points,width})
  const text=(x,y,value,size,stroke)=>labels.push({x,y,value,size,stroke})
  for(const p of board.holes){
    paths.push({circle:[p.x,p.y,p.drill/2+.67],width:.16})
  }
  // 端口文字优先于空白处的板名。按实际可用空间在排针任一侧标出同一列的全部脚位。
  const marks=[]
  const protect=(x,y,dx,dy)=>marks.push({x,y,dx,dy})
  for(const c of board.components){
    const b=c.body
    protect(c.x,c.y,b.width/2+.26,b.height/2+.26)
    const label=legend.get(c.ref)?.label
    if(label)protect(label.x,label.y,c.ref.length*.50,.68)
  }
  const ports=board.components.filter(c=>['upstream','header','power'].includes(c.kind))
  for(const c of board.components){
    if(!['led','photoresistor','thermistor','thermometer'].includes(c.kind))continue
    for(const path of legend.get(c.ref)?.paths??[]){
      if(!path.points)continue
      for(const [x,y] of path.points)protect(x,y,.25,.25)
    }
    for(const t of legend.get(c.ref)?.labels??[])protect(t.x,t.y,t.size*t.value.length*.48,t.size*.62)
  }
  const clear=(x,y,dx,dy)=>boxDistance(board,x-dx,y-dy,x+dx,y+dy)>=.5&&
    board.holes.every(p=>Math.hypot(Math.max(0,Math.abs(p.x-x)-dx),Math.max(0,Math.abs(p.y-y)-dy))>=2.5)&&
    marks.every(b=>Math.abs(x-b.x)>dx+b.dx+.18||Math.abs(y-b.y)>dy+b.dy+.18)
  const wired=board.components.some(c=>c.kind==='transceiver')
  for(const c of ports){
    if(c.kind==='power'){
      text(c.x,c.y-3.96,'+5V',1.13,.16)
      text(c.x,c.y+3.96,'GND',1.13,.16)
      protect(c.x,c.y,1.84,4.79)
      continue
    }
    for(const sign of [1,-1]){
      const x=c.x+sign*3.29,dy=(c.pads.length-1)*1.27+.7
      if(!clear(x,c.y,1.39,dy))continue
      for(const p of c.pads)text(x,p.y,p.net,.99,.15)
      protect(x,c.y,1.39,dy)
      break
    }
    const caption=c.kind==='upstream'?'HOST':c.kind==='power'?'DC IN':c.value
    const width=caption.length*.45
    const cx=wired?Math.max(width+.7,Math.min(c.x,w-.7-width)):c.x
    const locations=[1.38,3.22,-1.38,-3.22].map(dy=>[cx,c.y+Math.sign(dy)*c.body.height/2+dy])
    const label=legend.get(c.ref)?.label
    if(wired&&label){
      // 窄边缘常有多个相邻的四针排针。优先让模块名与位号同行，以免认错端口。
      for(const sign of [1,-1])locations.unshift([label.x+sign*(width+c.ref.length*.5+.85),label.y])
      for(const dy of [-2.8,2.8])locations.push([cx,c.y+Math.sign(dy)*c.body.height/2+dy])
    }
    for(const [x,y] of locations){
      if(!clear(x,y,width,.66))continue
      text(x,y,caption,1.06,.16)
      protect(x,y,width,.66)
      break
    }
  }
  if(board.components[0].feature==='instrument'){
    for(const c of board.components.filter(c=>c.kind==='terminal')){
      const adc=c.ref.startsWith('J1'),out=c.ref==='J5'
      const jack=c.ref==='J6',switcher=c.ref==='J7'
      const tags=jack?['B-','A+','0V']:switcher?[]:adc?[(c.currentMa?'I':'V')+c.ref.at(-1),'0V']:out?['F+','F-']:['5V','0V']
      const x=c.x+(adc?3.33:-2.91)
      if(!switcher){
        for(const [i,p] of c.pads.entries())text(x,p.y,tags[i],.94,.145)
        protect(x,c.y,.93,jack?3.3:2.1)
      }
      const scale=c.rangeV&&(Number.isInteger(c.rangeV)?c.rangeV+'V':String(c.rangeV).replace('.','V'))
      const name=jack?'RS485':switcher?'120R':c.currentMa?c.currentMa[0]+'-20mA':adc?(scale?(scale.length<=3?scale+'MAX':scale):'ADC'+c.ref.at(-1)):out?'FAN':'5V IN'
      const places=(jack?[-6.6,6.6,-8.4,8.4]:[5.8,-5.8,3.87,-3.87]).map(dy=>[0,dy])
      if(switcher)for(const dx of [-4.3,-5,-5.7,4.3,5,5.7,-6.5,-7.2])
        for(const dy of [0,1.3,-1.3,2.6,-2.6,3.9,-3.9])places.push([dx,dy])
      for(const [dx,dy] of places){
        if(!clear(c.x+dx,c.y+dy,name.length*.46,.66))continue
        text(c.x+dx,c.y+dy,name,1.04,.16);protect(c.x+dx,c.y+dy,name.length*.46,.66)
        break
      }
    }
    const has=ref=>board.components.some(c=>c.ref===ref)
    const caption=has('U6')?'RS-485':board.components.some(p=>p.currentMa)?(board.components.some(p=>p.rangeV)?'V + mA':'mA INPUT'):has('U4')?'FAN CTRL':has('J11')?'DC INPUT':has('U3')?'DATA LOG':has('U2')?'SENSOR':'I2C'
    // 按可用空白放置板名和采样折线标志，先给所有端口和极性标识留出空间。
    const candidates=[]
    for(let x=10;x<=w-10;x+=1)for(let y=8;y<=h-7;y+=1)if(clear(x,y,8.5,5.65))
      candidates.push({x,y,rank:Math.hypot(x-w*.57,y-h*.62)})
    candidates.sort((a,b)=>a.rank-b.rank)
    if(candidates.length){
      const {x,y}=candidates[0]
      line([[-7,-2.8],[-3,-2.8],[-1.4,-4.4],[.55,-1.55],[2.25,-3.55],[3.1,-2.8],[7,-2.8]].map(([a,b])=>[x+a,y+b]),.27)
      text(x,y+.65,'WISHPCB',1.92,.24)
      text(x,y+3.38,caption,1.10,.16)
    }else{
      for(const y of [h-3.2,3.2,h/2])if(clear(w/2,y,6,1.4)){text(w/2,y,'WISHPCB',1.52,.2);break}
    }
    return {paths,labels}
  }
  if(board.components[0].feature==='panel'){
    const center=(w+16)/2
    text(center,6.12,'WISHPCB',1.82,.23)
    text(center,9.45,'KEYS   /   5V',1.04,.15)
    for(const c of board.components.filter(c=>c.kind==='led')){
      const keys=board.components.filter(k=>k.kind==='button'&&k.lane===c.lane)
      const mode=!keys.length?'ON':keys.length===1?'KEY':keys.every(k=>k.pads[1].net==='5V')?'ANY':'ALL'
      const y=c.y
      text(3.10,y,String(c.lane).padStart(2,'0'),1.33,.19)
      text(9.75,y+4.83,mode,1.04,.15)
      text(c.x,y+3.72,({RED:'RED',YELLOW:'YEL',GREEN:'GRN'})[c.value],1.11,.16)
      line([[1.7,y-6.55],[w-25.35,y-6.55]],.14)
      line([[w-13.65,y-6.55],[w-2,y-6.55]],.14)
      if(!keys.length)line([[7.6,y],[w-25.65,y]],.16)
    }
    // 空出的位置预留给改版。板底有足够空间时印上本版的按键对应关系。
    const lamps=board.components.filter(c=>c.kind==='led')
    const cols=Math.min(3,lamps.length),rows=Math.ceil(lamps.length/cols),cell=(w-12)/cols
    const start=lamps.at(-1).y+7.15
    if(h-start>=rows*5.1+1.5&&cell>=9.5){
      line([[6.4,start],[w-6.4,start]],.15)
      const mid=(h+start-1)/2
      for(const [i,lamp] of lamps.entries()){
        const row=Math.floor(i/cols),size=Math.min(cols,lamps.length-row*cols)
        const x=w/2+(i%cols-(size-1)/2)*cell,y=mid+(row-(rows-1)/2)*5.35
        const keys=board.components.filter(k=>k.kind==='button'&&k.lane===lamp.lane)
        const op=keys.every(k=>k.pads[1].net==='5V')?' / ':' + '
        const expression=keys.map(k=>k.ref).join(op)||'POWER'
        text(x,y-1.04,lamp.ref+'   '+lamp.value,1.05,.15)
        text(x,y+1.08,expression,1.04,.15)
        if(i%cols)line([[x-cell/2,y-1.5],[x-cell/2,y+1.5]],.14)
      }
    }
    return {paths,labels}
  }
  // 先找未被器件占用的矩形。板子较密时省略标记。
  const ambient=board.components.some(c=>c.kind==='photoresistor')
  const timer=board.components.some(c=>c.kind==='timer')
  const analog=board.components[0].kind==='comparator'
  const goesHigh=analog&&board.components.find(c=>c.ref==='R2')?.pads[1]?.net==='GND'
  const title=analog?(ambient?(goesHigh?'DARK':'LIGHT'):(goesHigh?'COLD':'HEAT')):ambient?'LIGHT':timer?'PULSE':board.components.some(c=>c.kind==='thermometer')?'TEMP':ports.length?'I2C':'CTRL'
  const host=board.components.some(c=>c.kind==='upstream')
  const anchors=[[w-7.1,Math.min(12.6,h/2)],[w-8.8,h-11.92],[w*.60,h-7.9],[w*.44,h-8.52]]
  // 安装孔下方常有一小块空白。按图形外包络搜索，避开器件外框、朝向标记和位号。
  for(let x=w-6.55;x>=6.55;x-=1.27)for(let y=8.1;y<h-6.45;y+=1.27)anchors.push([x,y])
  const anchor=anchors.find(([x,y])=>clear(x,y-.45,5.86,6.75))
  if(anchor){
    const [midX,midY]=anchor
    const x=midX,y=midY-2.92
    if(ambient){
      line(Array.from({length:33},(_,i)=>[x-1.98*Math.cos(i*Math.PI/32),y+.27-1.98*Math.sin(i*Math.PI/32)]),.26)
      for(let i=0;i<7;i++){
        const ang=(i*30)*deg
        line([2.75,i===3?3.96:3.51].map(r=>[x-r*Math.cos(ang),y+.27-r*Math.sin(ang)]),.22)
      }
      line([[x-4,y+.35],[x+4,y+.35]],.23)
      line([[x-2.03,y+1.08],[x+2.03,y+1.08]],.15)
    }else if(analog){
      // 温度计轮廓和刻度。COLD 与 HEAT 的液柱高度不同。
      const tube=Array.from({length:17},(_,i)=>[x+.61*Math.cos(Math.PI*i/16),y-3.19-.61*Math.sin(Math.PI*i/16)])
      line([[x+.61,y-.42],...tube,[x-.61,y-.42]],.18)
      line(Array.from({length:29},(_,i)=>{
        const a=(-49+278*i/28)*deg
        return [x+.92*Math.cos(a),y+.29+.92*Math.sin(a)]
      }),.18)
      line([[x,y+.52],[x,y-(goesHigh?.88:2.76)]],.36)
      for(let i=0;i<3;i++)line([[x+1.14,y-1.18-i*.95],[x+(i===1?2.03:2.48),y-1.18-i*.95]],.19)
      for(const s of [-1,1])line([[x-2.84,y-1.8],[x-2.84+s*.78,y-(goesHigh?2.64:.96)]],.23)
      line([[x-2.84,y-.7],[x-2.84,y-3]],.22)
    }else if(timer)line([[x-4,y],[x-2.4,y],[x-2.4,y-2.6],[x,y-2.6],[x,y],[x+2.4,y],[x+2.4,y-2.6],[x+4,y-2.6]],.26)
    else if(ports.length){
      for(const s of [1,-1]){
        line([[x-3.96,y-1+s*.85],[x+3.96,y-1+s*.85]],.18)
        for(const i of [-1,0,1])paths.push({circle:[x+i*2.8,y-1+s*.85,.53],width:.19})
      }
    }else{
      for(const i of [-1,0,1]){
        const q=x+i*2.75,r=y-(i===0?1.88:.5)
        line([[q,y-3],[q,y+.42]],.22)
        line([[q-.71,r],[q+.71,r]],.45)
      }
    }
    text(x,midY+.55,'WISHPCB',1.92,.25)
    text(x,midY+2.85,title,1.01,.16)
    line([[x-4.9,midY+2.85],[x-2.55,midY+2.85]])
    line([[x+2.55,midY+2.85],[x+4.9,midY+2.85]])
    text(x,midY+4.8,(timer||analog)?'DC 5V':host?'3V3 ONLY':'3V3 LOGIC',1.06,.15)
  }else{
    for(const y of [3.55,h-3.55,2.04,h-2.04,h/2]){
      const note='WISHPCB  /  '+(analog?title+'  5V':timer?'PULSE  5V':host?'I2C  3V3 ONLY':title+'  3V3')
      if(!clear(w/2,y,note.length*.54,1.1))continue
      text(w/2,y,note,1.26,.18)
      break
    }
  }
  return {paths,labels}
}

// 纸质孔位核对页与 EDA 共用同一套封装图形及位号。
export function assemblyGraphics(board){
  if(board.stm32||board.core)return makeSilk(board)
  const legend=topLegend(board)
  if(board.artwork&&legend){
    for(const c of board.components)if(c.feature==='panel'){
      const dy=c.kind==='button'?-4.67:c.kind==='led'?-3.72:c.kind==='capacitor'?-3.06:
        c.kind==='resistor'?(Number(c.ref.slice(1))>10?2.52:-2.52):0
      legend.get(c.ref).label={x:c.x,y:round(c.y+dy)}
    }
    for(const c of board.components)if(c.kind==='power')legend.get(c.ref).label={x:c.x,y:c.y-6.22}
    for(const c of board.components)legend.set(c.ref,partGraphics(c,legend.get(c.ref),board,legend))
  }
  return legend
}

export function addGround(doc,board){
  const {widthMm:w,heightMm:h,ground}=board
  const y=n=>mil(h-n)
  const outline=['R',mil(.62),y(.62),mil(w-1.24),mil(h-1.24),0,mil(Math.max(.65,(board.cornerRadiusMm??0)-.62))]
  for(const {layer:layerId,pid,net,name} of planeSources(board)){
    doc.add('POUR',pid,{...base,layerId,netName:net,width:mil(.25),name,order:1,
      path:[outline],pourType:{pourType:'SOLID',fineness:mil(.25)},keepIsland:false})
    for(const [i,region] of ground.keepouts.entries()){
      const path=region.circle?['CIRCLE',mil(region.x),y(region.y),mil(region.circle)]:
        ['R',mil(region.x),y(region.y),mil(region.width),mil(region.height),0,mil(.48)]
      doc.add('REGION',board.stackup?id('avoid',pid,i):id('ground','avoid',i),{...base,layerId,regionType:'PROHIBIT',
        width:mil(.1),prohibitType:['COPPER'],path:[path],name:region.name})
    }
    const fill=board.stackup?ground.fills?.[layerId]:ground.fill
    if(fill)doc.add('POURED',[pid],{pourFill:fill})
  }
}
