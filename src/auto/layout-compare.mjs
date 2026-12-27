import {isDeepStrictEqual as same} from 'node:util'
import {checkDesign,Conflict,plan} from '../planner.mjs'
import {checkFab} from '../fab.mjs'
import {routeBoard} from '../stm32/route.mjs'
import {repeatDriveTrial} from '../drive/plan.mjs'
import {routeQuality} from './quality.mjs'
import {buildEda} from '../eda/index.mjs'
import {projectView} from '../eda/view.mjs'
import {pcb} from '../../web/board.js'

const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const pins=b=>Object.fromEntries(Object.entries((b.core??b.stm32).pinout).map(([pin,p])=>[p.net,pin]))
const sameParts=b=>b.components.map(c=>[c.ref,c.source.mpn,c.pads.map(p=>p.net).sort()]).sort(([a],[b])=>a.localeCompare(b))

// Keep the original immutable. The two references are generated on demand
// and get local connectivity checks, never the selected board's native proof.
export function compareLayout(v,files){
  if(!(v.spec.auto||v.spec.stm32)||!v.spec.tidy||v.parent||!v.selection.routing||
    v.board.traces.some(t=>t.locked)||v.board.vias.some(t=>t.locked))
    throw new Conflict('请选择已启用布局优化的新建工程。改版请使用父子版本对比。')
  const other=v.selection.stack?.trials?.find(t=>t.q&&t.count!==v.spec.layerCount)
  function preview(key,title,board,spec,source){
    if([...checkDesign(board,spec),...checkFab(board)].some(c=>!c.ok))
      throw new Conflict('对照布线未通过本地检查。')
    const view=projectView(board,source??buildEda(board))
    return {key,title,board,view,metrics:{width:board.widthMm,height:board.heightMm,radius:board.cornerRadiusMm,
      ...view.terminals,...(other?{layers:spec.layerCount}:{}),...routeQuality(board,other?{separatePower:true}:undefined)}}
  }
  const actual=preview('actual','本版工程',v.board,v.spec,files)
  const refs=[]
  if(v.board.core?.row||v.spec.usbLink||v.spec.surface){
    try{
      const a=plan({...v.parsed.intent,...(v.spec.layerCount?{layerCount:v.spec.layerCount}:{}),tidy:false,refine:false})
      if(same(a.board.stackup,v.board.stackup)&&same(sameParts(a.board),sameParts(v.board))&&a.bom.unit===v.bom.unit){
        refs.push(preview('layout','常规布局',a.board,a.spec))
      }
    }catch{ /* A fixed small outline may not fit the standard placement. */ }
  }
  try{
    const b=structuredClone(v.board)
    const core=b.core??b.stm32
    delete core.tidy
    routeBoard(b)
    core.tidy=true
    if(same(b.components,v.board.components))refs.push(preview('routing','固定器件位置和引脚',b,v.spec))
  }catch{ /* Do not present incomplete copper as a baseline. */ }
  // Build the alternative from the same intent. Do not copy an inner
  // plane or a native result from the selected design onto a trial.
  if(other)try{
    const repeated=v.spec.drive?repeatDriveTrial(v,other):undefined
    const alt=repeated??plan({...v.parsed.intent,layerCount:other.count})
    const q=routeQuality(alt.board)
    if(alt.spec.layerCount===other.count&&alt.spec.mcu===v.spec.mcu&&alt.bom.unit===v.bom.unit&&
      same(sameParts(alt.board),sameParts(v.board))&&['length','bends','vias'].every(k=>q[k]===other.q[k]))
      refs.push(preview('stack',other.count+' 层试排',alt.board,alt.spec))
  }catch{ /* Earlier revisions may not reproduce a second placement. */ }
  if(!refs.length)throw new Conflict('没有通过本地检查的对照布线。本版工程保持不变。')
  return {actual,refs}
}

export function compareFacts({actual,refs}){
  return Object.fromEntries([...refs,actual].map(r=>[r.key,r.metrics]))
}

