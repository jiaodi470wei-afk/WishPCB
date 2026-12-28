const esc=x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const size=c=>c.mV/1000+' V / '+c.mA+' mA'
const address=c=>'I²C '+(c.bus+1)+' · 0x'+c.address.toString(16).toUpperCase()
export const shortMeter=t=>t.channels+' 路功耗 · '+t.rate+' 组/秒 · '+(t.record?(t.pre+t.post)/t.rate+' s 记录':'实时上传')
export const meterChips=[
  ['功耗与掉压排查','给研发台架做一台四路直流功耗记录仪，共地，分别是 1.8 V / 100 mA、3.3 V / 400 mA、5 V / 1 A、12 V / 2 A。每路测负载侧电压、电流和功率，统计峰值、毫安时和瓦时。满量程分流压降不超过 55 mV，电流读数步进不超过 0.2 mA。每秒全路更新 50 次。任一路掉到标称电压 90% 以下或电流达到量程 90% 时，亮起对应故障灯，保存触发前 4 秒和后 2 秒。断电后能读回上一次完整记录。用一根 USB 线供电并在电脑上看曲线、导出 CSV，带启动键和状态灯，预算 220 元，板框 R3 圆角，自动选层并优化布局布线。'],
  ['研发台电源轨','研发台看三路功耗，1.2V、2.5V、5V，每路500mA，电压步进不超过2mV，电流步进0.1mA，每秒更新20次。'],
  ['工装八路电流','给研发台架做八路功耗监控，共地，每路 3.3V / 0.8A，电压步进 2mV，电流步进 0.05mA，每秒整组更新 25 次，触发前 1.8 秒后 1.2 秒断电保存，带启动键和状态灯，自动选层。']
]
export const meterEdits=t=>[
  t.priority!=='resolution'&&['看清小电流','优先看清小电流，锁定 J1。'],
  t.priority!=='loss'&&['降低测量损耗','低损耗优先，锁定 J1。'],
  t.priority!=='cost'&&['降低物料成本','优先考虑低成本，锁定 J1。'],
  ['调整欠压告警','掉压阈值改为'+(t.underPct===85?90:85)+'%，锁定所有走线。'],
  t.channels===4&&t.io[3].mA!==800&&['第 4 路改量程','锁定所有现有走线，第4路的电流量程改为800mA。'],
  t.record&&2*t.payload+2*t.headerBytes+2*(t.pre+t.post)*t.frameBytes<=32768&&t.pre+t.post>0&&
    ['加长记录','锁定J1、各端子和全部走线，触发前改为'+2*t.preMs+'毫秒，触发后'+2*t.postMs+'毫秒。'],
  !t.record&&['增加掉电记录','增加断电保存，触发前后各1秒，锁定 J1。'],
  t.record&&['仅实时监测','去掉板载存储，改为只做实时监控。'],
  [t.faultLeds?'去掉故障灯':'增加故障灯',(t.faultLeds?'去掉':'增加')+'每路故障灯。'],
  ['优化布局','优化布局和布线。']
].filter(Boolean)
export function meterParts(t){
  return [['U9','USB 串口','115200'],['U10','缓启动','5 V'],['D4','静电保护',''],['U4','故障记录',t.memoryBytes/1024+' KiB'],
    ...t.io.map(c=>['U'+(11+c.i),'CH'+(c.i+1),address(c)])]
}
export function meterLegend(t,net){
  if(!t||!/^通道 CH[1-8]$/.test(net))return ''
  const n=Number(net.at(-1)),c=t.io[n-1]
  if(!c)return ''
  return 'CH'+n+' · J'+(10+n)+'.2 电源正极 → R'+(30+n)+' ('+c.mOhm+' mΩ) → J'+(10+n)+'.1 负载正极 · U'+(10+n)+' 差分测量'
}
function summary(t,row){
  return row('选型偏好',({balanced:'均衡',resolution:'小信号优先',cost:'低成本优先',loss:'低损耗优先'})[t.priority])+
    row('共地正直流',t.channels+' 路 · '+t.rate+' 组/秒')+
    row('分流压降上限',t.dropMv+' mV')+(t.pathMv?row('含铜线预算',t.pathMv+' mV'):'')+
    (t.dropPct?row('分流占标称上限',t.dropPct+'%'):'')+(t.pathPct?row('含铜线占标称上限',t.pathPct+'%'):'')+
    (t.maxShuntMw?row('各路分流热耗上限',t.maxShuntMw+' mW'):'')+
    (t.offsetUa?row('失调折算',t.offsetUa+' µA'):'')+row('欠压 / 电流告警',t.underPct+'% 标称 / '+t.overPct+'% 量程')+
    (t.record?row('触发前 / 后',t.preMs/1000+' s / '+t.postMs/1000+' s')+
      row('总帧数',t.frames+' 帧，含触发点')+row('两槽合计 / 容量',2*t.slotBytes+' / '+t.memoryBytes+' B'):
      row('数据去向','USB 实时上传，无板载记录'))+
    '<p>每组只串正极，右脚接限流电源正极，左脚接负载正极。确认地线等电位后再接 J10 参考地。负载负极直接回外部电源。无隔离或切断功能。</p>'
}
export function meterPreview(v,row,line){
  const t=v.meter
  return '<section><h3>功耗测量 <small>初选</small></h3>'+summary(t,row)+t.io.map(c=>
    line('CH'+(c.i+1)+' · '+size(c),c.part+' · '+c.mOhm+' mΩ · '+c.stepUa+' µA 步进')).join('')+
    '</section><section><h3>器件初选</h3>'+row('主控',v.model)+row('内存需求',t.bytes+' B')+
    (t.record?row('掉电存储',t.memory):'')+row('板层',v.layers==='auto'?'双层与四层分别布线后比较':v.layers+' 层')+
    row('单板物料估价','¥'+v.price.toFixed(2))+
    '<details class="compare-chips"><summary>查看 '+v.choices.length+' 款主控的资源比较</summary>'+
    v.choices.map(c=>line(c.model,c.reason||'初筛合格 · 物料估价 ¥'+c.unit.toFixed(2))).join('')+'</details></section>'
}
export function meterPanel(d,button,row){
  const t=d.spec.meter,q=d.selection?.routing
  const lanes=t.io.map(c=>{
    const i=c.i,n=i+1,k=c.bus+1,drop=q?.pairs[i]?.copperMv
    const variants=d.selection?.fronts?.[i]??[]
    const alternatives=variants.map(v=>row(v.part+' · '+v.mOhm+' mΩ',v.selected?'已选':v.reasons.length?v.reasons.join('、'):
      '备选 · ¥'+v.unit.toFixed(2))).join('')
    return '<div class="stm-port"><strong>CH'+n+'　'+size(c)+' · J'+(10+n)+'</strong><p>'+esc(c.part)+' · '+address(c)+'<br>'+
      'R'+(30+n)+'　'+c.mOhm+' mΩ · 最大分流压降 '+c.maxMv+' mV'+(drop?'，铜线另约 '+drop+' mV':'')+
      '<br>步进 '+c.stepUa+' µA / '+c.busUv/1000+' mV · 失调折算 '+c.offsetMa+' mA</p>'+
      '<div>'+button('通道 CH'+n,'整路')+button('SRC'+n,'2 电源+')+button('LOAD'+n,'1 负载+')+
      (t.faultLeds?button('TRIP'+n,'故障灯'):'')+button('SCL'+k,'时钟')+button('SDA'+k,'数据')+'</div>'+
      (variants.length?'<details><summary>'+variants.length+' 组测量组合</summary>'+alternatives+'</details>':'')+'</div>'
  }).join('')
  return '<h3>功耗与能量 <small>USB 串口</small></h3>'+summary(t,row)+
    (t.record?'<p>专用 U4 · '+esc(t.memory)+'。布防触发后写入记录，实时监测不写入。先备份已有数据。</p>':'')+
    (/^v\d+-[a-f0-9]{12}$/.test(d.id??'')&&!d.invalid&&!d.firmwareUpdated?
      '<a class="firmware-link" download href="/api/rail/'+d.id+'">下载功耗曲线与 CSV 工具 ↓</a><small>本地用 Edge 或 Chrome 打开。初始波形为合成数据，实测需匹配固件。</small>':'')+
    '<details class="surface-lanes" open><summary>通道与选型依据</summary>'+lanes+'</details>'+
    '<p>电压取分流器负载侧，正负极不可跨接在同一端子。铜压降按 35 µm 铜、20 °C 估算，另有接触、焊盘及线缆损耗。步进不代表精度，需首板校准。</p>'
}
