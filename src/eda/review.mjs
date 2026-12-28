// Offline, synchronized inspection of the actual P1 and PCB1 records.
// Requires a checked bundle. The original prompt is escaped as plain text.
// No file loading, external script or remote connection is necessary.
import {createHash} from 'node:crypto'
import {projectView} from './view.mjs'
import {hubReview} from '../hub/review.mjs'
import {railReview,railStyles} from '../rail/review.mjs'
import {pcb,schematic} from '../../web/board.js'

function interact(){
  const $=id=>document.getElementById(id)
  const parts=JSON.parse($('parts').textContent)
  const pins=parts.flatMap(([ref,,list])=>list.map(([n,role,net])=>({ref,n,role,net})))
  const pages=[$('sheet'),$('layout')]
  const extents=pages.map(root=>root.querySelector('svg').getAttribute('viewBox').split(' ').map(Number))
  const selector=$('lookup')
  const byRef=new Map(parts.map(([ref,name])=>[ref,name]))
  const byNet=new Set(pins.map(t=>t.net).filter(Boolean))
  const asRef=ref=>byNet.has(ref)?'@'+ref:ref
  const lanes=new Map(Array.from(document.querySelectorAll('[data-lane]'),b=>[b.dataset.target,b]))
  const items=[...lanes.keys(),...byNet,...[...byRef.keys()].map(asRef)].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))
  for(const text of items)$('choices').append(new Option(text,text))
  function fit(root,index,box){
    const svg=root.querySelector('svg')
    const [x,y,w,h]=extents[index]
    if(!box){svg.setAttribute('viewBox',[x,y,w,h].join(' '));return}
    const pad=index?4:85
    const width=Math.min(w,box.width+2*pad),height=Math.min(h,box.height+2*pad)
    svg.setAttribute('viewBox',[box.x+box.width/2-width/2,box.y+box.height/2-height/2,width,height].join(' '))
  }
  function draw(token='',center=true){
    const entry=token
    const lane=lanes.get(token)?.dataset
    const net=byNet.has(token)||!!lane
    if(token.startsWith('@'))token=token.slice(1)
    if(token&&!net&&!byRef.has(token)){
      $('message').textContent='没有这个位号或网络。'
      return
    }
    selector.value=entry
    const pair=lane?.lane.split(' ')
    const group=pins.filter(p=>pair?pair.includes(p.net):net?p.net===token:p.ref===token)
    for(const [k,b]of lanes)b.setAttribute('aria-pressed',String(k===entry))
    for(const tr of document.querySelectorAll('[data-point]'))tr.classList.toggle('active',entry===tr.dataset.point)
    if($('wires')){
      const root=$('wires')
      root.replaceChildren()
      if(lane){
        const add=(label,value)=>{
          const b=document.createElement('button')
          b.textContent=label
          b.onclick=()=>draw(value)
          root.append(b)
        }
        if(lane.protocol){
          add('U1 主控','U1')
          if(lane.probe)add(lane.probe+' 收发器',lane.probe)
          if(lane.jump)add(lane.jump+' 跳帽',lane.jump)
          add(lane.port+' 接口',lane.port)
          for(const signal of pair)add(signal,signal)
        }else{
          add(lane.port+'.2　IN+ 电源',pair[0])
          root.append('→')
          add(lane.shunt+' 分流',lane.shunt)
          root.append('→')
          add(lane.port+'.1　OUT+ 负载',pair[1])
          root.append('　取样')
          add(lane.probe+' 监测器',lane.probe)
        }
      }
    }
    const refs=new Set(group.map(p=>p.ref))
    const nets=new Set(group.map(p=>p.net).filter(Boolean))
    for(const [i,root] of pages.entries()){
      const nodes=[]
      for(const g of root.querySelectorAll('[data-ref],[data-net]')){
        const hit=g.dataset.ref?refs.has(g.dataset.ref):nets.has(g.dataset.net)
        g.classList.toggle('faint',!!token&&!hit)
        g.classList.toggle('picked',hit)
        if(hit&&(lane|| (net?g.dataset.net===token:g.dataset.ref===token)))nodes.push(g)
      }
      if(center){
        const bounds=nodes.map(g=>g.getBBox()).filter(b=>b.width||b.height)
        const x=Math.min(...bounds.map(b=>b.x)),y=Math.min(...bounds.map(b=>b.y))
        fit(root,i,!bounds.length?null:{x,y,width:Math.max(...bounds.map(b=>b.x+b.width))-x,height:Math.max(...bounds.map(b=>b.y+b.height))-y})
      }
    }
    $('message').textContent=!token?'点击器件、走线或焊盘，左右两图同步定位。':
      token+'　'+(net?refs.size+' 个器件':byRef.get(token))+'　'+group.length+' 个焊盘'+
      (lane?.protocol?'　·　'+lane.protocol+'　'+lane.time:lane?'　·　2 mm 载流，0.20 mm 分路取样':'')
    $('links').replaceChildren()
    for(const p of group){
      const b=document.createElement('button')
      b.textContent=p.ref+'.'+p.n+' '+p.role+' → '+(p.net||'NC')
      b.disabled=!net&&!p.net
      b.onclick=()=>draw(net?asRef(p.ref):p.net)
      $('links').append(b)
    }
  }
  for(const [i,root] of pages.entries()){
    root.querySelector('svg').addEventListener('click',e=>{
      const g=e.target.closest('[data-net],[data-ref]')
      draw(g?.dataset.net||asRef(g?.dataset.ref)||'')
    })
    for(const b of root.querySelectorAll('button'))b.onclick=()=>{
      const f=Number(b.value),svg=root.querySelector('svg')
      if(!f){fit(root,i);return}
      const [x,y,w,h]=svg.getAttribute('viewBox').split(' ').map(Number)
      const k=Math.min(extents[i][2]/w,Math.max(extents[i][2]/(40*w),f))
      svg.setAttribute('viewBox',[x+w*(1-k)/2,y+h*(1-k)/2,w*k,h*k].join(' '))
    }
  }
  $('find').onsubmit=e=>{e.preventDefault();draw(selector.value.trim().toUpperCase())}
  selector.onchange=()=>{const q=selector.value.trim().toUpperCase();if(items.includes(q)||!q)draw(q)}
  $('reset').onclick=()=>draw()
  for(const b of document.querySelectorAll('[data-target]'))b.onclick=()=>draw(b.dataset.target)
  draw()
}