function remapped(a,b){
  if(a.key==='routing')return '板框、封装、位置和引脚完全相同，只更换布线算法。'
  const old=pins(a.board),now=pins(b.board)
  const lines=Object.keys(now).filter(n=>old[n]&&now[n]!==old[n]).map(n=>n+' 从 '+old[n]+' 改为 '+now[n])
  for(const c of b.board.components.filter(c=>c.kind==='header')){
    const seq=t=>t.pads.map(p=>p.net).join('、')
    const before=a.board.components.find(p=>p.ref===c.ref)
    if(before&&seq(before)!==seq(c))lines.push(c.ref+' 从 1 脚起为 '+seq(c))
    else if(before?.pads?.length>1&&before.pads[0].x<=before.pads[1].x&&c.pads[0].x>c.pads[1].x)
      lines.push(c.ref+' 从右往左编号')
  }
  const explanation=a.key==='stack'?'相同物料分别试排 '+a.metrics.layers+' 层与 '+b.metrics.layers+' 层。过孔按网络分为信号、供电和接地。铜长只计显式走线，不含内层面上路径。':
    '使用相同需求和物料，允许调整板框和布置。'
  return explanation+(lines.length?lines.join('，')+'。':'')
}

function drawing({key,board,view},side='all',net=''){
  const svg=pcb(board,side,'',null,net,net==='GND'?view:{...view,plane:[]})
  // Each drawing owns its defs when several boards share an HTML document.
  const prefix=key+'-'+side+'-'+net+'-'
  return svg.replaceAll('id="','id="'+prefix).replaceAll('url(#','url(#'+prefix)
}

const styles=`
*{box-sizing:border-box}body{margin:0;background:#f3f7f7;color:#13343a;font:14px/1.55 "Segoe UI",system-ui,"Microsoft YaHei",sans-serif}
main{max-width:1380px;margin:auto;padding:22px clamp(14px,3vw,38px) 40px}header,.bar,.tabs,.cap,.stats,.key,.key span{display:flex;align-items:center;gap:12px}
header,.bar,.cap,.stats{justify-content:space-between}header,.bar,.tabs,.key{flex-wrap:wrap}header{margin-bottom:10px}
.brand{font-size:13px;font-weight:800;color:#007462;letter-spacing:1.2px}h1,h2,p,figure{margin:0}
h1{font-size:clamp(19px,1.85vw,27px);letter-spacing:.02em;margin:3px 0}h2{font-size:16px}
p,small,figcaption,.key{color:#4c696f}small,.key{font-size:12px}p{line-height:1.8}
.badge,.chip{display:inline-block;border-radius:7px;background:#d8f2eb;color:#075f51;font-weight:650;font-size:13px;padding:7px 12px}
.bar{margin:17px auto 13px}.tabs{gap:4px}.tabs label{font-weight:600;color:#49666b;border-radius:7px;border:1px solid #cbdadb;padding:6px 13px;cursor:pointer;background:white}
input{position:absolute;opacity:0;width:1px;height:1px}input:focus-visible+label{outline:3px solid #e6a527}
input:checked+label{background:#10564f;color:white;border-color:#10564f}
.key i{display:inline-block;border-radius:3px;width:19px;height:4px;background:#ef9752}.key i.blue{background:#30b5db}.key span{gap:6px}
.pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
figure{border:1px solid #d3e1e1;border-radius:15px;background:white;overflow:hidden}
figure.actual{border-color:#71b8ac}.cap,.stats{padding:12px 18px}
.cap small{font-variant-numeric:tabular-nums}.cap b{font-size:16px}
.cap em{font-style:normal;display:inline-block;padding:1px 7px;margin-right:10px;border-radius:5px;font-size:12px;vertical-align:1px;background:#e7eeef}
.actual .cap em{background:#d9f2eb;color:#006555}
.drawing{background:#e9eff0;padding:0 10px}
svg{display:block;width:100%;height:clamp(300px,32vw,470px);max-height:53vh}
.stats{gap:6px;padding-top:14px}.stats span{display:block;font-size:12px;color:#537076}
.stats strong{display:block;font-size:clamp(18px,1.58vw,23px);font-variant-numeric:tabular-nums}.actual .stats strong{color:#006a59}
.strip{padding:13px 18px;margin:12px 0;border-radius:11px;border:1px solid #d3e1e1;background:#fff;display:flex;gap:14px;align-items:center;flex-wrap:wrap}
.strip strong{color:#066556}.strip p{flex:1;min-width:min(350px,100%);font-size:13px}
summary{cursor:pointer;font-weight:650;padding:9px 0;color:#155e5b}
details{margin:10px 0}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums;background:white}th,td{text-align:right;padding:8px 12px;border-bottom:1px solid #dbe5e5;white-space:nowrap}
th:first-child,td:first-child{text-align:left}tr>:last-child{color:#006a59;font-weight:650}
.scroll{overflow:auto}.note{margin-top:11px;font-size:13px}
.panel{display:none}body:has(#layout:checked) .panel.layout,body:has(#routing:checked) .panel.routing,body:has(#stack:checked) .panel.stack{display:block}
.bottom{display:none}body:has(#lower:checked) .all{display:none}body:has(#lower:checked) .bottom{display:block}
.ground{display:grid;grid-template-columns:minmax(0,1fr) 1fr;gap:20px;align-items:center}
@media(max-width:760px){main{padding-top:13px}.pair,.ground{grid-template-columns:1fr;gap:12px}.cap,.stats{padding:10px 12px}.key{gap:10px}svg{height:min(72vw,380px)}.strip{gap:6px}.tabs label{padding:6px 10px}.cap b{font-size:14px}.stats strong{font-size:18px}.stats span{font-size:11px}.chip{font-size:12px}}
@media print{.bar,summary{display:none}body{background:white}main{padding:0}figure,table{break-inside:avoid}svg{height:29vw}*{print-color-adjust:exact}}
`

