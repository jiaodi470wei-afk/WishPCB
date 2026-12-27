// Functional designs share these controls between the dry run and saved project.
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const row=(k,v)=>`<div class="row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`
const money=n=>Number.isFinite(n)?'¥'+n.toFixed(2):''
const qty={light:['照度','lx',0,3500],humidity:['湿度','%RH',0,100],temperature:['温度','°C',-40,80]}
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
  const t=s.alarm?.metric
  return [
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
    <small>价格为整板物料估算。备选只检查了资源与摆放空间。</small></section>`+humidityPanel(selection,brief)
}

export function triggered(a,value,was=false){
  if(!a||!Number.isFinite(value))return false
  const low=a.direction==='low'
  if(was&&a.releaseStrict)return low?value<=a.release:value>=a.release
  if(was)return low?value<a.release:value>a.release
  return low?(a.strict?value<a.trip:value<=a.trip):(a.strict?value>a.trip:value>=a.trip)
}
function alarmBox(a){
  const [label,unit,min,max]=qty[a.metric],low=a.direction==='low'
  const lo=Math.min(a.trip,a.release),hi=Math.max(a.trip,a.release)
  const left=Math.max(min,lo-(hi-lo)),right=Math.min(max,hi+(hi-lo))
  const value=low?right:left
  return `<div class="auto-alarm" data-alarm="${esc(JSON.stringify(a))}">
    <div><b>${label}报警</b><output>${value} ${unit} · 正常</output></div>
    <input type="range" aria-label="试调${label}" min="${left}" max="${right}" step="0.1" value="${value}">
    <div><span>${low?(a.strict?'低于':'不高于'):(a.strict?'高于':'不低于')} ${a.trip} ${unit}</span><span>${a.releaseStrict?(low?'高于':'低于'):'到'} ${a.release} ${unit} 恢复</span></div>
    <small>拖动试验阈值回差，仅演示逻辑，不写入硬件。</small></div>`
}
export function tryAlarm(e){
  const root=e.target.closest('.auto-alarm')
  if(!root)return
  const a=JSON.parse(root.dataset.alarm),v=Number(e.target.value)
  const hit=triggered(a,v,root.classList.contains('active'))
  root.classList.toggle('active',hit)
  root.querySelector('output').textContent=v+' '+qty[a.metric][1]+' · '+(hit?'报警':'正常')
}

export function corePanel(d,current,replacement){
  const {device,ports,pinout,clock,accessories:a}=d.board.core??d.board.stm32,s=d.spec
  const names=new Map(Object.entries(pinout).map(([n,p])=>[p.net,n]))
  const bank=d.board.components.find(c=>c.ref==='U7')
  function button(n,i){
    const p=['3V3','GND','5V'].includes(n)?'':names.get(n)
    const expanded=bank?.pads.find(q=>q.net===n&&n.startsWith('PWM'))
    const detail=expanded?'U7.'+expanded.number+' · '+expanded.name:p?'U1.'+pinout[p].number+' · '+p+' · '+pinout[p].role:n
    return `<button data-net="${esc(n)}" title="${esc(detail)}" aria-pressed="${current===n}"><small>${esc(i)}</small> ${esc(n)}${p&&n!==p?' · '+esc(p):''}</button>`
  }
  const signal=[['LED_N','状态灯'],['KEY_N','用户键'],['BEEP','蜂鸣'],['GATE','栅极'],['BZ_N','负极'],['OE_N','PWM 使能']].filter(([net])=>d.board.components.some(c=>c.pads.some(p=>p.net===net)))
  const used=[['U7','PWM','0x40'],['U5','照度','0x10'],['U6','温湿度',s.humidityPart?.startsWith('SHT')?'0x44':'0x38'],['U3','测温','0x48'],['U4','存储','0x50'],['BZ1','蜂鸣','5 V'],['Q1','低边驱动',''],['D3','续流','']].map(([ref,label,code])=>{
    const c=d.board.components.find(p=>p.ref===ref)
    return c?row(ref+' · '+label,c.value+(code?' · '+code:'')):''
  }).join('')
  return `<section class="measure-card stm-panel">
    <h3>自动选型 <small>${esc(s.stm32?'LQFP48':device.package.split('_')[0])}</small></h3>
    ${replacement?`<p class="firmware-note">这份历史工程在等于 ${esc(s.alarm.release)} ${qty[s.alarm.metric][1]} 时就解除报警。<a href="/#${esc(replacement)}">打开严格${s.alarm.direction==='low'?'高于':'低于'}该值才解除的新版 →</a></p>`:''}
    ${row('主控',device.model)}${row('架构',s.stm32?'Cortex-'+device.core:device.core)}
    ${row('Flash / SRAM',device.flashKB+' / '+device.ramKB+' KB')}
    ${device.nvm?row('片内 EEPROM',device.nvm+' 字节'):''}
    ${s.parameters?row('参数区',s.parameters.bytes+' B · '+(s.parameters.internal?'片内':'U4')):''}
    ${s.sampleSeconds?row('采样周期',s.sampleSeconds+' 秒'):''}
    ${row('目标主频',clock.sysMHz+' MHz · '+(clock.source==='HSE'?'外部晶体':'片内 RC'))}
    ${row('供电',s.inputV===s.logicV?s.logicV+' V 直供':'5 V → AP2112K → 3.3 V')}
    ${row('下载',s.stm32?'J2 · SWD':device.family==='avr'?'J2 · AVR ISP':'J2 · WCH SWIO')}
    <p>接口电平 ${s.logicV} V，J1 唯一供电。${device.family==='avr'?'J2 奇数脚在左，下载前断开 SPI 外设。':'J2 首脚为目标电压参考，勿接下载器供电输出。'}</p>
    ${used?'<h3>板载外设</h3>'+used:''}
    ${s.alarm?alarmBox(s.alarm):''}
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
    ${!replacement&&d.imageBuild&&d.native?.ok&&d.native.manufacturing?.ok&&!d.invalid?'<button type="button" class="firmware-link" id="makeImage">编译并下载自检包 ↓</button>':''}
    <small>ADC 为无保护的原始输入。${s.expander?'扩展输出复位为低电平。':'PWM 默认为高阻。'}启用测试前先断开负载。尚未实物验证。</small>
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
