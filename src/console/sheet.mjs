// The same physical reference is placed once. Repeated channels use
// native wires and named branches. Horizontal alignment follows the
// operator panel rather than the underlying microcontroller pin numbers.
const range=n=>Array.from({length:n},(_,i)=>i)
const num=n=>String(n).padStart(2,'0')
function model(t,w){
  const rows=[]
  const across=(type,cards,width,height)=>{
    if(!cards.length)return
    const max=Math.floor((w-25)/(width+15))
    const lines=Math.ceil(cards.length/max)
    for(let i=0,offset=0;i<lines;i++){
      const count=Math.ceil((cards.length-offset)/(lines-i))
      rows.push({type,cards:cards.slice(offset,offset+count),height})
      offset+=count
    }
  }
  const ic=[...t.banks.map(({ref},i)=>({type:'bank',ref,i})),...(t.analogOutputs?[{type:'dac'}]:[]),
    ...(t.din?[{type:'din'}]:[])]
  if(t.scenes)ic.push({type:'scenes'})
  across('service',ic,400,t.scenes>3||t.din?505:t.banks.length?460:400)
  const controls=range(t.size.strips)
  across('strip',controls,400,65+(t.knobs?160:0)+(t.keys?60:0)+(t.indicators?70:0)+(t.pickup?70:0))
  across('in',range(t.analogInputs),400,255)
  across('contact',range(t.contacts),400,275)
  across('out',[...range(t.analogOutputs).map(i=>({i,logic:false})),...range(t.logicOutputs).map(i=>({i,logic:true}))],375,t.logicOutputs?190:160)
  return rows
}
export const surfaceBottom=(t,w)=>-model(t,w).reduce((n,r)=>n+r.height+15,0)

export function musicSheet(board,l,end,{block,put,tag,connect,earth,note,info}){
  const x=a=>l+a
  block(8,l,1010,end,615,'电脑音乐接口与静电防护','USB-B    /    MIDI    ·    31 250 bit/s')
  put('J1',x(80),825)
  put('D4',x(305),825)
  put('U9',x(560),825)
  for(const [n,to,u,y]of [[1,5,185,885],[2,6,185,850],[3,4,185,820]]){
    connect('J1.'+n,[['J1.'+n,'D4.'+to]],[x(u),y])
  }
  for(const [n,to,y]of [[1,7,850],[3,6,820],[2,8,790]]){
    connect('D4.'+n,[['D4.'+n,'U9.'+to]],[x(425),y])
  }
  connect('J1.4',[['J1.4',[x(175),790],[x(175),765],[x(175),740],[x(175),730]],
    ['J1.5',[x(175),765]],['J1.6',[x(175),740]]],[x(165),790])
  earth(x(175),730)
  for(const n of [1,2,3,4,5,9,10,13,14,15,16,17,19,20])tag('U9.'+n,n===3?85:70)
  put('C24',x(85),675)
  put('C22',x(235),680)
  put('C23',x(335),680)
  connect('C24.1',[[[x(20),715],'C24.1']],[x(25),715])
  connect('C22.1',[[[x(205),730],[x(235),730],[x(335),730],[x(390),730]],
    ['C22.1',[x(235),730]],['C23.2',[x(335),730]]],[x(350),730])
  connect('C24.2',[['C24.2',[x(85),635],[x(235),635],[x(335),635],[x(390),635]],
    ['C22.2',[x(235),635]],['C23.1',[x(335),635]]],[x(345),635])
  earth(x(390),635)
  info(x(450),667,'MIN ← TX1     /     MOUT → U13')
  note(x(450),640,'使用一个软件输出端口，避免混合回写。')

  block(10,l,290,end,45,'接口时钟与接收极性','12 MHz    /    3.3 V')
  put('Y2',x(170),155);put('C27',x(45),135);put('C28',x(285),135)
  connect('Y2.3',[['Y2.3',[x(45),180],'C27.2']],[x(50),180])
  connect('Y2.1',[['Y2.1',[x(285),180],'C28.1']],[x(253),180])
  connect('C27.1',[['C27.1',[x(45),80],[x(110),80],[x(230),80],[x(285),80],[x(350),80]],
    ['C28.2',[x(285),80]],['Y2.4',[x(110),80]],['Y2.2',[x(230),80]]],[x(315),80])
  earth(x(350),80)
  put('U13',x(505),150);put('C43',x(690),150)
  for(const n of [2,3,4])tag('U13.'+n,60)
  connect('U13.5',[['U13.5',[x(690),200],'C43.1']],[x(615),200])
  connect('C43.2',[['C43.2',[x(690),90],[x(735),90]]],[x(700),90])
  earth(x(735),90)
}

