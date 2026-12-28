import {hubChips,hubLegend,shortHub} from './hub.js'
import {meterChips,shortMeter,meterLegend} from './meter.js'
import {shortSurface,outlinePreview,previewPanel} from './surface.js'
import {analyzerChips,shortCapture,assemblyDelta,pathLegend} from './capture.js'
import {driveExamples} from './drive.js'
import {copperLayers,planeKey,stackPanel,reliefPanel,reliefList} from './ground.js'
import {readCommand,parseReply,exampleReply} from './rtu.js'
import {localVersions,strictReplacement} from './examples.js'
import {candidatePanel,corePanel,routingPanel,tryAlarm,muteAlarm,tryPwm,autoChips,newChips} from './core.js'
import {keyBox,paintKeys,toggleKey} from './try-keys.js'
import { signalReading, channelRegion, pcb, schematic, kindOf, netsOf, compareBoards, projectTitle, thresholdState } from './board.js'
const $ = id => document.getElementById(id)
const icons={
  chevron:'M6 9l6 6 6-6',search:'M16 16l5 5M18 10.5A7.5 7.5 0 1 1 3 10.5a7.5 7.5 0 1 1 15 0',
  expand:'M4 10V4h6m4 16h6v-6M4 4l6 6m4 4 6 6',shrink:'M10 4v6H4m10 10v-6h6M4 4l6 6m4 4 6 6',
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
const corners = b => b.cornerRadiusMm?'四角 R'+b.cornerRadiusMm+' mm':'直角'
const money = n => n===null?'无法配置':'¥'+n.toFixed(2)
let tracking=false,traceCPU=false,groundPin=''
let original=false,design=null, comparison=null, mode='pcb', panel='overview', selected='', scale=1, x=0,y=0
const hasCurrentRules=()=>data.designSchema===5&&$('release').textContent==='WishPCB '+data.release
const updateNotice='后台仍在运行另一版愿板，设计规则不一致。请双击 WishPCB.cmd 打开和当前页面匹配的工作台。'
let data={versions:[],examples:[]}, busy=false, ticket=0, loading=false, checking=false
let connection=null, probing=false,preview=null,explainTimer,previewTicket=0
const drafts=new Map()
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
function refreshMeaning(){
  clearTimeout(explainTimer)
  const stamp=++previewTicket,parent=design?.id??null
  const box=$('understood'),prompt=$('prompt').value.trim()
  box.hidden=true
  if(preview&&!design){preview=null;draw();inspect()}
  preview=null
  if(!prompt||$('provider').value!=='local')return
  explainTimer=setTimeout(async()=>{
    try{
      const result=await request('understand',{prompt,parent})
      if(stamp!==previewTicket||parent!==(design?.id??null)||busy||loading||checking)return
      const tags=(result.labels??[]).map(v=>'<span>'+esc(v)+'</span>').join('')
      if(!tags&&!result.issue)return
      box.hidden=false
      box.innerHTML=(tags?'<div>'+tags+'</div>':'')+(result.issue?'<p>'+esc(result.issue)+'</p>':'')
      if(result.layout&&!design){
        preview=result.layout
        zoom(1);draw();inspect()
      }
    }catch{ /* The final build independently validates the full request. */ }
  },360)
}
function prompt(s) {
  $('prompt').value=s
  $('count').textContent=s.length+' / 2000'
  refreshMeaning()
}
const locked = c => c.locked ?? c.ref!=='J2'
const typeNames={'io-bank':'输入输出扩展','usb-midi':'音乐控制接口',pot:'线性旋钮',inverter:'反相器',buffer:'缓冲器',dac:'数模转换器',din:'五针乐器接口',accelerometer:'三轴加速度计',als:'照度传感器',nmos:'低边开关',schottky:'续流二极管',buzzer:'蜂鸣器',isp:'下载排针',soic:'板载芯片',mcu:'微控制器',crystal:'高速晶体',ldo:'线性稳压器',transceiver:'半双工收发器',converter:'模数转换器',sink:'风扇驱动',memory:'存储器',humidity:'温湿度传感器',terminal:'接线端口',comparator:'双比较器',thermistor:'热敏电阻',timer:'定时器',power:'电源输入',polar:'电解电容',controller:'主控',upstream:'上游接口',header:'外接模块',led:'指示灯',button:'按键',resistor:'电阻',photoresistor:'光敏电阻',capacitor:'电容',thermometer:'板载温度计'}
const titleOf=projectTitle
function providers(){
  const select=$('provider')
  for(const option of select.options){
    if(option.value==='local')continue
    option.dataset.name ??= option.textContent
    option.disabled=!!data.models && !data.models[option.value]
    option.textContent=option.dataset.name+(option.disabled?' · 未配置':'')
  }
  if(select.selectedOptions[0]?.disabled)select.value='local'
  $('trial').hidden=select.value!=='local'
  $('privacy').hidden=select.value==='local'
  $('privacy').textContent='将发送需求至所选模型，可能产生 API 费用。'
}
function diffLegend(){
  if(!design.parent)return '首版基线'
  if(!comparison)return '父版本不可用'
  const {added,removed,changed,newLines,oldLines,rewired,outline}=comparison
  const corner=r=>r?'R'+r+' mm':'直角'
  const shape=outline?'<span class="changed">板框 '+corner(outline.from)+' → '+corner(outline.to)+'</span>':''
  const tags=[
    ['added','新增',added.size,newLines.size],
    ['removed','移除',removed.length,oldLines.length],
    ['changed','调整',changed.size,0],
    ['changed','改接',rewired.size,0,' 脚']
  ]
  return shape+tags.filter(([, ,count,traces])=>count||traces).map(([color,label,count,traces,unit=' 件'])=>
    `<span class="${color}">${label} ${[count&&count+unit,traces&&traces+' 线'].filter(Boolean).join(' / ')}</span>`).join('') || '器件与走线均未变化'
}
function draw(){
  const g=$('graphic'), board=design?.board
  $('layer').dataset.drawn=$('layer').value
  const outline=mode==='pcb'&&$('layer').value==='outline'
  const drawing=mode==='sch'?'schematic':'pcb'
  const canShow=mode!=='diff'&&design?.native?.ok&&design.native.manufacturing?.ok&&design.native.manufacturing.hashes?.[drawing+'.png']
  $('layer').hidden=!board||mode!=='pcb'||!!(canShow&&original)
  $('original').hidden=!canShow
  $('net').hidden=!board || outline||mode==='diff'||!!(canShow&&original)
  $('original').textContent=original?'交互连线':'EDA 原图'
  if(canShow&&original){
    const image=new Image()
    image.alt='嘉立创 EDA '+(mode==='sch'?'原理图':'PCB 画布')
    image.draggable=false
    image.onerror=()=>{if(g.contains(image))feedback('原图读取失败，请重新运行原生检查。')}
    image.src='/api/'+drawing+'/'+design.id
    g.replaceChildren(image)
    $('legend').textContent='嘉立创 EDA 原图'
    return
  }
  if (!board) {
    g.innerHTML=preview?outlinePreview(preview):'<div class="empty"><img src="/icon.svg" width="55" alt=""><h2>从一句需求开始</h2><p>写下要解决的问题和输入输出。愿板会拆解功能，选择器件并计算所需空间。</p></div>'
    $('legend').innerHTML=''
    return
  }
  const diff=mode==='diff', net=diff?'':$('net').value
  g.innerHTML=mode==='sch'?schematic(board,selected,net,design.view):pcb(board,diff?'all':$('layer').value,selected,diff?comparison:null,net,design.view,groundPin)
  if(outline){
    const checked=design.native?.ok&&design.native.manufacturing?.ok&&design.native.manufacturing.outline?.closed
    $('legend').textContent=checked?'板框层 11 · Gerber 已核对闭合':'板框层 11 · 工程轮廓'
    return
  }
  const foil=$('layer').value
  if(!diff&&mode==='pcb'&&planeKey(design,foil)){
    const key=planeKey(design,foil),side=foil==='ground'?'L2':'L3'
    const plots=design.native?.manufacturing
    const region=plots?.ok&&(side==='L2'?plots.plane:plots.powerPlane)
    $('legend').textContent=side+' · '+key+(region?' · 实铺 '+region.areaMm2+' mm² · '+region.regions+' 个铜区':design.copper?.filled?' · 专业版实铺':' · 只有铺铜边界，需原生复验')
    return
  }
  if(!diff)paintKeys(design,mode,g)
  const probe=hubLegend(design.spec.hub,net)||meterLegend(design.spec.meter,net)||pathLegend(design.spec.capture,net)
  if(probe){$('legend').textContent=probe;return}
  const pins=net?board.components.flatMap(c=>c.pads.filter(p=>p.net===net).map(p=>c.ref+'.'+p.number)):[]
  $('legend').innerHTML=diff?diffLegend():net?esc(net+' · '+pins.join(' ↔ ')):mode==='sch'?(design.view?'工程图页 · 选择网络可联动 PCB':'简化原理图 · 圆点表示连接'):
    [['top',board.stackup?'L1 顶层铜':'顶层铜'],['bottom',board.stackup?'L4 底层铜':design.view?.plane.length?'底层铜与 GND 覆铜':'底层铜']].filter(([v])=>['all',v].includes($('layer').value)).map(([v,t])=>`<span class="${v}">${t}</span>`).join('')
}
function zoom(next) {
  scale=Math.min(8, Math.max(.5,next))
  if (scale<=1) x=y=0
  const bounds=$('canvas').getBoundingClientRect()
  const bounded=(v,size)=>Math.max(-.46*scale*size,Math.min(.46*scale*size,v))
  x=bounded(x,bounds.width); y=bounded(y,bounds.height)
  $('graphic').style.transform=`translate(${x}px,${y}px) scale(${scale})`
  $('percent').textContent=Math.round(scale*100)+'%'
}
function followChannel(cpu=false){
  traceCPU=cpu
  const svg=$('graphic').querySelector('svg')
  const box=svg&&mode!=='diff'&&!(mode==='pcb'&&$('layer').value==='outline')&&channelRegion(design,$('net').value,mode==='sch',cpu)
  if(!box){
    if(tracking)zoom(1)
    tracking=false
    return
  }
  centerDrawing(svg,box)
}

function centerDrawing(svg,box){
  const [left,top,w,h]=box,b=svg.viewBox.baseVal
  const k=Math.min(svg.clientWidth/b.width,svg.clientHeight/b.height)
  if(!k)return
  const next=Math.min(6,Math.max(1,Math.min(svg.clientWidth/w,svg.clientHeight/h)/k))
  x=(b.x+b.width/2-left-w/2)*k*next
  y=(b.y+b.height/2-top-h/2)*k*next
  zoom(next)
  tracking=true
}
function fitLinks(d){
  if(d.invalid||!d.files?.['fit-check.pdf'])return ''
  return '<section class="fit-links"><h3>装配与孔位</h3><div><a href="/api/fit/'+d.id+'" target="_blank" rel="noopener">中文核对图</a>'+
    '<a href="/api/fit-pdf/'+d.id+'" target="_blank" rel="noopener">1∶1 打印 PDF</a></div>'+
    '<a class="guide" href="/api/guide/'+d.id+'" target="_blank" rel="noopener">装配与接线对照表</a>'+
    (d.files['procurement.csv']?'<a class="guide" href="/api/procurement/'+d.id+'" download>按料号合并的备料表 CSV</a>':'')+
    '<small>按图中纸张尺寸和 100% 比例打印。先测 50 mm 标尺，再比对孔位与引脚。</small></section>'
}
function netList(d,nets){
  if(mode==='diff')return ''
  return '<section class="connections"><h3>网络与焊盘 <small>点击高亮</small></h3>'+
    nets.map(net=>{
      const pins=d.board.components.flatMap(c=>c.pads.filter(p=>p.net===net).map(p=>c.ref+'.'+p.number))
      return '<button data-net="'+esc(net)+'" aria-pressed="'+($('net').value===net)+'"><b>'+esc(net)+'</b> <small>'+esc(pins.join(' · '))+'</small></button>'
    }).join('')+'</section>'
}
const row=(name,value)=>`<div class="row"><span>${name}</span><b>${value}</b></div>`
function component(c,description){
  const info=description||[typeNames[kindOf(c)]||c.kind,c.address,locked(c)?'已锁定':''].filter(Boolean).join(' · ')
  const pins=c.pads.filter(p=>p.net).map(p=>p.number+' '+p.name+' → '+p.net).join('  /  ')
  return `<button data-ref="${esc(c.ref)}" class="component ${selected===c.ref?'active':''}" aria-pressed="${selected===c.ref}">
    <code>${esc(c.ref)}</code><span>${esc(c.value)}<small>${esc(info)}</small>
    ${selected===c.ref?`<small>${esc(c.footprint)}<br>${esc(pins)}</small>`:''}</span></button>`
}

function fitSummary(sizing){
  if(!sizing)return ''
  const {fixedWidth:w,fixedHeight:h,compact,attempts,trials}=sizing
  const axes=w&&h?'宽度和高度均固定。':w?'固定宽度，试排不同高度。':h?'固定高度，试排不同宽度。':
    compact?'在候选板框中按面积从小到大试排。':'按功能分区和装配空间试排候选板框。'
  const dims=t=>`${t.widthMm} × ${t.heightMm} mm`
  if(!attempts)return `<section class="sizing"><h3>板框试排 <small>${trials.length} 个候选</small></h3>
    <p>${axes}</p>${trials.map(t=>t.ok?`<div class="row"><b>${dims(t)}</b><b>已选用</b></div>`:
      `<details><summary>${dims(t)} · 未通过</summary><p>${esc(t.reason)}</p></details>`).join('')}</section>`
  return `<section class="sizing"><h3>布局比较 <small>${attempts.length} 组</small></h3><p>${axes}</p>${attempts.map(a=>{
    const end=a.trials.at(-1),state=a.selected?'已选用':end.ok?'可布通':'未通过'
    const label=end.ok?dims(end):a.trials.length+' 个板框'
    return `<details class="fit-variant${a.selected?' chosen':''}"><summary><span>
      <b>${esc(a.models)}</b><span>${label} · ${money(a.unit)} · ${state}</span></span></summary>
      ${a.trials.map(t=>`<p>${dims(t)}　${t.ok?'布线及装配检查通过':esc(t.reason)}</p>`).join('')}</details>`
  }).join('')}</section>`
}
function selectionPanel({selection,board,prompt,parsed}){
  const choices=selection?.choices||[]
  const alternatives=selection?.alternatives||[]
  const sizing=selection?.sizing
  const provider=parsed.source==='host'?'宿主意图':parsed.source==='local'?'本地规则':parsed.model||parsed.source
  return `<section><h3>本版需求 <small>${esc(provider)}</small></h3><p>${esc(prompt)}</p></section>
    <section><h3>选型依据</h3><p>${esc(selection?.reason||'历史工程未记录选型依据，以下列出实际采用的器件。')}</p></section>
    ${candidatePanel(selection)}${fitSummary(sizing)}
    <section><h3>已选器件 <small>${board.components.length}</small></h3>
    ${board.components.map(c=>{
      const choice=choices.find(o=>o.ref===c.ref)
      return component(c,choice && [choice.model!==c.value?choice.model:'',choice.reason].filter(Boolean).join(' · '))
    }).join('')}</section>
    ${selection?.candidates?'':`<section><h3>替代方案 <small>${alternatives.length}</small></h3>
    ${alternatives.map(a=>`<div class="option"><div class="row"><strong>${esc(a.models)}</strong><b>${money(a.unit)}</b></div><p>${esc(a.reason)}</p></div>`).join('') ||
      `<p>${selection?'本次未找到可用的替代组合。':'历史工程未记录候选方案。'}</p>`}
    ${alternatives.length?'<small>单板物料估算，采用样例单价。</small>':''}</section>`}`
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
const levelState=new Map()
function switchPanel(d){
  if(d.spec.controller!=='lm393'||!d.metrics)return ''
  const readings=Object.fromEntries(d.metrics.rows.map(r=>[r.id,r]))
  const trip=readings.trip.to,release=readings.release.to,unit=esc(readings.trip.unit)
  const range=Math.abs(trip-release)
  const left=+(Math.max(0,Math.min(trip,release)-range*1.3)).toFixed(2)
  const right=+(Math.max(trip,release)+range*1.3).toFixed(2)
  const start=trip>release?left:right
  const {value,on}=levelState.get(d.id)??{value:start,on:false}
  const therm=d.spec.tripC!=null
  const low=therm?'低温':'小电阻',high=therm?'高温':'大电阻'
  const side=therm?'温度':'R2 阻值'
  const modeName=({dark:'天黑时',bright:'见光时',hot:'升温时',cold:'降温时'})[d.spec.trigger]
  const state=thresholdState(d.spec.trigger,trip,release,value,on)
  const current=state.on?readings.offRef.to:readings.onRef.to
  return `<section class="threshold">
    <h3>亮灭门限 <small>5 V 标称值</small></h3>
    <div class="limits"><div>${modeName}点亮<strong>${trip.toFixed(2)} <small>${unit}</small></strong></div>
      <div>反向熄灭<strong>${release.toFixed(2)} <small>${unit}</small></strong></div></div>
    <div class="threshold-model" data-on="${state.on}">
      <div class="readings"><label for="level">${side} <output id="reading">${value.toFixed(2)} ${unit}</output></label>
        <span id="ledState" aria-live="polite">${indicatorText(state)}</span></div>
      <input id="level" type="range" min="${left}" max="${right}" value="${value}" step=".01" aria-label="${side}标称门限示意">
      <div class="limits"><span>${low}</span><span>${high}</span></div>
      <div class="probes"><button data-net="SENSE">SENSE</button><button data-net="REF" id="refValue">REF ${current.toFixed(3)} V</button><button data-net="OUT">OUT</button></div>
    </div>
    <p>拖动滑块可查看回差。两门限之间保持原状态。点击网络名定位引脚。</p>
    <small>按元件误差估算，亮灯约在 ${readings.onMin.to}–${readings.onMax.to} ${unit}。${therm?'成板需用温度计校准。':'请实测光敏阻值，避免灯光直射。'}</small>
  </section>`
}
function indicatorText(state){
  return (state.held?'保持':'')+(state.on?'点亮':'熄灭')
}
$('content').addEventListener('input',event=>{
  if(event.target.id!=='level'||!design?.metrics)return
  const value=Number(event.target.value),id=design.id
  const rows=Object.fromEntries(design.metrics.rows.map(r=>[r.id,r]))
  const state=thresholdState(design.spec.trigger,rows.trip.to,rows.release.to,value,levelState.get(id)?.on)
  levelState.set(id,{value,on:state.on})
  $('reading').textContent=value.toFixed(2)+' '+rows.trip.unit
  $('level').closest('.threshold-model').dataset.on=String(state.on)
  $('ledState').textContent=indicatorText(state)
  $('refValue').textContent='REF '+(state.on?rows.offRef.to:rows.onRef.to).toFixed(3)+' V'
})
function exportLabel(){
  const ready=design?.native?.ok&&design.native.manufacturing?.ok
  $('exportName').textContent=design&&!ready?'导出预览':'导出工程'
  $('export').title=ready?'含原生制造文件与复验报告':'含可编辑工程和制造预览。原生检查通过后可附上原生制造文件。'
}
function inspect(){
  const el=$('content'), d=design
  exportLabel()
  if(!d&&preview){el.innerHTML=previewPanel(preview);return}
  if(!d) {
    el.innerHTML=`<section><h3>一句话设计电路板</h3><p>描述功能、供电和板框。愿板在下列电路和器件范围内选型，生成可编辑的嘉立创原理图和 PCB。自动选型和 STM32 核心板支持双层、四层或自动选层。新板默认四角 R2 mm，也可以写“板框圆角 R3 mm”或“板框直角”。</p></section>
      <section><h3>控制台与测试工装</h3><p>按用途组合旋钮、按键、状态灯、干接点、模拟电压输入与输出、逻辑输出、电脑回写、场景记忆和音乐控制。</p>
      <p>输入后先看本地解析结果和摆放草图。勾选“通过后打开 EDA”，生成时将自动复验，成功后在嘉立创专业版打开新副本。</p></section>
      <section><h3>数据采集与控制</h3><p>描述要测的量、量程、采样间隔和保存时长。可组合板载温湿度、1–4 路独立量程的直流输入、两线风扇、存储和外接显示。</p>
      <p>先用本地试排比较物料、引脚与布线。正式工程附对应的 MicroPython 采集程序。</p></section>
      <section><h3>可组合功能</h3>${row('板载器件','测温、明暗、红灯、按键')+row('外接监测','温湿度、气压、光照')+row('外接功能','姿态、时钟、OLED')+row('连接方式','主控或无主控扩展')}</section>
      <section><h3>按键指示板</h3><p>1–6 路红黄绿灯，独立按键、同时按下或任意一个按下点亮。支持常亮电源灯和逐键试按。</p></section>
      <section><h3>无程序感应灯</h3><p>天黑、见光、高温或低温点亮红灯。可按触发阻值或一对温度门限选电阻，输入为稳压 5 V。</p></section>
      <section><h3>纯硬件闪灯</h3><p>输入 0.5–10 Hz 目标频率，用 5 V 直流供电。自动选择定时电阻与电容，可加按住常亮的按键。</p></section>
      <section><h3>增量改版</h3><p>每一版都保留原快照。板框尺寸、孔位和已锁定的器件与走线受保护。仅在明确要求时调整圆角。闪灯板预留可调阻容。</p></section>`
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
      (d.native.groundMatch!=null?row(board.stackup?'L2 GND':'底层 GND',d.native.groundMatch?'与工程匹配':'待重建'):'')+
      (board.stackup?row('物理叠层',d.native.stackMatch?'4 层匹配':'待核验')+
        row('L3 '+board.stackup.layers[4].net,d.native.manufacturing?.powerPlane?.areaMm2?d.native.manufacturing.powerPlane.areaMm2+' mm²':'待核验'):'')+
      row('焊盘 / 走线段',esc(d.native.pinCount)+' / '+esc(d.native.traceSegments))+
      (d.native.manufacturing?.ok?row('原生制造文件','交叉核对通过')+
      (d.native.manufacturing.outline?row('板框 GKO',corners(board)+' · 已闭合'):'')+
      (d.native.manufacturing.plane?row(board.stackup?'L2 实铺面积':'覆铜面积约',d.native.manufacturing.plane.areaMm2+' mm²')+
      row('接地焊盘 / 热焊线',d.native.manufacturing.plane.groundPads+' / '+d.native.manufacturing.plane.thermalSpokes)+
      (d.native.manufacturing.plane.usbReturn?row('USB 参考地','L2 沿双线逐段核对')+'<small>略过插座起点 1.35 mm 通孔避空。只核对铜皮覆盖，阻抗需复核。</small>':'')+
      row('丝印距开窗最小值',d.native.manufacturing.legend.minMaskGapMm+' mm'):'')+
      '<small>Gerber、钻孔、BOM、坐标与 '+esc(d.native.manufacturing.ipcPins)+' 个测试点已核对，随工程包导出。</small>':
      d.native.manufacturing?'<p>原生制造文件待复核。'+esc(d.native.manufacturing.detail)+'</p>':'')+
      '<small>客户端 '+esc(d.native.version)+' · '+(d.native.ok?'已通过':'待处理')+'</small>'
      :'<p>此快照还没有匹配的原生检查记录。</p>'}
      <button id="native" ${checking||probing?'disabled':''}>${checking?'正在回读 EDA…':d.native?'重新检查':'运行原生检查'}</button>
      <small>通过本机 EDA 在独立隐藏窗口检查临时副本。</small></section>
      ${reliefPanel(d,groundPin)}
      ${d.view?.terminals?`<section><h3>图纸逐针核对</h3>
      ${row('原理图与 PCB',d.view.terminals.pins+' 个引脚一致')}${row('有名网络',d.view.terminals.nets+' 个')}${row('未连接标记',d.view.terminals.nc+' 个')}
      <small>核对图页导线端点、网络名、器件标识及封装焊盘。未使用的引脚须带 NC 标记。</small></section>`:''}
      <section><h3>载板规则 · ${d.checks.length} 项</h3>${d.checks.map(c=>`<details><summary>${icon('check')}${esc(c.label)}</summary><p>${esc(c.detail)}</p></details>`).join('')}</section>
      <section><h3>EDA 文件格式</h3><p>${esc(d.eda.detail)}</p>${(d.eda.files??[]).map(f=>row(esc(f.path.split('/').pop()),f.errors+' 错误 · '+f.warnings+' 警告')).join('')}
      <p>格式检查仅保证文件结构。请另行复核器件封装和实板功能。</p></section>`
    return
  }
  if(panel==='bom'){
    const sources=new Map(board.components.filter(c=>c.source).map(c=>[c.ref,c.source]))
    const partCode=ref=>{
      const part=sources.get(ref)
      return part?'<small>'+esc(part.maker+' · '+part.mpn+(part.lcsc?' · '+part.lcsc:''))+'</small>':''
    }
    el.innerHTML=`${fitLinks(d)}<section><h3>采购清单 · 单板</h3>${bom.items.map(i=>`<div class="part"><div><b>${esc(i.name)}</b>${partCode(i.ref)}<small>${esc(i.ref)} · ${i.count} × ${money(i.price)}</small></div><strong>${money(i.total)}</strong></div>`).join('')}
    ${row('单板估算',money(bom.unit))}${row(s.quantity+' 套合计',money(bom.batch))}
    <p>采用同规格样例单价，未查询具体料号的库存和实时报价，不含 PCB、加工和运费。</p></section>`
    return
  }
  const nets=netsOf(board)
  const power=s.drive?'USB 5 V + 动力 '+s.drive.motorV+' V':s.usbLink?'J1 · USB-B 5 V':s.stm32||s.auto?'J1 · '+s.inputV+' V 输入':s.instrument&&s.fan?'USB-C + 外供 5 V':['tlc555','lm393','panel'].includes(s.controller)?'J1 · DC 5 V':s.controller==='passive'?'上游接口 · 3.3 V':'主控 USB-C'
  const hasBus=['SDA','SCL'].every(n=>nets.includes(n))
  el.innerHTML=`<section><h3>设计参数</h3>${row('板框尺寸',s.widthMm+' × '+s.heightMm+' mm')}${row('板框层',corners(board))}${row('叠层',board.stackup?'四层 · FR-4 · 1.6 mm':'双层 · FR-4')}${row('供电接口',power)}${hasBus?row(s.rs485?'外设总线':'通信总线',board.core?'I²C · '+s.logicV+' V':s.stm32?'I²C1 · 3.3 V':'I²C · 100 kHz'):''}${s.rs485?row('有线通信','RS-485 · '+(s.stations?s.stations.length+' 台':s.station+' 号站')):''}${s.blinkHz?row('闪烁目标',s.blinkHz+' Hz')+row('按住常亮',s.button?'已配置':'未配置'):''}${row('连接规模',nets.length+' 个网络 · '+board.traces.length+' 条走线')}${row('计划数量',s.quantity+' 套')}${d.copper?row(board.stackup?'内层 GND / '+board.stackup.layers[4].net:'底层 GND',d.copper.filled?'已实铺':s.stm32||s.auto?'待实铺':'仅有边界与地线'):''}
    ${hasBus&&!s.instrument&&!s.stm32&&!s.auto?'<p>外设使用 3.3 V 线束连接。按信号逐一接线，检查上拉电阻和地址设置。</p>':''}
    ${hasBus?row('I²C 上拉',s.stm32||s.auto?'R4、R5 · 4.7 kΩ':s.instrument?'板载 R1、R2 · 4.7 kΩ':s.pullups?'板载 R6、R7 · 4.7 kΩ':'外接一组 4.7 kΩ'):''}
    ${s.alarmC!=null?row('高温亮灯',(s.alarmStrict?'超过 ':'达到 ')+s.alarmC+' ℃')+row('降温熄灯',+(s.alarmC-1).toFixed(2)+' ℃'):''}
    ${d.copper&&!d.copper.filled?'<p>'+esc(d.copper.detail)+'</p>':''}</section>
    ${s.capture||s.meter||s.hub?instrumentPanel(d):''}
    ${stackPanel(d,mode==='pcb'&&!original?$('layer').value:'')}
    ${$('net').value==='GND'&&mode==='pcb'&&!original?reliefPanel(d,groundPin):''}
    ${s.capture||s.meter||s.hub?'':instrumentPanel(d)}
    ${metricPanel(d)}
    ${switchPanel(d)}
    ${keyBox(d)}
    ${fitLinks(d)}
    ${netList(d,nets)}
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
  if(!d)return [
    ...hubChips,...meterChips,...analyzerChips,...driveExamples,...newChips,
    ['STM32 核心板','做一块 STM32 最小系统板，5 V 输入，主频 72 MHz，外接 8 MHz 晶振，带 SWD、串口、I²C、用户按键和 LED，板框四角 R2。'],
    ['低成本 STM32','低成本 STM32 最小系统板，3.3 V 直供，内部时钟，48 MHz，2 路 ADC，4 个 GPIO，不要 LED。'],
    ['多接口 STM32','做一块 STM32 最小系统板，128 KB Flash，5 V 输入，两个串口，SPI、I2C、4 路 PWM、4 路 ADC、用户按键、LED 和电源指示灯，65 × 50 mm。'],
    ['STM32 温度记录','做一块 STM32 温度记录板，5 V 输入，主频 72 MHz，板载测温，每 5 分钟记录一次，断电保存 7 天，带串口、用户按键和 LED。'],
    ['极简 STM32','做块低成本 STM32 极简版，3.3 V 直供，48 MHz 内部时钟，只保留 SWD、复位和启动跳帽，四个 Φ3.2 mm 安装孔，60 × 45 mm，板框圆角 R2。'],
    ['有线温室','给温室试验台做 Modbus RTU 采集从站，要求总线空闲保护，站号 21，四路输入 4–20 mA、0–10 V、0–20 mA、0–3.3 V，板载温湿度，外接光照、OLED 和时钟，每五分钟记录一次，保留一周，35 ℃ 开风扇、30 ℃ 关，外供 5 V，含启动电流 80 mA，预算 230 元。'],
    ['三站采集','做 3 台 RS-485 从站，站号 11 到 13，9600 bps，8E1，跳线端接。每台测温湿度和照度，采集一路 4–20 mA 和一路 0–10 V，接 OLED 和实时时钟，每五分钟记录一次，保留一周，单板预算 110 元。'],
    ['总线巡检','用 RS-485 读取两路 0–10 V 电压，外置 ADC，带 OLED，每分钟记录一次，保存一天，站号 35，板框 120×85 mm。'],
    ['多站测温','做一块 RS-485 温湿度采集从站，站号 7，9600 bps，8E1，终端用跳线，预算 60 元。'],
    ['中间节点','做个两线半双工 RS485 采集板，一路 4–20 mA、一路 0–10 V，站号 12，作为中间节点，不装终端电阻。'],
    ['混合采集','做个无线四路采集仪，第一路 4–20 mA，第二路 0 到 10 V，第三路 0–20 mA，第四路 0 到 5 V，接 OLED 和实时时钟，每五分钟记录一次，保留一周，单板预算 100 元。'],
    ['电流与温控','给温室做一台 Wi-Fi 温湿度记录仪，两路 4–20 mA 和两路 0–10 V，外接 OLED、光照和时钟，每五分钟记录一次，保留一周，35 ℃ 开、30 ℃ 关，风扇外供 5 V，含启动电流 80 mA，预算 120 元。'],
    ['电压巡检','做一块两路0-10V的电压记录仪，带 OLED 和外置ADC，每分钟一次存一天，板框 115×80mm。'],
    ['无线四路','做块 Wi-Fi 四路电压采集板，前两路 0–5 V，后两路 0–3.3 V，单板预算 70 元。'],
    ['无线温室','给温室做一台 Wi-Fi 温湿度记录仪，采集四路直流电压，量程分别为 5、3.3、1.8、2.5 V，外接 OLED、照度和时钟，每五分钟记录一次，保留一周，35 ℃ 开、30 ℃ 关，风扇外供 5 V，含启动电流 80 mA，预算 120 元。'],
    ['三路巡检','给实验架做一台无线电压记录仪，三路量程分别为 5、3.3、1.8 V，配 OLED 和实时时钟，每分钟记录一次，保留一天，板框 110 × 75 mm。'],
    ['四路采集','做个四路直流采集板，量程分别为 0–5 V、0–3.3 V、0–1.8 V 和 0–2.5 V，带 OLED 和实时时钟，每分钟记录一次，保存一天，预算 85 元。'],['育苗箱','给育苗箱做块四路直流采集板，第一路 0–5 V，第二路 0–3.3 V，第三路 0–1.8 V，第四路 0–2.5 V，记录温湿度和光照，配 OLED 和实时时钟，每 5 分钟记录一次，保留一周。35 ℃ 开、30 ℃ 关，外接 5 V 两线风扇，含启动电流不超过 80 mA。'],['双路独立量程','做一块双路直流电压采集板，第一路 0 到 5 V，第二路 0 到 3.3 V，带 OLED，每 5 分钟记录一次，留存一天。'],['温湿度记录仪',samples[19]],['温控风扇',samples[20]],['双路电压',samples[21]],['温室综合板',samples[22]],['时钟测温',samples[23]],['无线照度',samples[24]],
    ['限定板框','做一块带 OLED 的温度记录仪，板框 45 × 50 mm，每 5 分钟记录一次，留存一周，单板预算 80 元。'],['成本优先','做一块带 OLED 的温度记录仪，每 5 分钟记录一次，留存一周，单板预算 80 元，成本优先。'],
    ['温湿度板',samples[0]],['三路五键',samples[15]],['三色独立',samples[16]],['天黑亮灯',samples[11]],['热敏双门限',samples[12]],['纯硬件闪灯',samples[6]],['高温亮灯',samples[9]],['Wi-Fi 气象站',samples[3]],['I²C 扩展板',samples[4]],['按键与指示灯',samples[5]],
    ['板载测温',samples[8]],['明暗感应',samples[7]],['见光亮灯',samples[13]],['低温亮灯',samples[14]],['板载上拉',samples[10]],['三键任选',samples[17]],['常亮电源灯',samples[18]],
    ['紧凑温度计','做一个紧凑型数显温度计，高于 30 ℃ 亮红灯，预算 50 元。'],
    ['自动选板框','给桌面仪表做板载测温、明暗感应、按键和红灯，外接 OLED、实时时钟和姿态模块，带 I²C 板载上拉，预算 99 元。'],
    ['温湿度与光照','做一块 50 × 35 mm 温湿度监测板，加入光照传感器。']].filter(([,s])=>s)
  const names={ambient:'明暗感应',light:'光照',temperature:'温湿度',thermometer:'板载测温',pressure:'气压',motion:'姿态',display:'OLED 显示',clock:'时钟',button:'按键',led:'指示灯',pullups:'I²C 板载上拉'}
  const chips=[]
  if(!d.board.cornerRadiusMm)chips.push(['加 R2 圆角','板框层加圆角 R2 mm。'])
  const flex=d.board.components.filter(c=>!locked(c))
  if(!d.copper?.filled)chips.push(['优化图纸与铺铜','优化原理图和PCB'])
  if(d.spec.auto)return [...chips,...autoChips(d.spec)]
  if(d.spec.stm32){
    const s=d.spec
    return [
      !s.tidy&&['优化走线','优化布局和布线。'],
      !s.accessories?.thermometer&&['板载测温','增加板载 TMP75 测温和 I²C。'],
      !s.accessories?.records&&['保存温度','增加板载温度记录，每 5 分钟记录一次，保留 7 天，用 I²C 和 EEPROM。'],
      !!s.accessories?.records&&s.accessories.historyHours<336&&['延长至两周','记录时长改为 14 天。'],
      !s.i2c&&['增加 I²C','加一组 I²C 接口。'],
      !s.uart2&&['增加串口 2','增加串口 2，保留原有接口。'],
      !s.spi&&['增加 SPI','加一组 SPI2 接口。'],
      !s.adc&&['引出 ADC','增加两路 ADC 输入。'],
      !s.pwm&&['增加 PWM','增加一路 PWM 输出。'],
      !s.userKey&&['增加按键','增加一个用户按键。'],
      !s.statusLed&&['增加用户灯','增加一个用户指示灯。'],
      s.mcu!=='STM32F103CBT6'&&['升级 Flash','换成 STM32F103CBT6，Flash 128 KB。'],
      ['切换供电',s.inputV===5?'改用 3.3 V 直供。':'改用 5 V 输入。'],
      ['调整圆角','板框四角改成 R'+(s.cornerRadiusMm===3?2:3)+' mm。']
    ].filter(Boolean)
  }
  if(d.spec.instrument){
    const s=d.spec
    if(s.rs485){
      const station=s.station===247?1:s.station+1
      if(s.stations){
        const used=new Set(s.stations)
        const free=Array.from({length:247},(_,i)=>(s.stations.at(-1)+i)%247+1).find(n=>!used.has(n))
        if(free&&s.termination!=='end')chips.push(['增加 '+free+' 号站','数量改为 '+(s.stations.length+1)+' 台，站号分别为 '+[...s.stations,free].join('、')+'，保留全部走线。'])
      }else{
        chips.push(['改为 '+station+' 号站','把站号改为 '+station+'，锁定所有走线。'])
        if(s.termination!=='end'&&s.station<=245)chips.push(['扩成三站','按 3 台生产，站号 '+s.station+' 到 '+(s.station+2)+'，锁定所有走线。'])
      }
      chips.push(['切换串口格式','波特率改为 '+(s.baud===9600?19200:9600)+'，'+(s.framing==='8N2'?'8E1':'8N2')+'，保留全部走线。'])
    }else if(s.cpu==='rp2040'&&!s.externalAdc&&!(s.sensor==='DS18B20'&&s.inputs===4)&&s.widthMm>=75&&s.heightMm>=55)
      chips.push(['加 RS-485','增加 RS-485 采集从站，站号 19，波特率 9600，跳线选择 120 欧终端。'])
    if(s.fan)chips.push(['调整回差',s.fanOnC===38?'改成 35 ℃ 开、30 ℃ 关。':'开启温度改为 38 ℃，停止温度改为 32 ℃。'])
    if(s.inputs){
      const open=Array.from({length:s.inputs},(_,i)=>i+1).filter(n=>!s.lockedRanges?.includes(n))
      const n=open.at(-1)
      const scale=s.signals?.[n-1]??s.rangesV?.[n-1]??s.rangeV
      if(n&&typeof scale==='string')chips.push(['调整第 '+n+' 路','只把第 '+n+' 路量程改为 '+(scale==='4-20mA'?'0':'4')+' 到 20 mA。'])
      else if(n)chips.push(['调整第 '+n+' 路','只把第 '+n+' 路量程改为 0 到 '+(scale===5?'3.3':'5')+' V。'])
      if(open.length)chips.push(['锁定第 '+open[0]+' 路','锁定第 '+open[0]+' 路的量程。'])
      if(s.inputs===2&&s.externalAdc)chips.push(['加两路电流','再加两路 4 到 20 mA 电流输入，保留原有走线。'])
      if(s.inputs===3&&(s.externalAdc||s.sensor!=='DS18B20'))chips.push(['增加第四路','再加一路 0 到 3.3 V 直流输入，保留原有走线。'])
    }
    if(s.logging){
      const hours=s.historyHours===48?24:48
      chips.push(['保存 '+hours+' 小时','记录数据保留 '+hours+' 小时，板框、安装孔不变。'])
      chips.push(['更改周期','采样间隔改为 '+(s.intervalS===60?120:60)+' 秒。'])
      if(flex.some(c=>c.ref==='U3'))chips.push(['锁定存储器','锁定 U3 和所有现有走线。'])
    }else chips.push(['加入记录','增加数据记录，每 5 分钟保存一次，保留 1 天。'])
    if(!s.clock)chips.push(['外接时钟','加入实时时钟，保留板框和已有铜线。'])
    if(!s.display)chips.push(['配显示屏','接一个 OLED 显示屏。'])
    if(!s.light)chips.push(['测照度','再外接一个 BH1750 测光照。'])
    chips.push(['调整预算','单板预算改为 '+(Math.ceil(d.bom.unit)+20)+' 元。'])
    return chips
  }
  if(d.spec.controller==='panel'){
    const count=d.spec.channels.length
    if(count<6&&d.board.heightMm>=29+count*13&&d.board.components.filter(c=>c.kind==='button').length<10)
      chips.push(['加一路绿灯','再加一路独立按键点亮绿灯，保留板框和已有走线。'])
    const r=flex.find(c=>c.kind==='resistor'&&d.spec.channelMa[Number(c.ref.slice(1))-1]>1)
    if(r)chips.push([r.ref+' 限流','把第'+r.ref.slice(1)+'路的电流上限改为 1 mA。'])
    const lamp=flex.find(c=>c.kind==='led')
    if(lamp)chips.push(['更改灯色','把第'+lamp.lane+'路换成'+(lamp.value==='RED'?'黄':'红')+'灯。'])
    if(flex.length)chips.push(['锁定灯和电阻','锁定 '+flex.map(c=>c.ref).join('、')+'。'])
    return [...chips,['调整数量','批量改为 '+(d.spec.quantity===100?50:100)+' 套']]
  }
  if(d.spec.controller==='lm393'){
    if(flex.some(c=>c.ref!=='R1')){
      if(d.spec.tripC!=null){
        const c=d.spec.tripC<32?+((d.spec.tripC+5).toFixed(2)):+((d.spec.tripC-5).toFixed(2))
        chips.push(['亮灯改为 '+c+' ℃','把亮灯温度改为 '+c+' ℃，保持温差。'])
      }else{
        const k=d.spec.tripKOhm===22?15:22
        chips.push(['门限改为 '+k+' kΩ','把光敏门限改为 '+k+' kΩ，保持板框和安装孔。'])
      }
    }
    if(flex.some(c=>c.ref==='R1')&&d.spec.ledMaxMa>1)chips.push(['降至 1 mA','红灯电流上限改为 1 mA'])
    if(flex.length)chips.push(['锁定所有电阻','锁定 '+flex.map(c=>c.ref).join('、')+'。'])
    return [...chips,['调整数量','批量改为 '+(d.spec.quantity===100?50:100)+' 套']]
  }
  if(d.spec.controller==='tlc555'){
    const hz=d.spec.blinkHz===2?1:2
    if(flex.some(c=>['R2','R3','C1'].includes(c.ref)))chips.push(['改为 '+hz+' Hz','把闪烁频率改为 '+hz+' Hz'])
    if(!d.spec.button)chips.push(['按住常亮','增加一个按键，按住常亮'])
    if(flex.some(c=>c.ref==='SW1'))chips.push(['移除按键','移除按键'])
    if(flex.some(c=>c.ref==='R1')&&d.spec.ledMaxMa>1)chips.push(['降至 1 mA','红灯电流上限改为 1 mA'])
    if(flex.length)chips.push(['锁定器件和走线','锁定 '+flex.map(c=>c.ref).join('、')+'，锁定全部现有走线。'])
    return [...chips,['调整数量','批量改为 '+(d.spec.quantity===100?50:100)+' 套']]
  }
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
  if(d.board.components.some(c=>c.kind==='header')&&!d.spec.pullups)
    chips.push(['加总线上拉','增加 I²C 板载上拉电阻，板框和安装孔保持不变。'])
  if(d.spec.thermometer&&d.spec.led&&!d.spec.ambient){
    const value=d.spec.alarmC===32?30:32
    chips.push(['高温提示 '+value+' ℃','温度超过 '+value+' ℃ 亮红灯。'])
    if(d.spec.alarmC!=null)chips.push(['取消高温提示','取消高温提示。'])
  }
  if(!passive&&!d.spec.thermometer&&d.bom.unit+22.04<=d.spec.budgetCny)
    chips.push(['加板载测温','增加 DS18B20 板载测温，保留安装孔。'])
  if(d.spec.ambient&&!d.spec.button)chips.push(['增加按键','增加一个按键，安装孔和 USB-C 不动。'])
  else if(!d.spec.light)chips.push(['增加光照',passive?'增加光照检测，板框和安装孔不变。':samples[1]])
  else if(!removable.size && !d.spec.pressure && samples[3])chips.push(['增加气压','增加气压检测。'])
  const budget=d.bom.unit<28 && d.spec.budgetCny!==28?28:Math.ceil(d.spec.budgetCny+5)
  chips.push(['调整预算','单板预算改为 '+budget+' 元'],['测试锁定',passive?'将安装孔向右移动 3 mm':samples[2]])
  return chips
}
function lockRows({board,spec}){
  const refs=board.components.filter(locked).map(c=>c.ref)
  const lines=board.traces.filter(t=>t.locked??t.id?.startsWith('J1-')).length
  const holes=[...new Set(board.holes.map(h=>h.drill))].map(drill=>board.holes.filter(h=>h.drill===drill).length+' × Ø'+drill+' mm')
  return row('板框',board.widthMm+' × '+board.heightMm+' mm')+row('板框层',corners(board))+row('安装孔',esc(holes.join(' · ')||'无'))+
    (spec?.lockedRanges?.length?row('固定量程',spec.lockedRanges.map(i=>'第 '+i+' 路').join(' · ')):'')+
    row('固定器件',esc(refs.join(' · ')||'无'))+row('固定走线',lines+' 条')
}
function render(previous) {
  groundPin=''
  const d=design
  if(d?.invalid)feedback(d.invalid)
  history.replaceState(null,'',location.pathname+(d?'#'+d.id:''))
  $('editCopy').disabled=!d||checking
  comparison=d?compareBoards(d.board,previous?.board):null
  const currentLayer=$('layer').value
  $('layer').replaceChildren(...copperLayers(d).map(([k,name])=>new Option(name,k)))
  $('layer').value=copperLayers(d).some(([k])=>k===currentLayer)?currentLayer:'all'
  $('net').replaceChildren(new Option('全部网络',''),
    ...(d?.spec.hub?.io??[]).map(({i})=>new Option('整路 P'+(i+1),'通道 P'+(i+1))),
    ...(d?.spec.meter?.io??[]).map(({i})=>new Option('整路 CH'+(i+1),'通道 CH'+(i+1))),
    ...(d?.spec.capture?.io??[]).map(({i})=>new Option('整路 D'+i,'通道 D'+i)),
    ...(d?netsOf(d.board):[]).map(n=>new Option(n,n)))
  $('title').textContent=d?titleOf(d):'硬件设计工作台'
  $('title').title=$('title').textContent
  providers()
  $('revision').textContent=d?'V'+d.revision:'新设计'
  $('actionTitle').textContent=d?'改版需求':'设计需求'
  $('badge').textContent=d?' '+d.checks.length:''
  $('changeTitle').textContent=d?(d.parent?'本次变更'+(previous?' · 相对 V'+previous.revision:''):'首版设计'):'设计流程'
  const wiring=comparison?Array.from(comparison.rewired,([pin,{ref,from}])=>ref+' '+pin.name+' '+(from||'NC')+' → '+(pin.net||'NC')):[]
  const assembly=d?.spec.capture||d?.spec.meter||d?.spec.hub?assemblyDelta(d.board,previous?.board).filter(x=>!d.changes.includes(x)):[]
  $('changes').textContent=d?[...d.changes,...assembly,...wiring].join(' · '):'解析需求 → 器件选型 → 生成原理图与 PCB → 规则检查 → 导出生产文件'
  $('delta').textContent=d?.delta?(d.delta>0?'+':'−')+money(Math.abs(d.delta))+' / 板':''
  $('eda').textContent=d?(d.eda.ok?'嘉立创 EDA '+d.eda.version+' · 格式通过':'EDA 格式待验证'):'设计保存在本机'
  $('versionId').textContent=d?d.id+'  ·  '+d.parsed.source:''
  $('export').setAttribute('aria-disabled',String(!d))
  if(d) $('export').href='/api/zip/'+d.id
  else $('export').removeAttribute('href')
  $('locks').hidden=!d
  $('lockRows').innerHTML=d?lockRows(d):''
  const chips=suggestions(d)
  $('shortcuts').open=!!d
  $('shortcuts').querySelector('summary').textContent=d?'常用改版':'参考写法'
  prompt(drafts.get(d?.id??null)??'')
  $('prompt').placeholder=d?'输入希望改动的内容，或点选下方示例。':'直接写功能、路数和供电方式，器件由愿板选择。例如做个六路线束通断测试板，每路亮灯提示，插上电脑自动记录。'
  $('summaryPrompt').hidden=!d
  $('summaryPrompt').innerHTML=!d?'':d.prompt.length>140
    ?'<details><summary><b>本版需求 · '+d.prompt.length+' 字</b></summary>'+esc(d.prompt)+'</details>'
    :'<b>本版需求</b>'+esc(d.prompt)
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
  selected=''; tracking=traceCPU=false; zoom(1); draw(); inspect()
}
function stmSummary(s){
  if(!s.stm32&&!s.auto)return ''
  if(s.hub)return shortHub(s.hub)
  if(s.meter)return shortMeter(s.meter)
  if(s.capture)return shortCapture(s.capture)
  if(s.surface)return shortSurface(s.surface)
  if(s.drive)return s.drive.driver+' · '+s.drive.maxRpm+' rpm · '+s.drive.motorV+' V'
  const memory=s.accessories?.capacityKB, hours=s.accessories?.historyHours
  const duration=hours&&(hours%24?hours+' 小时':hours/24+' 天')
  const selected=[s.uart1&&1,s.uart2&&2,s.uart3&&3].filter(Boolean)
  const serial=selected.length===3?'三串口':selected.length===2?'双串口'+(s.uart3?' '+selected.join('/'):''):selected.length?'USART'+selected[0]:''
  return [
    s.uart3&&serial,s.auto&&s.tilt&&'倾角',s.auto&&s.buzzer&&'声响',s.auto&&s.humidity&&'温湿度',s.auto&&s.light&&'照度',memory&&duration&&duration+'记录',memory&&memory+' KB',s.bare?'极简':s.compact&&'紧凑',
    s.drillMm&&'Ø'+s.drillMm+' mm',
    s.spi&&'SPI'+s.spi,s.pwm&&!s.spi&&s.pwm+' 路 PWM',
    !memory&&s.adc&&s.adc+' 路 ADC',!memory&&s.gpio&&s.gpio+' GPIO',
    s.i2c&&'I²C',!s.uart3&&serial,s.clock?.sysMHz&&s.clock.sysMHz+' MHz',s.inputV+' V'
  ].filter(Boolean).slice(0,3).join(' · ')
}
function historyRows(){
  const d=design
  $('versions').innerHTML=data.versions.map(v=>`<button class="history-row ${v.id===d?.id?'active':''}" data-id="${esc(v.id)}" title="${esc(v.prompt)}">
    <span>V${v.revision}</span><div>${esc(titleOf(v))}${v.spec.stm32||v.spec.auto?'<small class="stm-summary">'+esc(stmSummary(v.spec))+'</small>':''}<small>${new Date(v.created).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})} · ${v.id.slice(-5)}</small></div></button>`).join('') || '<small>生成后将自动保留每个版本。</small>'
  $('total').textContent=data.versions.length
}
const normalSearch=value=>String(value).normalize('NFKC').toLowerCase().replace(/(\d)\s*[×*x]\s*(?=\d)/g,'$1x').replace(/[-\s]/g,'')
function showMatches(){
  const byId=new Map(data.versions.map(v=>[v.id,v]))
  function rootOf(v){
    const visited=new Set()
    while(v.parent&&byId.has(v.parent)&&!visited.has(v.id)){
      visited.add(v.id)
      v=byId.get(v.parent)
    }
    return v.id
  }
  const sameOnly=$('thisProject').getAttribute('aria-pressed')==='true'
  const family=design&&rootOf(design)
  const words=$('searchProject').value.trim().replace(/(\d)\s*[×*x]\s*(?=\d)/gi,'$1x').split(/\s+/).map(normalSearch)
  const matches=data.versions.filter(v=>{
    if(sameOnly&&rootOf(v)!==family)return false
    const size=v.spec.widthMm+'x'+v.spec.heightMm+'mm'
    const search=normalSearch([titleOf(v),v.title,v.id,v.prompt,size,stmSummary(v.spec),v.spec.controller,...(v.parts??[])].join('|'))
    return words.every(w=>search.includes(w))
  })
  $('projectCount').textContent=new Set(matches.map(rootOf)).size+' 个工程 · '+matches.length+' 个版本'
  $('projectMatches').innerHTML=matches.map(v=>{
    const parent=byId.get(v.parent)
    const subtitle=[v.spec.widthMm+' × '+v.spec.heightMm+' mm',stmSummary(v.spec)||v.parts?.[0],v.unit!=null?money(v.unit):'',parent?'来自 V'+parent.revision+' · '+parent.id.slice(-5):'首版'].filter(Boolean).join('  /  ')
    return `<button class="match" data-id="${esc(v.id)}" aria-current="${v.id===design?.id}">
      <span class="pill">V${v.revision}</span><span><b>${esc(titleOf(v))}</b><small>${esc(subtitle)}</small>
      <span class="match-wish">${esc(v.prompt)}</span></span><small>${v.id===design?.id?'当前版本':esc(v.id.slice(-5))}</small></button>`
  }).join('')||'<p>没有匹配的版本。试试「温度计」「RP2040」或「60×40」。</p>'
  $('projectMatches').scrollTop=0
}
function projectScope(same){
  $('thisProject').setAttribute('aria-pressed',String(same))
  $('everyProject').setAttribute('aria-pressed',String(!same))
  showMatches()
}
function switchProject(){
  if(loading||busy||checking||probing||$('projects').open||$('expand').getAttribute('aria-pressed')==='true')return
  $('searchProject').value=''
  $('thisProject').disabled=!design
  projectScope(false)
  $('projects').showModal()
  $('searchProject').focus()
}
$('findProject').onclick=$('switchProject').onclick=switchProject
$('closeProjects').onclick=()=>$('projects').close()
$('everyProject').onclick=()=>projectScope(false)
$('thisProject').onclick=()=>projectScope(true)
$('searchProject').oninput=showMatches
$('searchProject').onkeydown=e=>{
  if(e.isComposing||e.key!=='Enter')return
  e.preventDefault()
  $('projectMatches').querySelector('button')?.click()
}
$('projectMatches').onclick=e=>{
  const button=e.target.closest('[data-id]')
  if(!button)return
  $('projects').close()
  if(button.dataset.id!==design?.id)select(button.dataset.id)
}
function pending(value) {
  value=value||checking||probing
  $('editCopy').disabled=value||!design||checking
  $('trial').disabled=value
  $('run').disabled=value
  $('prompt').readOnly=value
  $('provider').disabled=value
  $('new').disabled=busy||checking||probing
  $('copyWish').disabled=value
  $('reload').disabled=value
  $('findProject').disabled=$('switchProject').disabled=value
  $('autoCheck').disabled=value||checking
  $('autoOpen').disabled=value||checking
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
    if($('count').textContent&&design?.id!==version?.id)drafts.set(design?.id??null,$('prompt').value)
    design=version
    render(previous)
    if(parent&&!previous)feedback('父版本不可用，已保留当前工程的图纸与明细。')
    else if(data.invalid) feedback('有 '+data.invalid+' 个异常快照已跳过。')
  } catch(e){if(myTicket===ticket)feedback(e.message)}
  finally {if(myTicket===ticket){loading=false;pending(false)}}
}
$('autoOpen').onchange=()=>{if($('autoOpen').checked)$('autoCheck').checked=true}
$('autoCheck').onchange=()=>{if(!$('autoCheck').checked)$('autoOpen').checked=false}
$('run').onclick=async()=>{
  if(!hasCurrentRules())return feedback(updateNotice)
  if (busy||loading||checking||probing) return
  busy=true; pending(true); feedback()
  let verify=false
  const label=$('run').querySelector('span'), old=label.textContent
  $('run').disabled=true; label.textContent='正在选型、布线与铺铜…'
  try {
    const next=await request('design',{prompt:$('prompt').value,provider:$('provider').value,parent:design?.id??null})
    try {data=await request('list')} catch {
      data.versions.unshift({...next,light:next.spec.light})
      feedback('工程已生成，历史列表暂未同步。')
    }
    const previous=design
    drafts.delete(previous?.id??null)
    design=next
    mode='pcb'; $('layer').value='all'
    for(const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('active',b.dataset.mode===mode)
    render(previous)
    verify=$('autoCheck').checked
  } catch(e) {label.textContent=old;feedback(e.message+(design?' 原版本已保留。':''))}
  finally {busy=false; pending(false)}
  if(verify){
    document.querySelector('.tabs [data-panel=checks]').click()
    const verified=await verifyNative()
    if(verified&&$('autoOpen').checked)await openCopy()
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
async function motionTest(button){
  if(!design?.motionBuild||busy||checking||loading||probing)return
  const v=design,label=button.textContent
  checking=true;pending(true);feedback()
  button.disabled=true;button.textContent='编译控制代码并回放…'
  try{
    const r=await request('motion/'+v.id,{})
    if(v!==design||r.id!==v.id)return
    v.motionReplay=true
    const offset=$('content').scrollTop
    inspect()
    $('content').scrollTop=offset
    $('content').querySelector('.motion-replay')?.focus()
    feedback('三组离线测试均结束，已生成控制回放。测试使用合成反馈，未连接设备。')
  }catch(e){feedback(e.message)}
  finally{checking=false;button.disabled=false;button.textContent=label;pending(loading||busy)}
}
async function downloadDesk(button){
  const v=design
  if(!v?.spec.hub||busy||checking||loading||probing||v.invalid)return
  const label=button.textContent
  checking=true;pending(true);feedback()
  button.disabled=true;button.textContent=v.imageBuild?'核对工程并编译固件…':'核对工程与制造资料…'
  try{
    const response=await fetch('/api/desk/'+v.id,{method:'POST',headers:{'Content-Type':'application/json','X-WishPCB':'1'},body:'{}'})
    if(!response.ok)throw new Error((await response.json()).error)
    const name=response.headers.get('Content-Disposition')?.match(/filename="(WishPCB-v[1-9]\d*-[a-f\d]{12}-desk-[a-f\d]{12}\.zip)"/)?.[1]
    if(!name?.startsWith('WishPCB-'+v.id+'-desk-'))throw new Error('交付包版本不符。')
    const url=URL.createObjectURL(await response.blob())
    const a=document.createElement('a')
    a.href=url;a.download=name;a.click()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
    const book=response.headers.get('X-WishPCB-Book')
    const pages=book==='included'?'附可跳转的 A4 原理图册。':book==='skipped'?'图册未通过生成或复核，请查看原生大图。':'未检测到 Python 和 PyMuPDF，附原生大图。'
    feedback('已生成 '+v.id+' 离线交付包。解压后打开 index.html。'+pages+(v.imageBuild?'已附匹配固件，未连接设备。':'附固件源码。本机未启用 ARM 编译器，未生成 BIN。'))
  }catch(e){feedback(e.message)}
  finally{checking=false;button.disabled=false;button.textContent=label;pending(loading||busy)}
}
async function downloadImage(button){
  const label=button.textContent,record=button.id==='makeRecorder'
  const kind=record?'recorder':'selftest'
  if(!design||busy||checking||loading||probing||!design.imageBuild)return
  const v=design
  checking=true;pending(true);feedback()
  button.disabled=true;button.textContent='正在本机编译…'
  try{
    const response=await fetch('/api/'+kind+'/'+v.id,{method:'POST',headers:{'Content-Type':'application/json','X-WishPCB':'1'},body:'{}'})
    if(!response.ok)throw new Error((await response.json()).error)
    const blob=URL.createObjectURL(await response.blob())
    const a=document.createElement('a')
    a.href=blob
    a.download='WishPCB-'+v.id+'-'+v.spec.mcu+'-'+kind+'.zip'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(blob),20000)
    feedback('已生成 '+v.spec.mcu+(record?' 环境记录版。烧录后会写入 U4，请先备份。':v.spec.hub?' 通信调试固件与电脑端工具。':v.spec.meter?' 功耗仪固件和曲线工具。':v.spec.capture?' 采样固件和配套波形查看器。':v.spec.surface?' 运行固件。':' 默认自检程序。')+'未操作硬件。使用前请核对版本 '+v.id+' 和下载器接线。')
  }catch(err){feedback(err.message)}
  finally{checking=false;button.disabled=false;button.textContent=label;pending(loading||busy)}
}
$('editCopy').onclick=openCopy
async function openCopy(){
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
    const ok=selectedVersion===design&&selectedVersion.native?.ok&&selectedVersion.native.manufacturing?.ok
    if(!ok&&$('autoOpen').checked)feedback('复验尚未全部通过，已保留工程和检查明细，未自动打开副本。')
    return !!ok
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
$('prompt').oninput=()=>{$('count').textContent=$('prompt').value.length+' / 2000';feedback();refreshMeaning()}
$('provider').onchange=()=>{providers();refreshMeaning()}
$('original').onclick=()=>{original=!original;zoom(1);draw();followChannel();inspect()}
$('layer').onchange=()=>{
  const key=planeKey(design,$('layer').value)
  if(key||$('layer').value==='outline'||planeKey(design,$('layer').dataset.drawn)){
    $('net').value=key??'';selected='';tracking=false;zoom(1)
  }
  draw();inspect()
}
$('net').onchange=()=>{
  const locked=planeKey(design,$('layer').value)
  if(locked&&$('net').value!==locked||$('net').value.startsWith('通道 D'))$('layer').value='all'
  draw();followChannel();inspect()
}
$('content').addEventListener('change',e=>{
  if(!e.target.matches('[data-ground-pad]'))return
  const wasFocused=!!$('graphic').querySelector('[data-ground-focus]')
  groundPin=e.target.value
  const section=e.target.closest('.relief')
  section.outerHTML=reliefPanel(design,groundPin)
  if(wasFocused)focusGround()
  $('content').querySelector('[data-ground-pad]')?.focus({preventScroll:true})
})
function focusGround(){
  const id=$('content').querySelector('[data-ground-pad]').value
  const item=reliefList(design).find(p=>p.id===id)
  if(!item)return
  groundPin=id
  mode='pcb'
  original=false
  traceCPU=false
  selected=''
  $('layer').value=design.board.stackup?'ground':'bottom'
  $('net').value='GND'
  document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode))
  draw()
  centerDrawing($('graphic').querySelector('svg'),[item.p.x-7,item.p.y-6,14,12])
}
$('plus').onclick=()=>zoom(scale+.2)
$('minus').onclick=()=>zoom(scale-.2)
$('fit').onclick=()=>zoom(1)
function expand(enabled){
  const area=document.querySelector('article')
  area.classList.toggle('expanded',enabled)
  $('expand').setAttribute('aria-pressed',String(enabled))
  $('expand').setAttribute('aria-label',enabled?'恢复画布':'展开画布')
  $('expand').title=enabled?'恢复画布 · Esc':'展开画布 · Esc 退出'
  $('expand').innerHTML=icon(enabled?'shrink':'expand')
  for(const selector of ['header','#command','#inspector'])document.querySelector(selector).inert=enabled
  zoom(1)
}
$('expand').onclick=()=>expand($('expand').getAttribute('aria-pressed')!=='true')
document.addEventListener('keydown',e=>{
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!e.isComposing){
    e.preventDefault()
    switchProject()
  }
  if(e.key==='Escape'&&$('expand').getAttribute('aria-pressed')==='true')expand(false)
})
$('canvas').addEventListener('wheel',e=>{
  if(!design||e.ctrlKey||e.metaKey||!e.deltaY)return
  e.preventDefault()
  const b=$('graphic').getBoundingClientRect()
  const next=Math.min(8,Math.max(.5,scale*Math.exp(-Math.sign(e.deltaY)*.15)))
  const k=next/scale-1
  x-=(e.clientX-b.x-b.width/2)*k
  y-=(e.clientY-b.y-b.height/2)*k
  zoom(next)
},{passive:false})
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
  const mute=e.target.closest('[data-mute]')
  if(mute)return muteAlarm(mute)
  const foil=e.target.closest('[data-foil]')?.dataset.foil
  if(foil&&design?.board.stackup){
    const offset=$('content').scrollTop
    const active=planeKey(design,$('layer').value)
    original=false;mode='pcb'
    selected='';tracking=false
    if(active)$('net').value=''
    document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode))
    $('layer').value=foil
    $('layer').onchange()
    $('content').scrollTop=offset
    $('content').querySelector('[data-foil="'+foil+'"]')?.focus({preventScroll:true})
    return
  }
  if(e.target.closest('[data-ground-locate]'))return focusGround()
  if(e.target.id==='makeMotion')return motionTest(e.target)
  if(e.target.id==='makeDesk')return downloadDesk(e.target)
  if(e.target.id==='makeImage'||e.target.id==='makeRecorder')return downloadImage(e.target)
  if(e.target.id==='probe')return detectConnection()
  if($('trialDialog').contains(e.target))return
  if(e.target.id==='native')return verifyNative()
  if(moved && $('graphic').contains(e.target))return
  const ref=e.target.closest('[data-ref]')?.dataset.ref
  const net=e.target.closest('[data-net]')?.dataset.net
  const hold=e.target.closest('[data-hold]')?.dataset.hold
  const direct=!net&&ref?.startsWith('SW')&&mode!=='diff'&&$('graphic').contains(e.target)&&panel==='overview'
  if(design?.spec.controller==='panel'&&(hold||direct)){
    const top=$('content').scrollTop
    toggleKey(design,hold||ref)
    inspect()
    draw()
    $('content').scrollTop=top
    if(hold)$('content').querySelector('[data-hold="'+hold+'"]')?.focus({preventScroll:true})
    return
  }
  const tab=e.target.closest('[data-panel]')?.dataset.panel
  const view=e.target.closest('[data-mode]')?.dataset.mode
  if(e.target.closest('[data-follow]')){
    followChannel(!traceCPU)
    inspect()
    return
  }
  if((net||ref||hold)&&($('layer').value==='outline'||planeKey(design,$('layer').value)))$('layer').value='all'
  if(view==='pcb'&&mode==='sch'&&$('net').value&&$('layer').value==='outline')$('layer').value='all'
  if(net&&mode==='diff')document.querySelector('[data-mode="pcb"]').click()
  if(net){
    if(net.startsWith('通道 D'))$('layer').value='all'
    if(e.target.closest('.channels,.surface-lanes'))selected=''
    traceCPU=false
    original=false
    $('net').value=$('net').value===net?'':net
    inspect()
  }
  if(ref){original=false;selected=ref===selected?'':ref;inspect()}
  if(net || ref)draw()
  if(net)followChannel()
  if(tab){
    panel=tab
    document.querySelectorAll('.tabs button').forEach(b=>b.classList.toggle('active',b.dataset.panel===panel))
    $('content').scrollTop=0; inspect()
  }
  if(view){
    mode=view
    document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode))
    zoom(1);draw();followChannel()
    if(panel==='overview'){if(!tracking)$('content').scrollTop=0;inspect()}
  }
})
try {
  data=await request('list')
  const target=location.hash.slice(1)
  const sampleName=new URLSearchParams(location.search).get('example')
  const library=sampleName?localVersions(data.versions):[]
  let entry=library.find(e=>e.name===sampleName)
  if(entry){
    while(entry.parent&&!library.find(p=>p.name===entry.parent)?.id)entry=library.find(p=>p.name===entry.parent)
    const base=library.find(p=>p.name===entry.parent)?.id
    await select(base??null)
    if(!base||design?.id===base){
      $('prompt').value=entry.prompt
      $('prompt').oninput()
      $('prompt').focus()
      if(entry.name!==sampleName)feedback('请先生成这份父版，再从实例页选择后续改版。')
    }
  }else if(target==='new'){
    const together=new URLSearchParams(location.search).get('flow')==='eda'
    await select(null)
    if(together){
      $('autoOpen').checked=$('autoCheck').checked=true
      feedback('写下用途和要求后点「生成工程」。复验全部通过会在嘉立创打开新副本。')
    }
    $('prompt').focus()
  }else await select(data.versions.some(v=>v.id===target)?target:data.versions[0]?.id)
  if(!hasCurrentRules())feedback(updateNotice)
  window.addEventListener('hashchange',()=>{const id=location.hash.slice(1);if(id==='new')return select(null);if(data.versions.some(v=>v.id===id))select(id)})
} catch(e){feedback(e.message)}

