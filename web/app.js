import { pcb, schematic } from './board.js'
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
let design=null, mode='pcb', panel='overview', selected='', scale=1, x=0,y=0
let data={versions:[],examples:[]}, busy=false, ticket=0, loading=false, checking=false
async function request(path,body){
  const res=await fetch('/api/'+path,body?{method:'POST',headers:{'Content-Type':'application/json','X-WishPCB':'1'},body:JSON.stringify(body)}:{})
  const obj=await res.json()
  if(!res.ok) throw new Error(obj.error || '请求失败')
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
function draw(){
  const g=$('graphic'), board=design?.board
  $('layer').hidden=mode!=='pcb'
  if (!board) {
    g.innerHTML='<div class="empty"><img src="/icon.svg" width="55" alt=""><h2>从一句需求开始</h2><p>试试左侧的温湿度监测板，先生成第一版电路。</p></div>'
    $('legend').innerHTML=''
    return
  }
  const diff=mode==='diff'
  const removed=diff && design.changes.some(v=>v.startsWith('移除'))
  const added=diff && design.parent && design.changes.some(v=>v.startsWith('新增'))
  g.innerHTML=mode==='sch'?schematic(board):pcb(board, diff?'all':$('layer').value,selected,added,removed ? design.removed : null)
  $('legend').innerHTML=mode==='sch'?'已连接引脚 · 简化网络图':diff?(design.parent?esc(design.changes.join(' · ')):'首版基线'):
    [['top','顶层信号'],['bottom','底层电源']].filter(([v])=>['all',v].includes($('layer').value)).map(([v,t])=>`<span class="${v}">${t}</span>`).join('')
}
function zoom(next) {
  scale=Math.min(3, Math.max(.5,next))
  if (scale<=1) x=y=0
  $('graphic').style.transform=`translate(${x}px,${y}px) scale(${scale})`
  $('percent').textContent=Math.round(scale*100)+'%'
}
const row=(name,value)=>`<div class="row"><span>${name}</span><b>${value}</b></div>`
function inspect(){
  const el=$('content'), d=design
  if(!d) {
    el.innerHTML='<section><h3>可用板型</h3><b>双层环境监测载板</b><p>ESP32-C3 SuperMini 提供 USB-C 供电，外接 SHT30 温湿度模块，可选 BH1750 光照接口。</p><p>宽 40–100 mm，高 30–80 mm。光照版请预留至少 48 × 33 mm。</p></section>'
    return
  }
  const {spec:s,bom,board}=d
  if(panel==='checks'){
    el.innerHTML=`<section><h3>嘉立创 EDA 原生检查</h3>${d.native ?
      row('原理图 ERC',esc(d.native.ercCount)+' 项问题')+row('PCB DRC',esc(d.native.drcCount)+' 项违规')+
      row('原理图与 PCB 网表',d.native.netsMatch?'匹配':'待复核')+
      row('孔位、走线与锁定',d.native.geometryMatch?'匹配':'待复核')+
      row('焊盘 / 走线段',esc(d.native.pinCount)+' / '+esc(d.native.traceSegments))+
      '<small>客户端 '+esc(d.native.version)+' · '+(d.native.ok?'已通过':'待处理')+'</small>'
      :'<p>此快照还没有匹配的原生检查记录。</p>'}
      <button id="native" ${checking?'disabled':''}>${checking?'正在回读 EDA…':d.native?'重新检查':'运行原生检查'}</button>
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
  el.innerHTML=`<section><h3>设计参数</h3>${row('板框尺寸',s.widthMm+' × '+s.heightMm+' mm')}${row('叠层','双层 · FR-4')}${row('供电接口','USB-C')}${row('传感总线','I²C · 100 kHz')}${row('计划数量',s.quantity+' 套')}</section>
    <section><h3>单板物料预算</h3><div class="amount"><strong>${money(bom.unit)}</strong> / ${money(s.budgetCny)}</div>
    <div class="meter"><div style="width:${bom.unit/s.budgetCny*100}%"></div></div>
    <small>样例估算 · 余量 ${money(s.budgetCny-bom.unit)}</small></section>
    <section><h3>器件与接口 <small>${board.components.length}</small></h3>${board.components.map(c=>`<button data-ref="${esc(c.ref)}" class="component ${selected===c.ref?'active':''}"><code>${esc(c.ref)}</code><span>${esc(c.value)}<small>${esc(c.address?'外接模块 · '+c.address:'主控 · USB-C 供电')}</small></span></button>`).join('')}</section>
    <section><button class="ok" data-panel="checks">${icon('check')} ${d.checks.length} 项载板检查通过 ${icon('right')}</button><small>${d.native?.ok?'原生 ERC / DRC 通过':d.native?'原生检查待处理':d.eda.ok?'EDA 文件格式已验证':'EDA 格式待验证'} · 尚未实测</small></section>
    <section><h3>本版需求</h3><p>${esc(d.prompt)}</p>${d.parent?'<button class="base" data-id="'+esc(d.parent)+'">查看上版 · '+esc(d.parent.slice(-5))+'</button>':''}</section>`
}
function render() {
  const d=design, s=d?.spec
  $('revision').textContent=d?'V'+d.revision:'新设计'
  $('actionTitle').textContent=d?'改版需求':'设计需求'
  $('badge').textContent=d?' '+d.checks.length:''
  $('changeTitle').textContent=d?(d.parent?'本次变更':'首版设计'):'当前模板'
  $('changes').textContent=d?d.changes.join(' · '):'USB-C 供电 · 温湿度监测 · 可选光照检测'
  $('delta').textContent=d?.delta?(d.delta>0?'+':'−')+money(Math.abs(d.delta))+' / 板':''
  $('eda').textContent=d?(d.eda.ok?'嘉立创 EDA '+d.eda.version+' · 格式通过':'EDA 格式待验证'):'设计保存在本机'
  $('versionId').textContent=d?d.id+'  ·  '+d.parsed.source:''
  $('export').setAttribute('aria-disabled',String(!d))
  if(d) $('export').href='/api/zip/'+d.id
  else $('export').removeAttribute('href')
  $('locks').hidden=!d
  $('lockRows').innerHTML=d?row('板框',s.widthMm+' × '+s.heightMm+' mm')+row('安装孔','4 × Ø2.7 mm')+row('固定对象','U1 · J1 · 基础走线'):''
  const light=s?.light
  const next=light?'移除光照传感器，其他部分保持不变。':data.examples[1]
  prompt(d?next:data.examples[0])
  $('run').querySelector('span').textContent=d?'生成改版':'生成工程'
  const chips=d?[[light?'移除光照':'增加光照',next],['调整预算','单板预算改为 28 元'],['测试锁定',data.examples[2]]]:
    [['温湿度板',data.examples[0]],['带光照监测','做一块 50 × 35 mm 温湿度监测板，加入光照传感器。']]
  $('quick').replaceChildren(...chips.map(([name,s])=>{
    const btn=document.createElement('button')
    btn.textContent=name
    btn.onclick=()=>{prompt(s);$('prompt').focus();feedback()}
    return btn
  }))
  $('versions').innerHTML=data.versions.map(v=>`<button class="history-row ${v.id===d?.id?'active':''}" data-id="${esc(v.id)}" title="${esc(v.prompt)}">
    <span>V${v.revision}</span><div>${v.light?'温湿度 + 光照':'温湿度监测'}<small>${new Date(v.created).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})} · ${v.id.slice(-5)}</small></div></button>`).join('') || '<small>生成后将自动保留每个版本。</small>'
  $('total').textContent=data.versions.length
  selected=''; zoom(1); draw(); inspect()
}
function pending(value) {
  $('run').disabled=value
  $('prompt').readOnly=value
  $('provider').disabled=value
  $('new').disabled=busy
  for(const b of $('quick').children)b.disabled=value
}
async function select(id) {
  if(busy) return
  const myTicket=++ticket
  loading=true; pending(true)
  try {
    feedback()
    const version=id?await request('design/'+id):null
    if(myTicket!==ticket)return
    design=version
    render()
    if(data.invalid) feedback('有 '+data.invalid+' 个异常快照已跳过。')
  } catch(e){if(myTicket===ticket)feedback(e.message)}
  finally {if(myTicket===ticket){loading=false;pending(false)}}
}
$('run').onclick=async()=>{
  if (busy||loading) return
  busy=true; pending(true); feedback()
  const label=$('run').querySelector('span'), old=label.textContent
  $('run').disabled=true; label.textContent='正在生成与复验…'
  try {
    const next=await request('design',{prompt:$('prompt').value,provider:$('provider').value,parent:design?.id??null})
    try {data=await request('list')} catch {
      data.versions.unshift({...next,light:next.spec.light})
      feedback('工程已生成，历史列表暂未同步。')
    }
    design=next
    mode='pcb'; $('layer').value='all'
    for(const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('active',b.dataset.mode===mode)
    render()
  } catch(e) {label.textContent=old;feedback(e.message+(design?' 原版本已保留。':''))}
  finally {busy=false; pending(false)}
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
async function verifyNative(){
  if(!design || checking || busy || loading)return
  const selectedVersion=design
  checking=true; feedback(); inspect()
  try{
    selectedVersion.native=await request('native/'+selectedVersion.id,{})
  } catch(e){feedback(e.message)}
  finally{checking=false;inspect()}
}
$('new').onclick=()=>{select(null);$('prompt').focus()}
$('versions').onclick=e=>{const b=e.target.closest('[data-id]'); if(b) select(b.dataset.id)}
$('content').onclick=e=>{const b=e.target.closest('[data-id]'); if(b) select(b.dataset.id)}
$('prompt').oninput=()=>{$('count').textContent=$('prompt').value.length+' / 2000';feedback()}
$('provider').onchange=()=>{$('privacy').hidden=$('provider').value==='local'}
$('layer').onchange=draw
$('plus').onclick=()=>zoom(scale+.2)
$('minus').onclick=()=>zoom(scale-.2)
$('fit').onclick=()=>zoom(1)
let drag
$('graphic').onpointerdown=e=>{
  if(scale<=1)return
  drag={x:e.clientX-x,y:e.clientY-y}
  $('graphic').setPointerCapture(e.pointerId)
}
$('graphic').onpointermove=e=>{
  if(!drag)return
  x=e.clientX-drag.x; y=e.clientY-drag.y; zoom(scale)
}
$('graphic').onlostpointercapture=()=>{drag=null}
document.addEventListener('click',e=>{
  if(e.target.id==='native')return verifyNative()
  const ref=e.target.closest('[data-ref]')?.dataset.ref
  const tab=e.target.closest('[data-panel]')?.dataset.panel
  const view=e.target.closest('[data-mode]')?.dataset.mode
  if(ref){selected=ref===selected?'':ref;draw();inspect()}
  if(tab){
    panel=tab
    document.querySelectorAll('.tabs button').forEach(b=>b.classList.toggle('active',b.dataset.panel===panel))
    $('content').scrollTop=0; inspect()
  }
  if(view){
    mode=view
    document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode))
    zoom(1);draw()
  }
})
try {
  data=await request('list')
  await select(data.versions[0]?.id)
} catch(e){feedback(e.message)}
