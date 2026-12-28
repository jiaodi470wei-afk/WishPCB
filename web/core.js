// Functional designs share these controls between the dry run and saved project.
import {hubEdits,hubPanel,hubParts} from './hub.js'
import {meterEdits,meterPanel,meterParts} from './meter.js'
import {analyzerEdits,analyzerPanel,analyzerParts,receiverPanel} from './capture.js'
import {surfaceEdits,surfaceParts,surfacePanel} from './surface.js'
import {driveEdits,driverPanel,motionPanel} from './drive.js'
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const row=(k,v)=>`<div class="row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`
const money=n=>Number.isFinite(n)?'¥'+n.toFixed(2):''
const qty={tilt:['倾角','°',0,180],light:['照度','lx',0,3500],humidity:['湿度','%RH',0,100],temperature:['温度','°C',-40,80]}
export const newChips=[
  ['温室监测','温室板载温湿度和光照，湿度超过 85% 声光报警，低于 70% 停止，每 5 分钟记录一次，保存 7 天，串口输出。'],
  ['光暗报警','给仓库做个提醒器，光照低于 100 lx 时蜂鸣，回升到 150 lx 停止，加状态灯、用户按键和串口，5 V 供电，板框 R3。'],
  ['8 路采集','8 路 0 到 5 V 模拟输入，串口输出，另引出 5 路 PWM。'],
  ['校准控制板','断电保存 900 字节校准参数，原生 5 V，4 路 ADC、4 路 PWM 和 I²C。'],
  ['双串口控制','两路串口、SPI、I²C、8 个 GPIO，主频至少 72 MHz，板框圆角 R2。'],
  ['12 位采集','4 路 12 位 ADC，另要 3 路 PWM、SPI、I²C、串口和 3 个 GPIO。'],
  ['串口调占空比','做一个 16 路独立 PWM 输出板，通过串口控制每路占空比，公共频率约 200 Hz，板框圆角 R3。'],
  ['采集与控制','4 路 12 位 ADC，16 路 PWM，两个串口，SPI、I²C 和用户按键。'],
  ['机房报警','机房温度超过 35 度声光报警，低于 32 度解除，双串口，主频 72 MHz，加用户按键。'],
  ['薄型监测','薄型温湿度监测板，每秒通过串口输出一次，传感器高度不超过 0.6 mm，板框圆角 R3。'],
  ['低成本控制','低成本，3.3 V 供电，I²C、SPI、串口、2 路 ADC、2 路 PWM。']
]
export function autoChips(s){
  if(s.hub)return hubEdits(s.hub)
  if(s.meter)return meterEdits(s.meter)
  if(s.capture)return analyzerEdits(s.capture)
  if(s.surface)return surfaceEdits(s.surface)
  if(s.drive)return driveEdits(s)
  const t=s.alarm?.metric
  return [
    t==='tilt'&&['改角度和延时','倾角超过 '+(s.alarm.trip===25?20:25)+'° 持续 '+(s.holdMs===3000?2:3)+' 秒报警，回落到 15° 解除，锁定全部走线。'],
    !s.tidy&&['优化走线','优化布局和布线。'],
    s.alarm?.others?.some(a=>a.metric==='light')&&['调整照度阈值','照度改为超过 180 lx 报警，回落到 130 lx 解除，其他不变，锁定全部走线。'],
    t==='light'&&['调整明暗阈值','光照低于 80 lx 报警，回升到 120 lx 停止，锁定所有走线。'],
    t==='humidity'&&['调整湿度阈值','湿度超过 80% 报警，回落到 65% 停止，锁定全部走线。'],
    t==='temperature'&&['调整温度阈值','温度超过 40 ℃ 报警，回落到 36 ℃ 停止，锁定全部走线。'],
    s.humidityPart==='SHT40'&&!s.requirements?.humidityModel&&!s.requirements?.tmp75&&['提高测量精度','湿度典型精度 ±1%RH，温度典型精度 ±0.1 °C，锁定全部走线。'],
    s.accessories?.records&&s.accessories.historyHours<336&&['保存两周','记录时长改为 14 天。'],
    s.expander&&['调 PWM 频率','PWM 公共频率改为 '+(s.expander.requestedHz===200?1000:200)+' Hz。锁定全部走线。'],
    !s.statusLed&&['加状态灯','增加状态灯。'],
    !s.userKey&&['加用户键','增加用户按键。'],
    !s.i2c&&['加 I²C','加一组 I²C 接口。'],
    !s.spi&&['加 SPI','加一组 SPI 接口。'],
    !s.uart1&&['加串口','增加一个串口。'],
    !s.adc&&['加模拟输入','增加两路 ADC。'],
    !s.pwm&&['加 PWM','增加两路 PWM。'],
    !s.thermometer&&!s.humidity&&!s.stm32&&s.logicV===3.3&&s.widthMm>=60&&['增加测温','增加板载测温，保留现有功能。'],
    ['调整圆角','板框四角改成 R'+(s.cornerRadiusMm===3?2:3)+' mm。']
  ].filter(Boolean)
}

