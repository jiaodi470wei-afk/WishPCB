// Inline offline viewer. Only the verified numeric model is embedded.
// Select by real pad number. No browser serial, filesystem or network access.
const $=id=>document.getElementById(id)
const esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const round=n=>Number(n.toFixed(3))
const fmt=n=>Number(n).toFixed(3)
const at=p=>p.at.map(fmt).join(' / ')
const netName=s=>s.startsWith('NC@')?'未连接 · '+s.slice(3):s
const partName=p=>p.via?'金属化过孔':p.part+' · '+p.name
const numberName=s=>s.replace(/\d+/g,n=>n.padStart(6,'0'))
const compare=(a,b)=>numberName(a).localeCompare(numberName(b),'en')
const viaCount=data.pads.filter(p=>p.via).length
const allNets=[...new Set(data.pads.map(p=>p.net))].sort(compare)
const routed=allNets.filter(n=>!n.startsWith('NC@'))
const allPads=data.pads.map((p,i)=>({...p,i})).sort((a,b)=>(!!a.via-!!b.via)||compare(a.ref,b.ref))
const pin=data.pads
const board=$('drawing')
const {w,h,layers,routes}=data
let active=layers[0],net='',pair=[],flip=false
let view=[]
const color=layer=>({GTL:'#e99962',GBL:'#6fb4fa',G1:'#50ccaf',G2:'#cf9df8'})[layer.ext]
const lit='#fbe67e'
const dim='#365763'
const hole='#081c27'
const show=p=>!!p.drill||active.n===1
const traceLen=rows=>rows.reduce((s,t)=>s+t.length,0)
const through=({drill})=>drill
const clear=el=>el.replaceChildren()
const label=(element,text)=>{$(element).textContent=text}
const nf=val=>val.toLocaleString('zh-CN')
label('name',data.model+' · '+layers.length+' 层通信调试板')
label('summary',w+' × '+h+' mm　/　'+routed.length+' 个网络　/　'+(pin.length-viaCount)+' 个焊盘　/　'+viaCount+' 个过孔')
label('meta',data.id+'　·　R'+data.r+' mm')
label('provenance','嘉立创 EDA 专业版 '+data.version+'。实铺铜区和热焊线来自导出的 Gerber。焊盘、'+data.segments+' 段走线和孔位来自与该版光绘、钻孔和 IPC 文件核对过的工程。圆弧用短线段显示。')
$('hashes').innerHTML='<code>Gerber SHA-256　'+esc(data.gerber)+'<br>IPC-D-356A SHA-256　'+esc(data.ipc)+'<br>BOM SHA-256　'+esc(data.circuits.bom)+'<br>board.h SHA-256　'+esc(data.circuits.source)+'</code>'
document.title='愿板 · '+data.id+' 铜层与探针'
for(const layer of layers){
  const b=document.createElement('button')
  b.style.setProperty('--tone',color(layer))
  b.dataset.layer=layer.n
  b.innerHTML='<i></i><b>L'+layer.n+'</b>'+esc(layer.title)
  b.onclick=()=>switchLayer(layer)
  $('layers').append(b)
}
$('nets').add(new Option('全部网络',''))
for(const n of [...routed,...allNets.filter(s=>s.startsWith('NC@'))])$('nets').add(new Option(netName(n),n))
for(const n of ['GND','3V3','VBUS','USB_P','USB_N','EXT5V','VIN_SAFE','BR_TX','BR_RX'].filter(n=>routed.includes(n))){
  const b=document.createElement('button')
  b.dataset.select=n
  b.textContent=n
  b.onclick=()=>focusNet(net===n?'':n)
  $('pills').append(b)
}