const escape=text=>String(text).replace(/[&<>"']/g,x=>'&#'+x.charCodeAt(0)+';')
const section=(id,label,svg)=>'<section id="'+id+'"><div><b>'+label+'</b><button value=".7">＋</button><button value="1.43">−</button><button value="0">全图</button></div>'+svg+'</section>'
export function inspectionPage(v,files){
  const b=v.board,view=projectView(b,files)
  if(!view)throw Error('图纸缺少可回读的记录。')
  const left=schematic(b,'','',view)
  const right=pcb(b,'all','',null,'',view)
  const parts=b.components.map(c=>[c.ref,c.source?.mpn||c.value,c.pads.map(p=>[p.number,p.name,p.net||null])])
  const script='('+interact.toString().replace(/\r\n?/g,'\n')+')()'
  const hash=createHash('sha256').update(script).digest('base64')
  const css=`*{box-sizing:border-box}body{color:#123c36;background:#f2f6f3;font:15px/1.6 'Microsoft YaHei UI',sans-serif;margin:auto;padding:20px 3%;max-width:2000px}
h1{font-size:23px;margin:0}small,summary{color:#49665f}form,section>div,#links{display:flex;gap:7px;align-items:center;flex-wrap:wrap;margin:10px 0}button,input{font:inherit;padding:5px 10px;border:1px solid #b7cec4;border-radius:5px;background:white;color:inherit;max-width:100%}button{cursor:pointer}button:hover,button[type=submit]{background:#096855;color:white}button:disabled{color:#94a5a3}
main{display:grid;grid-template-columns:1fr 1.35fr;gap:14px}section{border:1px solid #ccdcd3;background:#fff;border-radius:10px;overflow:hidden;min-width:0}section>div{padding:0 11px}b{margin-right:auto}svg{width:100%;display:block;height:57vh;min-height:300px}#layout svg{background:#eaf1ee}
#links{max-height:135px;overflow:auto}#links button{font:13px/1.5 Consolas,monospace}summary,svg [data-net],svg [data-ref]{cursor:pointer}#message{font-weight:bold;overflow-wrap:anywhere}details{margin-top:12px;overflow-wrap:anywhere}
.faint{opacity:.2!important}.picked{opacity:1!important}#layout .picked>polyline{stroke:#ffff88}#layout [data-ref].picked>rect:first-of-type{stroke:#fff799;stroke-width:.2}#layout [data-net].picked>rect,#layout [data-net].picked>circle:first-of-type{fill:#fefe67}
#sheet .picked>rect{fill:#abdfa8;fill-opacity:.32}#sheet .picked text{paint-order:stroke;stroke:#f5fff4;stroke-width:.85px}#sheet .picked polyline:not([stroke="transparent"]){stroke:#10705d;stroke-width:2}
@media(max-width:900px){main{grid-template-columns:1fr}svg{height:40vh}body{font-size:14px}h1{font-size:20px}}`
  const rail=v.spec.hub?hubReview(b,escape):v.spec.meter?railReview(v.spec.meter):''
  const quick=['U1','J1','GND','3V3','SDA','AIN0','KEY1','BIT1','EXT_TX','IN0','A0','Y0','D0','ARM_N','RUN_N','CAL'].filter(k=>parts.some(([ref,,list])=>ref===k||list.some(q=>q[2]===k)))
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'sha256-'+hash+'\'; base-uri \'none\'; form-action \'none\'">'+
    '<title>愿板 · 图板联查</title><style>'+css+(rail?railStyles:'')+'</style></head><body><h1>愿板　/　'+escape(v.title)+'</h1><small>'+
    escape(v.id)+'　'+escape(v.spec.mcu)+'　'+b.widthMm+' × '+b.heightMm+' mm　'+v.spec.layerCount+' 层　'+view.terminals.nets+' 个网络　'+view.terminals.pins+' 个焊盘</small>'+
    '<form id="find"><input id="lookup" aria-label="位号或网络" placeholder="输入位号或网络" list="choices" autocomplete="off"><datalist id="choices"></datalist><button type="submit">定位</button><button type="button" id="reset">复位</button>'+
    quick.map(k=>'<button type="button" data-target="'+k+'">'+k+'</button>').join('')+'</form>'+
    rail+
    '<p id="message"></p><main>'+section('sheet','P1 原理图',left)+section('layout','PCB1 外层布线',right)+'</main><div id="links"></div>'+
    '<small>位号与网络重名时，位号前加 @。灰显为无关端点。选择信号后点击引脚跳转器件，选择器件后点击引脚追踪网络。内层铜区请在 EDA 查看。尚未实物验证。</small>'+
    '<details><summary>需求原文</summary>'+escape(v.prompt)+'</details><div hidden id="parts">'+escape(JSON.stringify(parts))+'</div>'+
    '<script>'+script+'</script></body></html>'
}
