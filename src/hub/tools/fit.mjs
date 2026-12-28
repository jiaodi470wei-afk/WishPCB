const $=s=>document.getElementById(s)
const all=s=>document.querySelectorAll(s)
const draw=$('cad'),caption=$('labels'),wrap=$('window')
const labels=caption.getContext('2d')
let renderer
try{renderer=fitRenderer(draw,model)}catch(e){console.warn('3D',e.message)}
const flat=renderer?null:fitTextures(model)
let mode='assembly',choice='',hole='H2',currentView='iso'
const m=model
const zoom={$:1,x:0,y:0}
const views={tool:[-2.05,.59],iso:[.32,.932],top:[0,Math.PI/2],bottom:[0,-Math.PI/2],side:[0,.025]}
let [yaw,pitch]=renderer?views.iso:views.top
let cam,hit,queued=0,inspectHoles=false,tool=-1
const size=num=>Number(num.toFixed(3)).toString()
const fmt=t=>Number(t).toFixed(2)
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const sub=(a,b)=>a.map((n,i)=>n-b[i])
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v))
const el=(name,text,cls)=>{
  const a=document.createElement(name)
  if(text!=null)a.textContent=text
  if(cls)a.className=cls
  return a
}
function row(a,b){
  const r=el('div',null,'line')
  r.append(el('span',a),el('b',b))
  return r
}
function save(name,content,type){
  const url=URL.createObjectURL(new Blob([content],{type}))
  const a=el('a')
  a.href=url;a.download=name;a.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}
