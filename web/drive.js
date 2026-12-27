// Motion projects use the ordinary net-inspection handler. Nothing in
// this panel opens a serial port or sends commands to physical hardware.
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
export const driveExamples=[
  ['双轴调速','给桌面模型做一块双轴调速板，两台有刷直流减速电机独立闭环正反转，动力单独供 6 V，每轴额定 0.30 A、堵转最多 0.65 A。每轴有两相开集电极反馈，每相每圈 60 个脉冲，最高 120 转/分，驱动频率 20 kHz。一根线连电脑给控制部分供电并下发转速，每 100 ms 回传两轴实测转速。上电停机，按键确认后才能运行，换向先减速，断联 300 ms 或丢失反馈要停机，外接常闭停机回路断开直接禁用驱动，接回不能自动重启。板框四角 R3，物料预算 120 元，自动选层并优化布局布线。'],
  ['轻载单轴','给展示架做一块单轴有刷直流电机闭环控制板，动力 5 V，额定 150 mA，堵转 350 mA，每圈 48 脉冲，最高 150 转/分，电脑控制，四层板。']
]
export function driveEdits(s){
  const d=s.drive
  return [
    ['调整限速与回传','把最高转速改为 '+(d.maxRpm===90?60:90)+' 转/分，断联 '+(d.timeoutMs===200?300:200)+' ms 停机，每 '+(d.reportMs===50?100:50)+' ms 上报一次，保留板框和全部走线，其他不变。'],
    ['改反馈分辨率','编码器每圈改为 '+(d.ppr===60?48:60)+' 个脉冲，锁定全部走线。'],
    ['调无反馈超时','无反馈 '+(d.feedbackMs===400?300:400)+' ms 停机，保留全部走线。'],
    d.driver==='DRV8833PWR'&&['更换负载','每轴额定 300 mA、堵转 650 mA，保留板框。'],
    d.axes===1&&['升级双轴','改为两轴有刷直流独立闭环，保留板框。'],
    ['调整圆角','板框四角改成 R'+(s.cornerRadiusMm===3?2:3)+' mm。']
  ].filter(Boolean)
}
export function driverPanel(selection){
  if(!selection?.drivers)return ''
  const list=selection.drivers.map(d=>`<article class="cpu-choice ${d.selected?'picked':''}">
    <div><strong>${esc(d.model)}</strong><small>${d.selected?'已布通':d.eligible?'备选':'排除'}</small></div>
    <span>${esc(d.pkg)} · ${esc(d.interface)}</span>
    <p>额定 ${d.rated} mA · 堵转 ${d.stall} mA<br>${esc(d.reason)}</p></article>`).join('')
  return `<section class="cpu-compare"><h3>电机驱动比较 <small>按每轴负载</small></h3>${list}<small>电流为当前板型的设计筛选上限。实际能力受散热、供电和负载影响。</small></section>`
}
export function motionPanel(d,current,button,row){
  const s=d.spec.drive,dual=s.axes===2
  const lines=(title,items)=>`<div class="stm-port"><strong>${title}</strong><div>${items.map(([net,label])=>button(net,label)).join('')}</div></div>`
  const axes=Array.from({length:s.axes},(_,i)=>{
    const a='AB'[i]
    return lines('轴 '+a+' · J'+(11+i)+' → TIM'+s.encoderTimers[i]+' → J'+(15+i),[
      ['E'+(i+1)+'A','相 A'],['E'+(i+1)+'B','相 B'],
      ...(s.driver==='TB6612FNG'?[['PWM_'+a,'调速']]:[]),
      ['D'+a+'1','方向 1'],['D'+a+'2','方向 2'],['M'+a+'1','输出 1'],['M'+a+'2','输出 2']])
  }).join('')
  return `<section class="motion-summary">
    <h3>${dual?'双':'单'}轴闭环 <small>${esc(s.driver)}</small></h3>
    ${d.motionReplay?'<a class="motion-replay" href="/api/motion/'+esc(d.id)+'" target="_blank" rel="noopener">回放换向、断联和停机测试　↗</a>':''}
    ${d.motionBuild?'<button type="button" class="motion-build" id="makeMotion">'+(d.motionReplay?'重新运行控制测试':'本机生成控制回放')+'</button>':''}
    <div class="motion-data">
      <div>速度上限<strong>${s.maxRpm} <small>rpm</small></strong></div>
      <div>驱动频率<strong>${s.pwmHz/1000} <small>kHz</small></strong></div>
      <div>反馈计数<strong>${s.cpr} <small>次/转</small></strong></div>
      <div>回传间隔<strong>${s.reportMs} <small>ms</small></strong></div>
    </div>
    ${row('额定 / 堵转 · 每轴',s.ratedMa+' / '+s.stallMa+' mA')}
    ${row('J14 独立限流',s.motorV+' V · 合计峰值 '+s.stallMa*s.axes+' mA')}
    ${row('断联 / 无反馈停驱',s.timeoutMs+' / '+s.feedbackMs+' ms')}
    <p>J13 接常闭干接点。接回后需零速心跳并重新按 SW2。默认自检固件只读。非安全认证设备，停驱后仍可能滑行。</p>
    ${lines('动力与停机链 · 点选追踪',[['VM_IN','J14'],['VM','保护后'],['PERMIT','许可'],['STOP_IN','触点'],['CLEAR_N','清零'],['ARM_CLK','确认'],['DRIVE_GO','使能']])}
    ${axes}
    <p>${dual?'J15 左 A1 右 A2，J16 左 B2 右 B1。':'J15 左 A1 右 A2。'}反馈接口按 1 至 4 脚接地、相 A、相 B、3.3 V，只接 3.3 V 兼容开集输出。</p>
    </section>`
}
