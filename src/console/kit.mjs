const range=n=>Array.from({length:n},(_,i)=>i)
const find=(board,net)=>Object.entries(board.stm32.pinout).find(([,o])=>o.net===net)
function source(board,net){
  const [pin,o]=find(board,net)??[]
  if(pin)return ['U1.'+pin,o.number,o.role]
  const route=board.stm32.surface.io.find(e=>e.net===net)
  const id=route?.bank??'U15'
  const p=board.components.find(c=>c.ref===id)?.pads.find(q=>q.net===net)
  if(!p)throw Error('未找到 '+net+' 的信号源')
  return [id+'.'+p.name,p.number,route?.bank?(route.input?'开关输入':'低电平点亮'):'12 位 DAC']
}
export function surfacePort(board,s,ref,label,net,i){
  if(ref==='J11'){
    const desc=['未连接','屏蔽地','未连接','33 Ω 馈电','缓冲输出，串联 10 Ω','插座固定脚接地','插座固定脚接地']
    return [ref,label,i,net??'NC',i===4?'R15':i===5?'U14 / R16':'','',net?'MIDI OUT':'',desc[i-1]]
  }
  if(net==='GND'||Number(ref.slice(1))<20)return
  const n=Number(net.replace(/^\D+/,''))
  const route=net.startsWith('VI')?['AIN'+(s.surface.knobs+n-1),'串 1 kΩ 后并 100 nF，共地低阻源，0 至 3.3 V']:
    net.startsWith('VO')?['DAC'+n,'12 位输出串联 1 kΩ，共地高阻输入 ≥ 1 MΩ']:
    net.startsWith('DRY')?['SENSE'+n,'常开无源触点，闭合接地。禁止接外部电压']:
    ['BIT'+n,'3.3 V 逻辑串联 1 kΩ，共地高阻输入 ≥ 1 MΩ']
  return [ref,label,i,net,...source(board,route[0]),route[1]]
}

export function channelMap(board,t){
  const rows=[['功能','序号','面板或端子','网络','控制器','封装脚号','电气功能','电脑或本地映射','乐器口']]
  const musical=t.din||t.host==='midi'
  const fade=i=>t.crossfade&&i===t.knobs-1
  const master=i=>t.master&&i===t.knobs-1-Number(t.crossfade)
  const add=(what,n,ref,net,action,cc)=>{
    const msg=cc===undefined?'':'CC'+cc
    rows.push([what,n,ref,net,...source(board,net),t.host==='midi'&&msg?msg:action,t.din?msg||'—':'—'])
  }
  for(const i of range(t.adc)){
    const n=i+1,rotary=i<t.knobs
    const cc=fade(i)?8:master(i)?7:20+i
    add(rotary?fade(i)?'交叉淡化':master(i)?'总音量':'旋钮':'电压输入',rotary?n:n-t.knobs,
      rotary?'RV'+n:'J'+(20+i-t.knobs),'AIN'+i,'实测 '+n,musical?cc:undefined)
    if(fade(i))rows.at(-1)[8]='—'
  }
  for(const e of t.io){
    const n=e.index+1
    const [what,ref,action,cc]={
      key:['按键','SW'+(n+2),'状态位 '+e.index,n+79],
      contact:['常开触点','J'+(n+29),'状态位 '+(e.index+t.keys),n+101],
      light:['状态灯','D'+(n+10),'状态位 '+e.index],
      pick:['等待接管','D'+(n+40),'接管位 '+e.index],
      logic:['逻辑输出','J'+(n+49),(t.independent?'电脑 D '+n+' / 输出位 ':'状态位 ')+e.index],
      recall:['场景键','SW'+(n+20),'场景 '+n],
      scene:['场景灯','D'+(n+30),'场景 '+n]
    }[e.type]
    add(what,n,ref,e.net,action,musical?cc:undefined)
    if(['key','contact'].includes(e.type)&&t.noteBase!==undefined){
      const note='Note '+(t.noteBase+e.index+(e.type==='contact'?t.keys:0))
      if(t.host==='midi')rows.at(-1)[7]=note
      if(t.din)rows.at(-1)[8]=note
    }
  }
  for(const i of range(t.analogOutputs))add('电压输出',i+1,'J'+(40+i),'DAC'+(i+1),'设定 '+(i+1))
  return rows
}