function camera(){
  const {clientWidth:w,clientHeight:h}=wrap
  const a=Math.sin(yaw),b=Math.cos(yaw),c=Math.sin(pitch),d=Math.cos(pitch)
  const right=[b,a,0],up=[-a*c,b*c,d],eye=[a*d,-b*d,c]
  /* XH */
  if(tool===-2&&mode==='assembly'){
    const center=[m.xh.center[0],m.xh.center[1],8]
    const scale=Math.max(.001,Math.min((w-24)/40,(h-80)/31))*zoom.$
    return {right,up,eye,center,w,h,scale,x:zoom.x,y:zoom.y}
  }
  /* END XH */
  const center=[m.w/2+.8,m.h/2,1.98]
  const baseWidth=(m.w+4)*Math.abs(b)+m.h*Math.abs(a)
  const baseHeight=(m.w+3)*Math.abs(c*a)+m.h*Math.abs(c*b)+14*Math.abs(d)
  const scale=Math.max(.001,Math.min((w-32)/baseWidth,(h-(Math.abs(c)>.96?108:70))/baseHeight))*zoom.$
  return {right,up,eye,center,w,h,scale,x:zoom.x,y:zoom.y}
}
function xy(pos){
  const v=sub(pos,cam.center)
  return [cam.w/2+cam.x+dot(cam.right,v)*cam.scale,cam.h/2+cam.y-dot(cam.up,v)*cam.scale]
}
function under(px,py){
  if(mode==='bare')return
  const {w,h,right,up,eye,center,x,y,scale}=cam
  const u=(px-w/2-x)/scale,v=(h/2+y-py)/scale
  const o=center.map((a,i)=>a+right[i]*u+up[i]*v)
  let depth=-Infinity,target
  for(const p of m.parts){
    const [a,b,c,d]=p.box,lo=[a,b,0],hi=[c,d,p.top]
    let near=-Infinity,far=Infinity
    for(let i=0;i<3;i++){
      if(Math.abs(eye[i])<1e-7){
        if(o[i]<lo[i]||o[i]>hi[i]){far=-Infinity;break}
        continue
      }
      const r=(lo[i]-o[i])/eye[i],s=(hi[i]-o[i])/eye[i]
      near=Math.max(near,Math.min(r,s))
      far=Math.min(far,Math.max(r,s))
    }
    if(far>=near&&far>depth&&eye[2]>=0){depth=far;target=p}
  }
  return target
}
function ringMark(h,r,color){
  labels.beginPath()
  for(let i=0;i<=48;i++){
    const q=i*Math.PI/24
    labels.lineTo(...xy([h.x+r*Math.cos(q),h.y+r*Math.sin(q),.04]))
  }
  labels.closePath()
  labels.strokeStyle=color;labels.lineWidth=h.ref===hole?2.3:1.4;labels.stroke()
  labels.fillStyle=color+'2c';labels.fill()
}
function tag(text,x,y,accent){
  labels.font='600 12px Segoe UI, Microsoft YaHei, sans-serif'
  labels.textAlign='center';labels.textBaseline='middle'
  const width=labels.measureText(text).width+18
  const tx=clamp(x+23,width/2+6,cam.w-width/2-6)
  const ty=clamp(y-31,17,cam.h-17)
  labels.beginPath();labels.moveTo(x,y);labels.lineTo(tx,ty);labels.lineWidth=1.4;labels.strokeStyle=accent;labels.stroke()
  labels.fillStyle=accent
  labels.beginPath();labels.roundRect(tx-width/2,ty-12,width,24,6);labels.fill()
  labels.fillStyle='white';labels.fillText(text,tx,ty)
}
function paint(){
  queued=0
  cam=camera()
  if(cam.w<=0||cam.h<=0)return
  const dpr=Math.min(Math.max(devicePixelRatio||1,1.75),2,3400/cam.w,3000/cam.h)
  const w=Math.round(cam.w*dpr),h=Math.round(cam.h*dpr)
  for(const node of [caption,draw]){
    if(node.width!==w)node.width=w
    if(node.height!==h)node.height=h
  }
  const selected=m.parts.find(p=>p.ref===choice)
  if(renderer)renderer(cam,mode,m.parts.indexOf(selected)+1,tool)
  labels.setTransform(dpr,0,0,dpr,0,0)
  labels.clearRect(0,0,cam.w,cam.h)
  if(!renderer){
    const side=pitch<0?1:0,k=cam.scale
    const [ox,oy]=xy([0,m.h,0])
    labels.save();labels.translate(ox,oy);labels.scale(k,side?-k:k)
    labels.drawImage(flat[2+side],0,0,m.w,m.h)
    if(!side&&mode!=='bare')for(const p of m.parts){
      const [a,b,c,d]=p.box
      labels.fillStyle=p===selected?'#efab32':p.kind==='usb'?'#c9d2ce':'#273039'
      labels.fillRect(a,m.h-d,c-a,d-b)
      /* XH */
      if(mode==='assembly'){
        labels.fillStyle='#e8e4d9'
        if(p.kind==='xh'){
          labels.fillRect(a+.2,m.h-d+.2,c-a-.4,d-b-.4)
          labels.fillStyle='#575d60'
          labels.fillRect(a+.72,m.h-d+.74,c-a-1.44,d-b-1.48)
          for(const pin of p.pins){
            labels.fillStyle=pin.n==='1'?'#ff9782':'#e8e4d9'
            labels.fillRect(pin.x-.32,m.h-pin.y-.32,.64,.64)
          }
        }
        if(p.kind==='sma')labels.fillRect(p.bodyBox[2]-.98,m.h-d+.19,.55,d-b-.38)
        if(p.kind==='dcu')labels.fillRect(p.bodyBox[2]-.45,m.h-p.bodyBox[3]+.18,.28,.28)
      }
      /* END XH */
    }
    labels.restore()
  }
  if(inspectHoles&&currentView==='top'){
    const r=+$('diameter').value/2+ +$('margin').value
    for(const p of m.holes)ringMark(p,r,r>p.radius?'#c33719':'#fab94e')
  }
  if(selected&&cam.eye[2]>=0){
    const [x,y]=xy([selected.x,selected.y,mode==='bare'?0:mode==='space'?selected.top:Math.min(selected.top,selected.allocated?1.2:20)])
    if(x>0&&x<cam.w&&y>0&&y<cam.h)tag(selected.ref+' · '+selected.part,x,y,'#135b50')
  }
  const unit=[50,20,10,5,2,1,.5].find(v=>v*cam.scale<=96)??.5
  $('scale').querySelector('i').style.width=(unit*cam.scale)+'px'
  $('scale').querySelector('span').textContent=unit+' mm'
  $('scaleText').value=Math.round(zoom.$*100)+'%'
  $('state').textContent=(!renderer?'二维兼容视图 · ':'')+
    ({assembly:'装配示意',space:'尺寸包络 · 蓝灰色为预留高度',bare:'焊盘与走线 · 无铺铜'})[mode]+
    (pitch<0?' · 底面':pitch>.1?' · 元件面':' · 板侧')
  for(const b of all('[data-view]'))b.setAttribute('aria-pressed',b.dataset.view===currentView)
  for(const b of all('[data-mode]'))b.setAttribute('aria-pressed',b.dataset.mode===mode)
}
function refresh(){if(!queued)queued=requestAnimationFrame(paint)}
function view(name){
  currentView=renderer?name:name==='bottom'?'bottom':'top'
  yaw=views[currentView][0];pitch=views[currentView][1]
  Object.assign(zoom,{$:1,x:0,y:0})
  refresh()
}
function magnify(value,x=cam.w/2,y=cam.h/2){
  const before=zoom.$
  zoom.$=clamp(value,.55,7)
  const ratio=zoom.$/before
  zoom.x=clamp((zoom.x+cam.w/2-x)*ratio+x-cam.w/2,-cam.w*zoom.$*.6,cam.w*zoom.$*.6)
  zoom.y=clamp((zoom.y+cam.h/2-y)*ratio+y-cam.h/2,-cam.h*zoom.$*.6,cam.h*zoom.$*.6)
  refresh()
}
function rotate(a,b){
  if(!renderer)return
  yaw+=a;pitch=clamp(pitch+b,-Math.PI/2,Math.PI/2)
  currentView='';refresh()
}
function choose(ref){
  choice=ref||''
  tool=-1
  $('pick').value=choice
  const part=m.parts.find(p=>p.ref===ref)
  const show=$('part')
  show.replaceChildren()
  $('pinList').hidden=!part
  for(const button of all('[data-ref]'))button.setAttribute('aria-pressed',ref===button.dataset.ref)
  if(part){
    const [a,b,c,d]=part.box
    /* XH */
    show.append(row('功能 / 标称值',[part.role,m.endpoints.find(e=>e.ref===ref)?.peer].filter(Boolean).join(' · ')),
      row(part.kind==='xh'?'两孔中点':'中心坐标',size(part.x)+' , '+size(part.y)),
      row(part.bodyBox?'含引脚包络':part.kind==='terminal'?'净空包络':'本体范围',size(c-a)+' × '+size(d-b)),
      row(part.bodyBox?'高度上限':part.allocated?'预留高度':'标称高度',size(part.top)+' mm'))
    if(part.kind==='xh'){
      const q=m.xh
      show.append(row('塑壳中心',q.center.map(size).join(' , ')),row('孔距 / 孔径','2.50 / Ø1.00 mm'),
        row('对插 / 含直出线',size(q.mated)+' / '+size(q.top)+' mm'),
        row('距 '+q.nearest+' / 板边净余',size(q.spare)+' / '+size(q.edge)+' mm'),
        el('p','俯视时右侧 1 脚为 +5 V，左侧 2 脚接地。请按插头脚号核对极性。四周各预留 '+size(q.margin)+' mm，净余按相邻器件本体计算。','note'))
      if(!q.clear)show.append(el('p','预留范围与邻件或板边冲突，请复核。','fail'))
      if(renderer){
        const button=el('button','查看直出线示意')
        button.id='harness'
        button.setAttribute('aria-pressed','false')
        button.onclick=()=>{
          tool=tool===-2?-1:-2
          mode='assembly'
          button.textContent=tool===-2?'收起线束':'查看直出线示意'
          button.setAttribute('aria-pressed',String(tool===-2))
          view(tool===-2?'tool':'iso')
        }
        show.append(button)
      }
    }
    /* USB */
    show.append(row('功能 / 标称值',[part.role,m.endpoints.find(e=>e.ref===ref)?.peer].filter(Boolean).join(' · ')),row('中心坐标',size(part.x)+' , '+size(part.y)),
      row(part.kind==='terminal'?'净空包络':'本体范围',size(c-a)+' × '+size(d-b)),row(part.allocated?'预留高度':'标称高度',size(part.top)+' mm'))
    /* END XH */
    const table=el('table'),hdr=el('tr')
    for(const name of ['脚号','网络','X','Y'])hdr.append(el('th',name))
    table.append(hdr)
    for(const pin of part.pins){
      const rec=el('tr')
      for(const value of [pin.n,pin.net||'NC',size(pin.x),size(pin.y)])rec.append(el('td',value))
      table.append(rec)
    }
    $('pins').replaceChildren(table)
    const info=m.headers.find(h=>h.ref===choice)
    if(info)show.append(row('邻近器件',info.neighbor+' · 扩展上限 '+size(info.limit)))
    if(part.kind==='terminal'){
      const select=el('select'),status=el('p','','note')
      select.id='toolPin'
      select.setAttribute('aria-label','检查单个端子的拧线空间')
      select.append(new Option('查看拧线空间…',''))
      for(const [i,t] of m.accessTests.entries())if(t.ref===choice){
        select.append(new Option(t.ref+'.'+t.pin+' · '+t.net,i))
      }
      select.onchange=()=>{
        tool=select.value===''?-1:+select.value
        const t=m.accessTests[tool]
        status.textContent=t?'按 Ø4 mm 工具杆估算。最近 '+t.nearest+'，径向余量下界 '+size(t.spare)+' mm。未计跳帽、手柄、线缆、机壳与公差。':''
        if(t){mode='assembly';if(renderer)view('tool')}
        refresh()
      }
      show.append(row('进线方向','下板边 · 左至右'),select,status)
    }
    const key=m.switches.find(h=>h.ref===choice)
    if(key)show.append(row('中心距相邻高件',key.neighbor+' · '+fmt(key.free)))
    if(pitch<.1)view('iso')
    inspectHoles=false
  }else{
    show.append(row('主控',m.mcu),row('实际焊盘',m.parts.reduce((n,p)=>n+p.pins.length,0)),
      row('安装孔',m.holes.length+' × Ø'+m.holes[0].d),row('器件通孔',m.bores.length+' 个'))
  }
  refresh()
}
function support(){
  const diameter=+$('diameter').value,margin=+$('margin').value
  $('dout').value=fmt(diameter)+' mm';$('mout').value=fmt(margin)+' mm'
  const max=2*(Math.min(...m.holes.map(t=>t.radius))-margin)
  const slack=(max-diameter)/2
  const a=m.holes.find(t=>t.ref===hole)
  $('limits').textContent=(slack>=0?'四角均有支承。':'超出支承范围。')+'外径上限 '+fmt(Math.floor(max*100+1e-7)/100)+' mm。'
  $('limits').classList.toggle('fail',slack<0)
  $('holeDetails').textContent=hole+' 中心距轮廓 '+size(a.edge)+' mm，距最近本体 '+a.obstacle.ref+' '+size(a.obstacle.gap)+' mm，距焊盘 '+a.pad.ref+' '+size(a.pad.gap)+' mm'+(a.via?'，距过孔 '+a.via.ref+' '+size(a.via.gap)+' mm':'')+'。'
  for(const b of all('[data-hole]')){
    const p=m.holes.find(r=>r.ref===b.dataset.hole)
    const spare=p.radius-diameter/2-margin
    b.lastElementChild.textContent=(spare>=0?'+':'')+fmt(spare)
    b.classList.toggle('fail',spare<0);b.classList.toggle('active',p.ref===hole)
  }
  refresh()
}
function fitPlug(){
  const a=+$('collar').value
  const near=m.headers.reduce((p,k)=>k.limit<p.limit?k:p)
  $('cout').value=fmt(a)+' mm'
  const value=near.limit-a
  $('plug').textContent=near.ref+' 与 '+near.neighbor+' 最先限制插头外形，每侧'+
    (value>=0?'剩余 ':'超出 ')+fmt(Math.abs(value))+' mm。仅按绝缘座上方的矩形空间核对。'
  $('plug').style.color=value<0?'#a13420':''
}
function report(){
  const d=+$('diameter').value,f=+$('margin').value,c=+$('collar').value
  const rows=[['工程',m.id,'单位 mm','正值表示有余量'],['安装孔','X','Y','孔径','外径','单侧预留','中心至板边','相邻本体','最近本体距离','相邻焊盘','焊盘距离','最近过孔','过孔距离','可用半径','径向余量'],
    ...m.holes.map(p=>[p.ref,p.x,p.y,p.d,d,f,p.edge,p.obstacle.ref,p.obstacle.gap,p.pad.ref,p.pad.gap,p.via?.ref??'',p.via?.gap??'',p.radius,size(p.radius-d/2-f)]),
    [],['排针','相邻器件','单侧扩展','单侧上限','剩余'],
    ...m.headers.map(h=>[h.ref,h.neighbor,c,h.limit,size(h.limit-c)]),
    /* XH */
    [],['电源口','对插高度','直出线预留','建议总高','每边预留','相邻器件','邻件净余','板边净余','塑壳中心X','塑壳中心Y'],
    [m.xh.ref,m.xh.mated,m.xh.straight,m.xh.top,m.xh.margin,m.xh.nearest,m.xh.spare,m.xh.edge,...m.xh.center],
    /* END XH */
    [],['位号','料号','中心X','中心Y','左','下','右','上','高度','类别'],
    ...m.parts.map(p=>[p.ref,p.part,p.x,p.y,...p.box,p.top,p.allocated?'预留':'标称'])]
  /* XH */
  for(const line of rows){
    if(line[0]==='J4'&&line[1]!==m.xh.mated)line[9]='标称 · 中心指两孔中点'
    if(line[0]==='D5'||line[0]==='U8')line[9]='含端头跨度及高度上限'
  }
  /* END XH */
  const encode=t=>'"'+String(t).replaceAll('"','""')+'"'
  save(m.id+'-fit.csv','\ufeff'+rows.map(r=>r.map(encode).join(',')).join('\r\n')+'\r\n','text/csv;charset=utf-8')
}
for(const p of [...m.parts].sort((a,b)=>a.ref.localeCompare(b.ref,'en',{numeric:true}))){
  $('pick').append(new Option(p.ref+' · '+p.part,p.ref))
}
$('pick').insertBefore(new Option('全板 · 选择器件查看尺寸',''),$('pick').firstChild)
$('pick').onchange=e=>choose(e.target.value)
$('version').textContent=m.id
$('spec').textContent=m.w+' × '+m.h+' × '+m.thickness+' mm  ·  R'+m.r+'  ·  '+m.layers+' 层'
$('intro').textContent=m.endpoints.length+' 口 USB 通信调试板 · '+m.parts.length+' 个器件 · 简化外形，仅供空间核对'
$('hash').textContent=m.stepSha256
$('heights').append(row('USB 伸出板边',size(m.overhang)+' mm'),row('USB 至 '+m.usbNext,size(m.usbGap)+' mm'),
  row('USB / 排针 / 按键','10.90 / 8.38 / 5.00'))
