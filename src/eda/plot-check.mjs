import {hubMark} from '../hub/silk.mjs'
import {meterMark} from '../rail/silk.mjs'
import {receiverMark} from '../capture/silk.mjs'
import {marks as surfaceMarks} from '../console/silk.mjs'
import {land,segment,gap as copperGap} from '../stm32/geometry.mjs'
import {edgeDistance} from '../outline.mjs'

// 只解释专业版当前使用的公制绝对坐标、圆形光圈、直线、圆弧和实心区。
// 遇到负片、未识别指令或不同坐标制式直接失败，不能当作空白忽略。
const assert=(value,msg)=>{if(!value)throw new Error(msg)}
const fmt='嘉立创覆铜或丝印的 Gerber 指令无效'
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const close=(a,b)=>distance(a,b)<.0001
const radius=(x,y,a,b)=>{
  const dx=b[0]-a[0],dy=b[1]-a[1]
  const k=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1)))
  return (x-a[0]-k*dx)**2+(y-a[1]-k*dy)**2
}
function arc(a,b,i,j,ccw){
  const x=a[0]+i,y=a[1]+j,r=Math.hypot(i,j),start=Math.atan2(-j,-i)
  let span=Math.atan2(b[1]-y,b[0]-x)-start
  if(ccw&&span<=0)span+=2*Math.PI
  if(!ccw&&span>=0)span-=2*Math.PI
  assert(r>0&&Math.abs(distance([x,y],b)-r)<.002,fmt)
  // 弧弦误差小于 0.002 mm。
  const n=Math.max(2,Math.ceil(Math.abs(span)/Math.min(.24,Math.sqrt(.015/r))))
  assert(n<=8192,fmt)
  return Array.from({length:n},(_,k)=>k===n-1?b:
    [x+r*Math.cos(start+span*(k+1)/n),y+r*Math.sin(start+span*(k+1)/n)])
}

function decode(text,body){
  const tools=new Map(),lines=[],regions=[]
  assert(text.includes('%FSLAX45Y45*%')&&text.includes('%MOMM*%')&&!/%(?:LPC|IPNEG|MOIN)\*/.test(text)&&/M02\*\s*$/.test(text),fmt)
  for(const [,tool,width] of text.matchAll(/^%ADD(\d+)C,([\d.]+)\*%\s*$/gm)){
    assert(!tools.has(tool),fmt)
    tools.set(tool,Number(width))
  }
  let last,width,poly,contour,category=''
  for(const s of body.split(/\r?\n/)){
    if(!s.trim()||/^G04 /.test(s)&&!s.includes(' Start*'))continue
    let m
    if((m=s.match(/^G04 (\w+) Start\*$/))){ category=m[1];continue }
    if((m=s.match(/^G54D(\d+)\*$/))){width=tools.get(m[1]);assert(width>0,fmt);continue}
    if(s==='G36*'){
      assert(!poly,fmt)
      poly=[]
      last=undefined
      continue
    }
    if(s==='G37*'){
      assert(poly?.length&&poly.every(p=>p.length>=4&&close(p[0],p.at(-1))),fmt)
      regions.push(poly)
      last=poly=contour=undefined
      continue
    }
    m=s.match(/^G0([123])X(-?\d+)Y(-?\d+)(?:I(-?\d+)J(-?\d+))?D0([12])\*$/)
    assert(m,fmt)
    const p=[Number(m[2])/1e5,Number(m[3])/1e5]
    assert(p.every(n=>Number.isFinite(n)&&Math.abs(n)<=250),fmt)
    if(m[6]==='2'){
      if(poly){contour=[p];poly.push(contour)}
    }else{
      assert(last&&(poly||width),fmt)
      const path=m[1]==='1'?[p]:arc(last,p,+m[4]/1e5,+m[5]/1e5,m[1]==='3')
      for(const next of path){
        if(poly)contour.push(next)
        else lines.push({a:last,b:next,width,category})
        last=next
      }
    }
    last=p
  }
  assert(!poly,fmt)
  return {lines,regions}
}