function viaLabel(m){return m.supply!==undefined?'信号过孔':m.power!==undefined?'换层过孔':'非接地过孔'}

function figure(r){
  const m=r.metrics
  const stats=[['走线 · mm',m.length],['转角',m.bends],[viaLabel(m),m.changes],['地过孔',m.returns],['底层 · mm',m.bottom]]
  return '<figure class="'+r.key+'"><div class="cap"><b><em>'+(r.key==='actual'?'B':'A')+'</em>'+r.title+'</b>'+
    '<small>'+(m.layers?m.layers+' 层 · ':'')+m.width+' × '+m.height+' mm · R'+m.radius+'</small></div>'+
    '<div class="drawing"><div class="all">'+drawing(r)+'</div><div class="bottom">'+drawing(r,'bottom')+'</div></div>'+
    '<div class="stats">'+stats.map(([name,n])=>'<div><span>'+name+'</span><strong>'+n+'</strong></div>').join('')+'</div></figure>'
}

function delta(from,to){
  const pct=Math.round(Math.abs(to-from)*1000/from)/10
  return from===to?'走线总长相同':(from>to?'走线缩短 ':'走线增加 ')+pct+'%'
}
const metricNames={layers:'铜层数',length:'铜线总长 · mm',bends:'转角数',short:'长度不足 0.75 mm 的中间段',sharp:'直角或锐角数',feed:'主控供电路径 · mm',
  entry:'主控电源脚到平面最远路径 · mm',changes:'非接地过孔',supply:'其他供电过孔',power:'逻辑电源过孔',returns:'接地过孔',vias:'过孔总数',bottom:'底层走线 · mm',nets:'网络',pins:'引脚'}