/* XH */
$('heights').append(row('J4 插座 / 对插', '7.00 / '+fmt(m.xh.mated)+' mm'),
  el('p','J4 向上出线，按线外径 Ø'+size(m.xh.wire)+' mm、直出 '+size(m.xh.straight)+' mm 示意。建议板面以上留 '+size(m.xh.top)+' mm。排针扩展上限已扣除 J4 四周 '+size(m.xh.margin)+' mm 预留。弯线、装配公差及机壳另核。','note'))
const powerPort=el('button')
powerPort.append(el('b','J4 · 主板电源'),el('span','5 V · XH 正插'))
powerPort.dataset.ref='J4'
powerPort.onclick=()=>{choose(choice==='J4'?'':'J4');view('top')}
$('ports').append(powerPort)
/* END XH */
if(m.accessTests){
  $('heights').append(row('端子高度 / 净空深度','9.78 / 11.40 mm'),
    el('p','选中螺钉端子可逐脚检查工具杆与邻件。模拟轴线向板内上方延伸，每向内 1 mm 至少升高 0.5 mm。请按实物复核。','note'))
}
for(const h of m.holes){
  const b=el('button',h.ref)
  b.dataset.hole=h.ref
  b.append(el('span',''))
  b.onclick=()=>{choose('');hole=h.ref;inspectHoles=true;view('top');support()}
  $('holes').append(b)
}
for(const p of m.endpoints){
  const b=el('button')
  b.append(el('b',p.code+' · '+(p.peer||p.label)),el('span',p.ref+'  '+(p.peer?p.label+'  ':'')+p.rate))
  b.dataset.ref=p.ref
  b.onclick=()=>{choose(p.ref===choice?'':p.ref);view('top')}
  $('ports').append(b)
}
function showSupport(){
  choose('')
  inspectHoles=true
  if(currentView!=='top')view('top')
  support()
}
for(const id of ['diameter','margin'])$(id).oninput=showSupport
$('collar').oninput=fitPlug
$('step').onclick=()=>save(m.id+'-fit.step',$('step-file').textContent,'application/step')
$('save').onclick=report
for(const b of all('[data-mode]'))b.onclick=()=>{mode=b.dataset.mode;inspectHoles=false;refresh()}
for(const b of all('[data-view]'))b.onclick=()=>view(b.dataset.view)
$('home').onclick=()=>{choose('');inspectHoles=false;view('iso')}
$('plus').onclick=()=>magnify(zoom.$*1.3)
$('minus').onclick=()=>magnify(zoom.$/1.3)
draw.onpointerdown=e=>{
  if(e.button!==0&&e.button!==1)return
  draw.setPointerCapture(e.pointerId)
  hit={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false,pan:e.shiftKey||e.button===1||!renderer}
}
draw.onpointermove=e=>{
  if(!hit||e.pointerId!==hit.id)return
  const dx=e.clientX-hit.x,dy=e.clientY-hit.y
  if(!hit.moved&&Math.abs(dx)+Math.abs(dy)<4)return
  hit.moved=true;hit.x=e.clientX;hit.y=e.clientY
  if(hit.pan){zoom.x+=dx;zoom.y+=dy;refresh()}
  else rotate(dx*.008,dy*.007)
}
draw.onpointerup=e=>{
  if(!hit||hit.id!==e.pointerId)return
  if(!hit.moved){
    const p=under(e.offsetX,e.offsetY)
    inspectHoles=false;choose(p?.ref)
  }
  hit=null
}
draw.onpointercancel=()=>{hit=null}
draw.ondblclick=e=>magnify(zoom.$>3?1:zoom.$*2,e.offsetX,e.offsetY)
draw.onwheel=e=>{e.preventDefault();magnify(zoom.$*Math.exp(-e.deltaY*.0015),e.offsetX,e.offsetY)}
draw.onkeydown=e=>{
  const keys={ArrowLeft:()=>rotate(-.12,0),ArrowRight:()=>rotate(.12,0),ArrowUp:()=>rotate(0,.1),ArrowDown:()=>rotate(0,-.1),
    Home:()=>$('home').click(),'+':()=>$('plus').click(),'-':()=>$('minus').click()}
  if(Object.hasOwn(keys,e.key)){e.preventDefault();keys[e.key]()}
}
if(!renderer){
  for(const k of ['iso','side'])document.querySelector('[data-view="'+k+'"]').disabled=true
  $('hint').textContent='当前浏览器未启用 WebGL 2，显示平面图。滚轮缩放，拖动平移，或直接下载 STEP。'
}
if(m.support){
  const button=$('restore')
  button.hidden=false
  button.textContent='设计要求 · Ø'+m.support.diameter+' mm / 单侧 '+m.support.margin+' mm ↺'
  button.onclick=()=>{
    $('diameter').value=m.support.diameter
    $('margin').value=m.support.margin
    showSupport()
  }
  $('diameter').value=m.support.diameter
  $('margin').value=m.support.margin
}
support();fitPlug();choose('')
new ResizeObserver(refresh).observe(wrap)
view('iso')
