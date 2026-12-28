import { pcb, schematic, netsOf, projectTitle } from '../web/board.js'
import { projectView } from './eda/view.mjs'
import {describeChannels} from '../web/keys.js'
import {thresholdMetrics} from './threshold.mjs'
import {coreTips} from './auto/kit.mjs'
import {stmTips} from './stm32/kit.mjs'
import {instrumentTips,benchPoints} from './instrument-kit.mjs'
import {instrumentFacts} from './instrument.mjs'
import { modules } from './catalog.mjs'

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const types={'line-esd':'探头瞬态抑制','receiver':'数字输入缓冲器','usb-midi':'USB 音乐控制桥','io-bank':'数字输入输出扩展',inverter:'施密特反相器',buffer:'输出缓冲器',dac:'数模转换器',pot:'线性旋钮',din:'五针乐器接口',
  bridge:'双路电机驱动',latch:'许可锁存器',opto:'动力检测光耦',schmitt:'施密特缓冲器',screw:'螺钉端子',tvs:'瞬态抑制',pmos:'P 沟道 MOSFET',
  'usb-b':'USB-B 插座','usb-uart':'USB 串口桥','usb-esd':'静电保护','load-switch':'负载开关',accelerometer:'三轴加速度计',soic:'板载 I²C 器件',mcu:'微控制器',ldo:'稳压器',crystal:'晶体',converter:'模数转换器',humidity:'温湿度计',memory:'存储器',sink:'风扇驱动',terminal:'接线口',comparator:'双比较器',thermistor:'热敏电阻',controller:'主控',upstream:'上游主机',power:'直流输入',transceiver:'RS-485 收发器',timer:'定时器',polar:'极性电容',
  led:'指示灯',button:'常开按键',header:'外接端口',thermometer:'温度计',resistor:'电阻',capacitor:'电容',photoresistor:'光敏电阻'}

function connections(board){
  const all=board.components
  return all.map(c=>{
    const pinInfo=c.pads.map(p=>`<span class="pin${p.net?'':' nc'}"${p.net?' data-net="'+esc(p.net)+'"':''}><b>${esc(p.number)}</b> ${p.name&&p.net&&p.name!==p.net?esc(p.name)+' → ':''}${esc(p.net||'NC')}</span>`).join('')
    const setting=board.stm32||board.core?c.source.mpn+' · '+c.footprint:c.kind==='header'?c.address+' · '+(c.value==='MPU6050'&&c.address==='0x69'?'AD0 接高':modules[c.value].setting):c.footprint
    return `<tr><td><label><input type="checkbox" aria-label="确认 ${esc(c.ref)}"><strong>${esc(c.ref)}</strong></label></td>
      <td>${esc(c.value)}<small>${esc(types[c.kind])} · ${esc(setting)}</small></td><td>${pinInfo}</td></tr>`
  }).join('')
}