function humidityPanel(selection,brief){
  const rows=selection.humidity
  if(!rows?.length)return ''
  const picked=rows.find(c=>c.selected)
  const chips=[...rows].sort((a,b)=>Number(b.selected)-Number(a.selected)).map(c=>
    '<article class="cpu-choice '+(c.selected?'picked':'')+'"><div><strong>'+esc(c.model)+'</strong><small>'+money(c.unit)+'</small></div>'+
    '<span>'+[c.mount==='smd'?'贴片':'直插',esc(c.address),'±'+esc(c.rh)+' %RH','±'+esc(c.temp)+' °C'].join(' · ')+'</span>'+
    '<p><b>'+(c.selected?'选用':c.eligible?'备选':'排除')+'</b> '+esc(c.reason||'采集间隔至少 '+c.period+' 秒')+'</p></article>')
  return '<section class="cpu-compare"><h3>温湿度传感器 <small>'+esc(picked?.model)+'</small></h3>'+chips[0]+
    '<details '+(brief?'':'open')+'><summary>比较精度和封装</summary>'+chips.slice(1).join('')+
    '</details><small>单颗估价。精度为室温常湿下的器件典型值，整机需标定。</small></section>'
}

function accelerationPanel(selection,brief){
  const sensors=selection.accelerometers
  if(!sensors?.length)return ''
  const cards=[...sensors].sort((a,b)=>Number(b.selected)-Number(a.selected)).map(c=>
    '<article class="cpu-choice '+(c.selected?'picked':'')+'"><div><strong>'+esc(c.mpn)+'</strong><small>'+esc(money(c.unit))+'</small></div>'+
    '<span>'+esc(c.lcsc)+' · LGA-14 · 0x53'+(c.estimate!=null?' · 整板 '+esc(money(c.estimate)):'')+'</span><p><b>'+(c.selected?'选用':c.eligible?'备选':'排除')+'</b> '+esc(c.reason)+'</p></article>')
  return '<section class="cpu-compare"><h3>三轴加速度计 <small>单颗估价</small></h3>'+cards[0]+
    '<details '+(brief?'':'open')+'><summary>比较其他型号</summary>'+cards.slice(1).join('')+
    '</details><small>用于静态倾角。显示位数不代表测量精度，装配后需标定。</small></section>'
}
export function candidatePanel(selection,brief=false){
  if(!selection?.candidates)return ''
  const order={selected:0,eligible:1,rejected:2}
  const list=[...selection.candidates].sort((a,b)=>order[a.state]-order[b.state])
  const count=list.filter(r=>r.state==='eligible').length
  const items=list.map(c=>`<article class="cpu-choice ${c.state==='selected'?'picked':''}">
    <div><strong>${esc(c.model)}</strong><small>${esc(money(c.unit))}</small></div>
    <span>${esc(c.architecture)} · ${c.flashKB} KB Flash · ${c.ramKB} KB RAM${c.expander?' · PCA9685':''}</span>
    <p><b>${({selected:'已布通',eligible:'备选',rejected:'排除'})[c.state]}</b> ${esc(c.reason)}</p></article>`)
  return `<section class="cpu-compare"><h3>主控比较 <small>${list.length} 款 · ${count} 备选</small></h3>${items[0]}
    <details ${brief?'':'open'}><summary>查看其他 ${items.length-1} 款</summary>${items.slice(1).join('')}</details>
    <small>价格为整板物料估算。备选只检查了资源与摆放空间。</small></section>`+humidityPanel(selection,brief)+accelerationPanel(selection,brief)+driverPanel(selection)+receiverPanel(selection)
}

