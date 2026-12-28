import {peerLabel,peerTag} from './lab-terms.mjs'
import {usesReference,ids,rateText,levelText,label,balanced,partOf} from './catalog.mjs'

export function hubSymbol(c,symbol){
  if(c.ref==='J4'&&c.pads[0].net==='EXT5V')return symbol(50,48,i=>[1,i?-25:25])
  if(c.kind==='can-esd')return symbol(45,60,i=>[-1,40-i*40])
  if(c.kind==='header'&&/^J[12][1-4]$/.test(c.ref)&&/^P\d_/.test(c.pads[0].net))
    return symbol(45,c.pads.length*20,i=>[-1,20*(c.pads.length-1)-40*i])
  if(c.kind!=='interface')return
  if(c.ref==='U8'&&c.value==='TXU0202DCUR')
    return symbol(75,125,i=>[[1,-30],[1,-100],[-1,100],[-1,-30],[-1,35],[-1,-100],[1,100],[1,35]][i])
  if(c.value==='TXU0101DBVR'){
    const side=c.ref.startsWith('U2')?-1:1
    return symbol(55,55,i=>[[-side,35],[side,-35],[-side,0],[side,0],[-side,-35],[side,35]][i])
  }
  const maps={
    D8:[[-1,100],[-1,35],[-1,-30],[-1,-100],[1,-100],[1,40],[1,0],[1,100]],
    D14:[[-1,120],[-1,85],[-1,50],[-1,15],[-1,-20],[-1,-55],[-1,-90],[-1,-125],
      [1,80],[1,40],[1,0],[1,-40],[1,-85],[1,-120]],
    PW:[[-1,125],[1,-30],[1,-90],[1,-60],[1,75],[1,105],[1,-120],[1,0],[-1,50],
      [-1,-105],[-1,85],[-1,-20],[1,40],[-1,-60],[1,140],[-1,15]],
    DCU:[[1,40],[-1,-100],[-1,105],[-1,5],[-1,55],[-1,-50],[1,-25],[1,80]]
  }
  const kind=partOf({part:c.value}).foot
  return symbol(75,kind==='D14'?145:kind==='PW'?160:125,i=>maps[kind][i])
}
const step=530
export const hubBottom=t=>-Math.ceil(t.io.length/2)*step-(t.external5V?385:0)
const caption=e=>e.type==='can'?'经典 CAN    ·    标准 / 扩展数据帧':e.type==='485'?'两线半双工    ·    DE 与 /RE 共控':
  e.type==='422'?'四线全双工    ·    接收端端接':e.type==='232'?'三线全双工    ·    含电荷泵':levelText(e)+(e.txHiZ?'    ·    TX 独立三态    /    RX 常开':'    ·    跳帽接通 TX')
const portNote=e=>({
  485:'A 为同相端，B 为反相端。接收时关闭发送。',
  422:'Y+ / Z− 发送，A+ / B− 接收。分别连对端接收和发送。',
  232:'TX 和 RX 交叉，只接 RS-232 电平。',
  uart:!usesReference(e)?'固定 3.3 V。串联电阻不提供过压保护。':'REF 由目标板提供。先关电接线，不从本板取电。'
})[e.type]