function tips({board,spec:s}){
  const ports=board.components.filter(c=>c.kind==='header')
  const timer=s.controller==='tlc555'
  const rows=[]
  function item(name,txt){rows.push(`<div class="note"><b>${esc(name)}</b><p>${esc(txt)}</p></div>`)}
  if(s.auto){
    for(const [name,note] of coreTips(board,s))item(name,note)
    return rows.join('')
  }
  if(s.stm32){
    for(const [name,note] of stmTips(board,s))item(name,note)
    return rows.join('')
  }
  if(s.instrument){
    for(const [name,note] of instrumentTips(board,s))item(name,note)
    return rows.join('')
  }
  if(s.controller==='panel'){
    item('J1 · 稳压 5 V 输入','1 脚为正，2 脚接地。没有反接保护。LED 的 1 脚朝阴极平边，按键用两脚 B3F-6020。')
    for(const lane of describeChannels(s.channels))item('D'+lane.id+' · '+lane.name,
      (lane.count?lane.keys.join('、')+'。'+(lane.mode.startsWith('all')?'所有键按下才亮。':lane.mode.startsWith('any')?'按住任意一键就亮。':'按住点亮，松开熄灭。'):'接通电源即点亮。')+
      '限流 R'+lane.id+'，LED 上限 '+s.channelMa[lane.id-1]+' mA。')
  }else if(s.controller==='lm393'){
    const m=thresholdMetrics(board,s)
    item('J1 · 稳压 5 V 输入','1 脚为正，2 脚接地。没有反接保护。U1 缺口向上，7 脚悬空。无需固件。')
    item('R2 · '+(m.ntc?'NTC 10 kΩ':'GL5528'),(m.ntc?'珠体离板通风，引脚预弯为 2.54 mm。':'感光面朝外，隔离 D1 光线。')+
      '按标称值估算，'+m.actual.toFixed(2)+' '+m.unit+' 亮灯，'+m.back.toFixed(2)+' '+m.unit+' 熄灯。请实测校准。')
    item('U1 · 参考地接 J1.2','测 8 脚供电、2 脚采样与 3 脚基准。1 脚为低时点亮，REF 由 '+m.onV.toFixed(3)+' V 切换为 '+m.offV.toFixed(3)+' V。')
  }else if(timer){
    item('J1 · 稳压 5 V 输入','1 脚接正，2 脚接地。核对 U1 缺口、1 脚和 C4 正极。此板无需固件。')
    item('闪烁目标 '+s.blinkHz+' Hz','实测时核对 R2、R3 和 C1 的值与公差。'+(s.button?'按住 SW1 将 RESET 拉低，灯亮。松开后恢复闪烁。':''))
  }else if(s.controller==='passive')item('J0 · 接外部主机','由外部主机提供 3.3 V、GND、SDA 和 SCL。载板上没有主控或 USB 供电口。')
  else item('U1 · 主控供电','从主控 USB-C 供电，接口朝图上方。先核对插座间距和针脚方向。'+(s.controller==='esp32c3'?'确认天线区域和外壳净空。':''))
  if(ports.length){
    item('I²C · 3.3 V','接口 1–4 脚依次为 GND、3V3、SDA、SCL。按信号对线，外接模块可能采用不同顺序。'+
      (s.pullups?'R6、R7 负责上拉，核对外设已有上拉及并联阻值。':'核对主机或模块的上拉阻值，勿漏装或重复上拉。'))
    for(const c of ports)item(c.ref+' · '+c.value+'  /  '+c.address,c.value==='MPU6050'&&c.address==='0x69'?'AD0 接高，避开时钟的 0x68 地址。':modules[c.value].setting)
  }
  if(s.thermometer)item('U2 · DS18B20+','平面朝图下方，左至右为 GND、DQ、3V3。中脚向平面侧预弯 1.27 mm。'+(s.alarmC!=null?'超过或达到阈值的指示逻辑见自检程序，仅用于提示。':''))
  if(s.led)item('D1 · 红色指示灯','1 脚为阴极 K，2 脚为阳极 A。'+(s.alarmC!=null?'读数'+(s.alarmStrict?'超过 ':'达到 ')+s.alarmC+' ℃ 亮灯，回落至 '+ +(s.alarmC-1).toFixed(2)+' ℃ 熄灭。':s.ambient?'明暗门限须在实物环境重新标定。':''))
  return rows.join('')
}