export function triggered(a,value,was=false){
  if(!a||!Number.isFinite(value))return false
  const low=a.direction==='low'
  if(was&&a.releaseStrict)return low?value<=a.release:value>=a.release
  if(was)return low?value<a.release:value>a.release
  return low?(a.strict?value<a.trip:value<=a.trip):(a.strict?value>a.trip:value>=a.trip)
}
function alarmBox(a,s){
  if(a.others){
    const {others,...first}=a
    return '<div class="alarm-group" data-buzzer="'+(s.buzzer?'on':'off')+'"><h3>报警逻辑试验</h3>'+
      '<small>拖动读数逐项试验回差。任一项超限即报警，全部恢复才解除。</small>'+
      [first,...others].map(t=>alarmBox(t,s)).join('')+
      '<div class="alarm-state"><output aria-live="polite">全部正常</output>'+
      (s.buzzer&&s.userKey?'<button type="button" data-mute disabled>按键静音</button>':'')+
      '</div><small>仅演示状态变化，不播放声音或写入硬件。</small></div>'
  }
  const [label,unit,min,max]=qty[a.metric],low=a.direction==='low'
  const lo=Math.min(a.trip,a.release),hi=Math.max(a.trip,a.release)
  const left=a.metric==='tilt'?min:Math.max(min,lo-(hi-lo)),right=a.metric==='tilt'?max:Math.min(max,hi+(hi-lo))
  const value=low?right:left
  return `<div class="auto-alarm" data-alarm="${esc(JSON.stringify(a))}">
    <div><b>${label}报警</b><output>${value} ${unit} · 正常</output></div>
    ${a.metric==='tilt'?tiltGauge(a,value):''}
    <input type="range" aria-label="试调${label}" min="${left}" max="${right}" step="0.1" value="${value}">
    <div><span>${low?(a.strict?'低于':'不高于'):(a.strict?'高于':'不低于')} ${a.trip} ${unit}</span><span>${a.releaseStrict?(low?'高于':'低于'):'到'} ${a.release} ${unit} 恢复</span></div>
    <small>${a.holdMs?'连续超限 '+a.holdMs/1000+' 秒才报警。':''}拖动试验阈值回差，仅演示逻辑，不写入硬件。</small></div>`
}
function tiltGauge(a,value){
  const mark=(angle,color)=>'<path transform="rotate(-'+Number(angle)+' 120 104)" d="M193 104h18" stroke="'+color+'" stroke-width="2"/>'
  return '<svg class="tilt-gauge" viewBox="0 0 240 116" aria-hidden="true">'+
    '<path d="M36 104a84 84 0 0 1 168 0" stroke="#bdd5cf" fill="none" stroke-width="5"/>'+
    '<path d="M36 104H204M120 104V18" stroke="#abc8c3" stroke-dasharray="3 3"/>'+
    mark(a.trip,'#bf5627')+mark(a.release,'#147659')+
    '<path class="pointer" transform="rotate(-'+value+' 120 104)" d="M120 104h78" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>'+
    '<circle cx="120" cy="104" r="6" fill="currentColor"/><g font-size="10" text-anchor="middle" fill="#476463"><text x="18" y="108">180°</text><text x="120" y="12">90°</text><text x="222" y="108">0°</text></g></svg>'+
    (a.holdMs?'<progress aria-label="连续超限时间" max="'+a.holdMs+'" value="0"></progress>':'')
}

