const $=id=>document.getElementById(id)
const escapeHTML=value=>String(value).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const money=r=>'¥'+r.info.unit.toFixed(2)
const normalize=s=>s.toUpperCase().replace(/[\s-]/g,'')
const byId=id=>records.find(r=>r.ref===id)
const amount=n=>Number(n).toLocaleString('zh-CN')
let active=byId(location.hash.slice(1))??records[0],group='',filters=new Set(),drawing='pcb'
const buses=[...new Set(records.flatMap(r=>r.ports.map(q=>q.bus)))].sort()
const titles={pcb:'顶视布线预览',sheet:'工程原理图',native:'嘉立创 PCB 原图'}
const sources={pcb:'pcb.svg',sheet:'sheet.svg',native:'native/pcb.png'}
const modes=r=>{
  const flags=new Map()
  if(r.info.external5V)flags.set('external','J4 主板独立供电')
  for(const [type,rate,,,part] of r.info.ports){
    if(type==='uart'){
      if(part==='TXU0101DBVR')flags.set('gated','TX 自动高阻')
      else flags.set('manual','TX 跳帽')
    }
    if(type==='can'){
      if(part==='TCAN330DR')flags.set('silent','CAN 硬件静默')
      else flags.set('soft','CAN 控制器只听')
    }
    if(type!=='can'&&rate>230400)flags.set('fast',(type==='uart'?'TTL':type)+' · '+rate)
  }
  if(flags.has('manual')&&flags.has('gated'))flags.set('mixed','TTL 分口控制')
  return flags
}
const logicPairs=new Map()
for(const entry of records){
  entry.modes=modes(entry)
  if(entry.group!=='matrix'||entry.modes.has('mixed')||!entry.info.ports.some(([t])=>t==='uart'))continue
  const key=JSON.stringify(entry.info.ports.map(([t,rate,level,fmt,part])=>[t,rate,level,fmt,t==='uart'?'':part]))
  const peer=logicPairs.get(key)
  if(peer){entry.peer=peer.ref;peer.peer=entry.ref}
  else logicPairs.set(key,entry)
}
if(byId('main')&&byId('guard')){byId('main').peer='guard';byId('guard').peer='main'}
// Port multiplicity is exact. Additional unmentioned interface types are OK.
const otherStack={lab:'lab2',lab2:'lab'}
const endpointNames=[...new Set(records.flatMap(r=>r.info.endpoints??[]))]
function searchTerms(input){
  const terms=[],counts=new Map(),rules=[]
  const fit=fitQuery(input)
  const {rest,accept}=channelQuery(fit.rest,endpointNames)
  const s=rest
    .replace(/(?:^|[\s,，、+])(?:板框|板子|尺寸|外形)?\s*(≤|<=|不超过|最大|不超)?\s*(\d+(?:\.\d+)?)\s*(MM|CM|毫米|厘米)?\s*[×*X乘]\s*(\d+(?:\.\d+)?)\s*(MM|CM|毫米|厘米)?\s*(以内|之内|内)?(?=$|[\s,，、+])/g,
      (_,cap,a,u,b,v,tail)=>{
        const mm=(x,unit)=>Number(x)*(['CM','厘米'].includes(unit)?10:1)
        const width=mm(a,u||v),height=mm(b,v||u)
        rules.push(({info:{size:[w,h]}})=>cap||tail?w<=width&&h<=height:w===width&&h===height)
        return ' '
      })
    .replace(/(?:^|[\s,，、+])(?:圆角)?R(\d+(?:\.\d+)?)(?:MM|毫米)?(?=$|[\s,，、+])/g,(_,r)=>{
      rules.push(e=>e.info.radius===Number(r))
      return ' '
    })
    .replace(/(?:^|[\s,，、+])(?:单板|物料|预算|成本)?\s*(?:≤|<=|不超过|最多|不超)?\s*[¥￥]?(\d+(?:\.\d+)?)\s*元(?:以内|内)?(?=$|[\s,，、+])/g,(_,n)=>{
      rules.push(e=>e.info.unit<=Number(n))
      return ' '
    })
    .replace(/([一二两三四双单])(?=(?:RS)?(?:232|422|485)|CAN|TTL|UART)/g,'$1路')
    .replace(/[一二两三四双单](?=\s*(?:路|个|口|×|\*))/g,
      c=>({'一':1,'二':2,'两':2,'三':3,'四':4,'双':2,'单':1})[c])
    .replace(/RS[\s-]*(?=485|422|232)/g,'')
    .replace(/UART/g,'TTL')
    .replace(/(485|422|232|TTL|CAN)\s*(?:×|\*|X)\s*([1-9])(?!\d)/g,'$2路$1')
    .replace(/([1-9])\s*(?:路|个|口|×|\*|X)\s*(485|422|232|TTL|CAN)/g,(_,n,bus)=>{
      const type=bus==='TTL'?'uart':bus.toLowerCase()
      counts.set(type,(counts.get(type)||0)+Number(n))
      return ' '
    })
    .replace(/(\d+(?:\.\d+)?)\s+V\b/g,'$1V')
  for(const token of s.split(/[\s,，、+与和及]+/))if(normalize(token))terms.push(normalize(token))
  return r=>fit.accept(r.fit)&&accept(r.info,r.ports)&&rules.every(test=>test(r))&&[...counts].every(([t,n])=>r.info.ports.filter(([p])=>t===p).length===n)&&terms.every(t=>values.get(r.ref).includes(t))
}
const values=new Map(records.map(r=>[r.ref,normalize([r.title,r.ref,r.id,r.info.mcu,r.info.firmware.profile,r.prompt,r.info.external5V?'外接5V 分供电 外部稳压 主板独立供电 B240A-13-F TXU0202DCUR':'USB单线供电',...r.info.endpoints??[],...r.modes.values(),
  ...r.ports.flatMap(q=>[q.bus,q.voltage,q.part,q.speed,q.jack,q.connector,q.connector?.startsWith('JL102-')?'螺钉端子 螺丝端子 3.5mm':'排针 2.54mm'])].join('·'))]))