function instrumentPanel(d){
  const s=d.spec
  if(s.auto)return corePanel(d,$('net').value,strictReplacement(d,data?.versions))
  if(s.stm32){
    const {device,clock,ports,pinout,accessories:a}=d.board.stm32
    const shared=device.series==='F103'?['PA15','PB3','PB4'].filter(pin=>pinout[pin]?.role==='GPIO'):[]
    const rerouted=s.pinStrategy?.startsWith('north:')?s.pinStrategy.slice(6):''
    const names=new Map(Object.entries(pinout).map(([name,p])=>[p.net,name]))
    const current=$('net').value
    const port=p=>`<div class="stm-port"><strong>${esc(p.ref)} · ${esc(p.label)}</strong><div>${p.signals.map((net,i)=>{
      const pin=['GND','3V3','5V','NRST','BOOT0'].includes(net)?'':names.get(net)
      const detail=p.ref+'.'+(i+1)+' · '+net+(pin?' → U1.'+pinout[pin].number+' · '+pin+' · '+pinout[pin].role:'')
      return `<button data-net="${esc(net)}" title="${esc(detail)}" aria-pressed="${current===net}"><small>${i+1}</small> ${esc(net)}${pin&&pin!==net?' · '+esc(pin):''}</button>`
    }).join('')}</div></div>`
    return `<section class="measure-card stm-panel"><h3>最小系统 <small>LQFP48</small></h3>
      ${row('主控',esc(device.model))}
      ${row('Flash / SRAM',device.flashKB+' / '+device.ramKB+' KB')}
      ${row('目标主频',clock.source+' · '+clock.sysMHz+' MHz')}
      ${row('电源',s.inputV===5?'AP2112K → 3.3 V':'3.3 V 直供')}
      ${row('贴片器件 / 过孔',d.board.components.filter(c=>c.mount==='SMD').length+' / '+d.board.vias.length)}
      ${routingPanel(d)}
      <p>J2 首脚仅作 VTref。正常启动时 J3 断开。所有信号使用 3.3 V 电平。</p>
      ${a?`<h3>板载扩展 <small>与 J5 共用 I²C</small></h3>
      ${a.thermometer?row('U3 · 测温','TMP75 · 0x48'):''}
      ${a.memory?row('U4 · 存储',esc(a.memory.split('-')[0])+' · 0x50'):''}
      ${a.records?`${row('记录间隔',a.intervalS+' 秒')}${row('保存目标',a.historyHours+' 小时')}
        ${row('记录 / 容量',a.records+' / '+a.slots+' 条')}
        <meter class="stm-space" min="0" max="${a.slots}" value="${a.records}" aria-label="存储使用量"></meter>
        <p>每条 16 字节，占用 ${a.records*16} / ${a.capacityKB*1024} 字节。默认自检只读，启用写入见 BUILD.md。</p>`:''}`:''}
      <h3>接口与引脚 <small>点击追踪网络</small></h3>
      ${rerouted&&ports.some(p=>p.ref==='J11'&&p.signals.includes(rerouted))?'<p>为避开走线拥堵，'+esc(rerouted)+' 已分给上侧 J11 排针。</p>':''}
      ${shared.length?'<p>'+shared.join('、')+' 复位时用于 JTAG。自检程序释放这些脚作为 GPIO，保留 SWD。复位期间请勿外部强驱。</p>':''}
      ${ports.map(port).join('')}
      ${/^v\d+-[a-f0-9]{12}$/.test(d.id??'')?`<a class="firmware-link" download href="/api/firmware/${d.id}">下载引脚表与自检源码 ↓</a>`:'<p>生成工程后可下载引脚表和自检源码。</p>'}
    </section>`
  }
  if(!s.instrument)return ''
  const meta=Object.fromEntries((d.metrics?.rows??[]).map(r=>[r.id,r.to]))
  const unit=ref=>esc(d.board.components.find(p=>p.ref===ref)?.value??'')
  const ports=d.board.components.filter(p=>p.kind==='header')
  return `<section class="measure-card"><h3>采集与控制 <small>MicroPython</small></h3>
    ${row('主控',unit('U1'))}
    ${s.sensor?row('板载传感器',unit('U2')):''}
    ${s.inputs?row('模数转换',s.externalAdc?'U5 · '+unit('U5')+' · 12 位':'U1 · 片内 ADC'):''}
    ${s.inputs?row('直流输入',s.inputs+' 路 · '+(s.signals?s.signals.every(x=>typeof x==='string')?'电流':'电压与电流':s.rangesV?'独立量程':'0–'+s.rangeV+' V')):''}
    ${s.fan?row('两线风扇',(s.onStrict?'&gt;':'≥')+s.fanOnC+' ℃ 开 · '+(s.offStrict?'&lt;':'≤')+s.fanOffC+' ℃ 关')+
      row('含启动电流','≤ '+s.fanMa+' mA'):''}
    ${row('输出周期',s.intervalS+' 秒')}
    ${s.rs485?wireTable(d):''}
    ${s.inputs?channelTable(d):''}
    ${s.logging?row('板载记录',unit('U3'))+row('保存目标',s.historyHours+' 小时')+
      (meta.capacity?`<div class="usage"><div class="meter"><div style="width:${100*meta.logRecords/meta.capacity}%"></div></div>
         <small>需要 ${meta.logRecords} 条，可存 ${meta.capacity} 条</small></div>`:''):''}
    ${row('时基',s.clock?'DS3231 · 需校时':'本次开机秒数')}
    ${s.wifi?row('无线输出','局域网 UDP · 需配置'):''}
    ${ports.length?'<p>外接 '+ports.map(c=>esc(c.ref+' '+c.value)).join('、')+'。按引脚名接线，并去除重复上拉。</p>':''}
    ${s.fan?'<p>J4 接外部限流 5 V，J5 接风扇。共地，风扇负极只接 J5.2。</p>':''}
    ${d.id&&!d.invalid?`${d.firmwareUpdated&&s.fan?'<p class="firmware-note">旧版程序在采集失败时可能短暂启动风扇。请下载新版程序，核对标定值后再测试。</p>':''}
      <a class="firmware-link" download href="/api/firmware/${d.id}">${d.firmwareUpdated?'下载新版采集程序':'单独下载采集程序'} ↓</a>
      <small>${d.firmwareUpdated?'按本版引脚与量程重新生成，原工程包保持不变。':s.rs485?'含设备程序、电脑轮询脚本和寄存器表。':'含接线和标定说明。'}需实物验证。</small>`:
      '<small>导出包含固件、接线说明和标定步骤。需实物验证。</small>'}</section>`
}