function refreshAlarms(group){
  const active=[...group.querySelectorAll('.auto-alarm.active')]
  const canBuzz=group.dataset.buzzer==='on'
  const btn=group.querySelector('[data-mute]')
  const muted=group.dataset.muted==='1'&&active.length>0
  const names=active.map(t=>qty[JSON.parse(t.dataset.alarm).metric][0])
  group.dataset.muted=muted?'1':'0'
  group.querySelector('.alarm-state output').textContent=active.length?
    names.join('、')+'报警'+(canBuzz?(muted?' · 已静音':' · 蜂鸣中'):''):'全部正常'
  if(btn){
    btn.disabled=!active.length
    btn.textContent=muted?'恢复蜂鸣':'按键静音'
    btn.setAttribute('aria-pressed',String(muted))
  }
}
export function muteAlarm(button){
  const group=button.closest('.alarm-group')
  if(!group||button.disabled)return
  group.dataset.muted=group.dataset.muted==='1'?'0':'1'
  refreshAlarms(group)
}

const timers=new WeakMap()
export function tryAlarm(e){
  const root=e.target.closest('.auto-alarm')
  if(!root)return
  const a=JSON.parse(root.dataset.alarm),v=Number(e.target.value)
  if(a.metric==='tilt'){
    root.querySelector('.pointer').setAttribute('transform','rotate(-'+v+' 120 104)')
    if(a.holdMs){
      const state=timers.get(root)??{since:null}
      timers.set(root,state)
      clearTimeout(state.timer)
      const update=()=>{
        if(!root.isConnected)return
        const now=performance.now(),active=root.classList.contains('active')
        const over=triggered(a,v,active)
        if(!over)state.since=null
        else state.since??=now
        const elapsed=over?Math.min(a.holdMs,now-state.since):0
        const hit=over&&(active||elapsed>=a.holdMs)
        root.classList.toggle('active',hit)
        root.querySelector('progress').value=elapsed
        root.querySelector('output').textContent=v+'° · '+(hit?'报警':over?'已超限 '+(Math.floor(elapsed/100)/10).toFixed(1)+' 秒':'正常')
        if(over&&!hit)state.timer=setTimeout(update,Math.min(100,a.holdMs-elapsed))
      }
      return update()
    }
  }
  const prior=root.classList.contains('active')
  const hit=triggered(a,v,prior)
  root.classList.toggle('active',hit)
  const group=root.closest('.alarm-group')
  if(group){
    if(hit&&!prior)group.dataset.muted='0'
    refreshAlarms(group)
  }
  root.querySelector('output').textContent=v+' '+qty[a.metric][1]+' · '+(hit?'报警':'正常')
}

export function routingPanel(d){
  const routing=d.selection?.routing,s=d.spec
  if(!routing)return ''
  return `
    <h3>实际布线</h3>${row('铜线总长',routing.length+' mm')+row('转角',routing.bends+' 处')+(routing.power!==undefined||routing.supply!==undefined?
      row('信号换层孔',routing.changes+' 个')+row('接地 / 供电过孔',routing.returns+' / '+((routing.power??0)+(routing.supply??0)))+
      (routing.entry?row('主控至供电平面',routing.entry+' mm 内'):''):row('地 / 其他过孔',routing.returns+' / '+routing.changes))+row('底层走线',routing.bottom+' mm')+(routing.feed?row('主控供电路径',routing.feed+' mm'):'')+(routing.complete>1?'<p>'+(routing.placements?'试排 '+routing.placements+' 组布局。':'')+'比较了 '+routing.complete+' 组可连通的布线。优先减少绕行、碎弯和信号换层。</p>':'')}
    ${s.hub?row('外部差分线过孔',routing.busVias+' 个')+row('晶振走线',routing.crystal+' mm')+(routing.pump?row('最长电荷泵线',routing.pump+' mm'):''):''}
    ${s.meter?row('载流直线',routing.forceTracks+' 条 · 2 mm')+row('取样换层',routing.kelvinVias+' 个过孔')+row('最长取样线',routing.longest+' mm')+row('总线长度',routing.busLength+' mm'):''}
    ${s.capture?row('探头换层',routing.probeVias+' 个过孔')+row('最长采样路径',routing.longest+' mm')+row('晶振走线',routing.crystal+' mm'):''}
    ${s.surface?.adc?row('模拟信号换层',routing.analogVias+' 个过孔'):''}
    ${/^v\d+-[a-f0-9]{12}$/.test(d.id??'')&&s.tidy&&!d.parent&&!d.invalid?'<a class="layout-link" href="/api/layout/'+encodeURIComponent(d.id)+'" target="_blank" rel="noopener">对照布局与布线 ↗</a>':''}
  `
}