export function surfaceSheet(board,w,{block,put,tags,tag,connect,earth,note,info,pen,text,accent}){
  const t=board.stm32.surface
  const v=board.stm32.pinout
  const id=net=>Object.keys(v).find(p=>v[p].net===net)
  const route=net=>{
    const e=t.io.find(p=>p.net===net)
    return e?.bank?e.bank+' · P'+(e.bit>>3)+(e.bit%8):e?.pin??id(net)
  }
  if(t.i2c)for(const i of [0,1]){
    const r='R'+(4+i),y=153-i*50
    put(r,655,y)
    tags(r,80)
    note(800,y,i?'PB6    /    SCL':'PB7    /    SDA')
  }
  info(1055,585,'端点分配')
  note(1055,552,t.adc+' 路模拟输入    ·    '+t.direct+' 个直连数字端点')
  note(1055,522,t.banks.length+' 片数字扩展    ·    '+t.free+' 个可用数字引脚余量')
  if(t.scenes){
    pen([[1050,495],[1325,495]])
    info(1055,465,'场景存储    /    0x50')
    put('U4',1185,335)
    tags('U4',60)
    put('C14',1130,185)
    tag('C14.1',60);tag('C14.2',60)
    note(1055,103,'每组两页轮换，保存后回读。')
    note(1055,75,'按住 '+t.holdMs+' ms 写入，短按调取。')
  }else{
    info(1055,450,'外设连接')
    const items=t.devices.map(d=>d.ref+'    /    0x'+d.address.toString(16))
    if(!items.length)items.push('无板载两线总线外设')
    if(t.host==='serial')items.push('电脑串口    /    115200  8N1','上报间隔    /    '+t.reportMs+' ms')
    if(t.host==='midi'||t.din)items.push('MIDI    /    CH '+num(t.midiChannel))
    items.push('外部电路与本板共地。','只接 3.3 V 低压信号。')
    for(const [i,item]of items.entries())note(1055,412-35*i,item)
  }
  if(t.host==='serial'){
    block(10,1355,290,w-20,45,'主机读写','115200    /    8N1')
    info(1380,216,'UART1     ·     TX1  →  U9 RXD     /     RX1  ←  U9 TXD')
    note(1380,173,'默认间隔 '+t.reportMs+' ms 上报状态。接收命令后先核对操作类型、端点序号和数值范围。')
    note(1380,130,'从 J2 下载程序。接通电脑后选用 U9 虚拟串口，禁止下载器经参考引脚供电。')
    if(t.independent||t.idleMs)note(1380,87,(t.independent?'数字输出由电脑单独设置，触点状态只读。':'')+
      (t.idleMs?'通信超时 '+t.idleMs+' ms 后尝试清零输出。':''))
    else note(1380,87,'调试时将信号端与负载分开，先检查供电和通信。')
  }
  const lamp=(x,y,n,m)=>{
    const r='R'+m,d='D'+n
    put(r,x+95,y);put(d,x+245,y)
    tag(r+'.1',45)
    connect(r+'.2',[[r+'.2',d+'.2']],[x+166,y])
    tag(d+'.1',80)
  }
  const key=(x,y,ref,net)=>{
    put(ref,x+155,y);tags(ref,85)
    note(x+290,y,route(net)??net)
  }
  const bypass=(x,y,ref)=>{
    put(ref,x,y)
    tag(ref+'.1',50);tag(ref+'.2',50)
  }
  let k=t.host==='none'?8:11,top=30
  for(const row of model(t,w)){
    const pitch=Math.floor((w-25)/row.cards.length/5)*5
    for(const [p,c]of row.cards.entries()){
      const left=20+p*pitch,right=p===row.cards.length-1?w-20:left+pitch-15
      const x=left+Math.round(((right-left)-400)/10)*5,mid=x+200,y=top
      const begin=(title,caption)=>block(k++,left,y,right,y-row.height,title,caption)
      if(row.type==='service'){
        if(c.type==='bank'){
          begin('数字扩展 '+num(c.i+1),'0x'+t.banks[c.i].address.toString(16)+'    /    16 BIT')
          put(c.ref,mid,y-205);tags(c.ref,85)
          bypass(mid-65,y-385,'C'+(40+c.i))
          note(x+220,y-370,'轮询输入，低有效。')
        }else if(c.type==='dac'){
          begin('电压设定','0x60    /    12 BIT')
          put('U15',mid,y-160);tags('U15',75)
          bypass(mid-70,y-330,'C42')
          note(x+220,y-310,'参考电压取自 3V3。')
          note(x+220,y-340,'只更新易失寄存器。')
        }else if(c.type==='din'){
          begin('外部乐器输出','31 250 bit/s')
          put('U14',mid-10,y-140);tags('U14',65)
          bypass(x+310,y-210,'C44')
          put('R17',x+115,y-235);tags('R17',65)
          put('J11',x+325,y-365)
          for(const i of [2,6,7])tag('J11.'+i,60)
          put('R15',x+110,y-335);tag('R15.1',55)
          connect('R15.2',[['R15.2',[x+210,y-335],[x+210,y-365],'J11.4']],[x+180,y-335])
          put('R16',x+110,y-390);tag('R16.2',60)
          connect('R16.1',[['R16.1','J11.5']],[x+180,y-390])
          note(x+25,y-466,'标准五针输出，勿接音频或负载。')
        }else{
          begin('场景切换','HOLD    /    '+t.holdMs+' ms')
          for(let j=0;j<t.scenes;j++){
            key(x,y-70-110*j,'SW'+(21+j),'BANK'+(j+1))
            lamp(x,y-130-110*j,31+j,70+j)
          }
        }
      }else if(row.type==='strip'){
        const i=c,n=i+1
        const master=t.master&&i===t.knobs-Number(t.crossfade)-1,fade=t.crossfade&&i===t.knobs-1
        begin(master?'总音量':fade?'交叉淡化':'操作通道 '+num(n),i<t.knobs?('AIN'+i+'    /    '+id('AIN'+i)):i<t.keys?route('KEY'+n):route('STAT'+n))
        let h=y-90
        if(i<t.knobs){
          const pot='RV'+n,r='R'+(20+i),cap='C'+(30+i)
          put(pot,x+105,h-20);put(r,x+245,h-10);put(cap,x+320,h-65)
          tag(pot+'.3',40);tag(pot+'.1',40);tag(pot+'.4',40);tag(pot+'.5',40)
          connect(pot+'.2',[[pot+'.2',r+'.2']],[x+170,h-10])
          connect(r+'.1',[[r+'.1',[x+320,h-10],[x+385,h-10]],[[x+320,h-10],cap+'.1']],[x+335,h-10])
          connect(cap+'.2',[[cap+'.2',[x+320,h-115],[x+370,h-115]]],[x+330,h-115])
          earth(x+370,h-115)
          note(x+50,h-102,'1    CCW     /     2    WIPER     /     3    CW')
        }
        h=y-75-(t.knobs?165:0)
        if(i<t.keys)key(x,h,'SW'+(3+i),'KEY'+n)
        if(t.keys)h-=65
        if(i<t.indicators)lamp(x,h,11+i,40+i)
        if(t.indicators)h-=70
        if(t.pickup&&i<t.knobs)lamp(x,h,41+i,80+i)
      }else if(row.type==='in'){
        const i=c+t.knobs,r='R'+(20+i),cap='C'+(30+i),j='J'+(20+c)
        begin('电压回读 '+num(c+1),id('AIN'+i)+'    /    0 – 3.3 V')
        put(j,x+325,y-110);tag(j+'.2',50)
        put(r,x+115,y-100);tag(r+'.1',60)
        connect(r+'.2',[[r+'.2',j+'.1']],[x+195,y-100])
        bypass(x+95,y-190,cap)
        note(x+185,y-195,'先供电，再接共地低阻信号。')
      }else if(row.type==='contact'){
        const n=c+1,j='J'+(30+c),r='R'+(100+c),up='R'+(110+c)
        begin('触点检测 '+num(n),route('SENSE'+n))
        put(j,x+330,y-110);tag(j+'.2',55)
        put(r,x+110,y-100);tag(r+'.1',60)
        connect(r+'.2',[[r+'.2',j+'.1']],[x+195,y-100])
        put(up,x+110,y-185);tags(up,65)
        bypass(x+310,y-185,'C'+(50+c))
        note(x+35,y-248,'仅接无源常开触点，闭合接地。')
      }else{
        const {i,logic}=c,n=i+1,j='J'+((logic?50:40)+i),r='R'+((logic?130:120)+i)
        begin((logic?'逻辑输出 ':'模拟输出 ')+num(n),logic?id('BIT'+n):'Z IN ≥ 1 MΩ')
        put(j,x+330,y-100);tag(j+'.2',55)
        put(r,x+115,y-90);tag(r+'.1',65)
        connect(r+'.2',[[r+'.2',j+'.1']],[x+195,y-90])
        if(logic){put('R'+(140+i),x+115,y-150);tags('R'+(140+i),65)}
      }
    }
    top-=row.height+15
  }
}