function wireTable({id,spec:s}){
  const current=id?$('net').value:''
  const button=(net,label)=>`<button data-net="RS_${net}" aria-pressed="${'RS_'+net===current}">${label}</button>`
  const cable=/^RS_[AB]$/.test(current)
  const other=cable?(traceCPU?'返回 J6 接线端':'查看 U6 收发器'):(traceCPU?'返回 U6 收发器':'查看 U1 主控')
  const end=s.termination==='end'?'固定 120 Ω，仅接总线末端。':s.termination==='none'?'中间节点，不装端接电阻。':'J7 默认断开，仅在总线两端各接 120 Ω。'
  return `<div class="channels wire-card">
    <h4>RS-485 <span>Modbus RTU · 只读</span></h4>
    <div class="wire-station"><b>${s.stations?s.stations.length+' 台从站':s.station+' 号站'}</b><span>${s.baud} bps　${s.framing}</span></div>
    ${s.stations?`<small>${s.stations.length<=10?'站号 '+s.stations.join('、')+'。':''}按 stations.csv 分配 station.py。每台都需写入专属站号与公用 main.py。</small>`:''}
    ${!s.stations&&s.quantity>1?'<p class="signal-caution">多块板共用一个站号。请分开使用或指定不同站号。</p>':''}
    ${row('U6 收发器',esc(s.rsPart))}
    <div class="wire-pins">
      ${button('B','1　B−')}${button('A','2　A+')}<span>3　GND</span>
      ${button('TX','D6 发')}${button('RX','D7 收')}${button('EN','D8 方向')}
    </div>
    ${id&&current.startsWith('RS_')&&mode==='sch'&&!original?'<button class="follow" data-follow>'+other+' ↗</button>':''}
    <small>J6 从 1 脚起为反相、同相、信号地。${end}${s.rsPart==='MAX3485EBN'?'主站需提供空闲偏置。':'本机有空闲保护，核对其他节点偏置。'}</small>
    <p class="signal-caution">只接低压共地短线，无隔离。J6 禁止接供电。</p>
    <details class="rtu-tools">
      <summary>读取指令与响应解码</summary>
      <small>FC04　从地址 0 读取 17 个寄存器</small>
      ${s.stations?`<label class="station-pick">目标站号<select data-station>${s.stations.map(n=>`<option value="${n}">${n} 号站</option>`).join('')}</select></label><small data-station-file>${stationHint(s)}</small>`:''}
      <code>${readCommand(s)}</code>
      <small>按十六进制发送，已含 CRC。也可运行 python poll.py COM6 --hex，按实际端口替换 COM6。此处仅离线解析。</small>
      <textarea maxlength="500" rows="4" data-response aria-label="Modbus 响应" placeholder="粘贴一帧响应，例如 01 04 22 …"></textarea>
      <div><button data-example>填入示例帧</button><button data-clear>清空</button></div>
      <div data-decoded aria-live="polite"></div>
    </details>
  </div>`
}