function testSheet(v,nets){
  if(!v.spec.instrument||!v.spec.inputs)return ''
  const s=v.spec
  const rows=benchPoints(s,instrumentFacts(v.board,s)).map(p=>{
    const net='ADC'+p.n,index=nets.indexOf(net)
    if(index<0)throw new Error('检查表缺少 '+net)
    const src=p.input+' '+p.unit
    const mark=(p.port+' 在 '+src+' 的实测')
    return `<tr class="station-${index}">
      <td><b>${p.port}.1</b><small>${src}</small></td>
      <td><label for="net${index}" title="选择 ${net}">${net} ↗</label><small>${p.probe} → ${p.adc}</small></td>
      <td>${p.nominal.toFixed(4)} V<small>${(Math.floor(p.low*10000+1e-8)/10000).toFixed(4)}–${(Math.ceil(p.high*10000-1e-8)/10000).toFixed(4)} V</small></td>
      <td>${p.expected}<small>${p.column}</small></td>
      <td><input inputmode="decimal" autocomplete="off" maxlength="12" placeholder="V" aria-label="${mark}电压">
      <input inputmode="decimal" autocomplete="off" maxlength="12" placeholder="串口值" aria-label="${mark}串口读数"></td></tr>`
  })
  return `<section class="measure"><h2>逐路三点检查 <small>点 ADC 选中图上的网络。实测值只保留在当前页面，可打印存档。</small></h2>
    <p>先给主控上电，再接共地低压信号。表笔测电容 1 脚对 GND。切换接线前先关闭信号。${s.fan?'断开风扇与 J4。':''}
    ${s.signals?'电流口限用有源信号，源空载 ≤ 3.3 V、硬件限流 ≤ 22 mA，工作时 ≤ 20 mA。严禁接电压源或 24 V 回路。':''}
    ${s.signals?.includes('4-20mA')?'所有 4–20 mA 端口均需有效输入，开路会丢弃整帧。':''}</p>
    <table><thead><tr><th>端子与输入</th><th>测点与引脚</th><th>标称电压与区间</th><th>理想串口值</th><th>实测电压与串口值</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table>
    <p>电压区间只计电阻 ±1% 偏差。串口值按列名以 mV 或 µA 表示。请另测基准、信号源和转换误差，标定步骤见程序说明。</p></section>`
}

