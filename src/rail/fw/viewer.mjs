const $=id=>document.getElementById(id)
const p=profile, colors=['#5ae0c3','#8cb5ff','#ffc277','#f18da2','#c1a5ff','#c4eb73','#65d9f9','#e9e7ed']
const labels={DEMO:'示例 · 合成数据',FILE_DEMO:'示例 · 文件',FILE:'本地文件',LIVE:'实时数据',ARMED:'布防采样',SAVED:'板载保存',REPLAY:'板载读回',IDLE:'等待设备'}
let frames=[],source='IDLE',cursor=0,trigger=-1,metric='mA',follow=true,axis=null,omitted=0
let port,reader,task,bound=false,busy='',writing=false,pending,drop=false,timeout
const channels=p.io.map(()=>true),cells=[],modes=[...document.querySelectorAll('[data-mode]')]
const pretty=(n,d=3)=>n.toFixed(d).replace(/(\.\d*?[1-9])0+$|\.0+$/,'$1')
const atTime=t=>t-(frames[trigger]?.us??0)
const nominal=(a,key)=>key==='V'?a.mV/1000:key==='mA'?a.mA:a.mV*a.mA/1000
const tell=(message,err=false)=>{$('notice').textContent=message;$('notice').classList.toggle('error',err)}
const label=(node,text)=>{node.textContent=text;return node}
$('device').textContent=p.mcu+'  /  '+p.key
$('foot').textContent=p.channels+' 路 · '+p.rate+' 组/秒 · '+p.baud+' 8N1'
$('limits').textContent='欠压低于标称电压的 '+p.underPct+'%，电流告警达到量程的 '+p.overPct+'%。每路量程以本版设计表为准。'
$('memory').textContent=p.record?'布防将写入专用存储器。先采 '+p.pre+' 帧，保留一次触发及其后 '+p.post+' 帧，提示已保存再断电。读回须使用同版配置。实时监测不写入。':'本版仅实时监测。'
$('read').hidden=$('arm').hidden=!p.record
$('ratio').checked=p.channels>1
for(const [i,c] of p.io.entries()){
  const ch='CH'+(i+1),button=label(document.createElement('button'),ch+' · '+c.mV/1000+' V')
  button.style.setProperty('--rail',colors[i])
  button.setAttribute('aria-pressed','true')
  button.onclick=()=>{
    if(channels[i]&&channels.filter(Boolean).length===1)return
    channels[i]=!channels[i]
    button.classList.toggle('off',!channels[i])
    button.setAttribute('aria-pressed',String(channels[i]))
    paint()
  }
  $('legend').append(button)
  const row=$('rows').insertRow(),tag=document.createElement('span')
  tag.className='channel'
  const line=document.createElement('i')
  line.className='line'
  line.style.setProperty('--rail',colors[i])
  tag.append(line,ch)
  row.insertCell().append(tag)
  label(row.insertCell(),c.mV/1000+' V / '+c.mA+' mA')
  const data=Array.from({length:7},()=>row.insertCell())
  const flag=document.createElement('span')
  row.insertCell().append(flag)
  row.title=c.part+' · '+c.mOhm+' mΩ · 步进 '+c.stepUa+' µA'
  cells.push({row,data,flag})
}
function controls(){
  const online=port&&bound
  $('port').classList.toggle('ok',!!online)
  $('port').textContent=online?'已匹配':port?'核对中':'未连接'
  $('connect').textContent=port?'断开串口':'连接串口'
  $('connect').disabled=!('serial' in navigator)||writing||busy==='saving'
  for(const id of ['live','arm','read'])$(id).disabled=!online||!!busy||writing
  $('stop').disabled=!online||!['live','armed','busy'].includes(busy)||writing
  $('load').disabled=$('example').disabled=!!busy
  $('save').disabled=$('csv').disabled=!frames.length
  $('jump').hidden=trigger<0
  label($('origin'),labels[source])
  $('origin').classList.toggle('demo',source.includes('DEMO'))
}
function view(result,kind,message){
  ;({frames,trigger}=result)
  omitted=0
  source=kind
  follow=trigger<0
  cursor=follow?Math.max(0,frames.length-1):trigger
  tell(message)
  controls()
  paint()
}
function readings(){
  const f=frames[cursor]
  label($('position'),f?(atTime(f.us)/1e6).toFixed(4)+' s':'— s')
  $('cursor').max=Math.max(0,frames.length-1)
  $('cursor').value=cursor
  $('end').setAttribute('aria-pressed',String(follow))
  label($('frame'),f?'#'+f.seq+'   ·   '+(cursor+1)+' / '+frames.length+' 帧':'未采样')
  const incomplete=frames.at(-1)
  const gaps=incomplete?.gaps??0,clips=incomplete?.values.reduce((a,v)=>a+v.clips,0)??0
  label($('stats'),[omitted?'已移出 '+omitted+' 帧':'',gaps?'有 '+gaps+' 处断帧':'',clips?'疑似饱和 '+clips+' 次':'',
    '截至游标'+(gaps||clips?'，积分不完整':'')].filter(Boolean).join(' · '))
  $('stats').classList.toggle('warn',!!(gaps||clips))
  for(const [i,{row,data,flag}] of cells.entries()){
    const v=f?.values[i]
    const items=v?[v.V.toFixed(p.io[i].busUv===4000?3:5),pretty(v.mA,4),pretty(v.mW,3),pretty(v.peakMa,4),pretty(v.peakMw,3),v.mAh.toFixed(6),(v.Wh*1000).toFixed(6)]:[]
    data.forEach((el,n)=>label(el,items[n]??'—'))
    const hot=[v?.under&&'欠压',v?.over&&'电流告警',v?.clip&&'饱和',v?.limit&&'越额'].filter(Boolean).join(' / ')
    row.classList.toggle('trip',!!hot)
    flag.className='tag'+(hot?' hot':'')
    label(flag,v?hot||'区间内':'—')
  }
}
function range(){
  const last=frames.length-1,span=+($('zoom').value)*1e6
  if(!span||frames[last].us-frames[0].us<=span)return [0,last]
  const maxLeft=frames[last].us-span
  const t=Math.max(frames[0].us,Math.min(maxLeft,frames[cursor].us-span/2))
  let a=0,b=last
  while(a<last&&frames[a].us<t)a++
  while(b>a&&frames[b].us>t+span)b--
  return [a,b]
}
function paint(){
  readings()
  modes.forEach(el=>el.setAttribute('aria-pressed',String(metric===el.dataset.mode)))
  const cv=$('wave'),w=cv.clientWidth,h=cv.clientHeight,k=window.devicePixelRatio||1
  if(w<100||!h)return
  if(cv.width!==Math.round(w*k)||cv.height!==Math.round(h*k)){cv.width=Math.round(w*k);cv.height=Math.round(h*k)}
  const ctx=cv.getContext('2d')
  ctx.setTransform(k,0,0,k,0,0)
  ctx.clearRect(0,0,w,h)
  if(!frames.length){axis=null;label($('duration'),'');return}
  const [a,b]=range(),lo=frames[a].us,hi=frames[b].us
  const l=w<500?53:72,r=w-14,top=26,end=h-31,span=Math.max(1,hi-lo)
  const ratio=$('ratio').checked
  const scale=p.io.map(c=>ratio?100/nominal(c,metric):1)
  const val=(j,i)=>frames[j].values[i][metric]*scale[i]
  const active=p.io.map((_,i)=>i).filter(i=>channels[i])
  let max=0,min=0
  for(const i of active){
    max=Math.max(max,nominal(p.io[i],metric)*scale[i])
    for(let j=a;j<=b;j++){const z=val(j,i);max=Math.max(max,z);min=Math.min(min,z)}
  }
  if(min<0)min*=1.05
  max*=1.07
  const x=j=>lo===hi?(l+r)/2:l+(frames[j].us-lo)*(r-l)/span
  const y=n=>end-(n-min)/(max-min)*(end-top)
  axis={lo,hi,l,r,a,b}
  const line=(x0,y0,x1,y1,color,dash=[])=>{
    ctx.beginPath();ctx.setLineDash(dash);ctx.strokeStyle=color;ctx.lineWidth=1
    ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke()
  }
  const unit=ratio?'%':metric
  label($('duration'),pretty((hi-lo)/1e6)+' s · '+(b-a+1)+' 帧 · '+unit)
  ctx.font='12px Consolas, monospace'
  ctx.fillStyle='#a7bed0';ctx.textAlign='right'
  for(let n=0;n<=4;n++){
    const z=min+(max-min)*n/4
    line(l,y(z),r,y(z),'#2b4258')
    ctx.fillText(pretty(z,max<10?2:1),l-9,y(z)+4)
  }
  const count=w<500?3:Math.min(10,Math.floor((r-l)/95))
  ctx.textAlign='center'
  for(let j=0;j<=count&&j<=b-a;j++){
    const d=Math.min(count,b-a)||1,xx=l+(r-l)*j/d
    line(xx,top,xx,end,'#223b51')
    ctx.fillText(pretty(atTime(lo+(hi-lo)*j/d)/1e6,3)+'s',Math.min(w-26,xx),end+21)
  }
  for(const i of active){
    ctx.strokeStyle=colors[i];ctx.lineWidth=1.85;ctx.setLineDash([])
    ctx.beginPath()
    // Retain both extrema in a single pixel column, including narrow pulses.
    for(let j=a;j<=b;){
      let k=j,m=j,n=j
      while(k<b&&!frames[k+1].gap&&Math.floor(x(k+1))===Math.floor(x(j))){
        k++
        if(val(k,i)<val(m,i))m=k
        if(val(k,i)>val(n,i))n=k
      }
      if(j===a||frames[j].gap)ctx.moveTo(x(j),y(val(j,i)))
      else ctx.lineTo(x(j),y(val(j,i)))
      if(k>j)for(const u of [Math.min(m,n),Math.max(m,n),k])ctx.lineTo(x(u),y(val(u,i)))
      j=k+1
    }
    ctx.stroke()
  }
  if(trigger>=a&&trigger<=b){
    const t=x(trigger)
    line(t,top,t,end,'#ffbb75',[5,4])
    ctx.fillStyle='#ffbe79'
    ctx.fillText('触发',Math.min(w-26,t),16)
  }
  line(x(cursor),top,x(cursor),end,'#deedf7a0',[2,3])
  for(const i of active){
    ctx.beginPath();ctx.arc(x(cursor),y(val(cursor,i)),4,0,Math.PI*2)
    ctx.fillStyle=colors[i];ctx.fill();ctx.strokeStyle='#142738';ctx.lineWidth=1;ctx.setLineDash([]);ctx.stroke()
  }
}
function seek(to,tail=false){
  cursor=Math.max(0,Math.min(to,frames.length-1));follow=tail;paint()
}
$('wave').onpointerdown=e=>{
  if(!axis)return
  const {l,r,lo,hi,a,b}=axis,px=e.clientX-$('wave').getBoundingClientRect().left
  const tt=lo+(hi-lo)*(px-l)/(r-l)
  let j=a
  while(j<b&&frames[j].us<tt)j++
  if(j>a&&tt-frames[j-1].us<frames[j].us-tt)j--
  seek(j)
}
modes.forEach(el=>el.onclick=()=>{metric=el.dataset.mode;paint()})
$('ratio').onchange=$('zoom').onchange=paint
$('cursor').oninput=()=>seek(+$('cursor').value)
$('jump').onclick=()=>seek(trigger)
$('end').onclick=()=>seek(frames.length-1,true)
window.addEventListener('resize',paint)
function download(content,type,ext){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([content],{type}))
  a.download=['WishPCB',source,p.key,Date.now()].join('-')+'.'+ext
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),6000)
}
$('csv').onclick=()=>download(csvOf(frames,p,source,trigger),'text/csv;charset=utf-8','csv')
$('save').onclick=()=>download(packLog(frames,p,source.includes('DEMO'),trigger),'text/plain','wpr')
$('load').onclick=()=>$('file').click()
$('file').onchange=async e=>{
  const f=e.target.files[0];e.target.value=''
  if(!f||busy)return
  try{
    if(f.size>8e6)throw Error('文件大于 8 MB')
    const data=unpackLog(await f.text(),p)
    if(!busy)view(data,data.demo?'FILE_DEMO':'FILE','文件校验通过，累计量从本窗口开始计算。')
  }catch(err){tell(err.message,true)}
}
function demo(){
  view(simulated(p),'DEMO','合成波形用于操作演示，未读取实板。点击曲线查看任意时刻的读数。')
}
$('example').onclick=demo