function grid(board,net,zone){
  // 正片区域按奇偶扫描线填充。独立地以 25 μm 网格复核铜皮，显式导线仍逐段精确核对。
  const pitch=.025,w=Math.ceil(board.widthMm/pitch),h=Math.ceil(board.heightMm/pitch)
  const occupied=new Uint8Array(w*h)
  const unit=n=>(n+.5)*pitch
  const idx=n=>Math.ceil(n/pitch-.5)
  function region(paths){
    const rows=Array.from({length:h},()=>[])
    for(const path of paths)for(let i=1;i<path.length;i++){
      const [a,b]=path[i-1],[c,d]=path[i]
      assert(edgeDistance(board,a,b)>=.3-1e-8,zone+'超出板边安全距离')
      if(b===d)continue
      for(let y=idx(Math.min(b,d));y<idx(Math.max(b,d));y++)
        rows[y].push(a+(unit(y)-b)*(c-a)/(d-b))
    }
    for(const [y,list] of rows.entries()){
      list.sort((a,b)=>a-b)
      assert(list.length%2===0,zone+'轮廓不闭合')
      for(let i=0;i<list.length;i+=2)occupied.fill(1,y*w+idx(list[i]),y*w+idx(list[i+1]))
    }
  }
  function stroke(a,b,r,message){
    // 缩小每一行的搜索范围，长斜线不逐点扫描整个外接矩形。
    const [p,q]=a[1]<b[1]?[a,b]:[b,a]
    const slope=(q[0]-p[0])/(q[1]-p[1]||1)
    for(let j=Math.max(0,idx(p[1]-r));j<Math.min(h,idx(q[1]+r));j++){
      const y=unit(j)
      const l=p[1]===q[1]?p[0]:p[0]+Math.max(0,y-r-p[1])*slope
      const u=p[1]===q[1]?q[0]:p[0]+Math.min(q[1]-p[1],y+r-p[1])*slope
      const first=Math.max(0,idx(Math.min(l,u)-r)),last=Math.min(w,idx(Math.max(l,u)+r))
      for(let i=first;i<last;i++)if(radius(unit(i),y,a,b)<r*r){
        const k=j*w+i
        if(message)assert(!occupied[k],message)
        else occupied[k]=1
      }
    }
  }
  function touches([x,y],radius){
    for(let j=Math.max(0,idx(y-radius));j<Math.min(h,idx(y+radius));j++)
      for(let i=Math.max(0,idx(x-radius));i<Math.min(w,idx(x+radius));i++)
        if(occupied[j*w+i]&&(unit(i)-x)**2+(unit(j)-y)**2<radius**2)return true
    return false
  }
  function clearRect({name,x,y,width,height}){
    const x1=idx(x),x2=idx(x+width),y1=idx(board.heightMm-y-height),y2=idx(board.heightMm-y)
    // 角部为 R0.48 圆角。
    for(let j=y1;j<y2;j++)for(let i=x1;i<x2;i++){
      const dx=Math.max(0,x+.48-unit(i),unit(i)-x-width+.48)
      const dy=Math.max(0,board.heightMm-y-height+.48-unit(j),unit(j)-board.heightMm+y+.48)
      if(dx*dx+dy*dy<.45**2)assert(!occupied[j*w+i],zone+(name==='U6'?'侵入温湿度传感器禁铜区':'侵入天线净空区'))
    }
  }
  function verifyConnected(pads){
    // 以每个 GND 孔环作为种子，允许铜区经过顶层地线及通孔互连。
    const queue=new Int32Array(w*h)
    let len=0
    function add(n){if(occupied[n]===1){occupied[n]=2;queue[len++]=n}}
    for(const [x,y] of pads)add(idx(y)*w+idx(x))
    for(let i=0;i<len;i++){
      const k=queue[i]
      add(k-1);add(k+1);add(k-w);add(k+w)
    }
    assert(!occupied.includes(1),'发现不与 '+net+' 焊盘连通的孤立覆铜')
  }
  // Evaluate the shadow of the actual L1 conductors against the real L2
  // positive image, before adding drilled annuli. A connected ground plane
  // can still contain a split directly beneath the USB pair.
  function usbReturn(){
    const traces=board.traces.filter(t=>['USB_N','USB_P'].includes(t.net))
    assert(traces.length===2&&traces.every(t=>t.layer==='top')&&traces[0].net!==traces[1].net,'USB 走线不是一对顶层连续铜线')
    const launchMm=1.35
    const checks=[]
    for(const t of traces){
      let length=0,stations=0,missing=0,first
      const side=Math.ceil(t.width/(2*pitch))
      for(let i=1;i<t.points.length;i++){
        const [x,y]=t.points[i-1],dx=t.points[i][0]-x,dy=t.points[i][1]-y
        const len=Math.hypot(dx,dy),steps=Math.ceil(len/pitch)
        for(let j=1;j<=steps;j++){
          if(length+j*len/steps<launchMm)continue // PTH clearance at J1
          const a=x+dx*j/steps,b=y+dy*j/steps
          stations++
          for(let k=-side;k<=side;k++){
            const q=t.width*.5*k/(side*len)
            const u=Math.floor((a-dy*q)/pitch),v=Math.floor((board.heightMm-b-dx*q)/pitch)
            if(!occupied[v*w+u]){first??=[a.toFixed(3),b.toFixed(3)];missing++;break}
          }
        }
        length+=len
      }
      assert(stations>0&&missing===0,t.net+' 下方 L2 缺少参考铜，位置 '+first+'，共 '+missing+' 处采样点')
      checks.push({net:t.net,stations,coveredMm:+(length-launchMm).toFixed(3),widthMm:t.width})
    }
    return {launchMm,checks}
  }
  const area=()=>occupied.reduce((n,p)=>n+(p>0),0)*pitch*pitch
  function observe(callback){
    callback((x,y)=>!!occupied[Math.floor((board.heightMm-y)/pitch)*w+Math.floor(x/pitch)],pitch)
  }
  return {stroke,region,area,clearRect,verifyConnected,touches,usbReturn,observe}
}

