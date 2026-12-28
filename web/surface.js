import {hubPreview} from './hub.js'
import {meterPreview} from './meter.js'
import {analyzerPreview} from './capture.js'
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const link=t=>({serial:'USB 串口',none:'独立工作',midi:'USB MIDI'}[t.host])+(t.din?' + DIN':'')
const count=(n,s)=>n?n+s:''
export function shortSurface(t){
  return [link(t),count(t.knobs,' 旋钮'),count(t.contacts,' 触点'),count(t.keys,' 键'),
    count(t.analogOutputs,' 模拟输出'),count(t.analogInputs,' 回读'),count(t.logicOutputs,' 逻辑输出')].filter(Boolean).join(' · ')
}
export function surfaceEdits(t){
  return [
    t.scenes&&['调整保存时间','场景保存长按改为 '+(t.holdMs===2000?'1.5':'2')+' 秒，锁定所有现有走线。'],
    (t.host==='midi'||t.din)&&['改音乐通道','音乐控制通道改为 '+(t.midiChannel===3?1:3)+'，锁定所有现有走线。'],
    t.host==='serial'&&['调整上报间隔','上报周期改为 '+(t.reportMs===50?100:50)+' 毫秒，锁定所有现有走线。'],
    t.knobs&&t.host!=='none'&&!t.pickup&&['加接管提示','增加等待接管，锁定 J1。'],
    !t.tidy&&['优化走线','优化布局布线。'],
    ['锁定并调预算','锁定 J1 和 J2，物料预算改为 '+Math.ceil(t.budgetCny>9900?t.budgetCny-20:t.budgetCny+20)+' 元。']
  ].filter(Boolean)
}
export function surfacePanel(d,button,row){
  const t=d.spec.surface
  const ctl=[['旋钮',t.knobs],['按键',t.keys],['状态灯',t.indicators],['触点',t.contacts],
    ['逻辑输出',t.logicOutputs],['电压设定',t.analogOutputs],['电压回读',t.analogInputs],['场景',t.scenes]]
  const blocks=ctl.filter(([,n])=>n).map(([label,n])=>'<span><b>'+n+'</b>'+label+'</span>').join('')
  const music=t.host==='midi'||t.din
  const source=net=>t.io.find(e=>e.net===net)
  const pin=i=>{
    const x=t.pins.find(e=>e.net==='AIN'+i)
    return x?.pin||''
  }
  const trigger=(net,label)=>{
    const e=source(net)
    return e?button(net,label+(e.bank?' · '+e.bank+'.P'+(e.bit>>3)+(e.bit&7):'')):''
  }
  const lanes=[]
  for(let i=0;i<t.size.strips;i++){
    const n=i+1,fade=t.crossfade&&n===t.knobs,master=t.master&&n+Number(t.crossfade)===t.knobs
    const control=fade?'交叉淡化':master?'总量':'通道 '+n
    const cc=fade?8:master?7:20+i
    const analog=i<t.knobs?button('AIN'+i,'RV'+n+(music?' · CC'+cc:' · '+pin(i))):''
    const key=trigger('KEY'+n,'SW'+(i+3)+(t.noteBase!==undefined?' · Note '+(t.noteBase+i):music?' · CC'+(80+i):''))
    lanes.push('<div class="stm-port"><strong>'+control+'</strong><div>'+analog+key+trigger('STAT'+n,'状态')+
      trigger('WAIT'+n,'接管')+'</div></div>')
  }
  for(let i=0;i<t.scenes;i++)lanes.push('<div class="stm-port"><strong>场景 '+(i+1)+'</strong><div>'+
    trigger('BANK'+(i+1),'SW'+(21+i))+trigger('SAVE'+(i+1),'读写提示')+'</div></div>')
  const blocksFor=[['电压回读',t.analogInputs,'AIN',t.knobs],['电压设定',t.analogOutputs,'DAC',1],
    ['触点检测',t.contacts,'SENSE',1],['逻辑输出',t.logicOutputs,'BIT',1]]
  for(const [name,n,prefix,start]of blocksFor)if(n)lanes.push('<div class="stm-port"><strong>'+name+'</strong><div>'+
    Array.from({length:n},(_,i)=>button(prefix+(i+start),i+1)).join('')+'</div></div>')
  return '<h3>操作与测试 <small>'+esc(link(t))+'</small></h3><div class="surface-totals">'+blocks+'</div>'+
    (t.keys?row('按键行为',({toggle:'切换',momentary:'按住有效',radio:'互斥选择',first:'先按锁定',pulse:'脉冲 '+t.pulseMs+' ms'})[t.keyMode??'toggle']):'')+
    (t.windowLowMv!==undefined?row('判定窗口',t.windowLowMv+'–'+t.windowHighMv+' mV'):'')+
    (t.knobs>1?row('轴心间距',t.size.pitch+' mm'):'')+
    (t.scenes?row('长按保存',t.holdMs+' ms'):'')+
    (music?row('音乐控制通道',t.midiChannel)+'<p>只传音乐消息。'+(t.host==='midi'?'电脑选第一个 MIDI 端口。':'')+
      (t.crossfade?'交叉淡化只送电脑。':'')+(t.pickup?'回写后转到目标再接管。':'')+'</p>':'')+
    (t.host==='serial'?row('电脑上报',t.reportMs+' ms')+'<p>串口 115200 8N1。随固件附 console.py 和通道表，连接后记录 CSV。</p>':'')+
    (t.independent?row('逻辑输出','电脑独立控制'):'')+
    (t.idleMs?row('断联清零',t.idleMs+' ms'):'')+
    (t.contacts?'<p>常开无源触点短接至 GND，禁止带电。</p>':'')+
    (t.logicOutputs||t.analogOutputs?'<p>仅接共地 3.3 V 高阻输入，不能驱动功率负载。</p>':'')+
    '<details class="surface-lanes" open><summary>按功能追踪网络</summary>'+lanes.join('')+'</details>'
}
export function surfaceParts(t){
  return [['U9',t.host==='midi'?'USB MIDI':'USB 串口',t.host==='serial'?'115200':''],['U10','缓启动','5 V'],['D4','静电保护',''],
    ['U4','场景存储','0x50'],['U11','输入输出扩展','0x20'],['U12','输入输出扩展','0x21'],['U13','接收反相',''],
    ['U14','发送缓冲',''],['U15','四路 DAC','0x60'],['J11','乐器输出','']]
}