function stationHint(s){
  const hint=s.termination==='jumper'?(s.station===s.stations.at(-1)?'末站短接 J7':'J7 断开'):
    s.termination==='end'?'固定端接，物理末端':'外部端接'
  return 'stations/'+String(s.station).padStart(3,'0')+'/station.py · '+hint
}
function refreshReply(root,source){
  const input=root.querySelector('[data-response]')
  const output=root.querySelector('[data-decoded]')
  const spec=(root.closest('#trialInfo')?trial:design).spec
  const s=spec.stations?{...spec,station:Number(root.querySelector('[data-station]').value)}:spec
  if(source==='switch'){
    root.querySelector('code').textContent=readCommand(s)
    root.querySelector('[data-station-file]').textContent=stationHint(s)
    input.value=''
  }
  if(source==='example')input.value=exampleReply(s)
  if(source==='clear')input.value=''
  if(!input.value.trim()){output.replaceChildren();return}
  try{
    const table=parseReply(s,input.value)
    output.innerHTML='<small>'+(source==='example'?'示例帧 · 合成数据':'粘贴帧 · CRC 与工程配置通过')+'</small>'+
      table.map(([key,value])=>row(esc(key),esc(value))).join('')
  }catch(e){output.innerHTML='<p class="signal-caution">'+esc(e.message)+'</p>'}
}
for(const name of ['content','trialInfo']){
  $(name).addEventListener('change',e=>{
    if(e.target.matches('[data-station]'))refreshReply(e.target.closest('.rtu-tools'),'switch')
  })
  $(name).addEventListener('input',e=>{
    if(e.target.matches('[data-response]'))refreshReply(e.target.closest('.rtu-tools'))
  })
  $(name).addEventListener('click',e=>{
    if(e.target.matches('[data-example],[data-clear]'))
      refreshReply(e.target.closest('.rtu-tools'),e.target.matches('[data-example]')?'example':'clear')
  })
}

