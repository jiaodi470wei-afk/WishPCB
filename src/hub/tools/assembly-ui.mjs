const $=id=>document.getElementById(id)
const esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const n=value=>Number(value).toFixed(3)
const xy=(x,y)=>n(x)+' / '+n(y)
const pos=p=>xy(p.x,board.height-p.y)
const rect=(x,y,w,h,style)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" '+style+'/>'
const dot=(x,y,r,style)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" '+style+'/>'
const text=(x,y,size,fill,word)=>'<text x="'+x+'" y="'+y+'" text-anchor="middle" font-size="'+size+'" fill="'+fill+'">'+esc(word)+'</text>'
const svg=(box,content,label)=>'<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+box.join(' ')+'" aria-label="'+esc(label)+'">'+content+'</svg>'
const at=(el,word)=>{$(el).textContent=word}
const get=ref=>board.parts.find(c=>c.ref===ref)
const done=new Set(),counts=board.stats
const parts=[...board.parts].sort((a,b)=>a.ref.localeCompare(b.ref,'en',{numeric:true}))
const top=board.parts.find(c=>c.kind==='interface'&&c.opposites.length)||get('U1')||parts[0]
let active=top,currently=parts
document.title=board.id+' · 装配方向核对'
at('name',board.id)
at('counts',counts.parts+' 颗器件　/　贴片 '+counts.smd+'　通孔 '+counts.tht+'　/　'+counts.unique+' 种料号')
at('size',board.width+' × '+board.height+' mm · R'+board.radius)
at('digest','嘉立创 pick.tsv  ·  SHA-256  '+board.pickSha256)
$('bar').max=counts.parts
function drawPad(p,first){
  const fill=first?'#ff976b':'#f9d494'
  if(p.drill)return dot(p.x,p.y,p.w/2,'fill="'+fill+'"')+dot(p.x,p.y,p.drill/2,'fill="#163934"')
  return rect(p.x-p.w/2,p.y-p.h/2,p.w,p.h,'fill="'+fill+'" rx=".07"')
}
function paint(c){
  const {ref,body:b,x,y,pads}=c
  const m=pads[0],first=ref===active.ref,sibling=c.mpn===active.mpn&&!first
  const cls=first?'active':sibling?'related':currently.includes(c)?'':'muted'
  const ink=first?'#fff':'#ecf9f6'
  const label=c.kind==='header'?text(x,y+(y<4?2.85:-2.12),1.37,ink,ref):
    b.width>=3.5&&b.height>=2.4?text(x,y+.45,1.37,ink,ref):''
  const state=done.has(ref)?dot(b.x+b.width,b.y,.46,'fill="#3174e8" stroke="#b1dafa" stroke-width=".11"'):''
  const target=first?dot(m.x,m.y,Math.max(m.w,m.h)/2+.27,'fill="none" stroke="#ffe1b8" stroke-width=".18"'):''
  return '<g role="button" tabindex="0" aria-label="'+esc(ref)+'" data-ref="'+esc(ref)+'" class="'+cls+'"><title>'+esc(ref+' · '+c.mpn+' · '+c.side)+'</title>'+
    rect(b.x,b.y,b.width,b.height,'class="body" fill="#123533" stroke="#7cb9ad" stroke-width=".09" rx=".11"')+
    pads.map((p,i)=>drawPad(p,!i)).join('')+label+state+target+'</g>'
}
function renderBoard(){
  const w=board.width,h=board.height
  const bg=rect(0,0,w,h,'rx="'+board.radius+'" fill="#12554e" stroke="#62c0a7" stroke-width=".2"')+
    board.holes.map(t=>dot(t.x,t.y,t.drill/2,'fill="#153a40" stroke="#9bd1b9" stroke-width=".18"')).join('')
  const p=active,dy=p.y<h/2?5:-5,tx=Math.max(5,Math.min(w-5,p.x+(p.x>w/2?-5:5)))
  const ty=Math.max(2,Math.min(h-2,p.y+dy))
  const pointer='<g pointer-events="none"><path d="M '+p.x+' '+p.y+' L '+tx+' '+ty+'" stroke="#8cf7cc" fill="none" stroke-width=".22"/>'+
    rect(tx-3.4,ty-1.48,6.8,2.96,'rx=".7" fill="#95fad4"')+text(tx,ty+.56,1.65,'#123131',p.ref)+'</g>'
  $('board').innerHTML=svg([-1.7,-1.7,w+5.5,h+3.4],bg+board.parts.map(paint).join('')+pointer,'按位号查找贴装位置')
}
function chip(pin){
  const {pads,body:b}=active
  const l=Math.min(b.x,...pads.map(p=>p.x-p.w/2)),t=Math.min(b.y,...pads.map(p=>p.y-p.h/2))
  const r=Math.max(b.x+b.width,...pads.map(p=>p.x+p.w/2)),d=Math.max(b.y+b.height,...pads.map(p=>p.y+p.h/2))
  const span=Math.max(r-l,d-t),margin=Math.max(.35,span*.17)
  const shape=rect(b.x,b.y,b.width,b.height,'fill="#29454d" rx=".08"')
  const sym=pads.map((p,i)=>{
    const dx=p.x-active.x,dy=p.y-active.y
    let a=0,q=0
    if(p.drill&&active.kind==='header')q=-1
    else if(active.kind==='usb-b')q=Math.sign(dy)
    else if(pads.length>=5&&pads.length<=16){
      if(pads[0].y===pads[1].y)q=Math.sign(dy)
      else a=Math.sign(dx)
    }
    else if(Math.abs(dx)>=Math.abs(dy))a=Math.sign(dx)
    else q=Math.sign(dy)
    const size=Math.min(span*.13,pads.length===48 ? .4 : pads.length>=8 ? .53 : .82)
    const focus=p===pin?rect(p.x-p.w/2-.03,p.y-p.h/2-.03,p.w+.06,p.h+.06,'fill="none" stroke="#0861c5" stroke-width=".075"'):''
    return '<g data-num="'+i+'" aria-label="'+esc(p.number)+'" role="button" tabindex="0"><title>'+esc(p.number+' · '+p.name+' / '+(p.net||'NC'))+'</title>'+
      drawPad(p,!i)+focus+text(p.x+a*(p.w/2+size*.8),p.y+q*(p.h/2+size*.76)+size*.33,size,i?'#203e44':'#ad3c13',p.number)+'</g>'
  }).join('')
  $('chip').innerHTML=svg([l-margin,t-margin,r-l+2*margin,d-t+2*margin],shape+sym,active.ref+' 实际焊盘')
  at('lead',[pin.number+' 脚',pin.name===pin.number?'':pin.name,pin.net||'NC',pos(pin)].filter(Boolean).join(' · '))
}
function filter(){
  const query=$('find').value.toUpperCase().trim(),mode=$('filter').value
  currently=parts.filter(c=>{
    const match=mode==='all'||mode===c.mount||mode==='diff'&&c.opposites.length||mode==='direction'&&c.important||mode==='todo'&&!done.has(c.ref)
    return match&&[c.ref,c.mpn,c.supplier,c.pkg,c.value,...c.pads.map(p=>p.net)].join(' ').toUpperCase().includes(query)
  })
  at('found','器件表　'+currently.length+' / '+parts.length)
  $('rows').innerHTML=currently.map(c=>'<tr data-ref="'+esc(c.ref)+'" aria-current="'+(active===c)+'" class="'+(done.has(c.ref)?'check':'')+'"><td><button>'+esc(c.ref)+'</button></td>'+
    [c.mpn,c.pkg,c.side,c.pads[0].net||'NC',pos(c.pads[0]),c.angle+'°',c.pose?c.pose.ccw+'°':'—',done.has(c.ref)?'已核对':'待核对'].map(s=>'<td>'+esc(s)+'</td>').join('')+'</tr>').join('')
  if(!currently.length)$('rows').innerHTML='<tr><td colspan="9">没有匹配项，试试其他位号或清除筛选。</td></tr>'
  $('next').disabled=currently.every(c=>done.has(c.ref))
  renderBoard()
}
function show(c,scroll=false){
  active=c
  const first=c.pads[0]
  at('ref',c.ref);at('side',c.polarity+' · '+c.side)
  at('mpn',c.mpn)
  at('foot',c.maker+' · '+c.mount+' · '+c.footprint)
  $('coords').innerHTML='<b>1 脚位置</b>'+pos(first)+'<b>参考点</b>'+pos(c)+'<b>1 脚相对参考点</b>'+xy(c.dx,c.dy)+
    (c.pose?'<b>愿板设计角度</b>'+c.pose.ccw+'° · 逆时针':'')
  chip(first)
  const peers=c.opposites.map(get)
  $('caution').innerHTML=peers.length?'同料号有不同方向，点位号比对。<br>'+peers.map(p=>'<button data-peer="'+esc(p.ref)+'">'+esc(p.ref+' · '+p.side)+'</button>').join(''):
    c.important?'按实物 1 脚标记对齐。'+(c.kind==='led'?'请核对阴极标识。':''):''
  $('vendor').href='https://www.lcsc.com/product-detail/'+encodeURIComponent(c.supplier)+'.html'
  at('vendor','立创 '+c.supplier+' ↗')
  $('datasheet').hidden=!c.url
  if(c.url)$('datasheet').href=c.url
  else $('datasheet').removeAttribute('href')
  $('flag').setAttribute('aria-pressed',String(done.has(c.ref)))
  at('flag',(done.has(c.ref)?'撤销核对 ':'标记已核对 ')+c.ref)
  $('bar').value=done.size
  at('progress','人工已核对 '+done.size+' / '+parts.length)
  filter()
  if(scroll){
    if(innerWidth<=1030)$('detail').scrollIntoView({block:'start'})
    else window.scrollTo({top:0})
  }
}
for(const el of ['board','rows','caution','chip']){
  $(el).onclick=event=>{
    const node=event.target.closest('[data-ref],[data-peer],[data-num]')
    if(!node)return
    if(node.dataset.num!=null)chip(active.pads[+node.dataset.num])
    else show(get(node.dataset.ref||node.dataset.peer),el==='rows'||el==='board'&&innerWidth<700)
  }
}
for(const el of ['board','chip'])$(el).onkeydown=e=>{
  if(e.key==='Enter'||e.key===' '){
    e.preventDefault()
    const ref=e.target.dataset.ref,num=e.target.dataset.num
    e.target.dispatchEvent(new MouseEvent('click',{bubbles:true}))
    if(ref||num!=null)$(el).querySelector(ref?'[data-ref="'+ref+'"]':'[data-num="'+num+'"]')?.focus()
  }
}
$('find').oninput=$('filter').onchange=filter
$('clear').onclick=()=>{$('filter').value='all';$('find').value='';filter()}
$('flag').onclick=()=>{if(done.has(active.ref))done.delete(active.ref);else done.add(active.ref);show(active)}
$('next').onclick=()=>{
  const start=parts.indexOf(active)
  const c=parts.slice(start+1).concat(parts.slice(0,start+1)).find(v=>!done.has(v.ref)&&currently.includes(v))
  if(c)show(c)
}
$('csv').onclick=()=>{
  const table=[['工程','位号','制造商料号','立创编号','自定义封装','1 脚 X mm','1 脚 Y mm','1 脚方向','1 脚网络','同料不同方向','人工核对状态','原生贴装表 SHA-256']]
  for(const c of parts){
    const p=c.pads[0]
    table.push([board.id,c.ref,c.mpn,c.supplier,c.footprint,n(p.x),n(board.height-p.y),c.side,p.net||'NC',c.opposites.join(' '),done.has(c.ref)?'已核对':'待核对',board.pickSha256])
  }
  const csv='\ufeff'+table.map(row=>row.map(s=>'"'+String(s).replace(/^[=+\-@]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n'
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
  a.download=board.id+'-orientation-check.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}

// The assembly service's library defines its own zero for each MPN.
// A known-good angle for ONE sample locates all its siblings.
const lots=groupParts(board.parts),offsets=new Map()
const varied=lots.filter(g=>g.mixed)
at('angleCount',lots.length+' 种贴片料号 · '+varied.length+' 种含多个方向')
function miniature(c){
  const xs=c.pads.map(p=>Math.abs(p.x-c.x)+p.w/2),ys=c.pads.map(p=>Math.abs(p.y-c.y)+p.h/2)
  const r=Math.max(...xs,...ys)*1.21
  return svg([c.x-r,c.y-r,2*r,2*r],c.pads.map((p,i)=>drawPad(p,!i)).join(''),c.ref+' 1 脚在'+c.side)
}
$('lots').innerHTML=lots.map(({sample:c,list,mixed},i)=>{
  const angles=[...new Set(list.map(p=>rotateBy(p,c)))].sort((a,b)=>a-b)
  const refs=angles.map(a=>'<div class="siblings"><b>+'+a+'°</b>'+list.filter(p=>rotateBy(p,c)===a)
    .map(p=>'<button data-chip="'+esc(p.ref)+'">'+esc(p.ref)+'<small data-end="'+esc(p.ref)+'"></small></button>').join('')+'</div>').join('')
  const labels=['0','90','180','270'].map(a=>'<option value="'+a+'">'+a+'°</option>').join('')
  return '<div class="lot" data-lot="'+esc(c.ref)+'"><button class="partPic" data-chip="'+esc(c.ref)+'">'+miniature(c)+'</button>'
    +'<div class="lotHeading"><strong>'+esc(c.mpn)+'</strong><br><span>'+esc(c.supplier)+' · '+esc(c.pkg)+'</span><br>'
    +'<b>'+esc(c.ref)+' '+esc(c.polarity)+'朝'+esc(c.side)+'</b></div>'
    +'<label>'+esc(c.ref)+' 机台角度<select data-lot-id="'+i+'"><option value="">待核对</option>'+labels+'</select></label>'
    +'<div class="relatives">'+refs+'</div></div>'
}).join('')
function progressAngles(){
  $('approved').checked=false
  $('approved').disabled=offsets.size!==lots.length
  $('machine').disabled=true
  at('remaining','已校准 '+offsets.size+' / '+lots.length+' 种料号')
}
$('lots').addEventListener('change',e=>{
  const i=e.target.dataset.lotId
  if(i==null)return
  const g=lots[+i],ref=g.sample.ref,angle=e.target.value
  if(angle==='')offsets.delete(ref)
  else offsets.set(ref,Number(angle))
  for(const c of g.list)document.querySelector('[data-end="'+c.ref+'"]').textContent=
    angle===''?'':' · '+((Number(angle)+rotateBy(c,g.sample))%360)+'°'
  e.target.closest('.lot').classList.toggle('adjusted',angle!=='')
  progressAngles()
})
$('lots').addEventListener('click',e=>{
  const target=e.target.closest('[data-chip]')
  if(!target)return
  show(get(target.dataset.chip),true)
})
$('approved').onchange=()=>{
  $('machine').disabled=!$('approved').checked||offsets.size!==lots.length
}
function saveAngles(csv,suffix){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
  a.download=board.id+'-'+suffix+'.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
$('designAngles').onclick=()=>saveAngles(reviewCsv(board,lots),'smt-orientation')
$('machine').onclick=()=>{
  if($('approved').checked&&offsets.size===lots.length)saveAngles(machineCsv(board,offsets),'SMD-CPL')
}
progressAngles()
show(top)