function moduleBlock(e,x,top,d){
  const {block,note,info,pen,put,tag,tags,pin,connect,earth}=d
  const y=top-215,id=ids(e.i),u=id.u,j=id.j
  const t='P'+(e.i+1)+peerLabel(e)+'     /     '+label[e.type]+'     ·     '+rateText(e)
  block(11+e.i,x,top,x+1050,top-step+15,t,caption(e)+(e.connector==='screw'?'    ·    3.5 mm 螺钉端子':''))
  const placed=new Set()
  const link=(a,b)=>{
    const [m,n]=pin(a).at,[q]=pin(b).at
    connect(a,[[a,b]],[(m+q)/2,n])
    placed.add(a);placed.add(b)
  }
  const tagsLeft=ref=>{
    for(const pad of d.part(ref).pads){
      const key=ref+'.'+pad.number
      if(!placed.has(key))tag(key,e.txHiZ&&ref===j?55:75)
    }
  }
  put(j,x+(e.txHiZ?565:535),y+(e.txHiZ?-5:usesReference(e)?-65:0))
  if(e.txHiZ){
    put(u,x+190,y+75)
    put(id.tx,x+375,y+75)
    link(u+'.4',id.tx+'.1')
    tag(id.tx+'.2',55)
    tagsLeft(u)
    if(d.part(id.rxu)){
      put(id.rxu,x+190,y-90)
      put(id.rx,x+375,y-90)
      link(id.rxu+'.3',id.rx+'.1')
      tag(id.rx+'.2',55)
      tagsLeft(id.rxu)
    }else{
      put(id.rx,x+190,y-55)
      tags(id.rx,90)
      note(x+65,y-115,'接收端直连 3.3 V 逻辑，发送端独立门控。')
    }
  }else if(d.part(u)){
    put(u,x+205,y)
    if(e.type==='uart'){
      put(id.tx,x+380,y+80);put(id.rx,x+380,y+40)
      link(u+'.8',id.tx+'.1');link(u+'.1',id.rx+'.1')
      tag(id.tx+'.2',45)
      tag(id.rx+'.2',65)
    }else{
      const numbers={can:[6,7],485:[6,7],422:[9,10,11,12],232:[13,8]}[e.type]
      numbers.forEach((p,i)=>link(u+'.'+p,j+'.'+(i+1)))
    }
    tagsLeft(u)
  }else{
    for(const [i,r] of [id.tx,id.rx].entries()){
      put(r,x+210,y+40-50*i);tags(r,85)
    }
    info(x+75,y+125,'固定 3.3 V 逻辑')
    note(x+75,y-75,'收发线各串 100 Ω。')
    note(x+75,y-110,'只连接 3.3 V 推挽引脚。')
  }
  tagsLeft(j)
  pen([[x+625,top-55],[x+625,y-140]])
  if(e.led){
    put(id.limit,x+755,y+100)
    put(id.led,x+900,y+100)
    tag(id.limit+'.1',65);link(id.limit+'.2',id.led+'.2');tag(id.led+'.1',85)
  }else info(x+670,y+104,'活动状态由主机显示')
  for(const [i,r] of [id.bias,id.idle].entries())if(d.part(r)){
    put(r,x+820,y+30-i*65);tags(r,110)
  }
  const attr=e.type==='can'?e.timing.tq+' TQ    /    采样点 '+e.timing.samplePct+'%':'USART'+e.controller+'    /    分频误差 '+e.timing.ppm+' ppm'
  info(x+665,y-92,attr)
  note(x+665,y-127,'TX  '+e.tx+'      RX  '+e.rx+(e.en?'      '+(e.hwSilent?'S':'EN')+'  '+e.en:'')+(e.led?'      LED  '+e.led:''))
  pen([[x+20,y-165],[x+1030,y-165]])
  for(let i=0;i<=4;i++)if(d.part(id.c(i))){
    const ref=id.c(i),cx=x+(e.txHiZ?50+i*100:70+i*115),cy=y-235
    put(ref,cx,cy)
    for(const pad of d.part(ref).pads){
      const key=ref+'.'+pad.number,[a,b]=pin(key).at
      const z=cy+(b>cy?50:-50)
      connect(key,[[key,[a,z],[a+70,z]]],[a+38,z])
      if(pad.net==='GND')earth(a+70,z)
    }
  }
  if(e.term){
    put(id.link,x+470,y-225)
    put(id.term,x+260,y-245)
    tag(id.link+'.1',90)
    link(id.term+'.1',id.link+'.2')
    tag(id.term+'.2',65)
  }else if(e.type==='uart'){
    put(id.link,x+(e.txHiZ?585:465),y-230)
    tags(id.link,e.txHiZ?70:110)
  }else if(balanced(e))info(x+220,y-230,'本板未装终端，检查总线末端的电阻。')
  if(e.type==='can'){
    put(id.esd,x+820,y-230)
    tags(id.esd,85)
    note(x+890,y-210,'双向 TVS')
    note(x+890,y-245,'靠近 '+j)
  }else if(e.txHiZ){
    info(x+665,y-194,'OE 低电平关断 TX     ·     '+j)
    put(id.gate,x+820,y-235)
    tags(id.gate,105)
    note(x+665,y-282,portNote(e))
  }else{
    info(x+665,y-210,e.type==='232'?'C1 / C2 飞跨     ·     V+ / V− 储能':'接线     /     '+j)
    note(x+665,y-252,portNote(e))
  }
}
// The bridge and the controller must not share a positive supply. Show both
// sides and their corresponding pull-ups separately, including when VBUS is off.
function supplyRows(t,w,{block,put,connect,earth,note,info,tag,tags,pen}){
  const top=30-step*Math.ceil(t.io.length/2),low=top-400
  const n=11+2*Math.ceil(t.io.length/2)
  block(n,20,top,1070,low,'工位电源输入','J4    /    5.00 V ±2%    ·    限流稳压源')
  const y=top-182
  put('J4',140,y-25)
  put('D5',360,y)
  connect('J4.1',[['J4.1','D5.2']],[260,y])
  tag('D5.1',135)
  connect('J4.2',[['J4.2',[250,y-50],[250,y-95]]],[230,y-50])
  earth(250,y-95)
  info(70,top-335,'J4.1  →  D5  →  U10  →  U2  →  3V3')
  note(70,top-366,'5V 是开关输出网名，实际电压低于 J4.1。')
  pen([[560,top-75],[560,top-364]])
  for(const [i,[title,line]] of [
    ['01   极性与地线','元件面朝上、USB 向右。J4 右正左负，先断电核对。'],
    ['02   两路电源','J1 只供 USB 通信侧。主板单独使用 J4，所有地相连。'],
    ['03   风险','D5 不限流，无法保护经过 USB 地线的反接短路。'],
    ['04   带载检查','核验 J4、VIN_SAFE、5V 和 3V3，不可从 J2 反向供电。']
  ].entries()){
    info(590,top-91-i*77,title)
    note(590,top-121-i*77,line)
  }
  block(n+1,1085,top,w-20,low,'通信桥电平转换','A    /    3V3          B    /    VBUS    ·    共地')
  const yc=top-208
  put('U8',1330,yc)
  tags('U8',90)
  for(const [i,ref] of ['C27','C28'].entries()){
    const x=1625+i*285,s=i?'VBUS':'3V3',cy=top-146
    put(ref,x,cy)
    connect(ref+'.1',[[[x-65,cy+65],[x,cy+65],ref+'.1']],[x-39,cy+65])
    connect(ref+'.2',[[ref+'.2',[x,cy-60],[x+85,cy-60]]],[x+52,cy-60])
    earth(x+85,cy-60)
    info(x+82,cy+19,(i?'B   /   ':'A   /   ')+s)
    note(x+82,cy-12,i?'USB 通信侧':'主控逻辑侧')
  }
  for(const [i,ref] of ['R10','R11','R12','R13'].entries()){
    put(ref,1688+Math.floor(i/2)*285,top-265-(i%2)*76)
    tags(ref,78)
  }
  note(1124,top-366,'OE 随 3V3。两侧上拉分开，掉电时实测回灌。')
}