function channelTable({id,board,spec:s}){
  const u=board.components.find(c=>c.ref===(s.externalAdc?'U5':'U1'))
  const cpu=board.components.find(c=>c.ref==='U1')
  const current=id?$('net').value:''
  const button=(net,label)=>`<button data-net="${net}" aria-pressed="${net===current}">${label}</button>`
  const channel=i=>{
    const adc='ADC'+i,input='IN'+i,pin=u.pads.find(p=>p.net===adc)
    const r=n=>esc(board.components.find(c=>c.ref==='R'+i+n)?.value??'')
    const scale=s.signals?.[i-1]??s.rangesV?.[i-1]??s.rangeV
    const ma=typeof scale==='string'
    const limit=ma?esc(scale.replace('-','–').replace('mA',' mA')):'0–'+esc(scale)+' V'
    return `<div class="channel-line">
      <div><b>${i}　${limit}</b><span>${s.lockedRanges?.includes(i)?'已锁定　':''}${ma?'取样 '+r(2).replace('R',' Ω')+' · 串联 '+r(1):r(1)+' / '+r(2)}</span></div>
      <div>${button(input,'J1'+i+' · '+input)}<i>→</i>${button(adc,adc+' · '+esc(pin?.name??''))}</div>
      ${id&&current===adc&&mode==='sch'&&!original?'<button class="follow" data-follow>'+(traceCPU?'返回第 '+i+(ma?' 路采样电路':' 路分压电路'):'查看 '+u.ref+' · '+esc(pin?.name??''))+' ↗</button>':''}</div>`
  }
  const links=['CS','CLK','MOSI','MISO']
  const spiPin=net=>esc(cpu.pads.find(p=>p.net===net)?.name??'')
  const serial=s.externalAdc?`<div class="serial-links">
    <h4>U5 → U1 <span>SPI · 100 kHz</span></h4>
    <div>${links.map(name=>button('SPI_'+name,name+' · '+spiPin('SPI_'+name))).join('')}</div>
    ${id&&current.startsWith('SPI_')&&mode==='sch'&&!original?'<button class="follow" data-follow>'+(traceCPU?'返回 U5 · MCP3204':'查看 U1 · '+spiPin(current))+' ↗</button>':''}
    <small>R6 保持片选空闲，R7 上拉 MISO。${s.rs485?'SPI 数据线用 D0、D9。':'D6、D7 请勿外接串口。'}</small></div>`:''
  return `<div class="channels"><h4>直流采集 <span>点选追踪网络</span></h4>
    ${Array.from({length:s.inputs},(_,i)=>channel(i+1)).join('')}
    ${s.signals?'<p class="signal-caution">电流口仅接低压有源限流信号。禁止接电压源和 24 V 回路。</p>':''}
    <small>1 脚输入，2 脚共地。点 IN 或 ADC 核对标称电压。</small>
    <div class="signal-meter" data-meter>${id?meterMarkup({board,spec:s},current):''}</div>${serial}</div>`
}
let trial=null,trialSheet=false,trialRef='',trialNet=''
function trialDraw(){
  const {board,view}=trial
  $('trialPCB').classList.toggle('active',!trialSheet)
  $('trialSch').classList.toggle('active',trialSheet)
  $('trialGraphic').innerHTML=trialSheet?schematic(board,trialRef,trialNet,view):pcb(board,'all',trialRef,null,trialNet,view)
  const region=channelRegion(trial,trialNet,trialSheet)
  if(region)$('trialGraphic').querySelector('svg').setAttribute('viewBox',region.join(' '))
  const meter=$('trialInfo').querySelector('[data-meter]')
  if(meter&&meter.dataset.meter!==trialNet){
    meter.dataset.meter=trialNet
    meter.innerHTML=meterMarkup(trial,trialNet)
  }
  for(const btn of $('trialInfo').querySelectorAll('[data-net]'))btn.setAttribute('aria-pressed',String(btn.dataset.net===trialNet))
  for(const btn of $('trialInfo').querySelectorAll('[data-ref]'))btn.classList.toggle('active',btn.dataset.ref===trialRef)
}
$('trial').onclick=async()=>{
  if(!hasCurrentRules())return feedback(updateNotice)
  if(busy||checking||probing||loading||$('provider').value!=='local')return
  busy=true;pending(true);feedback()
  $('trial').textContent='试排中…'
  try{
    trial=await request('trial',{prompt:$('prompt').value,parent:design?.id??null})
    trialRef='';trialNet='';trialSheet=false
    const {selection,board,bom,spec:s}=trial
    const count=selection.alternatives.length+1
    const shortlist=selection.alternatives.map(a=>`<div class="trial-alt"><b>${esc(a.models)}</b><small>${money(a.unit)} · ${esc(a.reason)}</small></div>`).join('')
    $('trialTitle').textContent='本地试排 · '+projectTitle(trial)
    $('trialInfo').innerHTML=`<section><h3>选型结果 <small>${board.components.length} 件 · ${netsOf(board).length} 个网络</small></h3>
      <div class="row"><strong>${s.widthMm} × ${s.heightMm} mm</strong><strong>${money(bom.unit)} / 板</strong></div>
      ${row('板框层',corners(board))}
      <p>${esc(selection.reason)}</p>
      ${selection.candidates?'':shortlist?'<details><summary>查看其余 '+(count-1)+' 种组合</summary>'+shortlist+'</details>':''}
      ${design?'<p>'+trial.changes.map(esc).join('。')+'</p>':''}
      </section>${candidatePanel(selection,true)}${selection.sizing?.attempts?fitSummary(selection.sizing):''}${instrumentPanel(trial)}
      <section><h3>器件与接口 <small>点选定位</small></h3>${board.components.map(c=>component(c)).join('')}</section>`
    trialDraw()
    $('trialDialog').showModal()
    $('trialInfo').scrollTop=0
  }catch(e){feedback(e.message)}
  finally{busy=false;pending(false);$('trial').textContent='本地试排'}
}
$('trialPCB').onclick=()=>{trialSheet=false;trialDraw()}
$('trialSch').onclick=()=>{trialSheet=true;trialDraw()}
$('trialDialog').addEventListener('click',e=>{
  const ref=e.target.closest('[data-ref]')?.dataset.ref
  const net=e.target.closest('[data-net]')?.dataset.net
  if(net){trialNet=trialNet===net?'':net;trialRef='';trialDraw()}
  else if(ref){trialRef=trialRef===ref?'':ref;trialNet='';trialDraw()}
})
$('trialClose').onclick=()=>{ $('trialDialog').close() }
$('trialBack').onclick=()=>{ $('trialDialog').close();$('prompt').focus() }
$('trialCreate').onclick=()=>{ $('trialDialog').close();if($('provider').value==='local')$('run').click() }

