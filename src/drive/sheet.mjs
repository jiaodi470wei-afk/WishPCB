// Keep the USB path and the MCU sheet common to all controller cards.
// Draw the motor currents, contact chain and each feedback RC as real wires.
export function driveSheet(board,p){
  const {drive:d,pinout}=board.stm32
  const {block,put,tag,tags,connect,earth,info,note,pen,text,accent,muted,ink}=p
  const tb=d.driver==='TB6612FNG'
  const title=(x,y,s)=>text(x,y,s,14,accent,true)
  const middle=(x,y,s)=>text(x,y,s,12,accent,true,'CENTER_MIDDLE')
  const line=(a,b,x,y)=>connect(a,[[a,b]],[x,y])
  const bridge=board.components.find(c=>c.ref==='U11')
  const summary=[
    ['控制周期','转速给定和回传','上限 '+d.maxRpm+' rpm    /    每 '+d.reportMs+' ms 回传'],
    ['输出映射','TIM'+d.pwmTimer+'    /    '+d.pwmHz/1000+' kHz','A → J15'+(d.axes===2?'        B → J16':'        B 禁用')],
    ['反馈计数','TIM'+d.encoderTimers.join('    /    TIM')+'    ·    正交 ×4',d.cpr+' 计数/转    /    '+d.maxEdgesPerS+' 次/秒'],
    ['运行许可','零速命令 + 闭合 J13 + 新按 SW2','换向先减速并等待停转脉冲间隔。'],
    ['停机条件','断联 '+d.timeoutMs+' ms    /    无反馈 '+d.feedbackMs+' ms','任一轴故障，撤销整板驱动许可。'],
    ['调试边界','默认固件只读，首次联调卸载。','动力电源独立限流，断环禁用输出。']
  ]
  for(const [i,[a,b,c]] of summary.entries()){
    const y=640-i*99
    pen([[1050,y+23],[1320,y+23]])
    title(1055,y,a)
    info(1055,y-26,b)
    note(1055,y-50,c)
  }

  block(10,1355,290,2135,45,'动力入口与反接保护',d.motorV+' V DC    /    '+d.stallMa*d.axes+' mA 峰值    /    外部限流')
  put('J14',1445,155)
  put('Q1',1660,175)
  put('D5',1845,125)
  put('C45',1995,125)
  line('J14.1','Q1.3',1560,175)
  connect('Q1.2',[['Q1.2',[1845,175],[1995,175],[2090,175]],[[1845,175],'D5.1'],[[1995,175],'C45.1']],[1780,175])
  connect('J14.2',[['J14.2',[1550,135],[1550,70],[1585,70],[1845,70],[1995,70],[2095,70]],
    ['Q1.1',[1585,130],[1585,70]],['D5.2',[1845,70]],['C45.2',[1995,70]]],[1750,70])
  earth(2095,70)
  note(1440,219,'1   +')
  note(1590,152,'D')
  note(1730,152,'S')
  note(1610,107,'G')
  note(1800,212,'D5 色带接 VM，C45 负极接地。')

  block(11,20,30,695,-705,'可逆驱动与接线端子',d.driver+'    /    '+d.axes+' AXIS    /    '+d.ratedMa+' mA 连续')
  put('U11',255,-245)
  const seen=new Set()
  for(const [i,axis] of ['A','B'].entries()){
    const active=i<d.axes,y=i?-260:-130
    const out='J'+(15+i)
    if(active)put(out,575,y)
    else{
      info(495,y+20,'B 通道未装端子')
      note(495,y-15,tb?'并联输出脚就地相连。':'输出脚留空。')
    }
    for(const j of [0,1]){
      const pins=(tb?[[1,2],[5,6],[7,8],[11,12]]:[[2],[4],[5],[7]])[2*i+j]
      const [a,b]=pins.map(n=>'U11.'+n)
      for(const k of pins)seen.add(k)
      if(!active&&!tb)continue
      const v=y+(j?-30:30)
      const path=b?[[a,[405,v+10],[405,v],[405,v-10],b],[[405,v],active?out+'.'+(j+1):[480,v]]]:[[a,out+'.'+(j+1)]]
      connect(a,path,[b?452:440,v])
    }
  }
  for(const pad of bridge.pads)if(!seen.has(+pad.number))tag('U11.'+pad.number,85)
  middle(255,-235,'H-BRIDGE')
  middle(255,-260,d.motorV+' V')
  info(505,-354,'正转极性')
  note(505,-383,'A1 对 A2 为正')
  if(d.axes===2)note(505,-410,'B1 对 B2 为正')
  pen([[45,-455],[665,-455]])
  title(50,-481,'本地旁路')
  const banks=tb?[['C40','C41','C42'],['C43','C44']]:[['C40','C41','C44'],['C43']]
  for(const [i,bank] of banks.entries()){
    const a=i?380:55
    for(const [j,id] of bank.entries())put(id,a+45+j*85,-565)
    p.bus(bank.map(id=>p.ends(id)),a,a+bank.length*85,-510)
    p.bus(bank.map(id=>p.ends(id,'GND')),a,a+bank.length*85,-620)
  }
  if(!tb){
    put('C42',570,-565)
    connect('C42.1',[[[520,-510],[570,-510],'C42.1']],[535,-510])
    connect('C42.2',[['C42.2',[570,-620],[635,-620]]],[610,-620])
    put('R45',520,-670)
    tags('R45',75)
    note(50,-665,'VINT 仅旁路，VCP 电容跨接至 VM。')
  }else{
    info(50,-653,'A、B 各自调速，STBY 由 U12 的 Q 端控制。')
    note(50,-681,'端子按布线镜像排列。换向先降速，停驱时输出高阻，机械系统可能继续滑行。')
  }

  block(12,710,30,1515,-705,'常闭停机与硬件再确认','VM DETECT    /    SCHMITT    /    ASYNC CLEAR')
  info(735,-35,'01    动力在场并且 PERMIT 有效时，J13 的无源触点才能传回许可。')
  put('U13',1170,-145)
  put('R46',845,-110)
  put('R47',1000,-110)
  put('R44',1380,-180)
  tag('R46.1',65)
  line('R46.2','R47.1',925,-110)
  line('R47.2','U13.1',1065,-110)
  tag('U13.2',75)
  tag('U13.4',100)
  line('U13.3','R44.1',1290,-180)
  tag('R44.2',75)
  note(750,-162,'光耦指示动力在场。')
  note(750,-194,'控制地和动力地相连。')
  pen([[735,-223],[1490,-223]])
  info(735,-249,'02    断开即下拉。输入经 U14 整形后清除锁存器。J13 禁接外部电压。')
  put('J13',800,-315)
  put('R42',995,-400)
  put('C48',1090,-400)
  put('U14',1280,-340)
  tag('J13.1',80)
  connect('J13.2',[['J13.2',[995,-340],[1090,-340],'U14.2'],[[995,-340],'R42.1'],[[1090,-340],'C48.1']],[927,-340])
  connect('R42.2',[['R42.2',[995,-460],[1090,-460],[1185,-460],[1185,-390],'U14.3'],['C48.2',[1090,-460]]],[1145,-460])
  earth(1185,-460)
  tag('U14.5',105)
  tag('U14.4',105)
  pen([[1264,-349],[1276,-349],[1276,-331],[1296,-331]],ink,1.25)
  pen([[1264,-349],[1284,-349],[1284,-331],[1296,-331]],ink,1.25)
  note(745,-404,'J13    /    NC STOP')
  note(745,-435,'触点重合不触发运行。')
  note(1250,-443,'硬件清零不依赖串口命令。')
  pen([[735,-486],[1490,-486]])
  info(735,-511,'03    D 端恒高。只有新的 ARM_CLK 上升沿才能恢复 DRIVE_GO。')
  put('U12',915,-610)
  for(const n of [1,2,3,5,6,7])tag('U12.'+n,85)
  pen([[855,-587],[867,-595],[855,-603]],ink,1.25)
  put('C46',1115,-610)
  put('C47',1195,-610)
  for(const [n,y,j] of [[8,-555,2],[4,-665,1]]){
    const key='U12.'+n
    connect(key,[[key,[1115,y],[1195,y],[1235,y]],[[1115,y],'C46.'+j],[[1195,y],'C47.'+j]],[1055,y])
    if(n===4)earth(1235,y)
  }
  for(const [i,r] of ['R40','R41','R43'].entries()){
    put(r,1380,-560-i*55)
    tags(r,75)
  }

  for(let i=0;i<d.axes;i++){
    const a='AB'[i],id='J'+(11+i),top=i?-345:30
    const y=top-125
    block(13+i,1530,top,2135,top-360,'轴 '+a+' 反馈输入','3V3    /    OPEN COLLECTOR    /    TIM'+d.encoderTimers[i])
    put(id,1610,y-80)
    tag(id+'.1',70)
    tag(id+'.4',70)
    for(let j=0;j<2;j++){
      const k=2*i+j,v=y-j*125,pull='R'+(30+k),r='R'+(34+k),c='C'+(60+k)
      put(pull,1780,v+35)
      put(r,1900,v)
      put(c,2010,v-55)
      tag(pull+'.1',50)
      const h=id+'.'+(2+j)
      connect(h,[[h,[1820,v],r+'.1'],[pull+'.2',[1820,v+35],[1820,v]]],[1745,v])
      connect(r+'.2',[[r+'.2',[2010,v],[2100,v]],[[2010,v],c+'.1']],[2060,v])
      connect(c+'.2',[[c+'.2',[2010,v-100],[2080,v-100]]],[2050,v-100])
      earth(2080,v-100)
      const net='E'+(i+1)+'AB'[j]
      const pin=Object.keys(pinout).find(name=>pinout[name].net===net)
      note(1860,v+58,pin+' / CH'+(j+1))
    }
  }
  if(d.axes===1){
    block(14,1530,-345,2135,-705,'单轴接口与上电顺序','BENCH ONLY')
    for(const [i,s] of ['J11 · 1 地，2 相 A，3 相 B，4 为 3.3 V 参考。','驱动端只装 J15，U11 的 B 通道保持禁用。',
      '先断开机械负载，默认固件核对方向、反馈计数和按键。','联调时使用独立限流电源，闭合 J13 并保持零速心跳。',
      '手动确认才允许调速，重新接通停机触点不会触发运行。','D5 不吸收持续回馈，停驱不等于机械制动。'].entries())note(1560,-430-i*45,s)
  }
}