export function outlinePreview(v){
  const {width:w,height:h,radius,parts,holes,requirements:t={}}=v
  const circles=holes.map(p=>'<circle cx="'+p.x+'" cy="'+p.y+'" r="'+p.drill/2+'" fill="#f0f5f4" stroke="#acdaaf" stroke-width=".48"/>')
  const items=parts.map(c=>{
    const {x,y,body:b,kind:k}=c
    const dot=(r,fill,line='none')=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+fill+'" stroke="'+line+'" stroke-width=".3"/>'
    let art=''
    if(k==='pot')art=dot(7.8,'#104942','#6bb7a7')+dot(6.25,'#d7ebe6','#cce9e1')+
      '<path d="M'+x+' '+(y-5.5)+'v3" stroke="#164942" stroke-width=".7" stroke-linecap="round"/>'
    else if(k==='led')art=dot(1,c.value==='GREEN'?'#86efc1':'#ff8f76')
    else{
      const fill=k==='mcu'||k==='current-monitor'||k==='io-bank'?'#132f30':k==='usb-b'||k==='din'?'#d5e5e5':k==='header'?'#e9be70':
        k==='screw'?'#96dbd5':k==='button'?'#65958b':b.width<2.5?'#b0a97a':'#3c7268'
      art='<rect x="'+b.x+'" y="'+b.y+'" width="'+b.width+'" height="'+b.height+'" rx=".4" fill="'+fill+'"/>'
      if(k==='button')art+=dot(1.8,'#183c3a')
    }
    const n=Number(c.ref.replace(/^\D+/,''))
    const label=(s,cy,size=2.2,ink='#def9f3')=>'<text x="'+x+'" y="'+cy+'" text-anchor="middle" font-family="Arial,sans-serif" font-size="'+size+'" font-weight="600" fill="'+ink+'">'+esc(s)+'</text>'
    if(k==='pot')art+=label(t.crossfade&&n===t.knobs?'XF':t.master&&n===t.knobs-Number(!!t.crossfade)?'M':n,y+.9,2.7,'#133e3b')
    if(k==='button')art+=label(n===1?'R':v.capture||v.meter||v.hub?'A':n>=21?'S'+(n-20):n-2,y+.56,1.55)
    if(k==='screw'&&v.meter)art+=label('CH'+(n-10),y+.7,2.1,'#123c3c')+label('OUT+ IN+',y+2.85,1.38,'#123c3c')
    if(k==='header'&&v.hub&&n>=11)art+=label(n>=21?(c.value==='TX LINK'?'TX':'120R'):'P'+(n-10),y-2.45,1.55)
    else if(k==='header'&&v.capture&&n>=20)art+=label('D'+(n-20),y-2.5,1.65)
    else if(k==='header'&&n>=20)art+=label((n<30?'IN':n<40?'C':n<50?'V':'Q')+(n%10+1),y-2.1,1.55)
    if(k==='mcu')art+=label('U1',y+.6,1.7)
    if(k==='usb-b'||k==='din')art+=label(k==='din'?'MIDI':'USB',y+.8,1.95,'#193c3a')
    return '<g><title>'+esc(c.ref+' · '+c.value)+'</title>'+art+'</g>'
  })
  return '<div class="estimate"><div class="estimate-title"><b>'+esc(v.title)+'</b><span>初步摆放 · 未布线</span></div>'+
    '<svg viewBox="-1 -1 '+(w+2)+' '+(h+2)+'" role="img" aria-label="按当前需求推算的器件初步位置">'+
    '<rect width="'+w+'" height="'+h+'" rx="'+radius+'" fill="#106557" stroke="#124b43" stroke-width=".4"/>'+
    circles.join('')+items.join('')+'</svg><div class="estimate-terms"><strong>'+w+' × '+h+' mm</strong>'+
    '<span>R'+radius+' · '+parts.length+' 个器件'+(v.pitch?' · 旋钮间距 '+v.pitch+' mm':'')+'</span></div>'+
    '<div class="estimate-terms"><strong>'+esc(v.model)+'</strong><span>初估 ¥'+v.price.toFixed(2)+' / 板</span></div>'+
    '<p>初选按资源、空间和样例单价计算。生成时再检查布线和供电回流，器件与摆放可能调整。</p></div>'
}