function readingText({n,input,unit,current,voltage,dissipationMw,a,b}){
  return `<strong>IN${n}　${+input.toFixed(3)} ${unit}</strong><strong>ADC${n}　${voltage.toFixed(3)} V</strong>
    <small>${current?'R'+n+'2　'+b+' Ω · '+dissipationMw.toFixed(2)+' mW':'分压比 '+(b/(a+b)).toFixed(4)+' · 输入阻抗 '+(+((a+b)/1000).toFixed(2))+' kΩ'}</small>`
}
function meterMarkup(v,net){
  const m=/^(?:IN|ADC)([1-4])$/.exec(net)
  const row=m&&signalReading(v,+m[1])
  return row?`<div class="meter-data">${readingText(row)}</div>
    <input type="range" step="1" min="0" max="1000" value="500" data-signal="${row.n}" aria-label="第 ${row.n} 路标称输入" aria-valuetext="${row.input} ${row.unit}">
    <div class="meter-scale"><span>${row.min} ${row.unit}</span><span>按电阻标称值估算</span><span>${row.max} ${row.unit}</span></div>`:''
}
for(const name of ['content','trialInfo'])$(name).addEventListener('input',e=>{
  const input=e.target
  if(!input.matches('[data-signal]'))return
  const r=signalReading(name==='content'?design:trial,+input.dataset.signal,+input.value/1000)
  if(!r)return
  input.setAttribute('aria-valuetext',+r.input.toFixed(3)+' '+r.unit)
  input.closest('[data-meter]').querySelector('.meter-data').innerHTML=readingText(r)
})

document.addEventListener('input',tryAlarm)
document.addEventListener('input',tryPwm)