export function surfaceTips(s){
  const t=s.surface
  const rows=[['接线索引','channel-map.csv 将控件与端子逐路对应到封装脚和程序。J2 从右向左编号。接口、开关和旋钮先用样件试装。']]
  const tip=(enabled,...data)=>{if(enabled)rows.push(data)}
  tip(t.host==='midi','电脑连接','USB-B 数据线接电脑，在软件中选第一对 MIDI 输入与输出，通道 '+t.midiChannel+'。启用控制映射，关闭第二输出端口。仅处理音乐消息，不传输音频。')
  tip(t.din,'外部乐器','J11 五针 MIDI OUT 接外部 MIDI IN。'+(t.crossfade?'交叉淡化只发给电脑。':'')+'先在对端核对通道与映射，再连接实际设备。')
  tip(t.host==='serial','电脑连接','USB-B 数据线接电脑，CH340 串口 115200 8N1。运行 firmware/console.py 自动查找唯一的兼容串口并记录状态，连接多台时按端口区分。')
  tip(t.knobs,'旋钮','10 kΩ 线性，端子朝后，1 脚在右。先测顺时针转动时滑端电压上升。片状固定脚采用 Ø2.30 mm 成品圆孔，检查实际插装公差。'+
    (t.knobs>1?'中心距 '+t.size.pitch+' mm，核对旋帽间隙和轴高。':''))
  tip(t.pickup,'防跳变','绿色提示灯亮时，转过目标附近后再调节。回写不主动发回，首次上电不广播旋钮位置。')
  tip(t.scenes,'场景存储','短按调用，按住 '+t.holdMs+' ms 保存一次。闪烁指示读取或校验失败。按键、触点和设定值的职责不同，场景不会改变输入触点。')
  tip(t.keyMode==='first','先按锁定','按 SW1 复位。去抖后同一轮多个输入有效时，较小编号优先。')
  tip(t.keyMode==='pulse','脉冲输出','每次按下约 '+t.pulseMs+' ms，允许再次触发，扫描和通信会引入抖动。')
  tip(t.windowLowMv!==undefined,'窗口判定','按名义 3300 mV 参考，范围 '+t.windowLowMv+' 至 '+t.windowHighMv+' mV 含边界。先用标准源校验误差和临界抖动。')
  tip(t.contacts,'常开触点','短线两端接本通道 DRY 和 GND。禁止输入外部电压。逐路短接后再释放，检查状态位和指示。不能用来测线阻或带电线路。')
  tip(t.independent,'独立控制','D 命令只控制逻辑输出，输入触点只读，状态末尾另附逻辑输出位。')
  tip(t.idleMs,'断联清零','已有设定后，连续 '+t.idleMs+' ms 未收到有效设定或 K 心跳，程序清零输出设定。故障位 64 表示已超时。实测 DAC 响应和上电瞬态，外设自行保证安全。')
  tip(t.logicOutputs,'逻辑输出','每路串联 1 kΩ，配 10 kΩ 复位下拉，仅接共地高阻 3.3 V 逻辑输入。禁止驱动功率负载。')
  tip(t.analogInputs,'模拟回读','每路串联 1 kΩ 和对地 100 nF，短线接共地 0 至 3.3 V 低阻源。先核对实际满量程、电源纹波和零点。')
  tip(t.analogOutputs,'模拟设定','DAC 输出串 1 kΩ，接共地 ≥ 1 MΩ。先断开负载，用万用表测零点、中点和接近满量程，并检查复位瞬态。实测 3V3 为参考，不保证绝对精度。')
  return rows
}
