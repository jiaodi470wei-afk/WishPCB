const el=id=>document.getElementById(id),canvas=el('cad'),stage=el('stage')
const buttons=name=>[...document.querySelectorAll('[data-'+name+']')]
const mark=(key,value)=>buttons(key).forEach(b=>b.setAttribute('aria-pressed',String(value===b.dataset[key])))
const text=(tag,s,cls='')=>{
  const item=document.createElement(tag)
  item.textContent=s
  if(cls)item.className=cls
  return item
}
let owner=-1,renderer,request=0,mode='iso',yaw=.31,pitch=.96,drag
function draw(){
  request=0
  if(!renderer)return
  const w=stage.clientWidth,h=stage.clientHeight
  if(!w||!h)return
  const pixel=Math.min(2,window.devicePixelRatio||1)
  if(canvas.width!==Math.round(w*pixel))canvas.width=Math.round(w*pixel)
  if(canvas.height!==Math.round(h*pixel))canvas.height=Math.round(h*pixel)
  const a=Math.sin(yaw),b=Math.cos(yaw),c=Math.sin(pitch),d=Math.cos(pitch)
  const width=(model.w+5)*Math.abs(b)+model.h*Math.abs(a)
  const height=(model.w+4)*Math.abs(c*a)+model.h*Math.abs(c*b)+15*Math.abs(d)
  const scale=Math.max(.01,Math.min((w-26)/width,(h-30)/height))
  renderer({w,h,x:0,y:0,right:[b,a,0],up:[-a*c,b*c,d],eye:[a*d,-b*d,c],
    center:[model.w/2+1,model.h/2,2.1],scale},mode==='bare'?'bare':'assembly',owner)
}
function update(){
  if(!request&&renderer)request=requestAnimationFrame(draw)
}
function showView(key){
  mode=key
  yaw=key==='iso'?.31:0
  pitch=key==='iso'?.96:key==='back'?-Math.PI/2:Math.PI/2
  mark('view',key)
  update()
}
function select(port){
  mark('port',port.port)
  const orientation='元件面朝上，USB 朝右。下沿从左到右'
  const pins=text('div','','pins')
  for(const {pin,label,net} of port.pins){
    const box=text('span','','pin')
    box.title=pin+' · '+net
    box.append(text('small',pin),text('b',label))
    pins.append(box)
  }
  const title=[port.port,port.jack,port.name,port.speed].filter(Boolean).join(' · ')
  el('wiring').replaceChildren(text('h3',title),text('div',orientation,'small'),pins,
    text('p',port.desc),text('div',[port.part,port.voltage,port.tx+' / '+port.rx].filter(Boolean).join(' · '),'small'))
  owner=port.owner
  if(mode==='back'||mode==='bare'||pitch<0)showView('top')
  update()
}
for(const b of buttons('port'))b.onclick=()=>select(ports.find(p=>p.port===b.dataset.port))
for(const b of buttons('view'))b.onclick=()=>showView(b.dataset.view)
function fallback(){
  renderer=null
  canvas.hidden=true
  el('fallback').hidden=false
  el('hint').textContent='当前显示嘉立创原生 PCB 预览'
  document.querySelector('.toolset').hidden=true
}
try{renderer=fitRenderer(canvas,model)}catch{fallback()}
if(!renderer)fallback()
canvas.addEventListener('webglcontextlost',fallback)
select(ports[0])
if(renderer){
  new ResizeObserver(update).observe(stage)
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0||drag)return
    canvas.setPointerCapture(e.pointerId)
    drag={x:e.clientX,y:e.clientY,id:e.pointerId}
  })
  function rotate(x,y){
    yaw+=x
    pitch=Math.min(Math.PI/2,Math.max(-Math.PI/2,pitch+y))
    mark('view',mode==='bare'?'bare':'')
    update()
  }
  canvas.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return
    rotate((e.clientX-drag.x)*.009,(e.clientY-drag.y)*.009)
    drag.x=e.clientX;drag.y=e.clientY
  })
  canvas.addEventListener('lostpointercapture',()=>{drag=null})
  canvas.ondblclick=()=>showView('iso')
  canvas.onkeydown=e=>{
    const d={ArrowLeft:[-.13,0],ArrowRight:[.13,0],ArrowUp:[0,.13],ArrowDown:[0,-.13]}[e.key]
    if(d){e.preventDefault();rotate(...d)}
    if(e.key==='Home'){e.preventDefault();showView('iso')}
  }
}
