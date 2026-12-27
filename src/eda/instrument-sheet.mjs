// 按已选器件组织图页。分区内部用实线，跨区以同名 NET 对接。
import {adcLabel,frameSize,scaleLabel} from '../input-channels.mjs'
export function instrumentSheet(board,tools){
  const {put,tag,connect,pen,frame,text,earth,ink,muted,accent}=tools
  const get=ref=>board.components.find(c=>c.ref===ref)
  const cpu=get('U1'),sensor=get('U2'),logging=get('U3'),fan=get('U4'),externalAdc=!!get('U5')
  const ports=board.components.filter(c=>c.kind==='header')
  const wired=!!get('U6')
  const humidity=sensor?.kind==='humidity'
  const inputs=board.components.filter(c=>/^J1[1-4]$/.test(c.ref)).length
  const scales=Array.from({length:inputs},(_,i)=>get('J1'+(i+1)))
  const bytes=frameSize({inputs,rangesV:scales.map(p=>p.rangeV),signals:scales.some(p=>p.currentMa)||undefined})
  const sections=[]
  const add=(name,badge,foot,draw)=>sections.push({name,badge,foot,draw})
  const tags=(c,len=60)=>c.pads.forEach(p=>tag(c.ref+'.'+p.number,len))
  add('主控与供电',cpu.value,'U1 由 USB-C 供电。5V 引脚悬空，所有信号使用 3.3 V 逻辑。',({place,join})=>{
    place('U1',210,0);place('C1',465,25)
    for(const p of cpu.pads)if(!['2','3'].includes(p.number))tag('U1.'+p.number,75)
    join('U1.2',[['U1.2',[375,40],[375,65],'C1.2']],[412,65])
    join('U1.3',[['U1.3',[415,20],[415,-15],'C1.1']],[360,20])
  })
  if(sensor)add(humidity?'板载温湿度':'单总线测温',humidity?'I²C   /   0x38':'1-Wire   /   '+(inputs===4&&!externalAdc?wired?'D9':'D6':'D3'),
    humidity?'U2 网格面朝板图下方。R1、R2 为总线唯一一组上拉。':'平面朝板图下方，中脚向平面侧预弯。使用三线供电。',({place,join,p,ground})=>{
      place('U2',480,0);place('C2',85,0)
      const high=humidity?'U2.1':'U2.3',low=humidity?'U2.3':'U2.1'
      const res=humidity?['R1','R2']:['R3']
      const rail=[['C2.1',[85,70],[170,70],high]]
      let start=[170,70]
      for(const [i,ref] of res.entries()){
        const y=humidity?20-i*40:0
        place(ref,240,y)
        rail.push([start,[170,y],ref+'.1'])
        start=[170,y]
        join(ref+'.2',[[ref+'.2',humidity&&i?'U2.4':'U2.2']],[345,y])
      }
      join(high,rail,[330,70])
      join(low,[['C2.2',[85,-70],[170,-70],low]],[325,-70])
      ground(170,-70)
    })
  if(logging)add('非易失记录',logging.value+'   /   0x50',
    'A0、A1、A2 固定为低电平。WP 接地允许写入，数据按 '+bytes+' 字节对齐。',({place,join,ground})=>{
      place('U3',230,0);place('C3',535,0)
      join('U3.1',[['U3.1',[90,60],[90,20],[90,-20],[90,-60],'U3.7'],['U3.2',[90,20]],['U3.3',[90,-20]]],[110,60])
      ground(90,-60)
      const supply=[['U3.8',[490,60],[535,60],'C3.1']]
      if(!humidity){
        for(const [i,ref] of ['R1','R2'].entries()){
          const y=20-i*40
          place(ref,420,y)
          join(ref+'.2',[[ref+'.2','U3.'+(5+i)]],[340,y])
          supply.push([[490,y+40],[490,y],ref+'.1'])
        }
      }else{tag('U3.5',90);tag('U3.6',90)}
      join('U3.8',supply,[360,60])
      join('U3.4',[['U3.4',[455,-60],[535,-60],'C3.2']],[355,-60])
      ground(455,-60)
    })
  if(externalAdc)add('四通道模数转换','MCP3204   /   SPI    ·    12 bit',
    'VREF 与 VDD 同接 3.3 V，R6 使上电时片选无效。模拟输入按 CH0 至 CH3 逐路读取。',({place,join,ground})=>{
      place('U5',220,0);place('R7',420,30);place('R6',500,-10);place('C6',565,0)
      for(let n=1;n<=7;n++)tag('U5.'+n,85)
      for(const n of [9,11])tag('U5.'+n,90)
      join('U5.10',[['U5.10','R7.2']],[360,-10])
      join('U5.8',[['U5.8','R6.2']],[365,-50])
      join('U5.14',[['U5.14',[350,70],'R7.1',[500,70],[565,70],'C6.1'],
        ['U5.13',[350,50],[350,70]],[[500,70],'R6.1']],[380,70])
      join('U5.12',[['U5.12',[425,-70],[565,-70],'C6.2']],[480,-70])
      ground(425,-70)
    })
  for(const n of [1,2,3,4]){
    const port=get('J1'+n)
    if(!port)continue
    const upper='R'+n+'1',lower='R'+n+'2',cap='C1'+n
    if(port.currentMa){
      add('直流电流采集  '+String(n).padStart(2,'0'),scaleLabel(port.currentMa)+'    /    ADC'+n+'   /   '+adcLabel({externalAdc},n),
        lower+' 为采样电阻，'+upper+' 与 '+cap+' 滤波。仅接共地有源电流信号，禁止接电压源。',({place,join,ground})=>{
          place(port.ref,80,0);place(lower,235,0);place(upper,345,55);place(cap,485,0)
          join(port.ref+'.1',[[port.ref+'.1',[235,55],upper+'.1'],[[235,55],lower+'.1']],[165,55])
          join(upper+'.2',[[upper+'.2',[485,55],cap+'.1']],[430,55])
          join(port.ref+'.2',[[port.ref+'.2',[235,-55],[485,-55],cap+'.2'],[[235,-55],lower+'.2']],[340,-55])
          ground(235,-55)
        })
      continue
    }
    add('直流电压采集  '+String(n).padStart(2,'0'),(port.rangeV?'0–'+port.rangeV+' V    /    ':'')+'ADC'+n+'   /   '+adcLabel({externalAdc},n),
      '低阻信号源，输入与载板共地。滤波电容靠近 ADC，禁止负压和带电回灌。',({place,join,ground})=>{
        place(port.ref,80,0);place(upper,240,55);place(lower,340,0);place(cap,475,0)
        join(port.ref+'.1',[[port.ref+'.1',upper+'.1']],[170,55])
        join(upper+'.2',[[upper+'.2',[340,55],[475,55],cap+'.1'],[[340,55],lower+'.1']],[415,55])
        join(port.ref+'.2',[[port.ref+'.2',[340,-55],[475,-55],cap+'.2'],[[340,-55],lower+'.2']],[230,-55])
        ground(340,-55)
      })
  }
  if(fan){
    add('两线风扇低侧开关','D10   /   CH 1',
      'R5 默认下拉。COM 接外供正极。未使用输入接地，输出悬空。',({place,join,ground})=>{
        place('U4',330,0);place('R5',80,0)
        join('U4.1',[['U4.1',[80,70],'R5.1']],[165,70])
        const g=[['R5.2',[80,-70],[185,-70],'U4.8']]
        for(let i=7;i>=2;i--){
          const y=90-20*i
          g.push([[185,y-20],[185,y],'U4.'+i])
        }
        join('U4.8',g,[125,-70]);ground(185,-70)
        tag('U4.16',105);tag('U4.9',105)
      })
    add('风扇电源与输出','J4   /   5 V IN      J5   /   OUT',
      'J4 接外部限流稳压 5 V，共地。J5 的受控负极不可另接地。核对 C5 极性。',({place,join,ground})=>{
        place('J4',85,0);place('C4',235,0);place('C5',345,0);place('J5',520,0)
        join('J4.1',[['J4.1',[235,55],[345,55],'J5.1'],[[235,55],'C4.1'],[[345,55],'C5.1']],[195,55])
        join('J4.2',[['J4.2',[235,-55],[345,-55],'C5.2'],[[235,-55],'C4.2']],[190,-55])
        ground(235,-55);tag('J5.2',85)
      })
  }
  if(wired){
    add('半双工收发与方向控制','RS-485    /    UART0    /    3V3',
      'D6 发，D7 收，D8 控制方向。R8 使上电默认接收。R9 在发送时保持 RX 高电平。',({place,join,ground})=>{
        place('U6',335,0);place('C7',535,0);place('R9',120,65);place('R8',120,5)
        join('U6.1',[['R9.2','U6.1']],[210,65])
        join('U6.2',[['U6.2',[230,25],[230,5],[230,-15],'U6.3'],['R8.1',[230,5]]],[195,5])
        tag('R9.1',55);tag('U6.4',95)
        join('R8.2',[['R8.2',[40,5],[40,-55]]],[60,5])
        ground(40,-55)
        join('U6.8',[['U6.8',[535,65],'C7.1']],[465,65])
        join('U6.5',[['U6.5',[475,-65],[535,-65],'C7.2']],[445,-65])
        ground(475,-65);tag('U6.6',85);tag('U6.7',85)
      })
    const term=!!get('R50'),bridge=!!get('J7')
    add('总线端口与端接',bridge?'J7    /    120 Ω':term?'120 Ω    /    END':'NO TERM',
      'J6 从 1 脚起为 B 反相、A 同相、信号地。'+(bridge?'只在物理末端短接 J7。':term?'固定端接，仅装在总线物理末端。':'无端接，仅作中间节点。'),
      ({place,join,ground,write})=>{
        place('J6',80,0)
        join('J6.3',[['J6.3',[180,-65]]],[160,-65]);ground(180,-65)
        if(!term){
          tag('J6.1',95);tag('J6.2',95)
          write(285,55,'1    B−     反相     /     D0',13,ink,true)
          write(285,15,'2    A+     同相     /     D1',13,ink,true)
          write(285,-25,'3    0V     信号地   /     GND',13,ink,true)
          write(285,-65,'非隔离端口，禁止接入电源。',12,accent,true)
          return
        }
        place('R50',380,0);place('R51',510,0)
        join('J6.1',[['J6.1',[380,65],[510,65],'R51.2'],[[380,65],'R50.2']],[185,65])
        const low=[['R50.1',[380,-65],[510,-65],'R51.1']]
        if(bridge){
          place('J7',285,-30)
          join('J6.2',[['J6.2','J7.1']],[180,0])
          low.push(['J7.2',[210,-60],[210,-90],[380,-90],[380,-65]])
          join('R50.1',low,[300,-90])
        }else{
          low.push(['J6.2',[240,0],[240,-65],[380,-65]])
          join('R50.1',low,[190,0])
        }
      })
  }
  if(ports.length){
    const pull=!humidity&&!logging
    add('外接模块接口','I²C   /   100 kHz','按网名接 3.3 V 模块。检查针序，拆除各模块自带的上拉电阻。',({place,join,write})=>{
      if(pull){
        place('R1',105,35);place('R2',105,-35)
        join('R1.1',[['R1.1',[35,35],[35,-35],'R2.1']],[43,35])
        tag('R1.2',50);tag('R2.2',50)
      }
      const left=pull?210:10,dx=(600-left)/ports.length
      for(const [index,c] of ports.entries()){
        const x=5*Math.round((left+(index+.5)*dx+35)/5)
        place(c.ref,x,0);tags(c,45)
        write(x-40,-70,c.address+'  ·  '+({J1:'显示',J2:'时钟',J3:'照度'})[c.ref],11,accent,true)
      }
    })
  }
  if(sections.length%2){
    add('引脚与接口索引','U1   /   TOP VIEW','同名网络跨区相连。NC 为刻意留空的引脚。所有连接以脚号为准。',({write,line})=>{
      const pins=cpu.pads.filter(p=>p.net)
      for(let k=0;k<2;k++){
        const x=32+k*294
        write(x,76,'脚号',11,muted);write(x+56,76,'引脚',11,muted);write(x+170,76,'网络',11,muted)
        line([[x,61],[x+248,61]])
      }
      const count=Math.max(5,Math.ceil(pins.length/2))
      pins.forEach((p,i)=>{
        const x=32+Math.floor(i/count)*294,y=40-(count>5?20:27)*(i%count)
        write(x,y,p.number,12,muted);write(x+56,y,p.name,12,ink,true);write(x+170,y,p.net,12,accent,true)
      })
    })
  }
  const W=1300,H=110+Math.ceil(sections.length/2)*325
  frame(0,H,W,0,true)
  pen([[22,H-22],[22,H-54]],accent,5)
  const quantities=[scales.some(p=>p.currentMa)?'电流':'',scales.some(p=>!p.currentMa)?'电压':'']
  const kind=[sensor?(humidity?'温湿度':'温度'):'',...quantities,wired?'RS-485':'',get('J3')?'照度':'',logging?'记录':'',fan?'温控':''].filter(Boolean)
  text(40,H-37,'愿板   /   '+kind.join(' · ')+' 采集系统',21,ink,true)
  text(W-22,H-27,'WISHPCB     /     '+cpu.value.toUpperCase(),13,accent,true,'RIGHT_MIDDLE')
  text(W-22,H-48,board.widthMm+' × '+board.heightMm+' mm     ·     2 层     ·     '+board.components.length+' 个器件',11,muted,false,'RIGHT_MIDDLE')
  for(const [i,{name,badge,foot,draw}] of sections.entries()){
    const X=20+i%2*640,Y=H-240-Math.floor(i/2)*325
    const p=(x,y)=>[X+x,Y+y]
    const point=q=>Array.isArray(q)?p(...q):q
    const write=(x,y,...args)=>text(X+x,Y+y,...args)
    const line=points=>pen(points.map(point))
    frame(X,Y+165,X+620,Y-140)
    write(20,144,String(i+1).padStart(2,'0'),14,accent,true)
    write(54,144,name,15,ink,true)
    write(598,144,badge,11,muted,false,'RIGHT_MIDDLE')
    line([[20,125],[600,125]])
    write(20,-117,foot,11,muted)
    draw({p,write,line,place:(ref,x,y)=>put(ref,X+x,Y+y),ground:(x,y)=>earth(X+x,Y+y),
      join:(key,paths,[x,y,align])=>connect(key,paths.map(path=>path.map(point)),[X+x,Y+y,align])})
  }
  text(22,25,'USB-C   /   3V3      ·      顶视插装      ·      上电前检查短路、极性与模块方向',11,muted)
  text(W-22,25,'P1      /      01',11,accent,true,'RIGHT_MIDDLE')
}