const option=(name,id,value,checked)=>'<input type="radio" name="'+name+'" id="'+id+'" '+(checked?'checked':'')+'><label for="'+id+'">'+value+'</label>'
export function comparisonPage(v,{actual,refs},proof){
  const table=[...refs,actual]
  const {board}=actual
  const verified=proof?.ok&&proof.manufacturing?.ok
  const plane=proof?.manufacturing?.plane
  const tabs=refs.map((r,i)=>option('basis',r.key,r.key==='layout'?'布局与布线':r.key==='stack'?'双层与四层':'只看布线',!i)).join('')
  const power=proof?.manufacturing?.powerPlane
  const foil=(key,name,m,holes)=>'<figure class="actual"><div class="cap"><b>'+name+' · '+esc(m.net)+'</b><small>'+m.areaMm2+
    ' mm²</small></div><div class="drawing">'+drawing(actual,key,m.net)+'</div><div class="cap"><span>'+m.regions+
    ' 个连通区域</span><span>'+holes+' 个过孔</span><span>'+m.thermalSpokes+' 条热焊辐条</span></div></figure>'
  const bottom=board.stackup?(verified&&proof.stackMatch&&power&&plane&&actual.view.powerPlane?.length&&actual.view.plane?.length?
    '<details open><summary>本版实铺内层 · '+esc(board.stackup.reference)+' · 标称 '+board.stackup.nominalMm+' mm</summary><div class="pair">'+
    foil('ground','L2',plane,plane.groundVias)+foil('power','L3',power,power.powerVias)+'</div><p class="note">图形回读自嘉立创工程，连通性及面积取自 Gerber。自上而下的层厚（mm）为 '+
    board.stackup.layers.map(l=>esc(l.name)+' '+l.mm).join('　/　')+'。未计入阻焊与丝印。</p></details>':''):verified&&actual.view.plane.length&&plane?'<details><summary>查看本版底层地铜</summary><div class="ground">'+
    drawing(actual,'bottom','GND')+'<p>从工程回读底层实铺地铜。原生 Gerber 检查得到 '+plane.regions+' 个连通区域，面积 '+plane.areaMm2+
    ' mm²。共有 '+plane.groundVias+' 个接地过孔。图中没有省略地铜开窗。</p></div></details>':''
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>布局与布线对照 · '+esc(v.title)+'</title><style>'+styles+'</style><body><main><header><div>'+
    '<div class="brand">WISHPCB　/　工程对照</div><h1>'+esc(v.title)+' · 布局与布线</h1></div>'+
    '<span class="chip">'+(verified?'本版嘉立创 EDA　ERC 0 · DRC 0':'本版已通过本地检查')+'</span></header><p>'+esc(v.prompt??'')+'</p>'+
    '<div class="bar"><div class="tabs">'+tabs+'</div><div class="key"><span><i></i>顶层</span><span><i class="blue"></i>底层</span><div class="tabs">'+
    option('view','both',board.stackup?'两面走线':'双层',true)+option('view','lower','仅底层',false)+'</div></div></div>'+
    '<div class="pair"><div>'+refs.map(r=>'<div class="panel '+r.key+'">'+figure(r)+'</div>').join('')+'</div>'+figure(actual)+'</div>'+
    refs.map(r=>'<div class="panel '+r.key+'"><div class="strip"><strong>'+delta(r.metrics.length,actual.metrics.length)+'</strong>'+
      '<p>'+esc(remapped(r,actual))+'</p></div></div>').join('')+
    '<details open><summary>查看测量值</summary><div class="scroll"><table><thead><tr><th>项目</th>'+
    table.map(r=>'<th>'+r.title+'</th>').join('')+'</tr></thead><tbody>'+
    Object.entries({...metricNames,changes:viaLabel(actual.metrics)}).filter(([k])=>table.some(r=>Number.isFinite(r.metrics[k]))).map(([k,title])=>
      '<tr><td>'+title+'</td>'+table.map(r=>'<td>'+(r.metrics[k]??'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div></details>'+
    bottom+'<p class="note">'+esc(v.id??'未保存的试排')+'　·　'+board.components.length+' 个器件　·　'+actual.metrics.pins+' 个引脚　·　'+
    '对照栏为本地重新试排的结果。两图按各自板框缩放，隐藏铺铜以便观察走线。'+(board.stackup?'电源脚到平面的长度只统计到入孔的铜线，未计内层面上路径。':'供电长度按电源到主控电源脚的平面铜线估算，不含垂直孔长。')+'请按本版接线表装配并实测。</p>'+
    '</main></body></html>'
}
