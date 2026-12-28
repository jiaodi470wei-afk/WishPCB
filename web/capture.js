const esc=x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const rate=n=>(n>=1e6?n/1e6+' M':n/1e3+' k')+'S/s'
const labels={spi:['SCK','MOSI','MISO','CS_N'],i2c:['SCL','SDA'],uart:['UART A','UART B'],ab:['A','B'],pulse:['PULSE']}
export function channelRole(t,i){
  for(const [k,a] of Object.entries(t.decode)){
    const j=a.indexOf(i)
    if(j>=0)return k==='pulse'?'PW'+j:labels[k][j]
  }
  return 'BIT '+i
}
const protocols=t=>t.protocols.map(p=>({spi:'SPI',i2c:'I²C',uart:'UART',ab:'AB 相',pulse:'脉宽',bus:'并行字'})[p]).join(' / ')||'原始逻辑'
export const shortCapture=t=>t.channels+' 路 · '+rate(t.sampleHz)+' · '+t.frame+' 点 · '+protocols(t)
export const analyzerChips=[
  ['混合电平抓波',"给实验室做台便携逻辑分析仪，8 路同步每路 2 MS/s，前 4 路观察 1.8 V 的 SPI，后 4 路兼容 3.3 V 和 5 V 的 I²C 和串口。一根线连电脑供电和传数据，支持任意通道上升沿、下降沿和多路组合电平触发，触发前后各留 4096 点，等不到信号 5 秒超时。电脑上能看波形、量脉宽和频率、解码这三种协议，导出 CSV 和 VCD。每路带地和静电防护，板上有 1 kHz 自检方波、采集键和状态灯，物料不超过 100 元，板框 R3 圆角，自动选层并优化布局布线。"],
  ['自动算时基','想同时抓取 1.8 V 的 SPI 和 3.3 V 的 I²C 波形。SPI 最高 200 kHz，I²C 100 kHz。单次记录 20 毫秒，电脑控制，不要采集键和指示灯，圆角 R3。'],
  ['编码器时序','正交编码器记录仪，两路同步采样，500 kS/s，3.3 V 施密特输入，触发前留 512 点，触发后留 1536 点，配 500 Hz 校验方波，板框 R2。'],
  ['并行时序','做一块 8 位并行时序记录仪，5 V 快沿逻辑，1 MS/s，触发前后各 2048 点，输出 VCD 和 CSV，不要采集键。']
]
export const analyzerEdits=t=>[
  t.pre<16384&&t.post<16384&&t.budgetCny>=65&&['扩到 32K 点以上','把触发前后各加长到 16384 点，保持采样率和板框尺寸，锁定 J1 和 J2，锁定全部走线。'],
  !t.dutyCycle&&['统计占空比','增加占空比测量，保持全部走线不动。'],
  ['调整等待时间','触发等待改为 '+(t.timeoutMs===2000?3:2)+' 秒，锁定所有走线。'],
  Math.max(t.uartBaud||0,t.spiHz||0,t.i2cHz||0)<=62500&&['调整采样率','采样率改为 '+(t.sampleHz===500000?1:0.5)+' MS/s，锁定 J1 和 J2。'],
  t.testHz&&['调整自检频率','自检方波改为 '+(t.testHz===1000?500:1000)+' Hz，锁定全部走线。'],
  !t.testHz&&['增加自检','增加 1 kHz 自检方波，锁定 J1 和 J2。'],
  !t.armKey&&['增加采集键','增加采集键，锁定 J1。'],
  !t.tidy&&['优化','优化布局和布线。']
].filter(Boolean)
const group=g=>'D'+g.start+(g.count>1?'–D'+(g.start+g.count-1):'')
const domain=g=>g.type==='shift'||g.type==='wide'?'1.8 / 2.5 V 快沿推挽':g.type==='octal'?'3.3 / 5 V 快沿推挽':'3.3 / 5 V 施密特'
// Track assembly updates even when all copper and land patterns are kept.
export function assemblyDelta(board,prior){
  if(!prior)return []
  const before=new Map(prior.components.map(c=>[c.ref,c]))
  const changes=[],add=[]
  for(const c of board.components){
    const prev=before.get(c.ref)
    if(!prev)add.push(c.ref)
    else if(c.ref!=='U1'&&prev.source.mpn!==c.source.mpn){
      const what=prev.value===c.value?'mpn':'value'
      const show=q=>what==='mpn'?q.source.mpn:q.value
      changes.push(c.ref+' '+show(prev)+' → '+show(c))
    }
    before.delete(c.ref)
  }
  if(add.length)changes.push('新装 '+add.join('、'))
  if(before.size)changes.push('移除 '+[...before.keys()].join('、'))
  return changes
}
export function analyzerParts(t){
  return [['U9','USB 串口','115200'],['U10','缓启动','5 V'],['D4','静电保护',''],
    ...t.banks.map(g=>[g.ref,group(g),''])]
}
function limits(t,row){
  const buses=[['SCK',t.spiHz],['SCL',t.i2cHz],['UART',t.uartBaud]].filter(([,n])=>n)
  const ratios=buses.map(([k,n])=>k+' × '+(+(t.sampleHz/n).toFixed(2)))
  return row('时基分频',t.sampleHz*t.ticks/1e6+' MHz ÷ '+t.ticks)+
    (ratios.length?row('每位平均采样点',ratios.join(' · ')):'')+
    row('串口净载荷耗时','约 '+(+(1000*t.frame*10/115200).toFixed(1))+' ms')
}
function summary(t,row){
  return row('每路同步采样',rate(t.sampleHz))+row('点间距',+(1e6/t.sampleHz).toFixed(4)+' µs')+
    row('触发前 / 后',t.pre+' / '+t.post+' 点')+row('总点数',t.frame+' 点，含触发点')+
    row('首末点间隔',+((t.frame-1)*1e3/t.sampleHz).toFixed(4)+' ms')+
    limits(t,row)+row('等待触发',t.timeoutMs+' ms')+row('解码',protocols(t))+(t.dutyCycle?row('占空比','全帧完整周期与范围'):'')+
    (t.decode.spi?row('SPI','模式 '+(t.spiMode??0)+' · '+(t.lsbFirst?'低':'高')+'位在先'):'')+
    (t.spiHz?row('被测 SCK',t.spiHz+' Hz'):'')+(t.i2cHz?row('被测 SCL',t.i2cHz+' Hz'):'')+
    (t.uartBaud?row('被测 UART',t.uartBaud+' · 8N1'):'')+(t.testHz?row('校验方波',t.testHz+' Hz'):'')
}
export function analyzerPreview(v,row,line){
  const t=v.capture
  return '<section><h3>数字时序 <small>初选 · '+t.channels+' 路</small></h3>'+summary(t,row)+
    '<p>一次采完再传给电脑。输入端共地，每个探头有独立地脚和静电保护。</p>'+
    t.banks.map(g=>line(g.ref+' · '+group(g),domain(g)+' · '+g.mpn)).join('')+
    '</section><section><h3>器件初选</h3>'+row('主控',v.model)+row('内存需求',t.bytes+' B')+
    row('布线层数',v.layers==='auto'?'比较双层与四层':v.layers+' 层')+
    row('物料估价','¥'+v.price.toFixed(2))+
    '<details class="compare-chips"><summary>查看 '+v.choices.length+' 款主控的初筛结果</summary>'+
    v.choices.map(c=>line(c.model,c.reason||'满足初筛，物料估价 ¥'+c.unit.toFixed(2))).join('')+'</details></section>'
}
export function receiverPanel(selection){
  if(!selection?.receivers?.length)return ''
  const choices=selection.receivers.map(v=>{
    const list=v.models.map(m=>m.replace('SN74','')).join(' · ')
    return '<article class="cpu-choice '+(v.selected?'picked':'')+'"><div><strong>'+(v.selected?'已选':'可选')+
      ' · '+v.models.length+' 颗</strong><small>¥'+v.unit.toFixed(2)+'</small></div><p>'+esc(list)+'</p></article>'
  })
  const at=selection.receivers.findIndex(v=>v.selected)
  return '<section class="cpu-compare"><h3>输入缓冲器分组 <small>'+choices.length+' 种</small></h3>'+
    choices.splice(at,1).join('')+(choices.length?'<details><summary>查看其他分组</summary>'+choices.join('')+'</details>':'')+
    '<small>按探头先后列出型号，省略 SN74 前缀。价格含各组旁路电容。备选满足电平约束，仍需核对板框和布线。</small></section>'
}
export function pathLegend(t,key){
  if(!t||!/^通道 D[0-7]$/.test(key))return ''
  const i=Number(key.slice(-1)),port=t.io[i]
  if(!port)return ''
  const gate=t.banks.find(g=>i>=g.start&&i<g.start+g.count)
  return 'D'+i+' · '+channelRole(t,i)+'   '+port.ref+'.1 → R'+(20+i)+' → '+gate.ref+' → R'+(40+i)+' → '+port.pin
}
export function analyzerPanel(d,button,row){
  const t=d.spec.capture
  const lanes=t.io.map(({i,ref,net})=>{
    const gate=t.banks.find(g=>i>=g.start&&i<g.start+g.count)
    return '<div class="stm-port"><strong>'+esc(ref)+' · '+channelRole(t,i)+' · '+domain(gate)+'</strong><div>'+
      button('通道 D'+i,'整路')+button('IN'+i,'入口')+button('A'+i,gate.ref+' 入')+button('Y'+i,gate.ref+' 出')+button(net,'采样')+'</div></div>'
  }).join('')
  return '<h3>同步采样 <small>'+t.channels+' 路 · USB 采后传输</small></h3>'+summary(t,row)+
    '<p>上升沿、下降沿或电平组合触发。采样率和被测信号频率不同。先接 USB，再接公共地和信号。仅接标注电平，禁止负压或高压。</p>'+
    (/^v\d+-[a-f0-9]{12}$/.test(d.id??'')&&!d.invalid&&!d.firmwareUpdated?
     '<a class="firmware-link" download href="/api/logic/'+d.id+'">下载配套波形查看器 ↓</a><small>用 Edge 或 Chrome 打开，可先看合成波形、读取 CSV，实测需烧录配套固件。</small>':'')+
    '<details class="surface-lanes" open><summary>输入通道与网络追踪</summary>'+lanes+
    (t.testHz?'<div class="stm-port"><strong>J12 · 仅回接空闲探头</strong><div>'+button('TEST','输出')+button('CAL','方波')+'</div></div>':'')+
    (t.armKey||t.indicator?'<div class="stm-port"><strong>控制与状态</strong><div>'+(t.armKey?button('ARM_N','采集键'):'')+(t.indicator?button('RUN_N','状态灯'):'')+'</div></div>':'')+
    '</details>'
}
