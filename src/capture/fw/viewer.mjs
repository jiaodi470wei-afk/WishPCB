const byId=id=>document.getElementById(id)
const setText=(id,t)=>{byId(id).textContent=t}
const toggle=(id,x)=>{byId(id).hidden=!x}
const p=profile,plot=byId('scope')
const signalColors=['#55dfc3','#6fb5fe','#d1a4ff','#ffaf74','#79d9ff','#b3dd77','#ffcc6e','#ff8e9d']
const role={spi:['SCK','MOSI','MISO','CS_N'],i2c:['SCL','SDA'],uart:['UART A','UART B'],ab:['A','B'],pulse:['PULSE']}
const caption=Array.from({length:p.channels},(_,i)=>{
  for(const [k,idx] of Object.entries(p.decode))if(idx.includes(i))return k==='pulse'?'PW'+idx.indexOf(i):role[k][idx.indexOf(i)]
  return 'BIT '+i
})
const timeOf=n=>n*1e6/p.sampleHz
function unitTime(n){
  const v=timeOf(n),a=Math.abs(v)
  return a>=1000?(v/1000).toFixed(3)+' ms':a<1&&v!==0?Math.round(v*1000)+' ns':+v.toFixed(3)+' µs'
}
const hertz=h=>h>=1e6?+(h/1e6).toFixed(3)+' MHz':h>=1000?+(h/1000).toFixed(3)+' kHz':+h.toFixed(3)+' Hz'
const view={left:0,size:p.frame,track:0,a:p.pre,b:null,bytes:null,events:[],focus:null}
let device=null,reader=null,reading=null,verified=false,busy=false,watch
function note(text,bad=false){
  setText('status',text)
  byId('status').classList.toggle('bad',bad)
}
function info(){
  const {bytes,track:k,a,b}=view
  /*METER*/const m=metrics(bytes,k)
  setText('high-title','D'+k+' 平均高电平')
  setText('high',m.high?unitTime(m.high):'—')
  setText('frequency',m.period?hertz(p.sampleHz/m.period):'—')
  const z=widthAt(bytes,k,a)
  setText('pulse-title',(z.level?'高':'低')+'电平'+(z.complete?'脉宽':'宽度下界'))
  setText('pulse',(z.complete?'':'≥ ')+unitTime(z.right-z.left))
  setText('delta',b==null?'—':unitTime(Math.abs(a-b)))
  setText('window',unitTime(view.left-p.pre)+' – '+unitTime(view.left+view.size-1-p.pre))
  byId('slide').max=p.frame-view.size
  byId('slide').value=view.left
  byId('slide').disabled=view.size===p.frame
  byId('zoomin').disabled=view.size<=16
  byId('zoomout').disabled=view.size===p.frame
}
function layout(){
  const width=Math.floor(plot.clientWidth),gutter=width<550?87:115
  const row=Math.max(42,Math.min(90,Math.round((window.innerHeight-390)/p.channels)))
  return {width,gutter,row,height:row*p.channels+58,span:width-gutter-18}
}
function render(){
  if(!view.bytes)return
  const {width,gutter,row,height,span}=layout()
  const {left,size,track,bytes,b,a,focus}=view
  const end=left+size,x=i=>gutter+(i-left)*span/size
  const scale=Math.min(3,devicePixelRatio||1)
  plot.width=width*scale;plot.height=height*scale;plot.style.height=height+'px'
  const c=plot.getContext('2d')
  c.setTransform(scale,0,0,scale,0,0)
  c.textBaseline='middle'
  const line=(x1,y1,x2,y2,color,w=1)=>{
    c.strokeStyle=color;c.lineWidth=w;c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.stroke()
  }
  const text=(v,u,y,color,size=12,font='Consolas, monospace')=>{
    c.font=size+'px '+font;c.fillStyle=color;c.fillText(v,u,y)
  }
  const fill=(u,v,w,h,color)=>{c.fillStyle=color;c.fillRect(u,v,w,h)}
  fill(0,42+row*track,width,row,'#183648')
  const unit=Math.max(1,Math.ceil(size*87/span))
  const log=10**Math.floor(Math.log10(unit))
  const grid=[1,2,5,10].find(k=>k*log>=unit)*log
  for(let i=p.pre+Math.ceil((left-p.pre)/grid)*grid;i<end;i+=grid){
    const v=timeOf(i-p.pre)
    line(x(i),38,x(i),height-5,'#2d4655')
    if(i!==p.pre&&x(i)<width-54)text(+v.toFixed(3)+' µs',x(i)+3,24,'#a9c3cf',11)
  }
  text('CH',16,23,'#95abb9',11)
  text('SIGNAL',48,23,'#95abb9',11)
  c.save()
  c.beginPath();c.rect(gutter,40,span,height-40);c.clip()
  const mark=(i,j,col)=>fill(x(Math.min(i,j)),41,Math.max(2,Math.abs(x(i)-x(j))),height-49,col)
  if(focus)mark(focus.start,focus.end+1,'#eef5ff19')
  if(b!=null)mark(a,b,'#d7f6f71f')
  for(let k=0;k<p.channels;k++){
    const y=42+k*row
    const h=i=>y+row*(bit(bytes,i,k)?.23:.76)
    c.strokeStyle=signalColors[k];c.lineWidth=1.75
    c.beginPath();c.moveTo(gutter,h(left))
    for(let i=left+1;i<end;i++)if(((bytes[i]^bytes[i-1])>>k)&1){
      c.lineTo(x(i),h(i-1));c.lineTo(x(i),h(i))
    }
    c.lineTo(x(end),h(end-1));c.stroke()
  }
  c.restore()
  for(let k=0;k<p.channels;k++){
    const y=42+k*row
    line(10,y,width-12,y,'#2d4655')
    fill(0,y+7,k===track?4:0,row-14,signalColors[k])
    text('D'+k,15,y+row/2,signalColors[k],14)
    text(caption[k],gutter<100?38:49,y+row/2,'#d8e5ee',gutter<100?10:12)
  }
  for(const [i,s,color] of [[p.pre,'T','#ffb252'],[a,'A','#fff'],[b,'B','#82dcff']]){
    if(i==null||i<left||i>=end||s==='A'&&a===p.pre&&b==null)continue
    const u=x(i)
    line(u,36,u,height-5,color,1.15)
    fill(u-9,s==='T'?10:29,18,17,color)
    text(s,u-4,s==='T'?19:38,'#112b39',12)
  }
  info()
}
function viewport(start,size){
  view.size=Math.max(16,Math.min(p.frame,Math.round(size)))
  view.left=Math.max(0,Math.min(p.frame-view.size,Math.round(start)))
  render()
}
function zoom(ratio,anchor=.5){
  const next=Math.min(p.frame,Math.max(16,view.size*ratio))
  viewport(view.left+(view.size-next)*anchor,next)
}
function center(){
  const span=view.bytes&&p.frame>1600?Math.min(p.frame,Math.max(1024,Math.round(p.sampleHz/1200))):p.frame
  view.a=p.pre;view.b=null;view.focus=null
  viewport(p.pre-span/2,span)
}
function locate(e){
  const rect=plot.getBoundingClientRect(),{gutter,span,row}=layout()
  const fraction=Math.max(0,Math.min(1,(e.clientX-rect.left-gutter)/span))
  const i=Math.min(view.left+view.size-1,view.left+Math.floor(view.size*fraction))
  const k=Math.min(p.channels-1,Math.max(0,Math.floor((e.clientY-rect.top-42)/row)))
  return {i,k,fraction,labels:e.clientX-rect.left<gutter}
}
plot.onpointerdown=e=>{
  const at=locate(e)
  view.track=at.k;view.b=null;view.focus=null
  if(!at.labels){view.a=at.i;plot.setPointerCapture(e.pointerId)}
  render()
}
plot.onpointermove=e=>{
  if(!plot.hasPointerCapture(e.pointerId))return
  view.b=locate(e).i;render()
}
plot.onwheel=e=>{e.preventDefault();zoom(e.deltaY>0?1.4:.72,locate(e).fraction)}
byId('slide').oninput=e=>viewport(+e.target.value,view.size)
byId('zoomin').onclick=()=>zoom(.5)
byId('zoomout').onclick=()=>zoom(2)
byId('fit').onclick=()=>viewport(0,p.frame)
byId('home').onclick=center
window.addEventListener('resize',render)