export function previewPanel(v){
  const t=v.requirements
  const n=(val,unit)=>val+' '+unit
  const row=(a,b)=>'<div class="row"><span>'+esc(a)+'</span><b>'+esc(b)+'</b></div>'
  const line=(a,b)=>'<div class="forecast"><strong>'+esc(a)+'</strong><p>'+esc(b)+'</p></div>'
  if(v.hub)return hubPreview(v,row,line)
  if(v.meter)return meterPreview(v,row,line)
  if(v.capture)return analyzerPreview(v,row,line)
  const music=t.host==='midi'||t.din
  const mode={toggle:'各键切换状态',momentary:'按下有效，松开停止',first:'先按锁定，复位后重来',radio:'互斥选择',pulse:'每次按下输出约 '+t.pulseMs+' ms 的脉冲'}
  const flow=[
    line(link(t),({none:'外接稳压 5 V。',midi:'电脑一线供电。在音乐软件中映射第一对端口，只传控制消息。',serial:'电脑一线供电，附串口工具，每 '+t.reportMs+' ms 上报，可存为 CSV。'})[t.host]+
      (t.din?'五针接口独立发送到外部乐器。':'')+(t.crossfade?'交叉淡化只发给电脑。':'')),
    t.knobs&&line(n(t.knobs,'个旋钮'),(t.master?'含总音量 M。':'')+(t.crossfade?'含交叉淡化 XF。':'')+
      (t.pickup?'目标改变后先转到目标再接管，绿色灯提示等待。':'上电采用实际旋钮位置。')+(music?'上电不主动广播。':'')),
    t.keys&&line(n(t.keys,'个按键'),mode[t.keyMode]+'。'+(t.indicators?'另配 '+t.indicators+' 盏状态灯。':'')),
    t.noteBase!==undefined&&line('触发音符','从 '+t.noteBase+' 到 '+(t.noteBase+t.keys+t.contacts-1)+'，固定力度，音乐通道 '+t.midiChannel+'。'),
    t.scenes&&line(n(t.scenes,'组场景'),'S 键短按调用，按住 '+t.holdMs+' ms 保存。断电保留。'),
    t.contacts&&line(n(t.contacts,'路触点 · C'),'只接不带电的常开触点。'+(t.indicators&&!t.keys?'配 '+t.indicators+' 盏状态灯。':'')),
    t.analogInputs&&line(n(t.analogInputs,'路电压输入 · IN'),'共地、低阻、0 至 3.3 V。'+(t.windowHighMv?t.windowLowMv+'–'+t.windowHighMv+' mV 内判为合格。':'')),
    t.analogOutputs&&line(n(t.analogOutputs,'路设定电压 · V'),'标称 12 位，仅接共地高阻输入。上电时外设需禁止动作。'),
    t.logicOutputs&&line(n(t.logicOutputs,'路逻辑输出 · Q'),(t.independent?'由电脑独立控制。':t.windowHighMv?'跟随合格状态。':t.contacts||t.keys?'按通道状态位输出。':'按电脑设定输出。')+'3.3 V 高阻信号，不能驱动负载。'),
    t.idleMs&&line('断联处理','启用输出后 '+t.idleMs+' ms 没有新设定或有效心跳，程序清零输出设定。')
  ].filter(Boolean).join('')
  const choices=v.choices.map(c=>line(c.model,c.reason||'初选满足资源和空间，估价 ¥'+c.unit.toFixed(2))).join('')
  return '<section><h3>功能分解 <small>生成前预览</small></h3>'+flow+'</section>'+
    '<section><h3>器件初选</h3>'+row('主控',v.model)+row('数字端点',v.direct+' 直连 · '+(v.digital-v.direct)+' 扩展')+
    (v.adc?row('模拟输入',v.adc+' 路直连'):'')+(v.banks?row('扩展器',v.banks+' 片'):'')+
    row('布线层数',v.layers==='auto'?'比较双层与四层':v.layers+' 层')+row('物料估价','¥'+v.price.toFixed(2))+
    '<details class="compare-chips"><summary>查看 '+v.choices.length+' 款主控的初筛结果</summary>'+choices+'</details></section>'
}
