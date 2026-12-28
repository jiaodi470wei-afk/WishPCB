const $=id=>document.getElementById(id)
const {profile,tasks}=model
const ports=profile.ports,ordered=[...ports].sort((a,b)=>a.slot-b.slot)
const esc=text=>String(text).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const name=e=>'P'+(e.i+1)+' '+e.name
const who=e=>e.type==='can'?'bxCAN':'USART'+e.controller
const physical=(e,k)=>e.type==='422'?({Y:'Y+',Z:'Z−',A:'A+',B:'B−'})[k]||k:e.type==='485'?({A:'A+',B:'B−'})[k]||k:k
const note=(node,value,warn)=>{
  node.className=warn?'warn':'quiet'
  node.textContent=value
}
function page(key){
  document.body.classList.toggle('pin-active',key==='pinout')
  for(const b of document.querySelectorAll('nav button')){
    const on=b.dataset.page===key
    b.setAttribute('aria-pressed',String(on))
    $(b.dataset.page).hidden=!on
  }
}
for(const button of document.querySelectorAll('nav button'))button.onclick=()=>page(button.dataset.page)
$('version').textContent=model.id+'　/　'+profile.key
$('title').textContent=ports.length+' 口通信板 · 首板联调'
$('desc').textContent=[profile.mcu,model.width+' × '+model.height+' mm',model.layer+' 层','R'+model.radius,model.components+' 个元件'].join('　/　')
for(const e of ordered){
  const tab=document.createElement('button')
  const card=document.createElement('article')
  tab.innerHTML=esc(name(e))+'<span>'+esc(e.jack)+' · '+esc(e.wires.length)+' 脚</span>'
  tab.onclick=()=>{card.focus({preventScroll:true});card.scrollIntoView({block:'center'})}
  $('strip').append(tab)
  const jumper=!e.jumper?'无端接或 TX 跳帽':e.term?e.jumper+' · 120 Ω 默认断开':e.jumper+' · TX 默认断开'
  const options=[e.plug,e.part==='3V3'?'3.3 V 直连 · 串联 100 Ω':e.part,e.speed,e.voltage].filter(Boolean)
  card.className='port'
  card.tabIndex=-1
  card.innerHTML='<div class="flex"><strong>'+esc(name(e))+'　<em>'+esc(e.jack)+'</em></strong><span class="pill">'+esc(jumper)+'</span></div>'+
    '<p>'+esc(options.join('　/　'))+'</p><div class="sockets">'+e.wires.map((s,i)=>'<div class="pad"><small>'+esc(e.jack)+'.'+(i+1)+'</small><b>'+esc(physical(e,s))+'</b></div>').join('')+
    '</div><p>'+esc(e.desc)+'</p><p class="link"><code>'+esc(who(e))+'</code>　TX '+esc(e.tx)+'　RX '+esc(e.rx)+
    (e.en?'　'+(e.hwSilent?'静默':'使能')+' '+esc(e.en):'')+(e.led?'　灯 D'+(11+e.i):'')+'</p>'
  $('cards').append(card)
}
const swdPads=model.map.parts.find(c=>c.ref==='J2').pads
$('setup').textContent='J1 接 USB-B 数据线。J2 的 1 脚在'+(swdPads[0][1]>swdPads[1][1]?'右':'左')+'侧，从 1 脚起依次为 3V3 参考、SWDIO、SWCLK、GND、NRST。J3 为 BOOT，正常运行断开。SW1 复位。参考电压不能接下载器的供电输出。'
$('arm').textContent=(profile.keyPin?'连接电脑后按一下 SW2，5 秒内点允许发送。再按一次撤销。':'本版无 SW2，仅在电脑端确认。')+
  '所有端口共享许可，心跳中断 '+profile.idleMs+' ms 后自动撤销。'+(ports.some(e=>e.type==='uart')?'/*TTL_IDLE*/':'')
$('stock').tBodies[0].innerHTML=model.accessories.map(a=>'<tr>'+a.slice(0,5).map((s,i)=>'<td>'+
  (i===1&&a[5]?'<a rel="noreferrer" target="_blank" href="'+esc(a[5])+'">'+esc(s)+'</a>':esc(s))+'</td>').join('')+'</tr>').join('')

const inputs=[
  ['declared','配置声明 mA',0,500],['startup','配置前稳态 mA',0,2000],['active','USB 运行 mA',0,2000],
  ['vin','U2 输入 V',0,10],['vout','U2 输出 V',0,10],['load','3V3 负载 mA',0,2000],['ta','环境温度 ℃',-50,150]
]
$('readings').innerHTML=inputs.map(([k,label,lo,hi])=>'<label>'+label+'<input placeholder="待测" id="'+k+'" type="number" step="any" min="'+lo+'" max="'+hi+'"></label>').join('')
$('tasks').innerHTML=tasks.map(([title,text])=>'<label class="check"><input type="checkbox"><span><strong>'+esc(title)+'</strong><small>'+esc(text)+'</small></span></label>').join('')
const marks=()=>Array.from(document.querySelectorAll('#tasks input'),n=>n.checked)
function count(){
  $('count').textContent=marks().filter(Boolean).length+' / '+tasks.length+' 项人工确认'
}
function values(){
  return Object.fromEntries(inputs.map(([k])=>[k,$(k).validity.badInput?NaN:$(k).value===''?null:$(k).valueAsNumber]))
}
function updateHeat(){
  try{
    const s=electricalReview(values())
    const text=[s.watts!=null?'U2 估算损耗 '+s.watts.toFixed(3)+' W。':'',
      s.tj!=null?'粗估结温 '+s.tj.toFixed(1)+' ℃。':'',
      s.missing.length?'还有 '+s.missing.length+' 项未填，尚不能判断供电余量。':'',
      !s.issues.length&&!s.missing.length?'本页粗估未触发预警，仍需确认峰值电流、挂起功耗、实际温升和 USB 取电限制。':'',...s.issues].join('')
    note($('heat'),text,!!s.issues.length)
    return text
  }catch(e){note($('heat'),e.message,true)}
}
$('tasks').onchange=count
$('readings').oninput=updateHeat
count()
updateHeat()