function populate(){
  const host=byId('events'),filter=byId('filter').value
  const selected=view.events.filter(r=>!filter||r.type===filter)
  setText('count',selected.length+' 个事件')
  host.replaceChildren()
  if(!selected.length){
    const box=document.createElement('p')
    box.style.padding='8px 16px'
    box.textContent=p.protocols.length?'未找到完整事件，请检查通道、波特率或采样窗口。':'此配置未设置协议。可直接在左侧测量脉宽与周期。'
    host.append(box)
    return
  }
  let shown=0
  function more(){
    const limit=Math.min(selected.length,shown+128)
    for(;shown<limit;shown++){
      const r=selected[shown],btn=document.createElement('button')
      for(const [kind,v] of [['span',timeOf(r.start-p.pre).toFixed(2)],['em',r.type],['b',r.text]]){
        const box=document.createElement(kind)
        if(kind==='em')box.dataset.tag=r.type
        box.textContent=v
        btn.append(box)
      }
      if(r.ok===false)btn.className='err'
      btn.title='定位到 '+unitTime(r.start-p.pre)+'  '+r.text
      btn.onclick=()=>{
        host.querySelector('.selected')?.classList.remove('selected')
        btn.classList.add('selected')
        view.focus=r
        view.a=r.start;view.b=r.start===r.end?null:r.end
        view.track=r.channel??p.decode[{'SPI':'spi','I²C':'i2c','PW':'pulse','AB':'ab'}[r.type]]?.[0]??0
        const span=Math.max(64,Math.round((r.end-r.start+1)*2.4))
        viewport((r.start+r.end-span)/2,span)
      }
      host.append(btn)
    }
    if(shown<selected.length){
      const btn=document.createElement('button')
      btn.textContent='继续显示事件'
      btn.onclick=()=>{btn.remove();more()}
      host.append(btn)
    }
  }
  more()
}
const settings=()=>({baud:+byId('baud').value,mode:+byId('spi').value,lsb:byId('order').value==='lsb'})
function decode(){
  view.events=decodeFrame(p,view.bytes,settings())
  const keys=[...new Set(view.events.map(r=>r.type))]
  const f=byId('filter'),saved=f.value
  f.replaceChildren(new Option('全部协议',''),...keys.map(key=>new Option(key,key)))
  if(keys.includes(saved))f.value=saved
  populate()
}
function show(bytes,kind,details){
  view.bytes=bytes
  setText('source',kind);setText('record',details)
  byId('source').className=kind==='设备实采'?'ok':kind==='文件回放'?'file':''
  decode();center()
}
function download(vcd){
  const name='WishPCB-'+p.key+'-'+(byId('source').textContent==='合成波形'?'demo':'trace')
  const a=document.createElement('a')
  const blob=new Blob([vcd?asVCD(p,view.bytes):asCSV(p,view.bytes)],{type:'text/plain;charset=utf-8'})
  a.href=URL.createObjectURL(blob);a.download=name+(vcd?'.vcd':'.csv')
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000)
}
byId('csv').onclick=()=>download(false)
byId('vcd').onclick=()=>download(true)
byId('file').onclick=()=>byId('csvfile').click()
byId('csvfile').onchange=async e=>{
  const f=e.target.files[0];e.target.value=''
  if(!f)return
  try{
    if(f.size>2e6)throw Error('文件过大，请选择本机导出的单帧 CSV。')
    show(fromCSV(p,await f.text()),'文件回放','导入文件 · '+f.name)
  }catch(e){note(e.message,true)}
}
byId('filter').onchange=populate
for(const key of ['baud','spi','order'])byId(key).onchange=decode
byId('demo').onclick=()=>{
  byId('spi').value=p.spiMode??0;byId('order').value=p.lsbFirst?'lsb':'msb';byId('baud').value=baudFor(p)
  show(demonstration(p),'合成波形','软件构造的协议样本，时间零点为演示标记。')
}


