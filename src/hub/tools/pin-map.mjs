// The print view and interactive probes use the very same board-coordinate
// primitives. Neither layout assumes that the SWD header faces left.
;(()=>{
  const {w,h,r,parts,holes,paths,vias}=model.map
  const find=ref=>parts.find(c=>c.ref===ref)
  const status=$('pc-info'),extra=$('pc-net')
  const contacts=new Map()
  const pins=(c,label)=>c.pads.toSorted((a,b)=>a[1]-b[1]).map(p=>{
    const ref=c.ref+'.'+p[0],word=label(p)
    contacts.set(ref,{c,p,word})
    return '<button class="'+(p[0]==1?'pc-first':'')+'" data-pin="'+esc(ref)+'" aria-pressed="false"><small>'+
      esc(ref)+'</small><b>'+esc(word)+'</b></button>'
  }).join('')
  const jumps=new Map()
  $('pc-title').textContent=ports.length+' 口通信调试台 · 接线卡'
  $('pc-id').textContent=[profile.mcu,w+' × '+h+' mm',model.layer+' 层','R'+r,model.id].join('　/　')
  $('pc-code').textContent='FW  '+profile.key+'    /    USB  '+profile.baud+' 8N1'
  const j2=find('J2')
  const side=swdPads[0][1]>swdPads[1][1]?'右':'左'
  $('pc-j2').innerHTML='<strong>J2　SWD 下载　·　1 脚在'+side+'</strong><div class="pc-group">'+pins(j2,p=>p[3])+'</div>'
  if(profile.external5V)$('pc-j2').insertAdjacentHTML('beforeend','<div class="pc-group">'+pins(find('J4'),p=>p[3]==='EXT5V'?'+5V IN':'GND')+'</div>')
  $('pc-arm').textContent=(profile.keyPin?'连接电脑后按 SW2，在 5 秒内确认发送。再按一次撤销。':'本版仅在电脑端确认发送。')+
    '心跳中断 '+profile.idleMs+' ms 后撤销许可。'
  for(const e of ordered){
    const c=find(e.jack)
    const line=document.createElement('article')
    line.className='pc-bank'
    let control=/*NO_END*/'<p>无跳帽</p>'
    if(e.jumper){
      jumps.set(e.jumper,find(e.jumper))
      control='<button class="pc-jump" data-jump="'+e.jumper+'" aria-pressed="false"><b>'+e.jumper+
        (e.term?' · /*END_OHMS*/ Ω':' · TX')+'</b><small>'+(e.term?'按终端位置短接':'短接才接通发送')+'</small></button>'
    }
    line.innerHTML='<div><h3><b>P'+(e.i+1)+'</b>'+esc(e.type==='uart'?'TTL 串口':e.name)+'</h3><p class="pc-position">'+
      esc([e.speed,e.voltage].filter(Boolean).join(' / '))+'</p><p>'+esc(e.jack+' · '+e.plug)+'</p></div>'+
      '<div class="pc-group">'+pins(c,p=>physical(e,e.wires[Number(p[0])-1]))+'</div>'+control
    $('pc-ports').append(line)
  }
  const notes=['限共地低压短线台架。断电检查后接线，先核对地电位。所有跳帽初始断开。']
  const some=type=>ports.some(e=>e.type===type)
  if(some('485'))notes.push('485 为半双工。按两端收发器的数据表核对 A+ 与 B- 的极性。')
  if(some('422'))notes.push('422 的 Y+、Z- 接对端接收，A+、B- 接对端发送。只在本板接收侧提供端接。')
  if(some('uart')||some('232'))notes.push('TX 接对端 RX，RX 接对端 TX。'+
    (some('232')?'RS-232 与 TTL 不可混接。':'')+
    (ports.some(e=>e.type==='uart'&&e.wires.includes('REF'))?'REF 由目标板按标注电平供电，不能用作输出。':''))
  if(model.policy)notes.push(model.policy)
  else if(ports.some(e=>e.type==='uart'&&e.txHiZ))notes.push('逻辑口撤销许可时 TX 高阻，RX 保持接收。取下 TX 跳帽可物理断开发送。')
  if(some('can'))notes.push('CAN 的 L 接 CANL，H 接 CANH。只用经典 CAN，获准后会参与应答。')
  $('pc-checks').innerHTML=notes.map(s=>'<li>'+esc(s)+'</li>').join('')

  const round=(x,y,d,fill)=>'<circle cx="'+x+'" cy="'+y+'" r="'+d/2+'" fill="'+fill+'"/>'
  const box=(x,y,a,b,fill,rx=.24)=>'<rect x="'+x+'" y="'+y+'" width="'+a+'" height="'+b+'" rx="'+rx+'" fill="'+fill+'"/>'
  const word=(x,y,text,size,color='#fff')=>'<text x="'+x+'" y="'+y+'" fill="'+color+
    '" text-anchor="middle" font-family="Consolas,monospace" font-weight="700" font-size="'+size+'">'+esc(text)+'</text>'
  const lines=(a,width,stroke)=>'<polyline fill="none" stroke="'+stroke+'" stroke-width="'+width+
    '" stroke-linecap="round" stroke-linejoin="round" points="'+a.map(p=>p.join(',')).join(' ')+'"/>'
  const ties=new Set(['J2','J3',...(profile.external5V?['J4']:[]),...ordered.map(e=>e.jack),...jumps.keys()])
  const first='#ffbd54',ring='#d5e8e1'
  function render(pin='',jump=''){
    const point=contacts.get(pin),couple=jumps.get(jump)
    const active=new Set(point?[point.p[3]]:couple?couple.pads.map(p=>p[3]):[])
    const selected=!!active.size
    const out=[box(0,0,w,h,'#115650',r),box(.35,.35,w-.7,h-.7,'#12695e',Math.max(0,r-.35))]
    for(const [x,y,d] of holes)out.push(round(x,y,d+.54,'#a1c9ba'),round(x,y,d,'#fff'))
    for(const c of parts){
      const [x,y,a,b]=c.box,m=x+a/2,n=y+b/2
      if(ties.has(c.ref)){
        out.push(box(x-.15,y-.15,a+.3,b+.3,couple===c?'#ff8e68':'#a1d1bc',.4),
          box(x,y,a,b,c.kind==='terminal'?'#0c4041':'#143038',.24))
        if(c.kind==='terminal'){
          for(const [,u,v]of c.pads){
            out.push(round(u,v-3,2.35,'#d9e0cf'),lines([[u-.72,v-2.65],[u+.72,v-3.35]],.27,'#506567'),
              box(u-1.12,v+2,2.24,2.2,'#051e22'))
          }
        }
        if(c.ref==='J2'||c.ref==='J3'||c.ref==='J4'){
          out.push(lines([[m,-1.35],[m,y-.2]],.28,'#629c90'),word(m,-2,c.ref,2.3,'#103f41'))
        }else if(jumps.has(c.ref))out.push(word(m,y-1.05,c.ref,1.82))
      }else if(c.ref==='J1'){
        out.push(box(x,y,a,b,'#cfe2e1'),box(x+.8,y+.8,a-1.5,b-1.6,'#98b9b9'),
          word(m,n-.5,'USB',2.3,'#14363c'),word(m,n+2.3,'J1',1.8,'#14363c'))
      }else if(c.kind==='button'){
        out.push(box(x,y,a,b,'#d3d9d2'),round(m,n,5,'#193537'),word(m,n+.54,c.ref,1.55))
      }else{
        out.push(box(x,y,a,b,c.kind==='led'?'#ffcb6a':c.ref.startsWith('U')?'#102c30':'#428d7d',.1))
        if(c.ref==='U1')out.push(word(m,n+.95,c.ref,2.6))
      }
    }
    if(selected){
      for(const [net,layer,width,list] of paths)if(active.has(net))
        out.push(lines(list,Math.max(.34,width),layer==='top'?'#ffad81':'#aef4ff'))
      for(const [net,x,y,d,t] of vias)if(active.has(net))out.push(round(x,y,d,'#ffab72'),round(x,y,t,'#232d30'))
    }
    for(const c of parts)for(const [n,x,y,net,d,a,b]of c.pads){
      const ref=c.ref+'.'+n,focus=active.has(net)
      if(ties.has(c.ref)){
        const action=contacts.has(ref)?'data-target="'+ref+'"':jumps.has(c.ref)?'data-pair="'+c.ref+'"':''
        out.push('<g class="'+(action?'pc-contact':'')+'" '+action+'><title>'+esc(ref+' · '+net)+'</title>',
          round(x,y,a,focus?'#ff9d7a':Number(n)===1?first:ring),round(x,y,d,'#0c242c'))
        if(pin===ref||jump===c.ref)out.push('<circle cx="'+x+'" cy="'+y+'" r="1.33" fill="none" stroke="#ffefaf" stroke-width=".32"/>')
        out.push('</g>')
      }else if(c.ref!=='J1'&&c.kind!=='button'||focus){
        const col=focus?'#ffb48e':'#7caa98'
        out.push(d?round(x,y,a,col):box(x-a/2,y-b/2,a,b,col,.05))
      }
    }
    for(const e of ordered){
      const c=find(e.jack),x=(c.pads[0][1]+c.pads.at(-1)[1])/2
      const on=point?.c===c||!!jump&&e.jumper===jump
      out.push(lines([[x,h+.25],[x,h+1.95]],.32,'#47786e'),
        word(x,h+4.7,'P'+(e.i+1)+' / '+e.jack,2.6,on?'#a73a13':'#134c4b'),
        word(x,h+7.65,e.type==='uart'?'TTL':e.name,2.22,on?'#a73a13':'#134c4b'))
    }
    $('pc-art').innerHTML='<svg role="group" aria-label="PCB 元件面与接头位置" viewBox="-.4 -4.8 '+(w+3.9)+' '+(h+13.6)+'" xmlns="http://www.w3.org/2000/svg">'+out.join('')+'</svg>'
    for(const b of document.querySelectorAll('#pinout [data-pin],#pinout [data-jump]')){
      b.setAttribute('aria-pressed',String(b.dataset.pin===pin||b.dataset.jump===jump))
    }
    if(!selected){
      status.textContent='点选脚号或跳帽，在板上定位'
      extra.textContent='橙线表示顶层，浅蓝线表示底层。只显示所选网络，未画整面覆铜。'
      return
    }
    const label=point?pin+' · '+point.word+'　'+point.p[3]:jump+'　'+[...active].join(' / ')
    const members=parts.flatMap(c=>c.pads.filter(p=>active.has(p[3])).map(p=>c.ref+'.'+p[0]))
    const q=point?.p
    const at=point?'　左下原点 X '+q[1].toFixed(2)+' / Y '+(h-q[2]).toFixed(2)+' mm':''
    status.textContent=label+at
    extra.textContent='关联 '+members.length+' 个焊盘　'+members.slice(0,11).join('、')+(members.length>11?' 等':'')+
      (active.has('GND')?'。未画地平面。':couple?'。仅示意跳帽两端，实物状态需检查。':'')
  }
  $('pc-ports').addEventListener('click',e=>{
    const b=e.target.closest('button')
    if(b)render(b.dataset.pin,b.dataset.jump)
  })
  $('pc-j2').addEventListener('click',e=>{
    const b=e.target.closest('[data-pin]')
    if(b)render(b.dataset.pin)
  })
  $('pc-art').addEventListener('click',e=>{
    const g=e.target.closest('.pc-contact')
    if(g)render(g.dataset.target,g.dataset.pair)
  })
  $('pc-reset').onclick=()=>render()
  $('goPin').onclick=()=>{page('pinout');$('pinout').scrollIntoView({block:'start'})}
  $('pc-print').onclick=()=>window.print()
  window.addEventListener('beforeprint',()=>render())
  if(location.hash==='#pinout')page('pinout')
  render()
})()