const rateInput=(e,k,label,n,lo,hi,step='any')=>'<td><input id="'+k+e.i+'" aria-label="'+esc(name(e))+' '+label+'" value="'+n+'" type="number" min="'+lo+'" max="'+hi+'" step="'+step+'"></td>'
function reset(){
  $('rates').innerHTML=ports.map(e=>{
    const can=e.type==='can'
    return '<tr><td>'+esc(name(e))+'<br><small>'+esc(e.speed)+'</small></td>'+rateInput(e,'b','字节',8,can?0:1,can?8:32,1)+
      rateInput(e,'r','接收',can?50:10,0,1e6)+rateInput(e,'t','发送',1,0,1e6)+'<td>'+
      (can?'<select aria-label="CAN 帧格式" id="canFormat"><option value="std">11 位</option><option value="ext">29 位</option></select>':esc(e.format))+
      '</td><td id="usage'+e.i+'"></td></tr>'
  }).join('')
  traffic()
}
function rows(){
  return ports.map(e=>({rx:$('r'+e.i).valueAsNumber,tx:$('t'+e.i).valueAsNumber,bytes:$('b'+e.i).valueAsNumber,
    extended:e.type==='can'&&$('canFormat').value==='ext'}))
}
const pct=x=>(100*x).toFixed(2)+'%'
function traffic(){
  try{
    const t=estimateTraffic(profile,rows())
    for(const key of ['up','down']){
      const part=t[key]/t.capacity,cls=part>=1?'over':''
      $(key).innerHTML='<b class="'+cls+'">'+pct(part)+'</b><span class="track"><i class="'+cls+'" style="width:'+Math.min(100,100*part)+'%"></i></span>'+
        '<span class="num">'+t[key].toFixed(1)+' / '+t.capacity+' B/s</span>'
    }
    for(const [i,w]of t.wires.entries()){
      $('usage'+i).className=w.fraction>=1?'over':''
      $('usage'+i).innerHTML='<b>'+pct(w.fraction)+'</b><br><small>'+(w.combined?'共享总线':'较忙方向')+'</small>'
    }
    const warnings=[]
    if(t.up>=t.capacity)warnings.push('电脑接收链路')
    if(t.down>=t.capacity)warnings.push('电脑下发链路')
    t.wires.forEach((w,i)=>{if(w.fraction>=1)warnings.push(name(ports[i]))})
    note($('result'),warnings.length?warnings.join('、')+' 的估算占用已达或超过 100%，请降低频率或帧长。':
      '估算占用最高为 '+pct(t.peak)+'。须为突发流量、主控执行和主机调度留余量，实测时留意错误和丢包计数。',!!warnings.length)
    $('explain').textContent='主机侧 '+profile.baud+' 8N1，每个方向理论上限 '+t.capacity+' B/s。每 '+t.pulseMs+
      ' ms 计一次心跳和回复，分别为 19 和 29 字节。上行事件在数据外加 13 字节，下行发送指令加 7 字节，CAN 每条额外加 5 字节。'
    return t
  }catch(e){
    for(const e of ports)$('usage'+e.i).textContent='—'
    for(const k of ['up','down'])$(k).textContent='—'
    note($('result'),e.message,true)
  }
}
$('rates').oninput=traffic
$('reset').onclick=reset
reset()
$('print').onclick=()=>window.print()
$('download').onclick=()=>{
  const summary=updateHeat(),t=traffic()
  if(!summary){$('readings').querySelector(':invalid')?.reportValidity();return}
  if(!t){page('traffic');$('rates').querySelector(':invalid')?.reportValidity();return}
  const data=values(),done=marks()
  const records=[['工程',model.id,'配置码',profile.key],['导出时间 UTC',new Date().toISOString()],['供电实测','读数'],
    ...inputs.map(([k,title])=>[title,data[k]??'待测']),['试算',summary],[],
    ['项目','人工确认','方法'],...tasks.map(([k,desc],i)=>[k,done[i]?'人工勾选合格':'待测',desc]),[],
    ['流量试算','每次字节','接收次数/秒','发送次数/秒','格式','物理口占用'],
    ...rows().map(({rx,tx,bytes,extended},i)=>[name(ports[i]),bytes,rx,tx,ports[i].format||(extended?'29 位':'11 位'),pct(t.wires[i].fraction)]),
    ['上行 B/s',t.up],['下行 B/s',t.down],['单向理论上限 B/s',t.capacity]]
  const text='\ufeff'+records.map(r=>r.map(s=>'"'+String(s).replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n'
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}))
  a.download='WishPCB-'+profile.key+'-bench.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
