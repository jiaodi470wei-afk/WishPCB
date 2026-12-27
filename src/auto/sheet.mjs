import {alarmText} from './config.mjs'

// All connections are net-bearing schematic wires. Local loops use explicit
// branches. Matching net labels join different functional blocks on the page.
export function coreSheet(board,{put,tag,pin,connect,pen,frame,text,earth,ink,muted,accent}){
  const {device:d,clock,pinout,ports,inputV,rail,alarm,accessories:a}=board.core
  const f=new Map(board.components.map(c=>[c.ref,c])),has=ref=>f.has(ref)
  const avr=d.family==='avr',v=rail==='3V3'?'3.3 V':'5 V'
  const bank=board.core.expander
  const headers=ports.filter(p=>p.ref!=='J1'&&!(bank&&['J8','J12'].includes(p.ref)))
  const cell=p=>p.signals.length*20+62
  const cols=headers.reduce((n,p)=>n+cell(p),0)>840?2:1
  const w=1040+cols*330
  const extra=['U8','U5','U6','U3','U4','BZ1'].filter(has)
  const floor=45-280*Math.ceil(extra.length/2)
  const low=floor-(bank?550:0)
  const note=(x,y,s)=>text(x,y,s,11,muted)
  const info=(x,y,s)=>text(x,y,s,12,ink,true)
  const tags=(ref,len=65)=>{for(const p of f.get(ref).pads)tag(ref+'.'+p.number,len)}
  const key=(ref,n)=>ref+'.'+f.get(ref).pads.find(p=>p.net===n).number
  function block(i,x,y,u,z,title,tail=''){
    frame(x,y,u,z)
    // Leave the native editor's horizontal origin clear of section headings.
    if(has('U8')&&i>=8&&y===30)y+=7
    text(x+15,y-23,String(i).padStart(2,'0'),15,accent,true)
    pen([[x+43,y-14],[x+43,y-31]],accent,1.6)
    text(x+55,y-23,title,15,ink,true)
    if(tail)text(u-15,y-23,tail,11,muted,false,'RIGHT_MIDDLE')
  }
  function bus(list,net,y,x0,x1){
    const paths=[]
    let last=[x0,y]
    for(const ref of list){
      const id=key(ref,net),p=[pin(id).at[0],y]
      paths.push([last,p,id])
      last=p
    }
    paths.push([last,[x1,y]])
    connect(key(list[0],net),paths,[x0,y,'LEFT_BOTTOM'])
    if(net==='GND')earth(x1,y)
  }
  frame(0,1090,w,low-45,true)
  text(25,1053,'WISHPCB',25,accent,true)
  pen([[165,1070],[165,1038]],ink,1.35)
  text(187,1054,has('U8')?(alarm?.metric==='tilt'?'倾角提醒器':'三轴倾角测量'):bank?'多路 PWM 控制':alarm?'环境监测与报警':a?.records?'环境数据记录':has('J7')?'多通道采集与控制':extra.length?'传感与控制':'嵌入式控制器',22,ink,true)
  text(455,1053,d.model+'    /    '+d.core+'    ·    '+d.flashKB+' KB Flash    ·    '+d.ramKB+' KB SRAM',14,muted)
  text(w-25,1054,'01   /   01',14,accent,true,'RIGHT_MIDDLE')
  pen([[20,1023],[w-20,1023]],ink,1.4)

  block(1,20,1010,510,765,'输入与稳压',inputV+' V IN    /    '+v+' LOGIC')
  put('J1',75,915)
  if(has('U2')){
    put('U2',300,890)
    put('C9',170,850)
    put('C10',420,850)
    connect('J1.1',[['J1.1',[170,925],[215,925],'U2.1'],[[215,925],[215,890],'U2.3'],[[170,925],'C9.1']],[165,925])
    connect('U2.5',[['U2.5',[420,925],[475,925]],[[420,925],'C10.1']],[465,925])
    connect('J1.2',[['J1.2',[145,905],[145,790],[170,790],[235,790],[420,790],[470,790]],
      ['C9.2',[170,790]],['U2.2',[235,790]],['C10.2',[420,790]]],[335,790])
    earth(470,790)
  }else{
    connect('J1.1',[['J1.1',[220,925]]],[215,925,'RIGHT_BOTTOM'])
    connect('J1.2',[['J1.2',[165,905],[165,830]]],[170,845,'LEFT_BOTTOM'])
    earth(165,830)
    info(255,920,v+' 稳压电源直接输入')
    note(255,886,'无板载稳压器，核对极性后上电。')
    note(255,856,'与下载器共地并匹配目标电压。')
    note(255,826,'仅从 J1 供电，禁止多源并接。')
  }

  block(2,20,750,510,545,'电源与参考旁路',avr?'VCC   /   AVCC   /   AREF':'VDD')
  const group=avr?['C1','C2','C3','C7']:['C1','C7']
  group.forEach((ref,i)=>put(ref,avr?75+i*75:105+i*120,640))
  bus(group,rail,700,40,avr?350:290)
  bus(group,'GND',585,40,avr?350:290)
  if(avr){
    put('C4',420,640)
    bus(['C4'],'AREF',700,385,475)
    bus(['C4'],'GND',585,385,475)
    note(40,561,'VCC、AVCC 分别旁路。AREF 仅通过 C4 接地。')
  }else{
    info(310,670,'C1 紧靠 U1.9')
    note(310,638,'C7 作局部储能。')
    note(310,606,board.stackup?'L2 为公共地平面。':'底层为公共地平面。')
  }
  block(3,20,530,510,350,'复位与启动',avr?'PC6   /   RESET':'PD7   /   NRST')
  put('R1',150,440);put('SW1',365,440)
  tag('R1.1',65)
  if(has('C8')){
    put('C8',255,400)
    connect('R1.2',[['R1.2',[255,440],'SW1.1'],[[255,440],'C8.2']],[230,440])
    connect('SW1.2',[['SW1.2',[460,440],[460,360],[255,360],'C8.1']],[440,360])
    earth(460,360)
    note(40,388,'按下 SW1 复位。')
  }else{
    connect('R1.2',[['R1.2','SW1.1']],[255,440])
    tag('SW1.2',65)
    note(40,388,'复位脚兼作 ISP 下载使能。保留片内时钟及串行编程熔丝。')
  }
  block(4,20,335,510,45,'状态与操作',v)
  const controls=[['R6','D1'],['R7','D2'],['R8','SW2'],['R2',null]].filter(([r])=>has(r))
  for(const [i,[r,id]] of controls.entries()){
    const y=255-i*60
    put(r,150,y);tag(r+'.1',65)
    if(id){
      const led=id.startsWith('D')
      put(id,350,y)
      connect(r+'.2',[[r+'.2',id+(led?'.2':'.1')]],[250,y])
      tag(id+(led?'.1':'.2'),75)
    }else{
      tag(r+'.2',75)
      note(295,y,'上电默认不选中 SPI 从机。')
    }
  }
  if(board.core.zeroKey&&controls.length<=3){
    note(40,controls.length===3?82:125,'SW2 校零，放稳后短按。复位或掉电后返回默认基准。')
  }
  if(controls.length<3)note(40,90,has('U8')&&has('D1')?'D1 低电平点亮，传感器异常时闪烁。':has('D1')?'LED_N 拉低时点亮状态灯。':'状态信息请检查串口或调试器。')
  if(!controls.length){
    info(45,245,'本版未增加交互器件')
    note(45,205,'复位开关仍保留，见 03。')
    note(45,170,'信号电平与主控电源一致。')
  }

  block(5,525,1010,1015,435,'主控制器',avr?'TQFP32    /    0.80 mm':'TSSOP20    /    0.65 mm')
  put('U1',770,720);tags('U1',80)
  text(770,737,avr?'AVR':'RISC-V',16,accent,true,'CENTER_MIDDLE')
  text(770,707,clock.sysMHz+' MHz',12,muted,false,'CENTER_MIDDLE')
  if(!avr){
    info(550,522,'下载使用单线 SWIO，保留 PD1。')
    note(550,490,'上电从片内 RC 启动。标有叉号的引脚本版不用。')
  }else note(550,463,'下载时释放 SPI 总线，ADC6 与 ADC7 仅作模拟输入。')
  block(6,525,420,1015,45,has('J5')?'总线上拉与工作条件':'工作条件',v+'    /    '+clock.sysMHz+' MHz')
  let level=345
  if(has('J5')){
    for(const id of ['R4','R5']){
      put(id,750,level);tags(id,80)
      note(900,level,id==='R4'?'I²C 数据':'I²C 时钟')
      level-=55
    }
    pen([[545,level+20],[995,level+20]])
    level-=10
  }
  const lines=[alarmText(alarm),a?.records?'每 '+a.intervalS+' 秒记录一条，保留 '+a.historyHours+' 小时。':'',
    has('U8')?'U8 采集静态重力分量，C20 为钽电容，正极连接 ACC_VS。':'',
    has('J4')?'串口 TX 与 RX 交叉连接，使用 '+v+' 逻辑电平。':'',
    has('J7')?'模拟输入 0 至 '+v+'，不可接入负压或超量程信号。':'',
    has('J8')?'PWM 为逻辑输出，同一定时器共用周期。':'',
    has('J5')?'总线只有一对上拉。外接模块注意地址和并联电阻。':'',
    avr?'默认内部 8 MHz RC，由固件解除出厂时钟分频。':'固件设置片内时钟，下载口与目标板共地。']
  for(const s of lines.filter(Boolean)){
    if(level<61)break
    note(545,level,s)
    level-=32
  }

  block(7,1030,1010,w-20,45,'下载与扩展接口',v)
  const heads=Array(cols).fill(950)
  for(const p of headers){
    const col=heads.indexOf(Math.max(...heads)),x=1030+col*325,y=heads[col]
    put(p.ref,x+160,y-32-(p.signals.length-1)*10);tags(p.ref,75)
    for(const [i,signal] of p.signals.entries()){
      const pair=Object.entries(pinout).find(([,u])=>u.net===signal)
      const label=signal==='GND'?'GND':signal===rail?p.ref==='J2'?'VTref':v:pair?.[0]??signal
      text(x+225,y-32-i*20,label,11,muted)
    }
    heads[col]-=cell(p)
    pen([[x+20,heads[col]+9],[x+295,heads[col]+9]])
  }
  if(cols===2)pen([[1355,957],[1355,65]])
  const col=heads.indexOf(Math.max(...heads))
  const tips=[avr?'AVR ISP    /    2 × 3':'WCH-Link    /    SWIO',avr?'1 脚为 MISO，奇数在左。':'1 脚为目标电压，2 脚为 SWIO。','下载前确认目标电平。','禁止通过 J2 重复供电。','右侧小字对应主控管脚。']
  if(board.core.row){
    tips[1]='J2 右侧为 1 脚，顶部标有 3V3。'
    if(has('J4'))tips.push('J4    /    9600  8N1','转接器使用 3.3 V TTL，电源脚悬空。')
    if(has('U8'))tips.push('U8    /    '+board.core.tiltPart+'    ·    0x53','基准为元件面向上，静止时约为 0°。')
  }
  tips.forEach((s,i)=>{if(heads[col]-35-i*30>62)(i?note:info)(1055+col*325,heads[col]-35-i*30,s)})

  instrumentSheet({current:!!board.stackup,w,low:floor,extra,block,put,connect,tag,earth,key,note,v,alarm,a,has})
  if(bank)bankSheet(bank,{w,floor,extra,block,put,connect,tag,earth,pin,note,info,pen,v})
  note(25,low-23,'WISHPCB     /     '+board.widthMm+' × '+board.heightMm+' mm     /     '+(board.stackup?4:2)+' LAYERS')
  text(w-25,low-23,'外部信号限 '+v+'     ·     接口共地     ·     下载和供电请核对方向',11,muted,false,'RIGHT_MIDDLE')
}