const xy=(board,p)=>[p.x,board.heightMm-p.y]

export function pourGeometry(text){
  const sections=[...text.matchAll(/G04 Copper Start\*\r?\n([\s\S]*?)G04 Copper End\*/g)]
  const count=Number(text.match(/G04 Copper Areas: (\d+)\*/)?.[1])
  assert(count>0&&sections.length===1,'缺少原生实铺铜区')
  return {...decode(text,sections[0][1]),count,section:sections[0][0]}
}

export function checkPlane(board,text,layer=2,net='GND',observe){
  const zone=net==='GND'?'地铜':'电源铜'
  const {regions,lines,count,section}=pourGeometry(text),g=grid(board,net,zone)
  const pads=board.components.flatMap(c=>c.pads.map(p=>({...p,key:c.ref+'.'+p.number})))
  const grounded=pads.filter(p=>!p.smd&&p.net===net)
  const vias=board.vias??[]
  const taps=vias.filter(p=>p.net===net)
  assert(regions.length&&grounded.length+taps.length>1,'缺少连接至 '+net+' 的实心区域')
  for(const paths of regions)g.region(paths)
  const bridges=[]
  for(const {a,b,width} of lines){
    assert(width>=.15&&width<=.5&&[a,b].every(([x,y])=>edgeDistance(board,x,y)>=.28+width/2-1e-8),
      '覆铜描边宽度或板边距离异常')
    const pad=grounded.find(p=>close(a,xy(board,p))||close(b,xy(board,p)))
    if(pad)bridges.push({a,b,width,pad,end:close(a,xy(board,pad))?b:a})
    else g.stroke(a,b,width/2)
  }
  // 先验证每根热焊线的外端确实搭在铜区上，再加入焊盘、地线和热焊线。
  // 否则从全部地孔做连通性搜索时，悬在避空区里的短线也可能被算作有效的热焊。
  for(const {a,b,width,pad,end} of bridges)
    assert(width>=.2&&distance(a,b)>pad.diameter/2+.05&&g.touches(end,width/2),pad.key+' 热焊线没有接入'+zone)
  for(const {a,b,width} of bridges)g.stroke(a,b,width/2)
  const dual=layer===2&&board.stm32?.hub
  const usb=(layer===15||dual)&&board.stm32?.usbLink?{usbReturn:g.usbReturn()}:{}
  if(observe)g.observe(observe)
  const area=g.area()
  assert(area>board.widthMm*board.heightMm*.08,'覆铜面积异常，未形成可用的 '+net+' 平面')
  for(const p of [...pads.filter(p=>!p.smd),...vias.map(v=>({...v,key:v.id}))]){
    const at=xy(board,p)
    if(p.net!==net)g.stroke(at,at,p.diameter/2+.12,zone+'过于接近'+(net==='GND'?'非地':'异网')+'焊盘 '+p.key)
  }
  for(const z of board.ground.keepouts){
    const at=xy(board,z)
    if(z.circle)g.stroke(at,at,z.circle-.025,zone+'侵入安装孔 '+z.name)
    else g.clearRect(z)
  }
  const bottom=layer===2?board.traces.filter(t=>t.layer==='bottom'):[]
  for(const t of bottom)for(let i=1;i<t.points.length;i++){
    const [a,b]=t.points.slice(i-1,i+1).map(([x,y])=>[x,board.heightMm-y])
    const ground=t.net==='GND'
    g.stroke(a,b,t.width/2+(ground?0:.12),ground?null:'地铜过于接近底层 '+t.net+' 走线')
  }
  let spokes=0
  const seeds=[]
  for(const p of grounded){
    const at=xy(board,p)
    const count=bridges.filter(l=>l.pad===p).length
    assert(count>=1,p.key+' 缺少连接至 '+net+' 的热焊线')
    spokes+=count
    g.stroke(at,at,p.diameter/2)
    seeds.push(at)
  }
  for(const v of taps){
    const at=xy(board,v)
    assert(g.touches(at,v.diameter/2-.04),v.id+' 没有接入 '+net+' 平面')
    g.stroke(at,at,v.diameter/2)
    seeds.push(at)
  }
  assert(count===regions.length+spokes,zone+'图元数与实际区域及热焊线不符')
  // 混装板的贴片焊端以过孔接入平面，必须从同一个种子抵达全部孔环。
  g.verifyConnected(board.stm32||board.core?seeds.slice(0,1):seeds)
  const anchors=net==='GND'?{groundPads:grounded.length,...(board.stm32||board.core?{groundVias:taps.length}:{})}:
    {powerPads:grounded.length,powerVias:taps.length}
  return {plain:text.replace(section,''),plane:{net,layer,areaMm2:+area.toFixed(2),
    regions:regions.length,thermalSpokes:spokes,...anchors,...usb,gridMm:.025}}
}