function planeArt(plane,paint){
  const regions=plane.shapes.map(d=>'<path d="'+d+'" />').join('')
  const strokes=plane.strokes.map(([w,d])=>'<path d="'+d+'" fill="none" stroke-width="'+w+'" stroke="'+paint+'"/>').join('')
  return '<g fill-rule="evenodd" fill="'+paint+'" data-net="'+esc(plane.net)+'">'+regions+strokes+'</g>'
}
function padArt(p,idx,fill){
  const [x,y]=p.at
  const mark=' fill="'+fill+'" data-p="'+idx+'"'
  const xy=' cx="'+x+'" cy="'+y+'"'
  if(p.drill)return '<circle'+mark+xy+' r="'+p.w/2+'"/><circle'+xy+' r="'+p.drill/2+'" fill="'+hole+'" data-p="'+idx+'"/>'
  return '<rect'+mark+' x="'+round(x-p.w/2)+'" y="'+round(y-p.h/2)+'" width="'+p.w+'" height="'+p.h+'"/>'
}
function marker(p,k){
  const x=flip?w-p.at[0]:p.at[0],y=h-p.at[1]
  const rad=Math.max(p.w,p.h)/2+.32,off=y>4?-1:1
  const other=pin[pair[1-k]]
  const close=other&&Math.hypot(other.at[0]-p.at[0],other.at[1]-p.at[1])<4
  const outward=close?((other.at[0]<p.at[0]||other.at[0]===p.at[0]&&k?1:-1)*(flip?-1:1)):(x>w-5?-1:1)
  const px=x+outward*(rad+1.2),py=y+off*(rad+.86)
  const c=k?'#ffd19b':'#86fbdd'
  return '<g class="ring"><circle fill="none" stroke="'+c+'" stroke-width=".17" cx="'+x+'" cy="'+y+'" r="'+rad+'"/>'+
    '<circle fill="'+c+'" stroke="#182f3a" stroke-width=".1" cx="'+px+'" cy="'+py+'" r="1.02"/>'+
    '<text text-anchor="middle" font-family="Consolas,monospace" font-size="1.27" font-weight="bold" fill="#0f3440" x="'+px+'" y="'+(py+.41)+'">'+(k?'B':'A')+'</text></g>'
}
function draw(){
  const plane=active.plane
  const is=n=>!net||net===n
  const paint=n=>is(n)?net?lit:color(active):dim
  const tracks=routes.filter(e=>e.layer===active.n)
  const selected=pair.map(i=>pin[i])
  const holes=data.holes.map(({at:[x,y],drill})=>'<circle cx="'+x+'" cy="'+y+'" r="'+drill/2+'" fill="#0b1b25" stroke="#63838c" stroke-width=".10"/>').join('')
  board.innerHTML='<rect x="0" y="0" rx="'+data.r+'" width="'+w+'" height="'+h+'" fill="#133644" stroke="#7296a1" stroke-width=".12"/>'+
    '<g stroke-linecap="round" stroke-linejoin="round" transform="translate('+(flip?w:0)+' '+h+') scale('+(flip?-1:1)+' -1)">'+
    (plane?planeArt(plane,is(plane.net)?color(active):dim):'')+
    tracks.map(t=>'<path data-net="'+esc(t.net)+'" d="'+t.d+'" fill="none" stroke="'+paint(t.net)+'" stroke-width="'+t.w+'"/>').join('')+
    pin.map((p,i)=>show(p)?padArt(p,i,is(p.net)?net?lit:'#ffe2a2':p.via?'#476774':'#52717c'):'').join('')+holes+
    '</g>'+selected.map((p,i)=>show(p)?marker(p,i):'').join('')
  label('file',active.file+'　·　'+(flip?'底面朝上':'元件面朝上'))
  label('layerNote',plane?plane.net+' 参考铜区 '+nf(plane.area)+' mm² · '+plane.spokes+' 条热焊线':
    tracks.reduce((s,t)=>s+t.segments,0)+' 段走线 · '+fmt(traceLen(tracks))+' mm')
  for(const b of $('layers').children)b.setAttribute('aria-pressed',Number(b.dataset.layer)===active.n)
  for(const b of $('pills').children)b.setAttribute('aria-pressed',b.dataset.select===net)
  const visible=p=>show(p)&&p.net===net
  const pins=pin.filter(p=>p.net===net),onLayer=pins.filter(visible)
  const selectedTracks=routes.filter(r=>r.net===net)
  const next=layers.find(l=>l.plane?.net===net)
  const target=next??(onLayer.length||tracks.some(r=>r.net===net)?active:layers[0])
  $('jump').hidden=!net||target===active
  $('jump').onclick=()=>switchLayer(target)
  label('jump','查看 L'+target.n+' '+target.title+' ↗')
  $('netTitle').innerHTML=(net?esc(netName(net)):'全部网络')+'<span>'+(!net?'铜层 '+active.n:'本层 '+onLayer.length+' 处焊盘与过孔')+'</span>'
  label('netText',!net?'点击走线查看网络，点焊盘选择探针。通孔在每层都有孔环，是否接入平面要看网络和周围的避空。':
    net.startsWith('NC@')?'这个焊盘应独立。未连接引脚之间不应互通。':
    '全板 '+pins.filter(p=>!p.via).length+' 个焊盘，'+pins.filter(p=>p.via).length+' 个过孔。外层铜线合计 '+fmt(traceLen(selectedTracks))+
    ' mm，不含铜面和孔壁。'+(next?'L'+next.n+' 为该网铺铜层。':'')+
    (!onLayer.length&&!tracks.some(t=>t.net===net)?'当前层没有该网的铜线和焊盘。':''))
  $('nets').value=net
  label('coords','X —　 Y —  mm')
}
function switchLayer(l){active=l;draw();listPins()}
function focusNet(n,go=true){
  net=n
  $('search').value=''
  if(go){
    const plane=layers.find(l=>l.plane?.net===n)
    if(plane)active=plane
    else if(n&&!routes.some(t=>t.layer===active.n&&t.net===n))active=layers[0]
  }
  draw();listPins()
}
function listPins(){
  const q=$('search').value.toUpperCase().trim()
  const values=allPads.filter(p=>q?[p.ref,p.net,p.name,p.part,netName(p.net)].some(a=>a?.toUpperCase().includes(q)):!net||p.net===net)
  label('total',(q?'全板搜索':net?'当前网络':'全部焊盘和过孔')+' · '+values.length+' 个点')
  $('list').innerHTML=values.map(p=>{
    const k=pair.indexOf(p.i)
    const brief=p.via?'过孔':p.name===p.net||/^\d+$/.test(p.name)?p.part:p.name
    return '<button data-pin="'+p.i+'" aria-pressed="'+(k>=0)+'" title="'+esc(partName(p))+'">'+
      '<div style="min-width:0"><b>'+esc(p.ref)+'</b> '+(k>=0?'<em>'+(k?'B':'A')+'</em>':'')+
      '<div class="sub">'+esc(netName(p.net)+(brief?' · '+brief:''))+'</div></div>'+
      '<div class="spot">'+at(p)+'</div></button>'
  }).join('')||'<p>没有匹配的点。可用 U1.1、J1 或 GND 查找。</p>'
}
function updatePair(){
  label('stepResult','')
  for(const [k,id]of ['a','b'].entries()){
    const el=$(id),p=pin[pair[k]]
    el.disabled=!p
    el.innerHTML='<span class="loc '+id+'">'+id.toUpperCase()+'</span>'+(p?
      '<strong>'+esc(p.ref)+' · '+esc(netName(p.net))+'</strong><small>'+at(p)+'</small>':'选择第'+(k?'二':'一')+'个焊盘')
    el.onclick=()=>{if(p)locate(p)}
  }
  const [a,b]=pair.map(i=>pin[i])
  $('expect').className=b?(a.net===b.net?'':'other'):'pending'
  label('expect',b?
    (a.net===b.net?'同一网络，预期导通。':'不同网络，预期绝缘。')+'两点中心直线距离 '+fmt(Math.hypot(a.at[0]-b.at[0],a.at[1]-b.at[1]))+' mm。':
    a?'再选一个焊盘。可以搜索其他网络，或点 A 定位。':'从图中或列表依次选择两点。每次选择只计算设计预期，不代表已经测量。')
}
function locate(p){
  if(!show(p))active=layers[0]
  net=p.net
  $('search').value=''
  draw();listPins()
  setView(flip?w-p.at[0]:p.at[0],h-p.at[1],Math.max(3,view[2]))
}
function pick(i,fromTable=false){
  const p=pin[i]
  if(!p)return
  if(!show(p))active=layers[0]
  if(pair.includes(i))pair=pair.filter(id=>id!==i)
  else pair=pair.length===1?[...pair,i]:[i]
  net=p.net
  if(fromTable)$('search').value=''
  if(!pair.length)net=''
  draw();updatePair();listPins()
  if(fromTable&&pair.length===1)setView(flip?w-p.at[0]:p.at[0],h-p.at[1],Math.max(2,view[2]))
}