export function hubSheet(board,w,d){
  const t=board.stm32.hub
  const {block,note,info,pen}=d
  const part=id=>board.components.find(c=>c.ref===id)
  pen([[1050,662],[1320,662]])
  info(1055,626,'端口分配     /     RX · TX')
  for(const e of t.io){
    const y=578-e.i*105
    info(1055,y,peerTag(e)?'P'+(e.i+1)+'  '+peerTag(e)+'  /  '+ids(e.i).j:'P'+(e.i+1)+'    '+label[e.type]+'    /    '+ids(e.i).j)
    note(1055,y-29,(e.type==='can'?'CAN':'USART'+e.controller)+'      TX '+e.tx+'   ·   RX '+e.rx)
    note(1055,y-57,e.part+'    /    '+rateText(e))
    pen([[1055,y-77],[1315,y-77]])
  }
  note(1055,138,'按实际丝印接线，各口共用参考地。')
  note(1055,100,'板边从左向右')
  info(1160,100,[...t.io].sort((a,b)=>a.slot-b.slot).map(e=>'P'+(e.i+1)).join('   ·   '))
  block(10,1355,290,w-20,45,'通信与许可','USB     /     921600    8N1')
  for(const [i,[name,body]] of [
    ['上电','不发送报文。'+(t.hasCan?'CAN 控制器上电只听，不应答。':'接收就绪后状态可在电脑查看。')],
    ['许可',(t.armKey?'按 SW2 后在电脑确认。':'在电脑确认发送。')+'若 '+t.idleMs+' ms 内没有心跳则撤销许可。'],
    ['端接',t.io.some(e=>e.terminationOhm!=null)?t.io.filter(e=>e.terminationOhm!=null).map(e=>'P'+(e.i+1)+' '+(e.term?e.terminationOhm+'Ω':'无')).join('   ')+'   仅末端短接。':t.termination?'仅在总线末端短接对应跳帽。RS-422 只在接收端加终端。':'未配端接跳帽。检查线缆两端与外接电阻。'],
    ['接地','J1 与所有接口共地，先接地再接信号。仅供低压研发台架，无电气隔离。']
  ].entries()){info(1390,222-44*i,name);note(1490,222-44*i,body)}
  if(t.external5V)supplyRows(t,w,d)
  for(const e of t.io)moduleBlock(e,e.i%2?1085:20,30-step*Math.floor(e.i/2),{...d,part})
  if(t.io.length%2){
    const top=30-step*Math.floor(t.io.length/2)
    block(11+t.io.length,1085,top,w-20,top-step+15,'台架核对顺序','BENCH    /    CHECK')
    for(const [i,[name,body]] of [
      ['01    上电前','核对 5 V、3.3 V 与地。先断开信号线和所有跳帽，检查短路与芯片方向。'],
      ['02    下载','J2 连接 SWD，3.3 V 只作参考。使用本版引脚、时钟与端口配置生成的固件。'],
      ['03    电脑','主机使用 921600 8N1，外部端口速率见各通道。先观察，再许可发送。'],
      ['04    对端','逐口连接已知收发设备，验证正负极性、接地和回读。TTL 跳帽控制物理 TX 通路。'],
      ['05    复验','记录接收溢出、波形、误码与断联恢复。上板后再核验并发上限、终端和温升。']
    ].entries()){info(1125,top-106-i*78,name);note(1315,top-106-i*78,body)}
  }
}