const message={CANCEL:'已停止等待。',TIMEOUT:'触发超时，请检查接线与触发条件。',OVERRUN:'采样区被覆盖，请降低采样率。',COMMAND:'固件拒绝了触发指令。',CLOCK:'采样时基异常。',DMA:'数据搬运异常。'}
function lock(state){
  busy=state
  byId('arm').disabled=!verified||state
  byId('stop').disabled=!state||!verified
  for(const id of ['mode','channel','mask','value','demo','file'])byId(id).disabled=state
  clearTimeout(watch)
  if(state)watch=setTimeout(()=>fail('超过等待时间，未收到完整帧。'),p.timeoutMs+5000+1000*p.frame/p.sampleHz+12000*p.frame/p.baud)
}
async function write(s){
  if(!device?.writable)throw Error('设备未连接。')
  const writer=device.writable.getWriter()
  try{await writer.write(new TextEncoder().encode(s+'\n'))}finally{writer.releaseLock()}
}
function receive(row){
  if(row.type==='ready'){
    verified=true;lock(false);note('设备和配置已核对')
    return
  }
  if(!verified)throw Error('未完成设备配置核对。')
  if(row.type==='armed'){lock(true);note('等待触发，屏幕保留上一帧');return}
  lock(false)
  if(row.type==='error'){note((message[row.message]??'设备错误')+' 画面未更新。',true);return}
  note('已接收一帧，校验通过')
  show(row.bytes,'设备实采','帧 '+row.sequence+'   ·   配置 '+row.cmd+'   ·   CRC 通过')
}
async function shutdown(){
  const previous=device
  device=null;verified=false;lock(false)
  byId('serial').disabled=true
  try{
    if(reader)await reader.cancel().catch(()=>{})
    if(reading)await reading.catch(()=>{})
    if(previous)await previous.close()
  }finally{
    byId('serial').textContent='连接设备'
    byId('serial').disabled=false
  }
}
function fail(text){
  note(text,true)
  if(device)shutdown().catch(()=>{})
}
async function readStream(current){
  const stream=new FrameReader(p,receive)
  const r=current.readable.getReader()
  reader=r
  try{
    while(device===current){
      const {value,done}=await r.read()
      if(done)break
      stream.push(value)
    }
    if(device===current)throw Error('设备已断开。')
  }finally{r.releaseLock();reader=null}
}
byId('serial').onclick=async()=>{
  if(!navigator.serial){note('请用支持 Web Serial 的桌面版 Chrome 或 Edge 打开。',true);return}
  if(device){
    try{if(busy)await write('X');await shutdown();note('已断开设备，保留当前画面。')}
    catch(e){fail(e.message)}
    return
  }
  byId('serial').disabled=true
  try{
    const current=await navigator.serial.requestPort()
    await current.open({baudRate:p.baud,bufferSize:Math.max(32768,p.frame+256)})
    device=current
    note('正在核对工程…')
    byId('serial').textContent='断开'
    reading=readStream(current)
    reading.catch(e=>{if(device===current)fail(e.message)})
    watch=setTimeout(()=>fail('未收到正确响应，请检查固件与端口。'),3500)
    await write('?')
  }catch(e){fail(e.name==='NotFoundError'?'未选择设备。':e.message)}
  finally{byId('serial').disabled=false}
}
byId('arm').onclick=async()=>{
  if(!verified||busy)return
  try{
    const mask=id=>{const value=byId(id).value;return /^[\da-f]{1,2}$/i.test(value)?parseInt(value,16):NaN}
    const cmd=triggerCode(p.channels,byId('mode').value,+byId('channel').value,mask('mask'),mask('value'))
    lock(true);note('正在启动采样')
    await write('A'+cmd)
  }catch(e){lock(false);note(e.message,true)}
}
byId('stop').onclick=()=>write('X').catch(e=>fail(e.message))
byId('mode').onchange=e=>{
  toggle('pattern',e.target.value==='level')
  toggle('channel',['rise','fall'].includes(e.target.value))
}
for(let i=0;i<p.channels;i++)byId('channel').add(new Option('D'+i+'  '+caption[i],i))
for(const n of [1200,2400,4800,9600,19200,38400,57600,115200,230400])if(n<=p.sampleHz/8)byId('baud').add(new Option(n,n))
toggle('serial-row',p.decode.uart)
toggle('spi-row',p.decode.spi)
toggle('order',p.decode.spi)
setText('board',p.channels+' CH   /   '+(+((p.sampleHz/1e6).toFixed(6)))+' MS/s')
setText('details','触发前 '+p.pre+'  ·  后 '+p.post+'  ·  共 '+p.frame+' 点   /   等待 '+p.timeoutMs/1000+' s')
const ranges=[]
if(p.lowChannels)ranges.push('D0'+(p.lowChannels>1?'–D'+(p.lowChannels-1):'')+' 用于低压快沿')
if(p.lowChannels<p.channels)ranges.push('D'+p.lowChannels+(p.lowChannels<p.channels-1?'–D'+(p.channels-1):'')+' 用于 3.3 / 5 V')
setText('safety',ranges.join('，')+'。先上电，接共地，再接探头。上限 5 V，禁止负压。')
setText('fingerprint',p.mcu+'    /    '+p.key)
note('尚未连接硬件')
byId('demo').click()