const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n))
function setView(x,y,z){
  const scale=clamp(z,1,18),width=(w+7)/scale,height=(h+8)/scale
  x=clamp(x,width/2-3.5,w+3.5-width/2)
  y=clamp(y,height/2-4,h+4-height/2)
  view=[x,y,scale]
  board.setAttribute('viewBox',[x-width/2,y-height/2,width,height].join(' '))
  label('scale','× '+scale.toFixed(1))
  $('out').disabled=scale<=1
  $('in').disabled=scale>=18
}
function zoom(factor,ox=view[0],oy=view[1]){
  const [x,y,z]=view,k=clamp(z*factor,1,18)
  setView(ox+(x-ox)*z/k,oy+(y-oy)*z/k,k)
}
const home=()=>setView(w/2,h/2,1)
const local=e=>new DOMPoint(e.clientX,e.clientY).matrixTransform(board.getScreenCTM().inverse())
let drag=null
board.addEventListener('wheel',e=>{
  e.preventDefault()
  const p=local(e)
  zoom(e.deltaY<0?1.27:1/1.27,p.x,p.y)
},{passive:false})
board.onpointerdown=e=>{
  if(e.button!==0||!e.isPrimary)return
  const p=e.target.closest('[data-p]'),n=e.target.closest('[data-net]')
  drag={x:e.clientX,y:e.clientY,view:[...view],ratio:board.getScreenCTM().a,
    p:p?Number(p.dataset.p):null,net:n?.dataset.net,moved:false}
  board.setPointerCapture(e.pointerId)
}
board.onpointermove=e=>{
  if(!e.isPrimary)return
  if(drag){
    const a=drag,dx=e.clientX-a.x,dy=e.clientY-a.y
    if(Math.hypot(dx,dy)>4)a.moved=true
    if(a.moved)setView(a.view[0]-dx/a.ratio,a.view[1]-dy/a.ratio,a.view[2])
  }
  const p=local(e),target=e.target.closest('[data-p]'),cell=target?pin[+target.dataset.p]:null
  label('coords',cell?cell.ref+'  '+netName(cell.net)+'   '+at(cell)+' mm':
    'X '+fmt(flip?w-p.x:p.x)+'　 Y '+fmt(h-p.y)+' mm')
}
board.onpointerup=e=>{
  if(!e.isPrimary)return
  const a=drag;drag=null
  if(!a||a.moved)return
  if(a.p!=null)pick(a.p)
  else if(a.net)focusNet(a.net,false)
}
board.onlostpointercapture=board.onpointercancel=()=>{drag=null}
board.ondblclick=home
$('in').onclick=()=>zoom(1.5)
$('out').onclick=()=>zoom(1/1.5)
$('fit').onclick=home
$('mirror').onclick=()=>{
  flip=!flip
  $('mirror').setAttribute('aria-pressed',flip)
  label('mirror',flip?'翻回正面':'翻到底面')
  setView(w-view[0],view[1],view[2])
  draw()
}
$('all').onclick=()=>{focusNet('');home()}
$('nets').onchange=e=>{focusNet(e.target.value);home()}
$('search').oninput=listPins
$('list').onclick=e=>{
  const b=e.target.closest('[data-pin]')
  if(b)pick(+b.dataset.pin,true)
}
$('clear').onclick=()=>{pair=[];focusNet('');updatePair()}
$('export').onclick=()=>{
  const rows=[['工程','位号.引脚','名称','型号','网络','X mm','Y mm','孔径 mm','焊盘宽 mm','焊盘高 mm','类型','裸板实测（待填）'],
    ...allPads.map(p=>[data.id,p.ref,p.name??'',p.part??'',netName(p.net),...p.at,p.drill,p.w,p.h,p.via?'过孔，可能盖油':p.drill?'通孔':'顶层贴片',''])]
  downloadCSV('probe',rows)
}
function downloadCSV(suffix,rows){
  const quote=v=>'"'+String(v).replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"'
  const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n')+'\r\n'],{type:'text/csv;charset=utf-8'}))
  const a=document.createElement('a')
  a.href=url;a.download=data.id+'-'+suffix+'.csv';a.click()
  setTimeout(()=>URL.revokeObjectURL(url),2000)
}
const {stats,groups,profile}=data.circuits
const byRef=new Map(allPads.map(p=>[p.ref,p]))
const input=$('zone'),step=$('step')
const selectedGroup=()=>groups[+input.value]
const hint=$('zoneNote')
label('stepSummary','应通 '+stats.joined+' 对　应断 '+stats.separate+' 对')
for(const [i,group]of groups.entries())input.add(new Option(group.title,String(i)))
function setZone(){
  const g=selectedGroup()
  hint.textContent=g.detail
  step.replaceChildren()
  for(const [i,q]of g.probes.entries()){
    const ends=q.a+' ↔ '+q.b
    step.add(new Option((i+1)+'. '+q.label+'　'+ends,(i+'')))
  }
}
function highlightStep(){
  const q=selectedGroup().probes[+step.value]
  const a=byRef.get(q.a),b=byRef.get(q.b)
  pair=[a.i,b.i]
  active=layers[0]
  focusNet(a.net,false)
  updatePair()
  const x=(a.at[0]+b.at[0])/2,y=(a.at[1]+b.at[1])/2
  const z=Math.min(6,(w+7)/(Math.abs(a.at[0]-b.at[0])+9),(h+8)/(Math.abs(a.at[1]-b.at[1])+9))
  setView(flip?w-x:x,h-y,z)
  label('stepResult',q.a+' ↔ '+q.b+'　'+(q.joined?'应导通':'应绝缘')+'　·　'+(+step.value+1)+' / '+step.options.length)
  if($('drawing').getBoundingClientRect().bottom<100)$('frame').scrollIntoView({block:'start'})
}
function moveStep(offset){
  let n=step.selectedIndex+offset
  if(n<0||n>=step.options.length){
    input.selectedIndex=(input.selectedIndex+offset+groups.length)%groups.length
    setZone()
    n=offset>0?0:step.options.length-1
  }
  step.selectedIndex=n
  highlightStep()
}
input.onchange=()=>{setZone();highlightStep()}
step.onchange=highlightStep
$('showStep').onclick=highlightStep
$('prevStep').onclick=()=>moveStep(-1)
$('nextStep').onclick=()=>moveStep(1)
$('planCsv').onclick=()=>{
  const header=['工程','固件配置码','功能分区','检查项','A 脚','A 网络','AX mm','AY mm','B 脚','B 网络','BX mm','BY mm','未装件裸板预期','实测（待填）']
  const row=ref=>{const p=byRef.get(ref);return [p.ref,netName(p.net),...p.at]}
  downloadCSV('circuit-test',[header,...groups.flatMap(g=>g.probes.map(q=>
    [data.id,profile,g.title,q.label,...row(q.a),...row(q.b),q.joined?'应导通':'应绝缘','']))])
}
setZone()
label('stepProof','已用原生 IPC 焊盘、BOM 与固件引脚表核对 '+stats.parts+' 件、'+stats.pins+' 个焊盘和 '+stats.ports+' 口。配置码 '+profile+'。仅供断电、未装件裸板核对。')
home();draw();listPins();updatePair()
