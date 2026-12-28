const $=id=>document.getElementById(id)
const ports=design.ports, nodes=[]
const MAX=20000, VISIBLE=250
let demo=false,session=null,busy=false,info={},stopPending=false
// The firmware reports a port and bytes, but no request ID. Permit one
// outstanding command per port. Observations are not transaction receipts.
const uncertainPorts=new Set()
const portNames=set=>[...set].sort((a,b)=>a-b).map(n=>'P'+n).join('、')
function resetFields(){
  $('data').value=$('canid').value=''
  $('format').value='std'
}
function unknown(s,port){
  const affected=port?[port]:[...s.pending.keys()]
  if(!affected.length)return
  for(const n of affected){
    s.pending.delete(n)
    uncertainPorts.add(n)
  }
  resetFields()
  $('pendingNote').textContent=portNames(uncertainPorts)+' 发送结果未确认，部分或全部报文可能已发出。请核对对端记录，避免重复发送。'
  $('uncertain').hidden=false
  sync()
}
function confirmTx(s,r){
  const job=s.pending.get(r.port)
  if(!job)return false
  const bytes=sendBody(ports[r.port-1],r.bytes,r.id,r.format==='EXT')
  if(job.payload.length!==bytes.length||job.payload.some((x,i)=>x!==bytes[i]))return false
  s.pending.delete(r.port)
  sync()
  return true
}
let stream=[],start=0,seq=null,lost=0,invalid=0,all=0,paused=null,dirty=true,lastAction=0
const key=Array.from(design.key,s=>s.charCodeAt(0))
const pulse=Math.min(400,Math.floor(design.idleMs/4))
const tag=(el,txt,cls='')=>{
  const a=document.createElement(el)
  a.textContent=txt
  if(cls)a.className=cls
  return a
}
function explain(msg,warn=false){
  $('notice').textContent=msg
  $('banner').dataset.warn=warn?'1':'0'
}
const receiveHint=design.keyPin?'按一下 SW2，5 秒内点「允许发送」。':'此版无许可键，点「允许发送」即许可全部端口。'
function sync(){
  const connected=!!session,ready=!!session?.matched&&!session.closing&&!stopPending&&!document.hidden&&info.linked&&performance.now()-session.last<design.idleMs
  const operational=ready&&!session.needsQuiet&&!info.fault&&!(info.can&4)&&$('uncertain').hidden
  const canArm=operational&&!info.armed&&(!design.keyPin||info.permit)
  $('state').textContent=demo?'离线示例':connected?(stopPending?'撤销中':ready?'已连接':document.hidden?'后台暂停':'核对配置中'):'未连接'
  $('state').dataset.demo=demo?'1':'0'
  $('state').dataset.live=ready?'1':'0'
  $('connect').textContent=connected?'断开设备':'连接设备'
  $('connect').disabled=busy||!!session?.disconnect
  $('acknowledge').disabled=!!(connected&&(info.armed||session.needsQuiet||stopPending||session.closing))
  $('demo').disabled=busy||connected
  $('demo').textContent=demo?'退出示例':'离线示例'
  $('allow').disabled=!canArm||stopPending
  $('stop').disabled=!connected||!session.matched||stopPending
  const pending=session?.pending,waiting=pending?.has(+$('target').value)
  $('submit').disabled=!operational||!info.armed||!info.ready||stopPending||!!waiting
  $('submit').textContent=waiting?'等待回报':'发送一次'
  $('lock').textContent=demo?'示例数据':stopPending?'等待撤销确认':!connected?'未连接':!ready||session.needsQuiet?'状态待核对':info.armed?(info.ready?'已许可':'准备中'):info.permit?'按键已确认':'只听'
  $('lock').dataset.open=ready&&info.armed?'1':'0'
  $('txHelp').textContent=uncertainPorts.size?'请先核对未确认的发送。':pending?.size?'等待 '+portNames(pending.keys())+' 发送回报。可随时撤销全部端口。':demo?'示例模式不访问串口。':ready&&info.armed?'许可对所有端口生效，撤销后请等待设备确认。':receiveHint
  $('clock').textContent=demo?'DEMO  /  10.0 s':ready?'UPTIME  /  '+(info.ms/1000).toFixed(1)+' s':''
  const errs=(info.errors||0)+(info.host||0)+invalid,fail=info.failed||0
  $('loss').textContent='错误 '+errs+'　序号缺口 '+lost+'　上行丢弃 '+(info.lost||0)+'　发送异常 '+fail
  const bus=info.can?(' · CAN ESR 0x'+hex(info.can)):''
  if(info.fault||info.can&4)explain('CAN 未就绪或总线关闭，请核对线路、位速率和应答节点。'+bus,true)
  else if(ready&&performance.now()-lastAction>3500){
    explain((info.armed?'发送已许可，请留意线路上其他节点。':info.permit?'按键已确认，可在窗口内允许发送。':'正在监听，单击端口卡片筛选记录。')+bus,!!(info.can&3))
  }
}
function describe(e){
  if(e.type==='uart')return e.voltage+' · J'+(e.i+21)+' 接通 TX'
  if(e.type==='232')return 'RS-232 电平 · TX 与对端 RX 交叉'
  return (e.type==='485'?'半双工':e.type==='422'?'全双工 · RX':'标准与扩展帧')+
    (e.term?' · J'+(e.i+21)+' 接入 /*END_OHMS*/ Ω':' · 无板载终端')
}
function build(){
  $('ports').style.setProperty('--count',ports.length)
  $('identity').textContent=design.mcu+'  /  '+design.key+'  /  '+design.baud+' 8N1'
  $('warning').textContent='仅共地低压台架。'+(ports.some(e=>e.type==='uart')?'/*TTL_POLICY*/':'')+
    (ports.some(e=>e.type==='can')?'CAN 许可发送后将参与应答。':'')+'心跳中断 '+design.idleMs+' ms 后固件撤销许可。长时间后台挂起可能断联。'
  for(const e of ports){
    const i=e.i,id='P'+(i+1),title=id+' · '+e.name
    for(const s of ['filter','target'])$(s).add(new Option(title,i+1))
    const el=tag('button','','endpoint')
    el.style.setProperty('--color','var(--p'+i+')')
    const head=tag('span','','head')
    head.append(tag('b',id,'id'),tag('span',e.name),tag('span',e.speed,'rate'))
    const pins=tag('span','J'+(11+i)+'  ','pin')
    e.wires.forEach(w=>pins.append(tag('b',w)))
    const stat=tag('span','','stat'),rx=tag('b',0),tx=tag('b',0),wave=tag('span','','wave')
    const bars=Array.from({length:18},()=>tag('i',''))
    wave.append(...bars)
    stat.append(tag('small','RX'),rx,tag('small','TX'),tx,wave)
    el.append(head,pins,tag('span',describe(e),'hint'),stat)
    el.title='筛选 '+title+' · 排针按 1 脚开始排列'
    el.onclick=()=>{
      $('filter').value=+$('filter').value===i+1?'0':String(i+1)
      render()
    }
    $('ports').append(el)
    nodes.push({el,rx,tx,bars,total:[0,0],samples:bars.map(()=>0),n:0})
  }
  $('target').onchange=()=>{
    const hide=ports[+$('target').value-1].type!=='can'
    $('formatLabel').hidden=$('idLabel').hidden=hide
    resetFields()
    sync()
  }
  $('target').onchange()
}
function add(row){
  if(seq!=null)lost+=(row.seq-seq-1)&65535
  seq=row.seq
  const a=nodes[row.port-1]
  a.total[row.dir==='RX'?0:1]++
  a.n++
  if(stream.length<MAX)stream.push(row)
  else {stream[start]=row;start=(start+1)%MAX}
  all++
  dirty=true
}
function getRows(){
  const f=+$('filter').value,dir=$('dir').value,q=$('query').value
  const rows=paused||(start?[...stream.slice(start),...stream.slice(0,start)]:stream)
  return f||dir||q?rows.filter(r=>keepRow(r,f,dir,q)):rows
}
function render(){
  dirty=false
  const list=getRows(),rows=document.createDocumentFragment()
  for(const r of list.slice(-VISIBLE).reverse()){
    const tr=tag('tr','')
    const id=tag('td','P'+r.port+'  '+r.name)
    id.style.color='var(--p'+(r.port-1)+')'
    id.style.fontWeight='bold'
    tr.append(tag('td',r.ms),tag('td',r.seq),id,tag('td',r.dir,r.dir.toLowerCase()),tag('td',r.format),
      tag('td',r.id||'—'),tag('td',r.dlc),tag('td',r.bytes||'—','datum'))
    rows.append(tr)
  }
  $('rows').replaceChildren(rows)
  $('empty').hidden=!!list.length
  $('empty').textContent=stream.length?'当前条件没有匹配的记录。':'等待报文。连接本板后自动监听，或先看离线示例。'
  $('count').textContent=list.length+' 条'+(paused?' · 已暂停显示':'')
  $('footer').textContent='新记录在上 · 显示最近 '+Math.min(list.length,VISIBLE)+' 条 · 导出当前筛选结果 · '+
    (all>MAX?'仅保留最近 '+MAX+' 条':'缓存上限 '+MAX+' 条')
  $('pause').textContent=paused?'恢复显示':'暂停显示'
  $('pause').disabled=$('clear').disabled=!stream.length
  $('save').disabled=!list.length
  nodes.forEach(({el,rx,tx,total},i)=>{
    el.dataset.selected=+$('filter').value===i+1?'true':'false'
    el.setAttribute('aria-pressed',el.dataset.selected)
    rx.textContent=total[0];tx.textContent=total[1]
  })
}
function bars(){
  for(const a of nodes){
    if(!demo){a.samples.shift();a.samples.push(a.n);a.n=0}
    const max=Math.max(...a.samples,1)
    a.bars.forEach((b,i)=>{b.style.height=(a.samples[i]/max*100)+'%'})
  }
}
function clearRows(filters=false){
  stream=[];start=0;seq=null;all=lost=invalid=0;paused=null
  if(filters){$('dir').value='';$('query').value='';$('filter').value='0'}
  for(const a of nodes){a.total=[0,0];a.samples.fill(0);a.n=0}
  bars();render();sync()
}
function example(){
  info={}
  demo=!demo
  clearRows(true)
  if(!demo){explain('已退出示例。连接本板后核对配置码。');return}
  for(let j=0;j<96;j++){
    const i=(j*7+Math.floor(j/9))%ports.length,e=ports[i]
    const data=sendBody(e,hex(j+i)+' 08 00 '+hex((j*7)&255)+' AA 55',j%5?'123':'18DA21F1',j%5===0)
    const t=260+j*101
    const p=Uint8Array.of(j,0,t&255,t>>>8,0,0,...data)
    add(parsePacket(ports,j%5?0x90:0x91,i+1,p))
    nodes[i].samples[Math.floor(j*18/96)]++
  }
  explain('当前为离线生成的示例报文，未访问硬件。导出文件含 DEMO 标记。',true)
  bars();render()
}
function feedback(msg,warn=false){
  lastAction=performance.now()
  explain(msg,warn)
}
async function close(s,reason='',manual=false){
  if(!s||s!==session||s.closing)return
  busy=true;s.closing=true
  clearInterval(s.timer)
  unknown(s)
  resetFields()
  sync()
  if(s.matched&&!manual){
    try{await Promise.race([s.writer.write(packet(4)),new Promise(r=>setTimeout(r,180))])}catch{}
  }
  session=null
  info={};stopPending=false
  sync()
  try{await s.reader.cancel()}catch{}
  try{s.reader.releaseLock()}catch{}
  try{await s.writer.abort()}catch{}
  try{s.writer.releaseLock()}catch{}
  try{await s.device.close()}catch{}
  busy=false
  sync()
  feedback(reason||'已断开。',!manual)
}
// 04 has no transaction identifier. Follow it with 01, which independently
// forces quiet and returns the board key before an unlinked status. Never
// refresh a lease on a stale !armed report or an acknowledgement timeout.
function stopAttempt(s){
  if(s!==session||s.closing||s.attempt)return
  s.attempt=true
  const sendPair=async()=>{
    await s.writer.write(packet(4))
    if(s===session&&!s.closing&&stopPending)await s.writer.write(packet(1))
  }
  sendPair().catch(()=>close(s,'撤销时串口异常，已停止心跳。请检查实板使能状态。'))
    .finally(()=>{s.attempt=false})
}
function requestStop(s,disconnect=false){
  if(!s||s!==session||s.closing)return
  if(!s.matched){close(s,'尚未确认配置，已断开。');return}
  if(disconnect)s.disconnect=true
  if(stopPending){sync();return}
  stopPending=true
  s.stopAt=performance.now()
  s.quietKey=false
  sync()
  feedback('正在撤销，已停止续期。请等待设备确认。',true)
  stopAttempt(s)
}
function timeoutStop(s){
  return close(s,'未确认撤销，已停止心跳并断开。请检查实板使能状态。')
}
function heartbeat(s){
  if(s!==session||s.closing)return
  const now=performance.now()
  if(stopPending){
    if(now-s.stopAt>=design.idleMs)return timeoutStop(s)
    stopAttempt(s)
    return
  }
  if(s.needsQuiet||(uncertainPorts.size&&info.armed)||[...s.pending.values()].some(job=>now-job.start>=Math.min(2000,design.idleMs))){
    requestStop(s)
    return
  }
  if(document.hidden)return
  if(now-s.last>(s.matched?design.idleMs:3000)){
    close(s,s.matched?'心跳超时，已断开。':'未发现匹配的愿板固件，已断开。')
    return
  }
  if(s.matched)write(s,2,0,key)
}
function write(s,code,n,payload){
  if(!s||s.closing||session!==s||code!==1&&!s.matched)return
  if(stopPending||document.hidden||code===2&&s.beat)return
  if(code===5){
    if(s.pending.has(n)||uncertainPorts.size)return
    s.pending.set(n,{payload,start:performance.now()})
    sync()
  }
  if(code===2)s.beat=true
  s.writer.write(packet(code,n,payload)).catch(()=>close(s,'串口写入中断，请检查 USB 连接。'))
    .finally(()=>{if(code===2)s.beat=false})
  return true
}
function reply(s,r){
  if(s!==session||s.closing)return
  if(stopPending&&performance.now()-s.stopAt>=design.idleMs){timeoutStop(s);return}
  if(!r){invalid++;return}
  if(r.kind==='key'){
    if(r.key!==design.key){close(s,'配置码不匹配，已断开。请核对工程和固件。');return}
    if(stopPending){s.quietKey=true;return}
    if(s.matched)return
    demo=false
    clearRows(true)
    s.matched=true;s.last=performance.now()
    write(s,2,0,key)
    return
  }
  if(!s.matched)return
  if(r.kind==='status'){
    // The MCU increments tx_error for a CAN failure before 83/05 or
    // 83/07. Do not abort another port merely because 82 counted it too.
    const unexplained=info.failed!=null&&((r.failed-info.failed)>>>0)>s.reported
    s.reported=0
    if(!r.armed&&!r.ready)s.needsQuiet=false
    if(stopPending){
      if(!s.quietKey||r.linked||r.armed||r.ready||r.permit)return
      unknown(s)
      stopPending=false
      info=r
      if(s.disconnect){
        close(s,'设备已确认撤销并断开，重新连接后需重新许可。',true)
        return
      }
      s.last=performance.now()
      sync()
      feedback('设备已确认只听，重新发送需要再次许可。')
      if(!document.hidden)write(s,2,0,key)
      return
    }
    s.last=performance.now()
    if(info.armed&&!r.armed){
      unknown(s)
      feedback('发送许可已撤销，现在只听。')
    }
    if(!info.armed&&r.armed)feedback('已许可所有端口。请确认布线和电平后发送。',true)
    const lostReceipt=s.pending.size&&unexplained
    info=r;sync()
    if(lostReceipt)requestStop(s)
  }else if(r.kind==='event'){
    add(r)
    if(r.dir==='TX'&&confirmTx(s,r))feedback('P'+r.port+' 已完成发送。')
  }else{
    if((r.reason===5||r.reason===7)&&ports[r.port-1]?.type==='can')s.reported++
    if(r.reason===6||r.reason===7){s.needsQuiet=true;sync()}
    if(r.uncertain)unknown(s,r.port)
    else if(r.port&&[2,3,4,5].includes(r.reason)){
      s.pending.delete(r.port)
      sync()
    }
    feedback(r.message,true)
  }
}
async function connect(){
  if(session)return requestStop(session,true)
  if(!navigator.serial){feedback('当前环境不支持 Web Serial，请用桌面版 Chrome 或 Edge 打开本文件。',true);return}
  let device
  busy=true;sync()
  try{
    device=await navigator.serial.requestPort()
    await device.open({baudRate:design.baud,dataBits:8,stopBits:1,parity:'none',flowControl:'none',bufferSize:65536})
    const s={device,reader:device.readable.getReader(),writer:device.writable.getWriter(),reported:0,pending:new Map(),matched:false,last:performance.now()}
    session=s;busy=false;info={}
    sync()
    feedback('正在核对本板配置码…')
    const accept=decoder((c,i,p)=>reply(s,parsePacket(ports,c,i,p)),()=>invalid++)
    s.timer=setInterval(()=>heartbeat(s),pulse)
    if(document.hidden){await close(s,'窗口在后台，已断开。');return}
    write(s,1)
    while(s===session&&!s.closing){
      const {done,value}=await s.reader.read()
      if(done)break
      if(s===session&&!s.closing)accept(value)
    }
    await close(s,'设备连接已结束。')
  }catch(e){
    if(session){await close(session,'串口读取中断，请重新连接。');return}
    try{await device?.close()}catch{}
    busy=false
    if(e.name!=='NotFoundError')feedback('无法打开串口。请关闭占用该串口的程序并检查权限。',true)
    sync()
  }
}
$('submit').onclick=()=>{
  if($('submit').disabled||!session?.matched||!info.ready||!info.armed||performance.now()-session.last>=design.idleMs)return
  const n=+$('target').value
  try{
    const payload=sendBody(ports[n-1],$('data').value,$('canid').value,$('format').value==='ext')
    if(write(session,5,n,payload))feedback('请求发送 P'+n+'，等待设备确认。')
  }catch(e){feedback(e.message,true)}
}
$('allow').onclick=()=>{
  if(!$('allow').disabled&&session){write(session,3,0,key);$('allow').disabled=true}
}
$('acknowledge').onclick=()=>{
  if($('acknowledge').disabled||!uncertainPorts.size)return
  uncertainPorts.clear()
  $('uncertain').hidden=true
  feedback('已关闭未确认提示。系统不会重发，请按需要重新申请许可。')
  sync()
}
$('stop').onclick=()=>requestStop(session)
$('demo').onclick=example
$('connect').onclick=connect
$('pause').onclick=()=>{
  paused=paused?null:[...stream.slice(start),...stream.slice(0,start)]
  render()
}
$('save').onclick=()=>{
  const url=URL.createObjectURL(new Blob([logCsv(getRows(),design.key,demo)],{type:'text/csv;charset=utf-8'}))
  const a=document.createElement('a')
  a.href=url;a.download='WishPCB-'+(demo?'DEMO-':'')+design.key+'-'+Date.now()+'.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),1500)
}
$('clear').onclick=()=>clearRows(false)
for(const id of ['filter','dir','query'])$(id).oninput=render
addEventListener('pagehide',()=>requestStop(session))
document.addEventListener('visibilitychange',()=>{
  if(!session)return
  if(document.hidden)requestStop(session)
  else if(!session.closing){
    // Keep the stop deadline across background timer throttling. A confirmed
    // unlinked session can resume in listen-only mode, never auto-arm.
    if(!stopPending&&!info.linked&&!info.armed)session.last=performance.now()
    heartbeat(session)
    sync()
  }
})
build()
clearRows(true)
explain('请选择这块调试板对应的 USB 串口。只连接共地低压台架。')
setInterval(()=>{if(dirty&&!paused)render()},160)
setInterval(()=>{if(!demo)bars()},500)