let renderTimer=0
function schedule(){
  if(!renderTimer)renderTimer=setTimeout(()=>{renderTimer=0;controls();paint()},90)
}
function expire(ms,msg){
  clearTimeout(timeout)
  timeout=setTimeout(()=>{
    pending=null
    bound=false
    busy=''
    tell(msg+'。请确认设备状态后断开重连。',true)
    controls()
  },ms)
}
function finish(){
  clearTimeout(timeout)
  pending=null
  busy=''
  controls()
  paint()
}
function receive(line){
  if(!line)return
  if(line.startsWith('WPRAIL ')||line.startsWith('BUSY ')){
    if(line!=='WPRAIL 1 '+p.key&&line!=='BUSY '+p.key){
      bound=false;finish()
      tell('设备配置不匹配，已停用控制。请打开这块板对应的 rail.html。',true)
      return
    }
    bound=true
    finish()
    if(line.startsWith('BUSY ')){
      busy='busy'
      view({frames:[],trigger:-1},'LIVE','')
      tell('设备正在运行。可停止后重新采样，或等待保存完成再读回。')
    }else tell('匹配成功。点击实时监测可开始读取。'+(p.record?'布防将写入板载存储器。':''))
    return
  }
  if(!bound)return
  if(line.startsWith('ERR ')){
    const error=line.slice(4)
    const messages={MEMORY:'存储器未响应',STORE:'写入或回读校验失败',EMPTY:'没有匹配的完整记录',RATE:'扫描超时，请降低更新频率',
      BUS:'测量总线未能释放',CRC:'记录校验失败',UART:'串口接收错误',TX:'设备发送超时',CMD:'指令不适用'}
    finish()
    tell('设备报错 · '+(messages[error]??(/^CH[0-9A-F]{2}$/.test(error)?error+' 监测器未就绪或读取失败':'未知错误')),true)
    return
  }
  if(line==='STOP'){
    finish()
    tell('已停止。当前窗口可导出。')
    return
  }
  if(line==='LIVE '+p.key||p.record&&line==='ARMED '+p.key){
    busy=line.startsWith('ARMED')?'armed':'live'
    clearTimeout(timeout)
    view({frames:[],trigger:-1},busy.toUpperCase(),busy==='armed'?'正在布防，预采集完成后等待一次越限。':'正在接收。实时模式不会写入板载存储器。')
    expire(5000,'未收到采样帧')
    return
  }
  if(line.startsWith('REPLAY ')){
    busy='replay'
    pending={meta:recordMeta(line,p),frames:[]}
    tell('正在读回并逐帧校验。')
    expire(15000,'读回超时')
    controls()
    return
  }
  if(line==='DONE'&&busy==='replay'&&pending){
    const data=verifiedWindow(pending.frames,pending.meta,p),id=pending.meta.generation
    finish()
    view({frames:data,trigger:p.pre},'REPLAY','已读回第 '+id+' 次记录，完整性校验通过。')
    return
  }
  if(line==='SAVING'&&p.record){
    busy='saving'
    expire(30000,'未收到保存结果')
    tell('正在写入并回读校验，请保持供电。')
    controls()
    return
  }
  if(line.startsWith('SAVED ')){
    const meta=recordMeta(line,p)
    finish()
    if(source!=='ARMED'){tell('设备已提示保存，请点击读回核验。');return}
    try{
      const window=verifiedWindow(frames.slice(-p.frames),meta,p)
      view({frames:window,trigger:p.pre},'SAVED','已保存第 '+meta.generation+' 次记录，串口窗口与板载 CRC32 一致。')
    }catch{tell('设备已提示保存，串口窗口不完整。请点击读回上次记录。',true)}
    return
  }
  if(line.startsWith('@')){
    if(busy==='replay'){
      if(!pending||pending.frames.length>=p.frames)throw Error('记录长度超限')
      pending.frames.push(decodePacket(line,p))
      expire(5000,'读回超时')
    }else if(['armed','live','busy'].includes(busy)){
      const f=accumulate(decodePacket(line,p),frames.at(-1),p)
      frames.push(f)
      if(frames.length>60000){
        frames.shift();omitted++
        cursor=Math.max(0,cursor-1)
        if(trigger>=0)trigger--
      }
      if(follow)cursor=frames.length-1
      if(busy==='armed'&&trigger<0&&(omitted+frames.length)>p.pre&&(f.low||f.high)){
        trigger=frames.length-1
        tell('已捕获越限，等待后续帧和保存确认。')
      }
      expire(5000,'采样数据超时')
      schedule()
    }
    return
  }
  throw Error('收到未知数据')
}
function onLine(line){
  try{receive(line)}
  catch(err){
    if(busy==='replay'||busy==='saving'||busy==='command'){bound=false;finish()}
    tell(err.message+'，已拒绝该数据。',true)
  }
}
async function reading(device){
  const decoder=new TextDecoder()
  let rest=''
  try{
    reader=device.readable.getReader()
    for(;;){
      const {value,done}=await reader.read()
      if(done)break
      rest+=decoder.decode(value,{stream:true})
      const parts=rest.split('\n');rest=parts.pop()
      for(const part of parts)onLine(part.replace(/\r$/,''))
      if(rest.length>256)throw Error('串口数据格式不符')
    }
  }catch(err){if(!drop)tell('串口已中断，'+err.message,true)}
  finally{
    reader?.releaseLock();reader=null
    if(!drop){
      bound=false;finish()
      try{await device.close()}catch{}
      if(device===port)port=null
      tell('串口已中断，保留此前的窗口。',true)
      controls()
    }
  }
}
async function write(command){
  if(writing||!port?.writable||command!=='?'&&!bound)return
  writing=true
  if(command!=='?'){busy='command';expire(15000,'设备未应答')}
  else expire(4000,'没有收到匹配码')
  controls()
  let writer
  try{
    writer=port.writable.getWriter()
    await writer.write(new TextEncoder().encode(command))
  }catch(err){bound=false;finish();tell('发送失败，'+err.message,true)}
  finally{writer?.releaseLock();writing=false;controls()}
}
$('connect').onclick=async()=>{
  $('connect').disabled=true
  try{
    if(port){
      drop=true
      await reader?.cancel()
      await task
      try{await port.close()}finally{port=null;bound=false;finish()}
      tell('已断开。断开串口不会停止独立运行的设备。')
    }else{
      const device=await navigator.serial.requestPort()
      await device.open({baudRate:p.baud,bufferSize:32768})
      port=device;drop=false
      task=reading(device)
      tell('正在核对设备匹配码。')
      await write('?')
    }
  }catch(err){tell(err.name==='NotFoundError'?'未选择串口。':'串口操作失败，'+err.message,true)}
  finally{controls()}
}
$('live').onclick=()=>write('L')
$('arm').onclick=()=>write('A')
$('stop').onclick=()=>write('X')
$('read').onclick=()=>write('D')
demo()
if(!('serial'in navigator))label($('port'),'请用桌面版 Edge 或 Chrome')
