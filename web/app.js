import { pcb, schematic, kindOf, netsOf, compareBoards } from './board.js'
const $ = id => document.getElementById(id)
const icons={
  plus:'M12 5v14M5 12h14', right:'M4 12h16m-6-6 6 6-6 6', down:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  chip:'M5 5h14v14H5zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M9 9h6v6H9z',
  spark:'m10 3 2.5 7L19 12l-6.5 2.2L10 21l-2.4-6.8L1 12l6.6-2L10 3m9-2v6m-3-3h6',
  lock:'M6 10h12v10H6zM8 10V7a4 4 0 0 1 8 0v3m-4 4v2',
  sch:'M3 3h6v6H3zM15 15h6v6h-6zM9 6h9v9M6 9v9h9',
  diff:'M7 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0m14 14a2 2 0 1 1-4 0 2 2 0 1 1 4 0M5 7v9q0 3 3 3h4m-3-3 3 3-3 3M19 17V8q0-3-3-3h-4m3 3-3-3 3-3',
  fit:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6', check:'m5 12 4 4 10-10',time:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2'
}
const icon = name => `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`
for(const i of document.querySelectorAll('[data-icon]')) i.innerHTML=icon(i.dataset.icon)
const esc = s => String(s).replace(/[&<>"']/g, c=>'&#'+c.charCodeAt(0)+';')
const money = n => '¥'+n.toFixed(2)
let original=false,design=null, comparison=null, mode='pcb', panel='overview', selected='', scale=1, x=0,y=0
let data={versions:[],examples:[]}, busy=false, ticket=0, loading=false, checking=false
let connection=null, probing=false
async function request(path,body){
  const res=await fetch('/api/'+path,body?{method:'POST',headers:{'Content-Type':'application/json','X-WishPCB':'1'},body:JSON.stringify(body)}:{})
  const obj=await res.json()
  if(!res.ok) throw Object.assign(new Error(obj.error || '请求失败'),{connection:obj.connection})
  return obj
}
function feedback(message=''){
  $('feedback').hidden=!message
  $('feedback').textContent=message
}
function prompt(s) {
  $('prompt').value=s
  $('count').textContent=s.length+' / 2000'
}
const locked = c => c.locked ?? c.ref!=='J2'
const typeNames={controller:'主控',upstream:'上游接口',header:'外接模块',led:'指示灯',button:'按键',resistor:'电阻',photoresistor:'光敏电阻',capacitor:'电容'}
const titleOf=v=>v.title || ((v.spec?.light ?? v.light)?'温湿度 + 光照':'温湿度监测')
function providers(){
  const select=$('provider')
  for(const option of select.options){
    if(option.value==='local')continue
    option.dataset.name ??= option.textContent
    option.disabled=!!data.models && !data.models[option.value]
    option.textContent=option.dataset.name+(option.disabled?' · 未配置':'')
  }
  if(select.selectedOptions[0]?.disabled)select.value='local'
  $('privacy').hidden=select.value==='local'
  $('privacy').textContent='将发送需求至所选模型，可能产生 API 费用。'
}
function diffLegend(){
  if(!design.parent)return '首版基线'
  if(!comparison)return '父版本不可用'
  const {added,removed,changed,newLines,oldLines,rewired}=comparison
  const tags=[
    ['added','新增',added.size,newLines.size],
    ['removed','移除',removed.length,oldLines.length],
    ['changed','调整',changed.size,0],
    ['changed','改接',rewired.size,0,' 脚']
  ]
  return tags.filter(([, ,count,traces])=>count||traces).map(([color,label,count,traces,unit=' 件'])=>
    `<span class="${color}">${label} ${[count&&count+unit,traces&&traces+' 线'].filter(Boolean).join(' / ')}</span>`).join('') || '器件与走线均未变化'
}
function draw(){
  const g=$('graphic'), board=design?.board
  $('layer').hidden=!board || mode!=='pcb'
  const canShow=mode==='sch'&&design?.native?.ok&&design.native.manufacturing?.ok&&design.native.manufacturing.hashes?.['schematic.png']
  $('original').hidden=!canShow
  $('net').hidden=!board || mode==='diff'||!!(canShow&&original)
  $('original').textContent=original?'交互连线':'EDA 原图'
  if(canShow&&original){
    const image=new Image()
    image.alt='嘉立创 EDA 原理图'
    image.draggable=false
    image.onerror=()=>{if(g.contains(image))feedback('原图读取失败，请重新运行原生检查。')}
    image.src='/api/schematic/'+design.id
    g.replaceChildren(image)
    $('legend').textContent='嘉立创 EDA 原图'
    return
  }
  if (!board) {
    g.innerHTML='<div class="empty"><img src="/icon.svg" width="55" alt=""><h2>从一句需求开始</h2><p>写下想要的功能、尺寸和预算，或选择示例生成第一版电路。</p></div>'
    $('legend').innerHTML=''
    return
  }
  const diff=mode==='diff', net=diff?'':$('net').value
  g.innerHTML=mode==='sch'?schematic(board,selected,net):pcb(board,diff?'all':$('layer').value,selected,diff?comparison:null,net)
  const pins=net?board.components.flatMap(c=>c.pads.filter(p=>p.net===net).map(p=>c.ref+'.'+p.number)):[]
  $('legend').innerHTML=diff?diffLegend():net?esc(net+' · '+pins.join(' ↔ ')):mode==='sch'?'简化原理图 · 圆点表示连接':
    [['top','顶层铜'],['bottom','底层铜']].filter(([v])=>['all',v].includes($('layer').value)).map(([v,t])=>`<span class="${v}">${t}</span>`).join('')
}
function zoom(next) {
  scale=Math.min(3, Math.max(.5,next))
  if (scale<=1) x=y=0
  $('graphic').style.transform=`translate(${x}px,${y}px) scale(${scale})`
  $('percent').textContent=Math.round(scale*100)+'%'
}
const row=(name,value)=>`<div class="row"><span>${name}</span><b>${value}</b></div>`
function component(c,description){
  const info=description||[typeNames[kindOf(c)]||c.kind,c.address,locked(c)?'已锁定':''].filter(Boolean).join(' · ')
  const pins=c.pads.filter(p=>p.net).map(p=>p.number+' '+p.name+' → '+p.net).join('  /  ')
  return `<button data-ref="${esc(c.ref)}" class="component ${selected===c.ref?'active':''}" aria-pressed="${selected===c.ref}">
    <code>${esc(c.ref)}</code><span>${esc(c.value)}<small>${esc(info)}</small>
    ${selected===c.ref?`<small>${esc(c.footprint)}<br>${esc(pins)}</small>`:''}</span></button>`
}
function selectionPanel({selection,board,prompt,parsed}){
  const choices=selection?.choices||[]
  const alternatives=selection?.alternatives||[]
  const provider=parsed.source==='host'?'宿主意图':parsed.source==='local'?'本地规则':parsed.model||parsed.source
  return `<section><h3>本版需求 <small>${esc(provider)}</small></h3><p>${esc(prompt)}</p></section>
    <section><h3>选型依据</h3><p>${esc(selection?.reason||'历史工程未记录选型依据，以下列出实际采用的器件。')}</p></section>
    <section><h3>已选器件 <small>${board.components.length}</small></h3>
    ${board.components.map(c=>{
      const choice=choices.find(o=>o.ref===c.ref)
      return component(c,choice && [choice.model!==c.value?choice.model:'',choice.reason].filter(Boolean).join(' · '))
    }).join('')}</section>
    <section><h3>替代方案 <small>${alternatives.length}</small></h3>
    ${alternatives.map(a=>`<div class="option"><div class="row"><strong>${esc(a.models)}</strong><b>${money(a.unit)}</b></div><p>${esc(a.reason)}</p></div>`).join('') ||
      `<p>${selection?'本次未找到可用的替代组合。':'历史工程未记录候选方案。'}</p>`}
    ${alternatives.length?'<small>单板物料估算，采用样例单价。</small>':''}</section>`
}
function metricPanel(d){
  if(mode!=='diff'||!d.metrics)return ''
  const {compared,rows}=d.metrics
  const value=(n,row)=>n==null?'—':esc(n.toFixed(row.digits))
  const label=compared?'相对 V'+(d.revision-1):d.parent?'父版不可用':'首版基线'
  return '<section><h3>关键指标 <small>'+label+'</small></h3>'+
    '<table class="metrics"><thead><tr><th>估算项目</th>'+(compared?'<th>上版</th>':'')+'<th>本版</th></tr></thead><tbody>'+
    rows.map(r=>'<tr class="'+(r.changed?'impact':'')+'"><td>'+esc(r.label)+' <small>'+esc(r.unit)+'</small></td>'+
      (compared?'<td>'+value(r.from,r)+'</td>':'')+'<td>'+value(r.to,r)+'</td></tr>').join('')+
    '</tbody></table><p>'+(compared?'绿色行标出本次变化。':'')+'按设计条件计算，未实测。</p></section>'
}
function exportLabel(){
  const ready=design?.native?.ok&&design.native.manufacturing?.ok
  $('exportName').textContent=design&&!ready?'导出预览':'导出工程'
  $('export').title=ready?'含原生制造文件与复验报告':'含可编辑工程和制造预览。原生检查通过后可附上原生制造文件。'
}
function inspect(){
  const el=$('content'), d=design
  exportLabel()
  if(!d) {
    el.innerHTML=`<section><h3>一句话设计双层载板</h3><p>说明想测什么、如何交互或是否需要 Wi-Fi。愿板会在器件库内选择主控、接口与模块，生成可编辑的嘉立创 EDA 工程。</p></section>
      <section><h3>可组合功能</h3>${row('环境感知','温湿度、气压、光照、明暗')+row('运动与时间','姿态、时钟')+row('显示与交互','OLED、指示灯、按键')+row('连接方式','主控或无主控扩展')}</section>
      <section><h3>增量改版</h3><p>首版锁定板框、安装孔、初始器件和走线。追加需求可从版本记录中选择任意一版继续。</p></section>`
    return
  }
  const {spec:s,bom,board}=d
  if(panel==='selection'){
    el.innerHTML=selectionPanel(d)
    return
  }
  if(panel==='checks'){
    const date=d.native?.checkedAt && new Date(d.native.checkedAt)
    const checkedAt=date&&Number.isFinite(date.getTime())?date.toLocaleString('zh-CN',{hour12:false}):'时间未记录'
    el.innerHTML=`<section><h3>嘉立创 EDA 原生检查</h3>
      <div class="connection"><button id="probe" ${checking||probing?'disabled':''}>${probing?'检测中…':'检测连接'}</button>
      <small role="status">${probing?'正在读取客户端模式':connection?esc(connection.label):'需要本地工程模式'}</small></div>
      ${!probing&&connection?'<p class="hint">'+esc(connection.detail)+'</p>':''}
      ${d.native ? '<small>上次检查 · '+esc(checkedAt)+'</small>'+
      row('原理图 ERC',esc(d.native.ercCount)+' 项问题')+row('PCB DRC',esc(d.native.drcCount)+' 项违规')+
      row('原理图与 PCB 网表',d.native.netsMatch?'匹配':'待复核')+
      row('孔位、走线与锁定',d.native.geometryMatch?'匹配':'待复核')+
      row('焊盘 / 走线段',esc(d.native.pinCount)+' / '+esc(d.native.traceSegments))+
      (d.native.manufacturing?.ok?row('原生制造文件','交叉核对通过')+
      '<small>Gerber、钻孔、BOM、坐标与 '+esc(d.native.manufacturing.ipcPins)+' 个测试点已核对，随工程包导出。</small>':
      d.native.manufacturing?'<p>原生制造文件待复核。'+esc(d.native.manufacturing.detail)+'</p>':'')+
      '<small>客户端 '+esc(d.native.version)+' · '+(d.native.ok?'已通过':'待处理')+'</small>'
      :'<p>此快照还没有匹配的原生检查记录。</p>'}
      <button id="native" ${checking||probing?'disabled':''}>${checking?'正在回读 EDA…':d.native?'重新检查':'运行原生检查'}</button>
      <small>通过本机 EDA 在独立隐藏窗口检查临时副本。</small></section>
      <section><h3>载板规则 · ${d.checks.length} 项</h3>${d.checks.map(c=>`<details><summary>${icon('check')}${esc(c.label)}</summary><p>${esc(c.detail)}</p></details>`).join('')}</section>
      <section><h3>EDA 文件格式</h3><p>${esc(d.eda.detail)}</p>${d.eda.files.map(f=>row(esc(f.path.split('/').pop()),f.errors+' 错误 · '+f.warnings+' 警告')).join('')}
      <p>格式检查仅保证文件结构。请另行复核器件封装和实板功能。</p></section>`
    return
  }
  if(panel==='bom'){
    el.innerHTML=`<section><h3>采购清单 · 单板</h3>${bom.items.map(i=>`<div class="part"><div><b>${esc(i.name)}</b><small>${esc(i.ref)} · ${i.count} × ${money(i.price)}</small></div><strong>${money(i.total)}</strong></div>`).join('')}
    ${row('单板估算',money(bom.unit))}${row(s.quantity+' 套合计',money(bom.batch))}
    <p>采用样例单价，未查询实时报价，不含 PCB、加工和运费。</p></section>`
    return
  }
  const nets=netsOf(board)
  const power=s.controller==='passive'?'上游接口 · 3.3 V':'主控 USB-C'
  const hasBus=['SDA','SCL'].every(n=>nets.includes(n))
  el.innerHTML=metricPanel(d)+`<section><h3>设计参数</h3>${row('板框尺寸',s.widthMm+' × '+s.heightMm+' mm')}${row('叠层','双层 · FR-4')}${row('供电接口',power)}${hasBus?row('通信总线','I²C · 100 kHz'):''}${row('连接规模',nets.length+' 个网络 · '+board.traces.length+' 条走线')}${row('计划数量',s.quantity+' 套')}</section>
    <section><h3>单板物料预算</h3><div class="amount"><strong>${money(bom.unit)}</strong> / ${money(s.budgetCny)}</div>
    <div class="meter"><div style="width:${bom.unit/s.budgetCny*100}%"></div></div>
    <small>样例估算 · 余量 ${money(s.budgetCny-bom.unit)}</small></section>
    <section><h3>器件与接口 <small>${board.components.length}</small></h3>${board.components.map(c=>component(c)).join('')}
      <button class="base" data-panel="selection">查看选型与替代方案 ${icon('right')}</button></section>
    <section><button class="ok" data-panel="checks">${icon('check')} ${d.checks.length} 项载板检查通过 ${icon('right')}</button><small>${d.native?.ok?'原生 ERC / DRC 通过':d.native?'原生检查待处理':d.eda.ok?'EDA 文件格式已验证':'EDA 格式待验证'} · 尚未实测</small></section>
    <section><h3>本版需求</h3><p>${esc(d.prompt)}</p>${d.parent?'<button class="base" data-id="'+esc(d.parent)+'">查看上版 · '+esc(d.parent.slice(-5))+'</button>':''}</section>`
}
function suggestions(d){
  const samples=data.examples
  if(!d)return [['温湿度板',samples[0]],['Wi-Fi 气象站',samples[3]],['I²C 扩展板',samples[4]],['按键与指示灯',samples[5]],
    ['明暗感应','做一块天黑亮红灯、天亮熄灭的 USB-C 提示板，LED 电流上限 2 mA，单板预算 15 元。'],
    ['温湿度与光照','做一块 50 × 35 mm 温湿度监测板，加入光照传感器。']].filter(([,s])=>s)
  const names={ambient:'明暗感应',light:'光照',temperature:'温湿度',pressure:'气压',motion:'姿态',display:'OLED 显示',clock:'时钟',button:'按键',led:'指示灯'}
  const chips=[]
  const flex=d.board.components.filter(c=>!locked(c))
  const fixedPins=new Set(d.board.traces.filter(t=>t.locked).flatMap(t=>[t.from,t.to].map(p=>p?.split('.')[0])))
  const frozen=new Set(d.board.components.filter(c=>locked(c)||fixedPins.has(c.ref)).flatMap(c=>c.features??[]))
  const removable=new Set(flex.filter(c=>!fixedPins.has(c.ref)&&!c.features?.some(f=>frozen.has(f))).map(c=>{
    const features=c.features||[c.feature??(!c.kind&&c.ref==='J2'?'light':null)]
    return features.map(k=>names[k]).filter(Boolean).join('和')
  }).filter(Boolean))
  if(d.spec.ambient&&!d.spec.led)chips.push(['天黑亮红灯','加一个指示灯，天黑亮红灯，天亮熄灭，LED 电流上限 2 mA，安装孔和 USB-C 不动。'])
  if(flex.some(c=>c.ref==='R1')&&(d.spec.ledMaxMa??4)>1)chips.push(['降至 1 mA','把 LED 电流上限降到 1 mA，其他部分保持不变。'])
  if(flex.length)chips.push(['追加锁定','锁定 '+flex.map(c=>c.ref).join('、')+'，锁定全部现有走线。'])
  for(const label of removable)chips.push(['移除'+label,'移除'+label+'，其他部分保持不变。'])
  const passive=d.spec.controller==='passive'
  if(d.spec.ambient&&!d.spec.button)chips.push(['增加按键','增加一个按键，安装孔和 USB-C 不动。'])
  else if(!d.spec.light)chips.push(['增加光照',passive?'增加光照检测，板框和安装孔不变。':samples[1]])
  else if(!removable.size && !d.spec.pressure && samples[3])chips.push(['增加气压','增加气压检测。'])
  const budget=d.bom.unit<28 && d.spec.budgetCny!==28?28:Math.ceil(d.spec.budgetCny+5)
  chips.push(['调整预算','单板预算改为 '+budget+' 元'],['测试锁定',passive?'将安装孔向右移动 3 mm':samples[2]])
  return chips
}
function lockRows({board}){
  const refs=board.components.filter(locked).map(c=>c.ref)
  const lines=board.traces.filter(t=>t.locked??t.id?.startsWith('J1-')).length
  const holes=[...new Set(board.holes.map(h=>h.drill))].map(drill=>board.holes.filter(h=>h.drill===drill).length+' × Ø'+drill+' mm')
  return row('板框',board.widthMm+' × '+board.heightMm+' mm')+row('安装孔',esc(holes.join(' · ')||'无'))+
    row('固定器件',esc(refs.join(' · ')||'无'))+row('固定走线',lines+' 条')
}
function render(previous) {
  const d=design
  history.replaceState(null,'',location.pathname+(d?'#'+d.id:''))
  $('editCopy').disabled=!d||checking
  comparison=d?compareBoards(d.board,previous?.board):null
  $('net').replaceChildren(new Option('全部网络',''),...(d?netsOf(d.board):[]).map(n=>new Option(n,n)))
  $('title').textContent=d?titleOf(d):'硬件设计工作台'
  $('title').title=$('title').textContent
  providers()
  $('revision').textContent=d?'V'+d.revision:'新设计'
  $('actionTitle').textContent=d?'改版需求':'设计需求'
  $('badge').textContent=d?' '+d.checks.length:''
  $('changeTitle').textContent=d?(d.parent?'本次变更'+(previous?' · 相对 V'+previous.revision:''):'首版设计'):'设计流程'
  const wiring=comparison?Array.from(comparison.rewired,([pin,{ref,from}])=>ref+' '+pin.name+' '+(from||'NC')+' → '+(pin.net||'NC')):[]
  $('changes').textContent=d?[...d.changes,...wiring].join(' · '):'解析需求 → 器件选型 → 生成原理图与 PCB → 规则检查 → 导出生产文件'
  $('delta').textContent=d?.delta?(d.delta>0?'+':'−')+money(Math.abs(d.delta))+' / 板':''
  $('eda').textContent=d?(d.eda.ok?'嘉立创 EDA '+d.eda.version+' · 格式通过':'EDA 格式待验证'):'设计保存在本机'
  $('versionId').textContent=d?d.id+'  ·  '+d.parsed.source:''
  $('export').setAttribute('aria-disabled',String(!d))
  if(d) $('export').href='/api/zip/'+d.id
  else $('export').removeAttribute('href')
  $('locks').hidden=!d
  $('lockRows').innerHTML=d?lockRows(d):''
  const chips=suggestions(d)
  prompt(d?'':chips[0]?.[1]||'')
  $('prompt').placeholder=d?'输入希望改动的内容，或点选下方示例。':'描述产品的功能、板框和预算。'
  $('summaryPrompt').hidden=!d
  $('summaryPrompt').innerHTML=d?'<b>本版需求</b>'+esc(d.prompt):''
  original=false
  $('run').querySelector('span').textContent=d?'生成改版':'生成工程'
  $('quick').replaceChildren(...chips.map(([name,s])=>{
    const btn=document.createElement('button')
    btn.textContent=name
    btn.onclick=()=>{prompt(s);$('prompt').focus();feedback()}
    return btn
  }))
  historyRows()
  $('content').scrollTop=0
  $('command').scrollTop=0
  $('changes').parentElement.scrollTop=0
  selected=''; zoom(1); draw(); inspect()
}
function historyRows(){
  const d=design
  $('versions').innerHTML=data.versions.map(v=>`<button class="history-row ${v.id===d?.id?'active':''}" data-id="${esc(v.id)}" title="${esc(v.prompt)}">
    <span>V${v.revision}</span><div>${esc(titleOf(v))}<small>${new Date(v.created).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})} · ${v.id.slice(-5)}</small></div></button>`).join('') || '<small>生成后将自动保留每个版本。</small>'
  $('total').textContent=data.versions.length
}
function pending(value) {
  value=value||checking||probing
  $('editCopy').disabled=value||!design||checking
  $('run').disabled=value
  $('prompt').readOnly=value
  $('provider').disabled=value
  $('new').disabled=busy||checking||probing
  $('copyWish').disabled=value
  $('reload').disabled=value
  $('autoCheck').disabled=value||checking
  for(const b of $('quick').children)b.disabled=value
}
async function select(id) {
  if(busy||checking||probing) return
  const myTicket=++ticket
  loading=true; pending(true)
  try {
    feedback()
    const version=id?await request('design/'+id):null
    const parent=version?.parent
    const previous=parent?(design?.id===parent?design:await request('design/'+parent).catch(()=>null)):null
    if(myTicket!==ticket)return
    design=version
    render(previous)
    if(parent&&!previous)feedback('父版本不可用，已保留当前工程的图纸与明细。')
    else if(data.invalid) feedback('有 '+data.invalid+' 个异常快照已跳过。')
  } catch(e){if(myTicket===ticket)feedback(e.message)}
  finally {if(myTicket===ticket){loading=false;pending(false)}}
}
$('run').onclick=async()=>{
  if (busy||loading||checking||probing) return
  busy=true; pending(true); feedback()
  let verify=false
  const label=$('run').querySelector('span'), old=label.textContent
  $('run').disabled=true; label.textContent='正在生成与复验…'
  try {
    const next=await request('design',{prompt:$('prompt').value,provider:$('provider').value,parent:design?.id??null})
    try {data=await request('list')} catch {
      data.versions.unshift({...next,light:next.spec.light})
      feedback('工程已生成，历史列表暂未同步。')
    }
    const previous=design
    design=next
    mode='pcb'; $('layer').value='all'
    for(const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('active',b.dataset.mode===mode)
    render(previous)
    verify=$('autoCheck').checked
  } catch(e) {label.textContent=old;feedback(e.message+(design?' 原版本已保留。':''))}
  finally {busy=false; pending(false)}
  if(verify){
    document.querySelector('.tabs [data-panel=checks]').click()
    await verifyNative()
  }
}
$('export').onclick=async e=>{
  e.preventDefault()
  const v=design
  if(!v)return
  try{
    const response=await fetch('/api/zip/'+v.id)
    if(!response.ok)throw new Error((await response.json()).error)
    const blob=URL.createObjectURL(await response.blob())
    const a=document.createElement('a')
    a.href=blob
    a.download='WishPCB-'+v.id+'.zip'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(blob),20000)
  }catch(err){feedback('导出失败。'+err.message)}
}
$('editCopy').onclick=async()=>{
  if(!design||checking||busy||loading||probing)return
  const version=design
  checking=true; feedback();pending(true)
  $('editCopy').textContent='正在打开…'
  try{
    const result=await request('open/'+version.id,{})
    connection=null
    if(version===design)feedback((result.tabsReady
      ? '已在嘉立创打开 P1 原理图和 PCB1。'
      : '已新建副本，未确认图页就绪。请在嘉立创工程树双击 P1 和 PCB1。')+
      '副本位于本地工程目录的 '+result.folder+'，原快照已保留。')
  }catch(e){connection=e.connection??null;if(version===design)feedback(e.message)}
  finally{checking=false;$('editCopy').textContent='用 EDA 打开副本';pending(loading||busy);inspect()}
}
async function detectConnection(){
  if(checking||probing||busy||loading)return
  probing=true; pending(true); inspect()
  try{
    connection=await request('eda-status',{})
    if(connection.local)feedback()
  }catch(e){connection=null;feedback(e.message)}
  finally{probing=false;pending(loading||busy);if(panel==='checks')inspect()}
}
async function verifyNative(){
  if(!design || checking || busy || loading || probing)return
  const selectedVersion=design
  checking=true; pending(true); feedback(); inspect()
  try{
    selectedVersion.native=await request('native/'+selectedVersion.id,{})
    connection=null
  } catch(e){connection=e.connection??null;feedback(e.message)}
  finally{checking=false;pending(loading||busy);draw();inspect()}
}
$('copyWish').onclick=async()=>{
  const text=$('prompt').value.trim()
  if(!text){feedback('请先输入需求。');$('prompt').focus();return}
  const context=design?'父版本为 '+design.id+'，请改版':'请新建工程'
  const request='$wishpcb '+context+'。按下方需求生成并复验，输出本地链接。需求原文如下。\n'+text
  try{
    await navigator.clipboard.writeText(request)
    feedback('已复制。粘贴至打开本仓库的 Codex 会话，生成后点击版本记录旁的“刷新”。')
  }catch{feedback('无法写入剪贴板。请在本项目的 Codex 会话里输入 $wishpcb 和需求。'+(design?'父版为 '+design.id+'。':''))}
}
$('reload').onclick=async()=>{
  if(busy||loading)return
  const old=new Set(data.versions.map(v=>v.id)),version=design?.id??null
  const refresh=$('reload')
  refresh.disabled=true
  try{
    const updated=await request('list')
    if(loading||busy||version!==(design?.id??null))return
    const additions=updated.versions.filter(v=>!old.has(v.id))
    data=updated
    const direct=additions.filter(v=>v.parent===version&&v.prompt.trim()===$('prompt').value.trim())
    if(direct.length===1){await select(direct[0].id);return}
    historyRows()
    feedback(additions.length?'已读入 '+additions.length+' 份新工程，可在版本记录里选择。':'版本记录已是最新。')
  }catch(e){feedback(e.message)}
  finally{refresh.disabled=loading||busy}
}
$('new').onclick=()=>{select(null);$('prompt').focus()}
$('versions').onclick=e=>{const b=e.target.closest('[data-id]'); if(b) select(b.dataset.id)}
$('content').onclick=e=>{const b=e.target.closest('[data-id]'); if(b) select(b.dataset.id)}
$('prompt').oninput=()=>{$('count').textContent=$('prompt').value.length+' / 2000';feedback()}
$('provider').onchange=providers
$('original').onclick=()=>{original=!original;zoom(1);draw()}
$('layer').onchange=draw
$('net').onchange=draw
$('plus').onclick=()=>zoom(scale+.2)
$('minus').onclick=()=>zoom(scale-.2)
$('fit').onclick=()=>zoom(1)
let drag, moved=false
$('graphic').onpointerdown=e=>{
  moved=false
  if(scale<=1)return
  drag={x:e.clientX-x,y:e.clientY-y,originX:e.clientX,originY:e.clientY}
}
$('graphic').onpointermove=e=>{
  if(!drag || !e.buttons)return
  if(!moved && Math.hypot(e.clientX-drag.originX,e.clientY-drag.originY)<4)return
  if(!moved)$('graphic').setPointerCapture(e.pointerId)
  moved=true
  x=e.clientX-drag.x; y=e.clientY-drag.y; zoom(scale)
}
$('graphic').onpointerup=$('graphic').onlostpointercapture=()=>{drag=null}
document.addEventListener('click',e=>{
  if(e.target.id==='probe')return detectConnection()
  if(e.target.id==='native')return verifyNative()
  if(moved && $('graphic').contains(e.target))return
  const ref=e.target.closest('[data-ref]')?.dataset.ref
  const net=e.target.closest('[data-net]')?.dataset.net
  const tab=e.target.closest('[data-panel]')?.dataset.panel
  const view=e.target.closest('[data-mode]')?.dataset.mode
  if(net && mode!=='diff')$('net').value=$('net').value===net?'':net
  if(ref){selected=ref===selected?'':ref;inspect()}
  if(net || ref)draw()
  if(tab){
    panel=tab
    document.querySelectorAll('.tabs button').forEach(b=>b.classList.toggle('active',b.dataset.panel===panel))
    $('content').scrollTop=0; inspect()
  }
  if(view){
    mode=view
    document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode))
    zoom(1);draw()
    if(panel==='overview'){$('content').scrollTop=0;inspect()}
  }
})
try {
  data=await request('list')
  const target=location.hash.slice(1)
  await select(data.versions.some(v=>v.id===target)?target:data.versions[0]?.id)
  window.addEventListener('hashchange',()=>{const id=location.hash.slice(1);if(data.versions.some(v=>v.id===id))select(id)})
} catch(e){feedback(e.message)}