export function instrumentSheet({current,w,low,extra,block,put,connect,tag,earth,key,note,v,alarm,a,has}){
  const half=w/2
  for(const [i,id] of extra.entries()){
    const x0=i%2?half+10:20,y0=30-280*Math.floor(i/2)
    const x=x0+310,y=y0-130
    const section=(title,caption)=>block(i+8,x0,y0,x0+half-30,y0-265,title,caption)
    if(id==='U8'){
      section('三轴倾角与电源滤波','I²C   /   0x53    ·    ±2 g')
      const p=(dx,dy)=>[x0+dx,y0-dy]
      put('U8',...p(435,145))
      put('R13',...p(135,140))
      put('C19',...p(45,150))
      put('C20',...p(195,185))
      put('C21',...p(255,185))
      connect('U8.1',[[p(30,80),p(45,80),p(95,80),p(330,80),'U8.1'],
        [p(45,80),'C19.1'],[p(95,80),'R13.1'],[p(330,80),p(330,100),'U8.7']],p(76,80))
      connect('U8.6',[['R13.2',p(195,140),p(255,140),'U8.6'],
        [p(195,140),'C20.1'],[p(255,140),'C21.2']],p(259,140))
      connect('U8.2',[['C19.2',p(45,235),p(195,235),p(255,235),p(330,235),p(330,220),p(330,200),p(330,180),p(330,160),'U8.2'],
        ['C20.2',p(195,235)],['C21.1',p(255,235)],['U8.4',p(330,180)],['U8.5',p(330,200)],['U8.12',p(330,220)]],p(112,235))
      earth(...p(330,235))
      tag('U8.13',95);tag('U8.14',95)
    }else if(id==='BZ1'){
      section('蜂鸣器与低边开关','5 V   /   ACTIVE')
      const p=(dx,dy)=>[x0+dx,y0-dy]
      put(id,...p(290,70));put('D3',...p(290,125));put('C17',...p(115,110))
      put('R10',...p(205,185));put('R11',...p(205,235));put('Q1',...p(460,185))
      connect('BZ1.1',[[p(45,70),p(115,70),p(195,70),'BZ1.1'],[p(115,70),'C17.2'],[p(195,70),p(195,125),'D3.1']],[x0+55,y0-70])
      connect('C17.1',[['C17.1',p(115,155),p(65,155)]],[x0+80,y0-155]);earth(...p(65,155))
      connect('BZ1.2',[['BZ1.2',p(570,70),p(570,125),p(570,155),'Q1.3'],['D3.2',p(570,125)]],[x0+445,y0-70])
      tag('R10.1',65)
      connect('R10.2',[['R10.2',p(320,185),'Q1.1'],[p(320,185),p(320,235),'R11.1']],[x0+325,y0-185])
      tag('R11.2',65)
      connect('Q1.2',[['Q1.2',p(570,215),p(570,235)]],[x0+550,y0-215]);earth(...p(570,235))
    }else if(id==='U5'||id==='U6'){
      const light=id==='U5',cap=light?'C15':'C16'
      const sht=!light&&key(id,'SDA')==='U6.1'
      section(light?'数字照度':'温湿度测量','I²C   /   '+(light?'0x10':sht?'0x44':'0x38'))
      put(id,x-65,y);put(cap,x+135,y)
      for(const n of ['SDA','SCL'])tag(key(id,n),100)
      for(const [n,dy] of [['3V3',40],['GND',-40]]){
        const k=key(id,n)
        connect(k,[[k,key(cap,n),[x+230,y+dy]]],[x+200,y+dy])
      }
      earth(x+230,y-40)
      note(x0+25,y0-229,light?(!current||has('D2')&&has('D1')?'感光面向上，预留透光孔并避开 D1、D2 的反射光。':'感光面向上，预留透光孔，避免指示灯反射光干扰。'):sht?'1 脚在左上角，芯片中央不布铜，避免堵塞感湿孔。':'网格面朝板图下方，外壳留通风口，避开热源与冷凝。')
    }else{
      const temp=id==='U3',cap=temp?'C13':'C14',bottom=y-85
      section(temp?'板载测温':'非易失存储',temp?'I²C   /   0x48':'I²C   /   0x50   /   '+a.capacityKB+' KB')
      put(id,x,y);put(cap,x+210,y-5)
      connect(id+'.8',[[id+'.8',[x+210,y+45],[x+265,y+45]],[[x+210,y+45],cap+'.1']],[x+255,y+45])
      const gnd=[]
      if(temp){
        tag('U3.1',65);tag('U3.2',65)
        put('R9',x-210,y-15);tag('R9.1',40)
        connect('R9.2',[['R9.2','U3.3']],[x-132,y-15,'LEFT_BOTTOM'])
        gnd.push(['U3.4',[x-110,y-45],[x-110,bottom],[x+110,bottom],[x+210,bottom]],
          ['U3.7',[x+110,y+15],[x+110,y-15],[x+110,y-45],[x+110,bottom]],
          ['U3.6',[x+110,y-15]],['U3.5',[x+110,y-45]])
      }else{
        tag('U4.5',85);tag('U4.6',85);tag('U4.7',85)
        gnd.push(['U4.1',[x-110,y+45],[x-110,y+15],[x-110,y-15],[x-110,y-45],[x-110,bottom],[x+210,bottom]])
        for(let k=2;k<=4;k++)gnd.push(['U4.'+k,[x-110,y+75-k*30]])
      }
      gnd.push([cap+'.2',[x+210,bottom]])
      connect(id+'.4',gnd,[x,bottom]);earth(x+210,bottom)
      note(x0+25,y0-240,temp?'读取器件附近温度，ALERT 经 R9 上拉，使用轮询模式。':'WP 接地，允许写入。页长 '+a.page+' 字节，注意页边界。')
    }
  }
  if(extra.length%2){
    const top=low+265
    block(8+extra.length,half+10,top,w-20,low,'装配与联调','BRING-UP')
    const items=['断电核对 J1 极性、主控 1 脚、各旁路电容及下载器方向。',
      '先限流上电，确认 '+v+' 电源稳定，再接入外部负载。',alarmText(alarm),
      has('BZ1')?'蜂鸣器揭开封条。确认 BZ1 正极与 D3 色带端均在 5 V 一侧。':'',
      a?.records?'验证满存储区回绕和突然断电后的恢复。':'上电后逐个核对器件识别结果。']
    items.filter(Boolean).forEach((s,i)=>note(half+38,top-77-i*38,s))
  }
}