// 丝印线与开窗互不重叠仍可能把 LED 装反，直接按光绘中的平边和十字方向核对实物焊盘。
export function checkLedMark(board,c,polygon,letters){
  const k=c.pads.find(p=>p.number==='1'),a=c.pads.find(p=>p.number==='2')
  assert(k?.name==='K'&&a?.name==='A'&&k.y===a.y&&k.x!==a.x,c.ref+' 极性焊盘命名或排列不符')
  const [x,y]=xy(board,c),sign=Math.sign(k.x-a.x),flat=x+sign*2.6
  const stroke=(p,q)=>polygon.some(l=>close(l.a,p)&&close(l.b,q)||close(l.a,q)&&close(l.b,p))
  assert(stroke([flat,y-.77],[flat,y+.77]),c.ref+' 丝印平边未朝向阴极 K')
  if(c.feature==='panel'){
    const px=x-sign*3.84
    assert(stroke([px-.58,y],[px+.58,y])&&stroke([px,y-.58],[px,y+.58]),c.ref+' 丝印正号未朝向阳极 A')
    assert(letters.some(l=>Math.abs(l.a[0]-(x+sign*3.58))<.64&&Math.abs(l.a[1]-y)<.8),c.ref+' 阴极旁缺少文字')
  }
}

export function checkInk(board,text){
  const head=text.indexOf('G04 Text Start*'),tail=text.lastIndexOf('M02*')
  assert(head>0&&tail>head&&text.includes('G04 PolygonModel Start*'),'顶层丝印缺少文字或封装图形')
  const {lines,regions}=decode(text,text.slice(head,tail))
  const polygon=lines.filter(l=>['PolygonModel','Circle'].includes(l.category))
  const letters=lines.filter(l=>l.category==='Text')
  const pads=[...board.holes,...board.components.flatMap(c=>c.pads.map(p=>({...p,key:c.ref+'.'+p.number})))]
  assert(!regions.length&&polygon.length>=board.components.length*3&&letters.length>=board.components.length*3,'顶层轮廓或文字缺失')
  let gap=Infinity
  for(const {a,b,width} of lines){
    assert(width>=.12&&[a,b].every(([x,y])=>edgeDistance(board,x,y)>=width/2+.14-1e-8),
      '丝印线宽或边距不足 '+a.map(n=>n.toFixed(2)).join(','))
    for(const p of pads){
      const [x,y]=xy(board,p)
      const free=p.smd?copperGap(land({...p,x,y}),segment(...a,...b,width/2))-.04:
        Math.sqrt(radius(x,y,a,b))-width/2-(p.diameter??p.drill)/2-.05
      assert(free>=.07,'丝印靠近阻焊开窗 '+(p.key??p.id)+'，实测 '+free.toFixed(3)+' mm')
      gap=Math.min(gap,free)
    }
  }
  for(const c of board.components){
    const {body:b}=c
    // Inspect plotted strokes, not just the in-memory silk recipe. Missing
    // polarity or pin-one markers must stop release of an otherwise routable PCB.
    if(c.polarized||c.kind==='accelerometer'){
      const xy=([dx,dy])=>[c.x+dx,board.heightMm-c.y-dy]
      const stroke=(u,v)=>polygon.some(({a,b})=>distance(xy(u),a)<.002&&distance(xy(v),b)<.002||
        distance(xy(u),b)<.002&&distance(xy(v),a)<.002)
      if(c.polarized)assert(c.pads[0].name==='+'&&c.pads[0].y>c.y&&
        (board.stm32?.drive?stroke([-2.31,2.55],[-1.29,2.55])&&stroke([-1.8,2.04],[-1.8,3.06]):
        stroke([-.51,3.23],[.51,3.23])&&stroke([0,2.72],[0,3.74])),c.ref+' 正极丝印标记缺失')
      else assert(c.pads[0].x<c.x&&c.pads[0].y<c.y&&stroke([-1.65,-3.95],[-.85,-3.95])&&
        stroke([-.85,-3.95],[-1.25,-3.35])&&stroke([-1.25,-3.35],[-1.65,-3.95]),c.ref+' 1 脚三角标记缺失')
    }
    if(board.stm32?.hub?.external5V&&(c.ref==='D5'||c.ref==='J4')){
      // SMA outline endpoints lie outside the plastic body because the
      // copper lands extend past both ends. Verify full Gerber strokes,
      // including both cathode bars, in place of the loose endpoint test.
      const mark=([x,y])=>[c.x+x,board.heightMm-c.y-y]
      const stroke=(u,v)=>polygon.some(({a,b})=>distance(mark(u),a)<.002&&distance(mark(v),b)<.002||
        distance(mark(u),b)<.002&&distance(mark(v),a)<.002)
      const [p,q]=c.pads
      if(c.ref==='D5'){
        assert(p.name==='K'&&p.net==='VIN_SAFE'&&q.name==='A'&&q.net==='EXT5V'&&p.x>q.x&&
          [3.6,3.99].every(x=>stroke([x,-1.6],[x,1.6])),'D5 阴极条纹缺失或接反')
        for(const s of [-1,1])assert(stroke([-3.55,s*1.62],[3.55,s*1.62])&&
          [-3.55,3.55].every(x=>stroke([x,s*1.06],[x,s*1.62])),'D5 的 SMA 丝印轮廓不完整')
        continue
      }
      assert(p.net==='EXT5V'&&q.net==='GND'&&p.x>q.x&&stroke([3.14,-3.44],[3.8,-2.78])&&
        stroke([-.49,-2.82],[.49,-2.82]),'J4 的 1 脚倒角或插座方向标记缺失')
      for(const x of [-2,1.65])assert(letters.some(l=>Math.abs(l.a[0]-c.x-x)<.7&&
        Math.abs(l.a[1]-board.heightMm+.76)<.46),'J4 极性文字缺失')
    }
    if(board.stm32?.hub&&c.footprint?.startsWith('JL102_')){
      // Read the three strokes of every wire entry from the plotted GTO.
      // A translated footprint may still pass mask clearance and DRC.
      const verify=(pad,points,why)=>{
        const marks=points.map(([dx,dy])=>[pad.x+dx,board.heightMm-pad.y-dy])
        for(const [i,u] of marks.slice(0,-1).entries()){
          const v=marks[i+1]
          assert(polygon.some(({a,b})=>distance(u,a)<.002&&distance(v,b)<.002||
            distance(u,b)<.002&&distance(v,a)<.002),c.ref+'.'+pad.number+' '+why+'丝印与焊盘不对齐')
        }
      }
      verify(c.pads[0],[[-.85,-4.5],[.85,-4.5],[0,-3.65],[-.85,-4.5]],'脚位')
      for(const p of c.pads)verify(p,[[-1,4.8],[-1,4.1],[1,4.1],[1,4.8]],'进线')
    }
    const panel=board.stm32?.hub?hubMark(c):board.stm32?.meter?meterMark(c):board.stm32?.capture&&c.kind==='receiver'?receiverMark(c):board.stm32?.surface&&surfaceMarks[c.kind]
    if(panel||['usb-b','usb-uart','usb-esd','load-switch'].includes(c.kind)||
      board.stm32?.drive&&['bridge','latch','opto','schmitt','pmos','tvs','screw'].includes(c.kind)){
      const left=c.pads.length===24?-4.15:-2.85
      const [sx,sy,from,to]=panel||{
        bridge:[-1,1,[left,3.1],[left,3.75]],latch:[-1,-1,[-2.49,-1.94],[-1.91,-1.94]],
        opto:[-1,-1,[-2.18,-1.68],[-2.18,-1.04]],schmitt:[-1,1,[-1.72,1.05],[-1.72,1.65]],
        pmos:[1,-1,[1.72,-1.05],[1.72,-1.65]],tvs:[-1,0,[-3.64,-1.32],[-3.64,1.32]],
        screw:[-1,0,[-5.3,-3.4],[-4.6,-4.1]],
        'usb-b':[-1,-1,[-7.55,-2.6],[-7.15,-2.2]],'usb-uart':[1,-1,[2.64,-3.17],[3.18,-2.82]],
        'usb-esd':[-1,1,[-1.68,1.75],[-1.68,2.1]],'load-switch':[1,1,[1.94,1.57],[1.94,1.96]]
      }[c.kind]
      const [one]=c.pads
      const pos=([x,y])=>[c.x+x,board.heightMm-c.y-y]
      assert(one.number==='1'&&(one.x-c.x)*sx>0&&(sy?(one.y-c.y)*sy>0:one.y===c.y)&&polygon.some(({a,b})=>
        distance(pos(from),a)<.002&&distance(pos(to),b)<.002||distance(pos(from),b)<.002&&distance(pos(to),a)<.002),
        c.ref+' 的 1 脚丝印方向有误')
    }
    if(c.kind==='led'&&c.mount==='SMD'){
      const [k,anode]=c.pads
      const vertical=k.x===anode.x
      const v=vertical?board.heightMm-k.y+Math.sign(anode.y-k.y)*(k.height/2+.30):k.x+Math.sign(k.x-anode.x)*(k.width/2+.30)
      assert(k.name==='K'&&anode.name==='A'&&polygon.some(({a,b})=>[a,b].every(p=>Math.abs(p[vertical?1:0]-v)<.001)
        &&Math.abs((a[vertical?0:1]+b[vertical?0:1])/2-(vertical?k.x:board.heightMm-k.y))<.001
        &&distance(a,b)>1.3),c.ref+' 阴极丝印标记缺失')
    }else if(c.kind==='led'&&board.artwork)checkLedMark(board,c,polygon,letters)
    assert(polygon.some(l=>l.a[0]>=b.x-.7&&l.a[0]<=b.x+b.width+.7&&
      board.heightMm-l.a[1]>=b.y-.7&&board.heightMm-l.a[1]<=b.y+b.height+.7),c.ref+' 丝印缺少轮廓')
  }
  return {shapes:polygon.length,textSegments:letters.length,minMaskGapMm:+gap.toFixed(3)}
}