// 内联 SVG 与 CSS 控件。离线文件不执行脚本，也不请求字体、CDN 或外部服务。
export function guide(v,files,{archive}={}){
  const {spec,board,id}=v
  const title=projectTitle(v)
  const view=projectView(board,files)
  if(!view)throw new Error('请先优化历史工程的图纸与 PCB。')
  const nets=netsOf(board)
  if(!nets.every(n=>/^[A-Z_0-9]+$/.test(n)))throw new Error('不支持的网络名')
  const pins=n=>board.components.flatMap(c=>c.pads.filter(p=>p.net===n).map(p=>c.ref+'.'+p.number))
  const buttons=nets.map((n,i)=>`<label><input type="radio" name="network" id="net${i}">${esc(n)}</label>`).join('')
  const rules=nets.map((n,i)=>{
    const sel='body:has(#net'+i+':checked)'
    return `${sel} [data-net]:not([data-net="${n}"]){opacity:.16}
${sel} .pin[data-net="${n}"]{color:#005d47;background:#c3f0db}
${sel} svg [data-net="${n}"] polyline{stroke:${n==='GND'?'#de7b16':'#d86015'}}
${sel} .art .board [data-net="${n}"] polyline{stroke:#faff85}
${sel} .station-${i}{background:#edf9f5}
${sel} .pins-${i}{display:block}`
  }).join('\n')
  const trace=nets.map((n,i)=>`<span class="pins-${i}"><b>${esc(n)}</b>　${esc(pins(n).join(' · '))}</span>`).join('')
  const local=!!archive
  const link=(url,name)=>`<a href="${esc(url)}">${name}</a>`
  const order=files['procurement.csv']?link(local?'../workspace/'+id+'/procurement.csv':'/api/procurement/'+id,'备料表 CSV'):''
  const truth=files['truth-table.csv']?link(local?'../workspace/'+id+'/truth-table.csv':'/api/truth-table/'+id,'按键状态表 CSV'):''
  const filesLink=local?
    link('../打开愿板.html','所有工程')+link('../artifacts/native-'+id+'/schematic.pdf','原理图 PDF')+
    link('../workspace/'+id+'/fit-check.pdf','1∶1 孔位图')+link('../工程包/'+archive,'工程 ZIP'):
    link('/api/fit-pdf/'+id,'1∶1 孔位图')+link('/api/zip/'+id,'导出 ZIP')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="referrer" content="no-referrer"><title>${esc(title)} · 愿板装配对照</title><style>${style}\n${rules}</style></head>
  <body><main><header><b>愿板 <i>WishPCB</i></b><nav>${filesLink}${order}${truth}</nav></header>
  <div class="intro"><div><small>装配对照　/　${esc(id)}</small><h1>${esc(title)}</h1><p>${esc(v.prompt)}</p></div>
  <strong>${spec.widthMm} × ${spec.heightMm} mm<small>${board.components.length} 个器件　${view.terminals.pins} 个焊盘　${nets.length} 个网络</small></strong></div>
  <div class="view"><div class="draw"><div class="mode">
   <label><input type="radio" name="mode" checked>PCB 布局</label><label><input type="radio" name="mode" id="sch">P1 原理图</label>
   <label><input type="checkbox" id="large">放大图纸</label>
  </div>
  <div class="net"><label><input type="radio" name="network" id="all" checked>全部</label>${buttons}</div>
  <div class="art"><div class="board">${pcb(board,'all','',null,'',view)}</div><div class="sheet">${schematic(board,'','',view)}</div></div>
  <div class="trace"><span class="none">选择网络查看对应引脚，切换图纸保留选择。${view.plane.length?(board.stackup?'L2 地铜与 L3 电源已实铺，布局图仅显示外层。':'底层地铜已填充。'):'当前未包含实铺铜。'}</span>${trace}</div>
  </div><aside><h2>接线与方向</h2>${tips(v)}</aside></div>
  ${testSheet(v,nets)}
  <section><h2>逐件核对 <small>按板上位号和信号对线，NC 表示不接。勾选仅用于本次核对。</small></h2>
    <table><thead><tr><th>位号</th><th>器件与安装要求</th><th>焊盘与网络</th></tr></thead><tbody>${connections(board)}</tbody></table>
  </section><footer>本页用于装配核对。图纸预览不按实物比例显示。打印 1∶1 孔位图请选实际大小并测量 50 mm 标尺。仍需核实器件批次、供电和装配，尚未完成实物测试。</footer></main></body></html>`
}

const style=`*{box-sizing:border-box}body{margin:0;background:#f2f6f5;color:#172e31;font:15px/1.6 "Segoe UI","Microsoft YaHei",sans-serif}
main{width:min(1420px,94%);margin:auto}header,.intro,.mode,.net,nav{display:flex;align-items:center;flex-wrap:wrap;gap:9px}
header,.intro{justify-content:space-between}header{padding:17px 0;border-bottom:1px solid #d2e0dc}header b{font-size:19px;color:#075f50}i{font-style:normal}
a,.mode label,.net label{cursor:pointer;text-decoration:none;color:#176653;background:white;border:1px solid #d3e3df;font-weight:600;font-size:13px;padding:6px 11px;border-radius:7px}
a:hover,.mode label:hover,.net label:hover{border-color:#00866b}nav a:last-child,.mode label:has(:checked),.net label:has(:checked){color:white;background:#067861;border-color:#067861}
.intro{padding:24px 0}.intro>div{flex:1 1 540px}.intro strong{font-size:23px;color:#005e4f;text-align:right}
small{color:#56716d;display:block;font-size:13px;font-weight:400}h1,h2,p{margin:0}h1{margin:4px 0 8px;font-size:clamp(22px,2.1vw,30px);line-height:1.35}
h2{font-size:17px}p,footer{color:#44625f;overflow-wrap:anywhere}p{font-size:14px}
.view{display:grid;grid-template-columns:minmax(0,1fr) minmax(260px,27%);gap:16px;align-items:start}
.draw,aside,section{background:white;border:1px solid #d9e5e2;border-radius:14px;overflow:hidden}
.mode,.net{padding:13px 17px}.mode label:last-child{margin-left:auto}.net{padding-top:0;gap:6px}.net label{font:600 12px/1.6 Consolas,monospace;padding:4px 8px}
.draw input{position:absolute;width:1px;height:1px;opacity:0}.draw label:has(input:focus-visible){outline:2px solid #068889;outline-offset:2px}
.art{max-height:73vh;overflow:auto;padding:10px;background:radial-gradient(#d4e3df .8px,transparent .85px) 0 0/17px 17px #f6f9f8}
.art svg{display:block;width:100%;height:auto;max-height:65vh;margin:auto}
.sheet,.trace span{display:none}.draw:has(#sch:checked) .sheet,.draw:has(#all:checked) .none{display:block}
.draw:has(#sch:checked) .board{display:none}.draw:has(#large:checked) .art svg{width:190%;max-height:none}
.trace{padding:13px 18px;color:#25544e;font-size:13px;overflow-wrap:anywhere}
aside,section{padding:19px 22px}.note{padding:11px 0;border-top:1px solid #edf1ef}.note:first-of-type{margin-top:10px}
.note:last-child{padding-bottom:0}.note b,.trace b,td strong{color:#006855}.note b{font-size:14px}.note p{font-size:13px;margin:2px 0 0}
section{margin-top:16px}h2 small{display:inline-block;margin-left:12px}
table{width:100%;margin-top:12px;border-collapse:collapse;text-align:left;font-size:14px}th,td{border-top:1px solid #e0ece8;padding:11px 7px}
th{font-weight:500;color:#5b7370;font-size:13px}td:first-child{white-space:nowrap}td:nth-child(2){width:27%;overflow-wrap:anywhere}
td input{margin-right:8px;accent-color:#007d61}tr:has(:checked){background:#f1faf6}
.pin{font:13px/1.6 Consolas,monospace;background:#edf5f2;color:#274c47;padding:2px 6px;margin:2px;border-radius:4px;display:inline-block}
.nc{background:#f3f4f4;color:#768684}footer{font-size:13px;padding:18px 1px 36px}
.measure p{margin-top:10px}.measure table{font-variant-numeric:tabular-nums}.measure td:nth-child(2){width:auto}
.measure label{cursor:pointer;color:#00735c;font-weight:600;border-bottom:1px dotted #229680}
.measure input{border:1px solid #bfd5cc;border-radius:6px;padding:7px 9px;background:#fcfefd;width:8em;max-width:45%;font:inherit;color:inherit}
.measure tr:nth-child(3n+1){border-top:2px solid #b0cfc3}.measure small{font-size:12px}
@media(max-width:840px){.view{grid-template-columns:minmax(0,1fr)}.intro strong{text-align:left}.intro{padding:15px 0}.net,.mode{padding-inline:12px}section,aside{padding:14px}nav a{font-size:12px;padding:5px 8px}}
@media(max-width:580px){thead{display:none}tr{display:grid;grid-template-columns:72px 1fr;align-items:start;border-top:1px solid #deeae6;padding-block:9px}
td,td:nth-child(2){width:auto;border:0;padding:2px}td:last-child{grid-column:1/-1}h2 small{display:block;margin:5px 0}.pin{font-size:12px}.mode label{font-size:12px;padding:6px 8px}}
@media(max-width:580px){.measure tr{grid-template-columns:1fr 1fr;gap:7px}.measure td:last-child{grid-column:1/-1}.measure input{width:45%}}
@media print{.measure input{width:7em;padding:2px 3px}.measure small{font-size:9px}.measure tr:nth-child(3n+1){border-width:1px}@page{size:A4;margin:12mm}body{background:white;font-size:11px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
main{width:100%}header{padding:0 0 6px}.intro{padding:10px 0}.intro strong{font-size:15px;text-align:left}h1{font-size:17px}
p,.note p,.note b,small,.pin,th,td,footer{font-size:10px}.view{display:block}.mode,.net,nav,.trace,.art .sheet{display:none!important}
.art,.art svg{width:100%!important;max-height:94mm!important;overflow:visible;padding:0}.art .board{display:block!important}
aside{margin-top:9px;columns:2;column-gap:18px}.note{padding:4px 0;break-inside:avoid}aside,section{padding:10px}
aside h2{column-span:all}section{break-before:page;margin:0}tr{display:table-row;break-inside:avoid}td,td:nth-child(2){padding:4px}thead{display:table-header-group}* [data-net]{opacity:1!important}}`