const count=records.filter(r=>r.group==='matrix').length
const number=new Set(records.map(r=>r.info.mcu)).size
$('stats').innerHTML=[[records.length,'份原生工程'],[number,'款主控'],[count,'种前端组合']].filter(([n])=>n).map(([n,s])=>'<small><b>'+n+'</b>'+s+'</small>').join('')
if(!count||count===records.length)$('groups').hidden=true
for(const bus of buses){
  const node=document.createElement('button')
  node.textContent=bus
  node.setAttribute('aria-pressed','false')
  node.onclick=()=>{
    if(filters.has(bus))filters.delete(bus)
    else filters.add(bus)
    filter()
  }
  $('buses').append(node)
}
const buttons=k=>Array.from($(k).querySelectorAll('button'))
function mark(){
  for(const b of buttons('matches'))b.setAttribute('aria-current',String(b.dataset.key===active.ref))
}
function showDrawing(){
  for(const b of buttons('view'))b.setAttribute('aria-pressed',String(b.dataset.drawing===drawing))
  const src=active.folder+'/'+sources[drawing]
  $('art').alt=active.title+' · '+titles[drawing]
  $('art').src=src
  $('enlarge').href=src
  $('stage').className='stage'+(drawing==='native'?' dark':drawing==='sheet'?' white':'')
  $('caption').textContent=titles[drawing]+' · 点击放大 ↗'
}
function select(r,scroll=false){
  active=r
  if(location.hash!=='#'+r.ref)location.replace('#'+r.ref)
  $('copy').textContent='复制需求'
  const f=r.info,p=f.native,u=f.firmware,q=f.routing
  const parent=records.find(e=>e.id===r.parent)
  $('title').textContent=r.title
  document.title=r.title+' · 愿板通信工程库'
  $('type').textContent=(r.group==='case'?(parent?'增量改版':'典型需求'):'组合 '+r.ref.slice(1))+'　/　'+f.layers+' 层　/　'+r.id
  $('proof').textContent='原生 ERC '+p.erc+'　DRC '+p.drc+'　网表一致'
  $('fitDetail').textContent='板框 '+f.size.join(' × ')+' mm，'+(f.radius?'R'+f.radius:'直角')+'。四孔 Ø'+r.fit.drill+' mm，居中绝缘支承外径上限 '+(Math.floor(200*r.fit.radius+1e-7)/100).toFixed(2)+' mm，尚未扣除装配余量。按实际大小打印，核量 50 mm 标尺。DXF 以左下角为原点，接口图仅供叠合。USB-B 向右伸出 2.81 mm，另留插头和线材空间。'
  const links={power:'power.html',solid:'fit-3d.html',fit:'fit-check.pdf',outline:'mechanical/outline-mount.dxf',access:'mechanical/access-map.dxf',points:'mechanical/access.csv',project:r.pack,image:r.file,copper:'copper.html',review:'review.html',sheet:'native/schematic.pdf',assembly:'assembly.html',bench:'bench.html',pinout:'bench.html#pinout',
    console:'firmware/link.html',map:'channel-map.csv',stock:'procurement.csv',extras:'accessories.csv'}
  for(const [id,tail]of Object.entries(links))$(id).href=r.folder+'/'+tail
  const book=$('book')
  book.hidden=!r.book
  if(r.book){
    book.href=r.folder+'/schematic-A4.pdf'
    book.textContent='A4 图册 · '+r.book.pages+' 页 ↗'
    book.title='按网络名跳转到 '+r.book.pads+' 个焊盘的索引，点位号返回电路'
  }else book.removeAttribute('href')
  for(const [k,id]of ['outline','access'].entries()){
    $(id).href='data:application/octet-stream;base64,'+drawings[r.drawings[k]]
    $(id).download=r.id+'-'+links[id].split('/').at(-1)
  }
  $('facts').innerHTML=[['主控',f.mcu],['板框',f.size.join(' × ')+' mm'],['圆角','R'+f.radius+' mm'],
    ['元件 / 网络',f.parts+' / '+f.nets],['单板物料',money(r)],['信号过孔',q.signalVias+' 个'],['固件配置码',u.profile]]
    .map(([k,s],i)=>'<div><span>'+k+'</span><b class="'+(!i?'part':'')+'">'+escapeHTML(s)+'</b></div>').join('')
  $('links').innerHTML=r.ports.map(c=>'<tr><td>'+escapeHTML(c.code+' · '+c.jack)+(c.connector?'<br><small>'+escapeHTML(c.connector)+'</small>':'')+(f.endpoints?'<br><small>'+escapeHTML(f.endpoints[Number(c.code.slice(1))-1])+'</small>':'')+'</td><td>'+escapeHTML(c.bus)+
    (r.info.ports[Number(c.code.slice(1))-1][0]==='uart'?'<br><small>'+(c.part==='TXU0101DBVR'?'TX 自动高阻':'TX 手动跳帽')+'</small>':'')+
    (c.terminationOhm==null?'':'<br><small>'+(c.terminationOhm?'J'+(20+Number(c.code.slice(1)))+' · '+(f.ports[Number(c.code.slice(1))-1][0]==='422'?'接收侧 ':'')+c.terminationOhm+' Ω':'无板载端接')+'</small>')+
    (c.voltage&&c.bus!=='3.3 V TTL'?'<br><small>'+escapeHTML(c.voltage)+'</small>':'')+'</td><td>'+[c.pins,c.speed,c.part,c.tx+' / '+c.rx].map(escapeHTML).join('</td><td>')+'</td></tr>').join('')
  const rail=$('guardrails'),peer=byId(r.peer)
  rail.replaceChildren()
  if(f.external5V)rail.append('J4 接 5.00 V ±2% 限流稳压源，1 脚在右。J1 只给通信侧供电。共地，正端严禁并接。断电核对极性。')
  if(r.info.highImpedance){
    rail.append('上电和撤销许可后 '+r.info.highImpedance.map(g=>g.port).join('、')+' 的 TX 高阻，RX 保持接收。'+r.info.highImpedance.map(g=>g.port+' 使能 '+g.en+'，下拉 '+g.pullDown).join('。')+'。')
  }
  if(r.modes.has('manual')){
    rail.append((r.info.manual?.join('、')||'TTL 口')+' 停止发送数据时可能保持空闲高电平。监听时断开 TX 跳帽。')
  }
  const direct=f.ports.flatMap(([type,,level],i)=>type==='uart'&&level===3.3&&!f.targetRef?.includes('P'+(i+1))?['P'+(i+1)]:[])
  if(f.targetRef?.length)rail.append(' '+f.targetRef.join('、')+' 使用目标板 3.3 V 参考。REF 接该串口的逻辑电源，不可对外供电。')
  if(direct.length)rail.append(' '+direct.join('、')+' 的 RX 直连主控。拔掉 TX 跳帽仍须保证本板断电时目标 TX 为高阻。')
  if(r.ports.some(c=>c.terminationOhm))rail.append(' 断电核对线缆阻抗和端接位置。跳帽默认全断开。')
  if(peer){
    const link=document.createElement('a')
    link.id='peer';link.href='#'+peer.ref
    link.textContent=peer.info.highImpedance?'查看对应高阻版 ↗':'查看对应跳帽版 ↗'
    rail.append('　',link)
  }
  const other=byId(otherStack[r.ref])
  if(other){
    const link=document.createElement('a')
    link.id='otherStack';link.href='#'+other.ref
    link.textContent='相同功能的'+other.info.layers+'层版 · '+other.info.routing.mm+' mm / '+other.info.routing.signalVias+' 个信号过孔 ↗'
    rail.append('　',link)
  }
  $('request').textContent=parent?'在原版上追加的需求':'输入需求'
  $('parent').textContent=parent?'先看父版 · '+parent.title+' ↗':''
  if(parent)$('parent').href='#'+parent.ref
  else $('parent').removeAttribute('href')
  $('prompt').textContent=r.prompt
  $('assumptions').textContent=r.assumptions.join(' ')
  $('reason').textContent=r.reason.replace(r.assumptions.join(''),'')
  const lines=[
    ['原生复验',p.eda+' · '+new Date(p.checkedAt).toLocaleString('zh-CN')+' · ERC '+p.erc+' · DRC '+p.drc],
    ['端点',f.pins+' 个焊盘，'+f.nc+' 个 NC，'+f.nets+' 个网络，IPC-D-356 对照 '+p.ipcPins+' 个焊盘、'+p.ipcVias+' 个过孔。'],
    ...(f.connectionTest?[['接口通路','按实际 IPC 焊盘、BOM 和固件配置核对了 '+f.connectionTest.ports+' 口。铜层页内含 '+
      f.connectionTest.joined+' 对应导通、'+f.connectionTest.separate+' 对应绝缘的裸板测点及检查表。']]:[]),
    ...(f.assembly?[['装配图',f.assembly.smd+' 颗贴片，'+f.assembly.tht+' 颗通孔件，'+f.assembly.unique+' 种料号。'+
      (f.assembly.different.length?'同料不同方向请逐一核对 '+f.assembly.different.join('、')+'。':'请核对器件方向。')+'打开装配图可按料号校角并导出 CPL。']]:[]),
    ...(f.external5V?[['外接主电源','J4 线端每侧预留 '+f.external5V.sideMm+' mm。估算直出线束高度 '+f.external5V.topMm+
      ' mm。通信桥收发网分别长 '+f.external5V.links.map(net=>net.mm).join('、')+' mm，均在顶层。']]:[]),
    ...(f.tool?[['端子拧线空间','检查了 '+f.tool.count+' 个螺钉，按直径 4 mm 工具杆估算，与相邻器件的最小余量下界 '+f.tool.spare+' mm。在 3D 装配页可逐点查看，仍需实物试装。']]:[]),
    ...(f.drivers??[]).map(d=>[d.port+' · '+d.mpn,d.summary+'仅限收发器选型，全板限共地低压。']),
    ['铜线',q.mm+' mm，'+q.traces+' 条走线，原生 '+p.segments+' 个线段，'+q.bends+' 处转角，'+q.signalVias+' 个信号过孔，共 '+q.vias+' 个过孔。'],
    ['参考地',p.groundAreaMm2+' mm²'+(p.powerAreaMm2?'，3V3 '+p.powerAreaMm2+' mm²':'')+'。USB 回流检查略过插座起始的通孔避空。'],
    ...(r.ports.some(e=>/CAN|485|422/.test(e.bus))?[['外部差分线','最大中心线长度差 '+q.maxSkew+' mm，'+q.busVias+' 个换层孔。未测量阻抗。']]:[]),
    ...(f.baseline?[['同层常规方案',f.baseline.mm+' mm，'+f.baseline.bends+' 处转角，'+f.baseline.signalVias+' 个信号过孔。']]:[]),
    ...(f.lockedJacks?[['锁定接口',f.lockedJacks.length+' 个位置及焊盘逐一比对一致。'+f.lockedJacks.join('、')+'。']]:[]),
    ...(p.reference?.stations?[['参考铜抽查','按 '+p.reference.pitchMm+' mm 间距核查差分线中心和两边，'+amount(p.reference.stations)+' 处，发现缺口 '+p.reference.missing+' 处。略过插针避空，未测量阻抗。']]:[]),
    ...(f.kept?[['原位替换',f.kept.traces+' 条原走线和 '+f.kept.vias+' 个原过孔保持不变。']]:[]),
    ...(f.preserved?[['锁定改版',f.preserved.connectors+' 个接口，'+f.preserved.traces+' 条走线，'+f.preserved.vias+' 个过孔，'+f.preserved.plots.files+' 个制造文件的绘制指令均保持一致。']]:[]),
    ['程序',u.compiler+' · 代码 '+amount(u.flashBytes)+' B · 静态 RAM '+amount(u.staticRamBytes)+' B · 未烧录'],
    ['工程包 SHA-256',r.archive],['固件包 SHA-256',r.firmware],['Gerber SHA-256',p.gerberSha256]
  ]
  $('records').innerHTML=lines.map(([k,s])=>'<p class="hash"><b>'+escapeHTML(k)+'</b>'+escapeHTML(s)+'</p>').join('')+
    '<p class="note"><a class="blue" download href="'+r.folder+'/native-check.json">下载原生检查记录 ↓</a></p>'
  showDrawing()
  mark()
  if(scroll){
    if(innerWidth<=790)$('detail').scrollIntoView({block:'start'})
    else window.scrollTo({top:0})
  }
}
function filter(){
  const accepts=searchTerms($('search').value),n=Number($('count').value)
  const mode=$('mode').value,layers=Number($('layers').value)
  const sort=$('sort').value
  const matches=records.filter(r=>(!group||r.group===group)&&(!n||r.ports.length===n)&&
    (!mode||r.modes.has(mode))&&(!layers||r.info.layers===layers)&&
    [...filters].every(bus=>r.ports.some(e=>e.bus===bus))&&accepts(r))
  if(sort==='area'){
    const area=r=>r.info.size[0]*r.info.size[1]
    matches.sort((a,b)=>area(a)-area(b)||a.info.unit-b.info.unit)
  }
  if(sort==='unit')matches.sort((a,b)=>a.info.unit-b.info.unit)
  if(['mm','signalVias'].includes(sort))matches.sort((a,b)=>a.info.routing[sort]-b.info.routing[sort])
  for(const b of buttons('buses'))b.setAttribute('aria-pressed',String(filters.has(b.textContent)))
  for(const b of buttons('groups'))b.setAttribute('aria-pressed',String(b.dataset.group===group))
  $('number').textContent='匹配 '+matches.length+' / '+records.length+' 份'+(filters.size?' · 同时含所选接口':'')
  $('matches').replaceChildren()
  $('detail').hidden=!matches.length
  $('empty').hidden=!!matches.length
  if(!matches.length){
    $('matches').innerHTML='<p>没有匹配结果，请减少筛选条件。</p>'
    return
  }
  for(const entry of matches){
    const b=document.createElement('button')
    b.dataset.key=entry.ref
    const badge=entry.group==='case'?entry.parent?'改版':'新建':entry.ref.toUpperCase()
    b.innerHTML='<strong><em>'+badge+'</em>'+escapeHTML(entry.title)+'</strong><div class="flex"><small>'+escapeHTML(entry.info.mcu)+
      ' · '+entry.info.layers+' 层 · '+entry.info.size.join('×')+'</small><small class="price">'+money(entry)+'</small></div>'
    if(entry.modes.size&&entry.group==='matrix'){
      const tags=document.createElement('span')
      tags.className='tagline';tags.textContent=[...entry.modes.values()].join('  /  ')
      b.append(tags)
    }
    b.onclick=()=>select(entry,true)
    $('matches').append(b)
  }
  if(!matches.includes(active))active=matches[0]
  select(active)
  const b=$('matches').querySelector('[aria-current=true]')
  if(b)$('matches').scrollTop=Math.max(0,b.offsetTop-$('matches').offsetTop-$('matches').clientHeight/2+b.offsetHeight/2)
}
function clear(){
  $('search').value=''
  $('count').value=$('layers').value=$('mode').value=''
  $('sort').value='default'
  group=''
  filters.clear()
  filter()
}
$('search').oninput=filter
$('count').onchange=$('sort').onchange=$('mode').onchange=$('layers').onchange=filter
$('clear').onclick=()=>{active=records[0];clear()}
for(const b of buttons('groups'))b.onclick=()=>{group=b.dataset.group;filter()}
for(const b of buttons('view'))b.onclick=()=>{drawing=b.dataset.drawing;showDrawing()}
$('copy').onclick=async()=>{
  try{
    await navigator.clipboard.writeText(active.prompt)
    $('copy').textContent='已复制'
  }catch{
    const range=document.createRange()
    range.selectNodeContents($('prompt'))
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    $('copy').textContent='已选中，请复制'
  }
}
window.addEventListener('hashchange',()=>{
  const match=byId(location.hash.slice(1))
  if(!match||match===active)return
  active=match;clear();select(active,true)
})
filter()
