import {hubBottom,hubSheet} from '../hub/sheet.mjs'
import {titleFor as hubTitle} from '../hub/catalog.mjs'
import {meterSheet,meterBottom} from '../rail/sheet.mjs'
import {titleFor as meterTitle} from '../rail/resources.mjs'
import {titleFor as captureTitle} from '../capture/resources.mjs'
import {captureSheet,captureBottom} from '../capture/sheet.mjs'
import {surfaceSheet,surfaceBottom} from '../console/sheet.mjs'
import {titleFor} from '../console/config.mjs'
import {driveSheet} from '../drive/sheet.mjs'
import {linkSheet} from '../auto/link-sheet.mjs'
import {instrumentSheet,bankSheet} from '../auto/sheet.mjs'
// All wires are actual EDA LINEs with one NET attribute per connected branch. Units are
// 10 mil. The page grows by one column when the requested connectors outgrow the first.
export function stmSheet(board,{put,tag,pin,connect,pen,frame,text,earth,ink,muted,accent}){
  const {device,clock,pinout,ports,inputV,drive,surface,capture,meter,hub}=board.stm32
  const parts=new Map(board.components.map(c=>[c.ref,c]))
  const have=ref=>parts.has(ref)
  const bank=board.stm32.expander
  const right=drive||surface||capture||meter||hub?ports.filter(p=>p.ref==='J2'):ports.filter(p=>!['J1','J3'].includes(p.ref)&&!(bank&&['J8','J12'].includes(p.ref)))
  const cellHeight=p=>p.signals.length*20+65+(p.ref==='J5'?125:0)
  const cols=right.reduce((n,p)=>n+cellHeight(p),0)>850?2:1
  const usb=board.stm32.usbLink
  const main=1040+cols*320,w=main+(usb?795:0)
  const note=(x,y,s)=>text(x,y,s,11,muted)
  const info=(x,y,s)=>text(x,y,s,12,ink,true)
  function block(n,x,y,u,v,title,caption=''){
    frame(x,y,u,v)
    text(x+15,y-23,String(n).padStart(2,'0'),15,accent,true)
    pen([[x+43,y-14],[x+43,y-31]],accent,1.6)
    text(x+55,y-23,title,15,ink,true)
    if(caption)text(u-15,y-23,caption,11,muted,false,'RIGHT_MIDDLE')
  }
  function tags(ref,len=70){
    for(const p of parts.get(ref).pads)tag(ref+'.'+p.number,len)
  }
  function bus(keys,x0,x1,y){
    const lines=[],sorted=keys.map(k=>pin(k)).sort((a,b)=>a.at[0]-b.at[0])
    let last=[x0,y]
    for(const p of sorted){
      const at=[p.at[0],y]
      lines.push([last,at,p.key])
      last=at
    }
    lines.push([last,[x1,y]])
    connect(keys[0],lines,[x0,y,'LEFT_BOTTOM'])
    if(sorted[0].net==='GND')earth(x1,y)
  }
  function ends(ref,net){
    return ref+'.'+parts.get(ref).pads.find(p=>net?p.net===net:p.net!=='GND').number
  }
  const aux=board.stm32.accessories
  const app=board.stm32.application
  const extra=app&&!surface&&!meter&&!hub?['U8','U5','U6','U3','U4','BZ1'].filter(have):[]
  const base=app?-280*Math.ceil(extra.length/2):aux?-265:0
  const cells=Math.ceil(((ports.find(p=>p.ref==='J7')?.signals.length??1)-1)/2)
  const footer=hub?hubBottom(hub):meter?meterBottom(meter):capture?captureBottom(capture):surface?surfaceBottom(surface,w):drive?-760:Math.min(base-(bank?550:0),usb?Math.min(0,170-145*cells):0)
  frame(0,1090,w,footer,true)
  text(25,1053,'WISHPCB',25,accent,true)
  pen([[165,1070],[165,1038]],ink,1.35)
  text(187,1054,hub?hubTitle(hub):meter?meterTitle(meter):capture?captureTitle(capture):surface?titleFor(surface):drive?(drive.axes===2?'双轴':'单轴')+'直流闭环调速':usb?(aux?.records?'USB 环境记录器':'USB 采集与控制'):have('U8')?'STM32 倾角测量':bank?'多路 PWM 控制':app?(board.stm32.alarm?'STM32 环境报警板':'STM32 应用板'):aux?.records?'STM32 温度记录板':aux?'STM32 扩展板':'STM32 最小系统板',22,ink,true)
  text(capture||meter||hub?555:435,1053,device.model+'    /    Cortex-'+device.core+'    ·    '+device.flashKB+' KB Flash    ·    '+device.ramKB+' KB SRAM',14,muted)
  text(w-25,1054,'01   /   01',14,accent,true,'RIGHT_MIDDLE')
  pen([[20,1023],[w-20,1023]],ink,1.4)

  block('01',20,1010,510,765,'输入与稳压',hub?.external5V?'U10 OUT    /    3.3 V LOGIC':inputV+' V IN    /    3.3 V LOGIC')
  if(!usb)put('J1',75,915)
  if(have('U2')){
    put('U2',300,890)
    put('C9',170,850)
    put('C10',420,850)
    if(usb)connect('U2.1',[[[65,925],[170,925],[215,925],'U2.1'],[[215,925],[215,890],'U2.3'],[[170,925],'C9.1']],[100,925])
    else connect('J1.1',[['J1.1',[170,925],[215,925],'U2.1'],[[215,925],[215,890],'U2.3'],[[170,925],'C9.1']],[165,925])
    connect('U2.5',[['U2.5',[420,925],[475,925]],[[420,925],'C10.1']],[465,925])
    if(usb){
      connect('U2.2',[[[65,790],[170,790],[235,790],[420,790],[470,790]],
        ['C9.2',[170,790]],['U2.2',[235,790]],['C10.2',[420,790]]],[335,790])
      info(50,870,'来自 U10')
      note(50,842,'缓启动输出')
    }else connect('J1.2',[['J1.2',[145,905],[145,790],[170,790],[235,790],[420,790],[470,790]],
      ['C9.2',[170,790]],['U2.2',[235,790]],['C10.2',[420,790]]],[335,790])
    earth(470,790)
  }else{
    connect('J1.1',[['J1.1',[220,925]]],[215,925,'RIGHT_BOTTOM'])
    connect('J1.2',[['J1.2',[165,905],[165,830]]],[170,845,'LEFT_BOTTOM'])
    earth(165,830)
    info(250,920,'3.3 V 稳压电源直接输入')
    note(250,886,'无板载稳压器，不可接 5 V。')
    note(250,856,'电源与下载器需要共地。')
    note(250,826,'仅从 J1 供电，禁止多源并接。')
  }
  block('02',20,750,510,515,'电源去耦','VDD   /   VDDA')
  const caps=['C1','C2','C3','C4','C5','C6','C7'].filter(have)
  for(const [i,ref] of caps.entries())put(ref,70+i*(caps.length===7?60:70),630)
  bus(caps.map(ref=>ends(ref)),40,480,690)
  bus(caps.map(ref=>ends(ref,'GND')),40,480,565)
  note(40,538,'C5、C6 靠近模拟电源。其余小电容靠近各自的供电脚。')

  block('03',20,500,510,275,'复位与启动','NRST   /   BOOT')
  put('R1',115,410)
  put('C8',200,365)
  put('SW1',285,410)
  tag('R1.1',40)
  connect('R1.2',[['R1.2',[200,410],'SW1.1'],[[200,410],'C8.1']],[220,410])
  connect('SW1.2',[['SW1.2',[335,410],[335,315],[200,315],'C8.2']],[310,315])
  earth(335,315)
  note(40,334,'按下复位')
  note(40,311,'松开启动')
  put('J3',455,355)
  tags('J3',55)
  block('04',20,260,510,45,'系统时钟',clock.source+'    /    SYSCLK '+clock.sysMHz+' MHz')
  if(have('Y1')){
    put('Y1',260,150);put('C11',100,130);put('C12',410,130)
    connect('Y1.3',[['Y1.3',[100,175],[40,175]],[[100,175],'C11.2']],[65,175])
    connect('Y1.1',[['Y1.1',[410,175],[485,175]],[[410,175],'C12.1']],[450,175])
    bus(['C11.1','Y1.4','Y1.2','C12.2'],50,475,75)
  }else{
    info(40,179,'使用片内 8 MHz RC 时钟')
    note(40,143,'本版不装高速晶体及负载电容。')
    note(40,109,'复位默认使用 HSI，PLL 和总线分频由固件设置。')
    note(40,75,'需要高精度时钟时请选择外部 8 MHz 晶体。')
  }

  block('05',525,1010,1015,365,'主控制器','LQFP48    /    7 × 7 mm')
  put('U1',770,670)
  tags('U1',80)
  text(770,681,device.series,18,accent,true,'CENTER_MIDDLE')
  text(770,651,clock.sysMHz+' MHz',12,muted,false,'CENTER_MIDDLE')
  note(545,387,hub?'DIN 由主控发出，DOUT 送往主控。叉号为未用脚。':meter?'各路串接正极。带叉引脚悬空，同名网络跨区相连。':capture?'低八位同步读入。叉号为未用脚，同名网络跨区相连。':surface?'带叉引脚悬空。同名网络跨区相连，详见下方通道。':'交叉标记为未使用引脚。端口信号名与右侧排针对应。')
  block('06',525,350,1015,45,'默认电平与人机接口','3.3 V')
  const rows=[['R2'],['R3'],['R6','D1'],['R7','D2'],['R8','SW2']].filter(([ref])=>have(ref))
  for(const [i,[a,b]] of rows.entries()){
    // An LED has two extra polarity labels. Leave room above the following row.
    const y=rows.length===5?[281,239,185,120,67][i]:278-i*65
    put(a,655,y)
    tag(a+'.1',65)
    if(b){
      put(b,825,y)
      const left=b.startsWith('D')?'2':'1',last=b.startsWith('D')?'1':'2'
      connect(a+'.2',[[a+'.2',b+'.'+left]],[740,y])
      tag(b+'.'+last,70)
    }else{
      tag(a+'.2',90)
      note(800,y,a==='R2'?'J3 开路时从 Flash 启动':['F303','F072'].includes(device.series)?'PB2 下拉，启动看选项位':'配合 BOOT0 选择启动模式')
    }
  }
  if(rows.length<4&&capture)note(545,73,have('D1')?'PB12 低电平时指示灯亮。':'BOOT0 默认低，J3 开路。')
  if(rows.length<4&&meter)note(545,73,have('D1')?'PB14 低电平时状态灯亮。':'BOOT0 默认低，J3 开路。')
  if(rows.length<4&&hub)note(545,73,have('D1')?'PA8 低电平时许可指示灯亮。':'默认 BOOT0 为低。')
  if(rows.length<4&&!hub&&!capture&&!meter&&!surface?.i2c)note(545,73,have('D1')?'PC13 输出低电平时 D1 点亮。':'默认 BOOT0 为低，下载时可保持跳帽断开。')
  block('07',1030,1010,main-20,45,'下载与信号引出','3.3 V')
  const heads=Array(cols).fill(955)
  for(const p of right){
    const col=heads.indexOf(Math.max(...heads))
    const x=1030+col*310,y=heads[col],mid=y-35-(p.signals.length-1)*10
    put(p.ref,x+160,mid)
    tags(p.ref,70)
    for(const [i,signal] of p.signals.entries()){
      const pair=Object.entries(pinout).find(([,row])=>row.net===signal)
      const label=signal==='GND'?'GND':signal==='3V3'?p.ref==='J2'?'VTref':'3.3 V':pair?.[0]??signal
      text(x+225,y-35-i*20,label,11,muted)
    }
    heads[col]-=cellHeight(p)
    if(p.ref==='J5'){
      for(const [i,r] of ['R4','R5'].entries()){
        put(r,x+150,heads[col]+100-i*50)
        tags(r,70)
      }
    }
    pen([[x+20,heads[col]+9],[x+285,heads[col]+9]])
  }
  if(cols===2)pen([[1340,957],[1340,65]])
  const tips=['SWD 下载','先接地，再接 VTref、数据与时钟。','VTref 只作目标电压参考。','J3 跳帽默认断开。','串口 TX、RX 与对端交叉连接。','模拟输入范围为 0 至 3.3 V。']
  const col=heads.indexOf(Math.max(...heads)),space=heads[col]-65
  for(const [i,s] of tips.entries()){
    if(space<45+i*28)break
    if(i===4&&!have('J4')&&!have('J9')||i===5&&!have('J7'))continue
    ;(i?note:info)(1055+310*col,heads[col]-30-i*28,s)
  }
  if(hub){
    hubSheet(board,w,{block,put,tags,tag,pin,connect,pen,text,earth,ink,muted,accent,note,info})
  }else if(meter){
    meterSheet(board,w,{block,put,tags,tag,pin,connect,pen,text,earth,ink,muted,accent,note,info})
  }else if(capture){
    captureSheet(board,w,{block,put,tags,tag,pin,connect,pen,text,earth,ink,muted,accent,note,info})
  }else if(surface){
    surfaceSheet(board,w,{block,put,tags,tag,pin,connect,pen,text,earth,ink,muted,accent,note,info,bus,ends})
  }else if(drive){
    driveSheet(board,{block,put,tags,tag,pin,connect,pen,text,earth,ink,muted,accent,note,info,bus,ends})
  }else if(app){
    instrumentSheet({current:usb||!!board.stackup,w:main,low:base+45,extra,block,put,connect,tag,earth,key:ends,note,v:'3.3 V',alarm:board.stm32.alarm,a:aux,has:have})
  }else if(aux){
    const y=-95,low=y-85
    let n=8
    const half=w/2
    for(const [ref,cap,temp] of [['U3','C13',true],['U4','C14',false]]){
      if(!have(ref))continue
      const left=n===8?20:half+10
      const x=left+310
      block('0'+n++,left,30,left+half-30,-220,temp?'板载测温':'非易失存储',temp?'I²C1  /  0x48':'I²C1  /  0x50  /  '+aux.capacityKB+' KB')
      put(ref,x,y)
      put(cap,x+210,y-5)
      connect(ref+'.8',[[ref+'.8',[x+210,y+45],[x+265,y+45]],[[x+210,y+45],cap+'.1']],[x+255,y+45])
      const gnd=[]
      if(temp){
        tag('U3.1',65);tag('U3.2',65)
        put('R9',x-210,y-15)
        tag('R9.1',40)
        connect('R9.2',[['R9.2','U3.3']],[x-132,y-15,'LEFT_BOTTOM'])
        gnd.push(['U3.4',[x-110,y-45],[x-110,low],[x+110,low],[x+210,low]],
          ['U3.7',[x+110,y+15],[x+110,y-15],[x+110,y-45],[x+110,low]],
          ['U3.6',[x+110,y-15]],['U3.5',[x+110,y-45]])
      }else{
        tag('U4.5',85);tag('U4.6',85);tag('U4.7',85)
        gnd.push(['U4.1',[x-110,y+45],[x-110,y+15],[x-110,y-15],[x-110,y-45],[x-110,low],[x+210,low]])
        for(let k=2;k<=4;k++)gnd.push(['U4.'+k,[x-110,y+75-k*30]])
      }
      gnd.push([cap+'.2',[x+210,low]])
      connect(ref+'.4',gnd,[x,low])
      earth(x+210,low)
      note(left+20,-203,temp?'读取板上局部温度，ALERT 经 R9 上拉，主控使用轮询模式。':'WP 接地，允许写入。页长 '+aux.page+' 字节，外设请避开地址 0x50。')
    }
    if(n===9){
      block('09',half+10,30,w-20,-220,'总线连接','I²C1  /  3.3 V')
      for(const [i,s] of ['PB6 接 SCL，PB7 接 SDA。','R4、R5 各为 4.7 kΩ，在板上将数据和时钟拉至 3.3 V。','J5 与板载器件共用总线，外接设备请检查地址和并联上拉。'].entries())
        note(half+42,-52-i*46,s)
    }
  }
  if(usb)linkSheet(board,{left:main-5,width:w,low:footer+45,first:8+2*Math.ceil(extra.length/2)+Number(!!bank)},
    {block,put,tag,connect,earth,note,info,pen})
  if(bank)bankSheet(bank,{w:main,floor:base+45,extra,block,put,connect,tag,earth,pin,note,info,pen,v:'3.3 V'})
  note(25,footer+22,'WISHPCB     /     '+board.widthMm+' × '+board.heightMm+' mm     /     '+(board.stackup?4:2)+' LAYERS')
  text(w-25,footer+22,hub?'共地台架     ·     断电接线     ·     按丝印区分逻辑电平与差分接口     ·     同名网络跨区相连':meter?'J1 仅给仪表供电     ·     J10 接参考地     ·     测量端子两脚均为正极     ·     外接限流电源，禁止带电接线':capture?'J1 先供电    ·    共地后接信号    ·    仅限低压逻辑    ·    CAL 只接空闲探头    ·    不可接入 12 V 或 24 V':drive?'USB 与动力分开供电且共地     ·     J13 只接无源常闭触点     ·     停驱后仍可能滑行，非安全认证设备':usb?'J1 为 USB 5 V 入口     ·     信号排针仅限 3.3 V 逻辑     ·     投板前复核封装及引脚方向':'逻辑地共用     ·     外接接口限 3.3 V     ·     投板前复核封装及引脚方向',11,muted,false,'RIGHT_MIDDLE')
}