export function bankSheet(bank,{w,floor,extra,block,put,connect,tag,earth,pin,note,info,pen,v}){
  const y=floor-300,n=bank.count,first=Math.min(n,8)
  block(8+2*Math.ceil(extra.length/2),20,floor-15,w-20,floor-550,'可编程 PWM 扩展','PCA9685    /    I²C  0x40    /    '+v)
  put('U7',470,y)
  put('C18',105,y+125)
  put('R12',215,y+75)
  connect('U7.28',[['U7.28','C18.1',[55,y+165]]],[240,y+165])
  connect('C18.2',[['C18.2',[105,y+65]]],[105,y+85]);earth(105,y+65)
  tag('U7.27',70);tag('U7.26',70)
  tag('R12.2',45)
  connect('U7.23',[['R12.1','U7.23']],[275,y+75])
  const paths=[],ground=[25,1,2,3,4,5,24,14]
  for(const [i,k] of ground.entries()){
    const t='U7.'+k,z=pin(t).at[1]
    paths.push([t,[225,z],[225,z-(i===ground.length-1?20:30)]])
  }
  connect('U7.14',paths,[225,y-165]);earth(225,y-185)
  note(42,y+5,'A0 至 A5 接地')
  note(42,y-25,'使用片内振荡器')
  note(42,y-55,'EXTCLK 接地')
  put('J8',880,y+205-first*10);tag('J8.1',70)
  if(n>8){put('J12',880,y-45-(n-8)*10);tag('J12.'+(n-7),70)}
  for(let i=0;i<n;i++){
    const source='U7.'+(i<8?i+6:i+7),dest=i<8?'J8.'+(i+2):'J12.'+(i-7)
    connect(source,[[source,dest]],[685,pin(source).at[1]])
  }
  pen([[955,y+218],[955,y-207]])
  info(980,y+185,n+' 路逻辑输出   /   12 位')
  note(980,y+138,'每路占空比独立，频率共用。')
  note(980,y+105,'目标 '+bank.requestedHz+' Hz，标称约 '+bank.actualHz+' Hz。')
  note(980,y+72,'预分频寄存器设为 '+bank.prescale+'，需实测。')
  note(980,y+25,'OE_N 由 R12 上拉，复位时禁止输出。')
  note(980,y-10,'外部驱动应与板上逻辑地相连。')
  note(980,y-45,'排针 P1 对应 U7 的 LED0，依次递增。')
  note(980,y-80,'请勿直接连接电机或灯条。')
  note(980,y-135,'上电检查所有输出，再启用控制。')
}