export function corePanel(d,current,replacement){
  const {device,ports,pinout,clock,accessories:a}=d.board.core??d.board.stm32,s=d.spec
  const names=new Map(Object.entries(pinout).map(([n,p])=>[p.net,n]))
  const bank=d.board.components.find(c=>c.ref==='U7')
  function button(n,i){
    if(!n)return '<small>'+esc(i)+' NC</small>'
    if(/^通道 CH[1-8]$/.test(n))return '<button data-net="'+n+'" aria-pressed="'+(current===n)+'">整路 '+n.slice(-3)+'</button>'
    if(/^通道 (?:D[0-7]|P[1-4])$/.test(n))return '<button data-net="'+n+'" aria-pressed="'+(current===n)+'">整路 '+n.slice(-2)+'</button>'
    const p=['3V3','GND','5V'].includes(n)?'':names.get(n)
    const expanded=bank?.pads.find(q=>q.net===n&&n.startsWith('PWM'))
    const detail=expanded?'U7.'+expanded.number+' · '+expanded.name:p?'U1.'+pinout[p].number+' · '+p+' · '+pinout[p].role:n
    return `<button data-net="${esc(n)}" title="${esc(detail)}" aria-pressed="${current===n}"><small>${esc(i)}</small> ${esc(n)}${p&&n!==p?' · '+esc(p):''}</button>`
  }
  const signal=[['TX1','TX1'],['RX1','RX1'],...Array.from({length:s.usbLink?s.adc:0},(_,i)=>['AIN'+i,'滤波后']),['LED_N','状态灯'],['KEY_N',s.zeroKey?'校零键':'用户键'],['ACC_VS','测量电源'],['BEEP','蜂鸣'],['GATE','栅极'],['BZ_N','负极'],['OE_N','PWM 使能']].filter(([net])=>(s.usbLink||!['TX1','RX1'].includes(net))&&d.board.components.some(c=>c.pads.some(p=>p.net===net)))
  const used=(s.hub?hubParts(s.hub):s.meter?meterParts(s.meter):s.capture?analyzerParts(s.capture):s.surface?surfaceParts(s.surface):[['U9','USB 串口',(s.baud||9600)+' 8N1'],['U10','缓启动','5 V'],['D4','静电保护',''],['U8','倾角','0x53'],['U7','PWM','0x40'],['U5','照度','0x10'],['U6','温湿度',s.humidityPart?.startsWith('SHT')?'0x44':'0x38'],['U3','测温','0x48'],['U4','存储','0x50'],['BZ1','蜂鸣','5 V'],['Q1',s.drive?'动力防反接':'低边驱动',''],['U11','驱动',''],['U12','许可锁存',''],['U13','动力检测',''],['U14','回路整形',''],['D3','续流','']]).map(([ref,label,code])=>{
    const c=d.board.components.find(p=>p.ref===ref)
    return c?row(ref+' · '+label,c.value+(code?' · '+code:'')):''
  }).join('')
  return `<section class="measure-card stm-panel">
    ${s.hub?hubPanel(d,button,row):''}
    ${s.meter?meterPanel(d,button,row):''}
    ${s.capture?analyzerPanel(d,button,row):''}
    ${s.surface?surfacePanel(d,button,row):''}
    ${s.drive?motionPanel(d,current,button,row):''}
    <h3>自动选型 <small>${esc(s.stm32?'LQFP48':device.package.split('_')[0])}</small></h3>
    ${replacement?`<p class="firmware-note">这份历史工程在等于 ${esc(s.alarm.release)} ${qty[s.alarm.metric][1]} 时就解除报警。<a href="/#${esc(replacement)}">打开严格${s.alarm.direction==='low'?'高于':'低于'}该值才解除的新版 →</a></p>`:''}
    ${row('主控',device.model)}${row('架构',s.stm32?'Cortex-'+device.core:device.core)}
    ${row('Flash / SRAM',device.flashKB+' / '+device.ramKB+' KB')}
    ${device.nvm?row('片内 EEPROM',device.nvm+' 字节'):''}
    ${s.parameters?row('参数区',s.parameters.bytes+' B · '+(s.parameters.internal?'片内':'U4')):''}
    ${s.sampleSeconds?row(s.tilt?'上报周期':'采样周期',s.sampleSeconds+' 秒'):''}
    ${row('目标主频',clock.sysMHz+' MHz · '+(clock.source==='HSE'?'外部晶体':'片内 RC'))}
    ${row('供电',s.inputV===s.logicV?s.logicV+' V 直供':'5 V → AP2112K → 3.3 V')}
    ${row('下载',s.stm32?'J2 · SWD':device.family==='avr'?'J2 · AVR ISP':'J2 · WCH SWIO')}
    <p>${s.capture||s.meter||s.hub?'主控电平':'接口电平'} ${s.logicV} V，${s.meter?'J1 只给仪表供电，各路负载由外部供电。':s.drive?'J1 只供逻辑，J14 动力单供且共地。':s.hub?.io.some(p=>p.type==='uart'&&p.level!==3.3)?'J1 供本板，REF 由目标板提供，仅供转换器 B 侧。':'J1 唯一供电。'}${device.family==='avr'?'J2 奇数脚在左，下载前断开 SPI 外设。':'J2 首脚为目标电压参考，勿接下载器供电输出。'}</p>
    ${used?'<h3>板载外设</h3>'+used:''}
    ${s.tilt?'<p>元件面向上为 0°。'+(s.zeroKey?'放稳后短按 SW2 校零，复位后清除。':'')+'仅测静态或缓慢变化的夹角。'+(s.usbLink?'J1 已有 USB 串口。':s.uart1||s.uart2||s.uart3?'电脑端需外接 3.3 V USB 转串口，9600 8N1。':'')+'</p>':''}
    ${s.usbLink&&!s.surface?'<p>J1 用 USB-B 数据线连接电脑。烧录走 J2，排针禁止反供。'+(s.adc?'J7 仅接共地 0 至 3.3 V 慢变信号，每路 1 kΩ 与 100 nF 低通滤波。':'')+'</p>':''}
    ${s.alarm?alarmBox(s.alarm,s):''}
    ${routingPanel(d)}
    ${s.expander?pwmBox(s,current):''}
    ${a?.records?`<h3>环境记录 <small>${a.capacityKB} KB</small></h3>
      ${row('记录间隔',a.intervalS+' 秒')}${row('保留时长',a.historyHours+' 小时')}
      ${row('记录 / 容量',a.records+' / '+a.slots+' 条')}
      <meter class="stm-space" min="0" max="${a.slots}" value="${a.records}" aria-label="存储使用量"></meter>
      <p>每条 16 字节。自检只读，启用循环写入见 BUILD.md。</p>`:''}
    <h3>接口与引脚 <small>点选追踪网络</small></h3>
    ${signal.length?'<div class="stm-port"><strong>板内信号</strong><div>'+signal.map(([net,label])=>button(net,label)).join('')+'</div></div>':''}
    ${ports.map(p=>`<div class="stm-port"><strong>${esc(p.ref)} · ${esc(p.label)}</strong><div>${p.signals.map((net,i)=>button(net,i+1)).join('')}</div></div>`).join('')}
    ${d.firmwareUpdated?'<p class="firmware-note">此历史工程包内的程序已有更新。下方可按原参数下载新版源码。如需重新解释需求和报警边界，请从「按功能选型」新建。</p>':''}
    ${/^v\d+-[a-f0-9]{12}$/.test(d.id??'')?`<a class="firmware-link" download href="/api/firmware/${d.id}">下载引脚表与固件源码 ↓</a>`:'<p>生成工程后可下载引脚表与固件。</p>'}
    ${!replacement&&d.imageBuild&&d.native?.ok&&d.native.manufacturing?.ok&&!d.invalid?'<button type="button" class="firmware-link" id="makeImage">'+(s.hub?'编译并下载固件与通信调试页':s.meter?'编译并下载功耗仪固件与曲线工具':s.capture?'编译并下载采样固件与查看器':s.surface?'编译并下载运行固件':'编译并下载自检包')+' ↓</button>'+
        (a?.records&&!s.parameters&&!s.expander?'<button type="button" class="firmware-link" id="makeRecorder">编译并下载记录版 ↓</button><small>记录版烧录后会循环写入 U4，满片覆盖最早记录。请用专用空片或先备份。下载不会操作硬件。</small>':''):''}
    <small>${s.adc?'ADC 输入无过压保护。':''}${s.expander?'扩展输出复位为低电平。':s.pwm?'PWM 默认为高阻。':''}启用测试前先断开负载。尚未实物验证。</small>
    </section>`
}

export function pwmFrame(channel,level){
  if(!Number.isInteger(channel)||channel<0||channel>16||!Number.isInteger(level)||level<0||level>4096||(!channel&&level))return ''
  const data=String(channel).padStart(2,'0')+'='+String(level).padStart(4,'0')
  let check=255
  for(const c of data){
    check^=c.charCodeAt(0)
    for(let bit=0;bit<8;bit++)check=((check<<1)^((check&128)?49:0))&255
  }
  return '@'+data+'*'+check.toString(16).toUpperCase().padStart(2,'0')
}
function shape(level){
  const width=100*level/4096
  if(!width||width===100)return 'M1 '+(width?6:36)+'H299'
  return [0,100,200].map(x=>'M'+x+' 36V6H'+(x+width)+'V36H'+(x+100)).join('')
}
function pwmBox(s,current){
  const bank=s.expander,active=/^PWM\d+$/.test(current)?+current.slice(3):1
  return `<div class="pwm-box">
    <div><b>12 位输出</b><span>共用 ${bank.actualHz} Hz</span></div>
    <svg viewBox="0 0 300 42" aria-label="理论占空比示意"><path d="${shape(2048)}"/></svg>
    <div><select aria-label="选择 PWM 通道">${Array.from({length:s.pwm},(_,i)=>'<option value="'+(i+1)+'" '+(i+1===active?'selected':'')+'>P'+(i+1)+'</option>').join('')}</select>
    <output>50% · 2048 / 4096</output></div>
    <input type="range" min="0" max="4096" step="1" value="2048" aria-label="PWM 高电平计数">
    ${s.uart1||s.uart2||s.uart3?'<div><span>串口帧</span><code>'+pwmFrame(active,2048)+'</code></div><small>附换行发送，等待 ACK。全关帧 '+pwmFrame(0,0)+'。</small>':''}
    <small>只预览信号和命令，不连接串口。</small></div>`
}
export function tryPwm(e){
  const box=e.target.closest('.pwm-box')
  if(!box)return
  const level=Number(box.querySelector('input').value)
  const channel=Number(box.querySelector('select').value)
  const code=box.querySelector('code')
  if(code)code.textContent=pwmFrame(channel,level)
  box.querySelector('path').setAttribute('d',shape(level))
  box.querySelector('output').textContent=+(100*level/4096).toFixed(2)+'% · '+level+' / 4096'
}
