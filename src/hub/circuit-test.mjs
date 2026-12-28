// Independent circuit check. No board model, footprint generator, planner pin
// tables or schematic net names are used as the connectivity oracle. Build
// each functional node from package pin numbers in the native D356 export.
// Require a bijection between those nodes and the exported nets, including
// passives and NC pads. Cross-check the actual C initializer, not its comments.
export class CircuitError extends Error {}
function check(ok,msg){
  if(!ok)throw new CircuitError('接口通路核对失败。'+msg)
}

function readIpc(text){
  check(text.includes('P  VER   IPC-D-356A')&&text.includes('P  UNITS  CUST 1'),'IPC 格式不符')
  const parts=new Map()
  for(const line of text.split(/\r?\n/)){
    if(line.startsWith('317')||line.startsWith('327')){
      const m=line.match(/^3[12]7(\S+)\s+([A-Z]+\d*)\s*-(\d*)\s+(?:D\d+)?PA0[01]X\s*(\d+)Y\s*(\d+)X/)
      check(m,'缺少位号或物理针号')
      const [,net,ref,no,x,y]=m
      if(ref==='VIA'){check(!no&&net!=='N/C','过孔记录有误');continue}
      if(!parts.has(ref))parts.set(ref,new Map())
      const pins=parts.get(ref)
      check(/^[1-9]\d*$/.test(no)&&!pins.has(+no),'重复或缺失焊盘 '+ref+'.'+no)
      pins.set(+no,{ref:ref+'.'+no,net,at:[x/1000,y/1000]})
    }else check(!line.trim()||/^(?:[CP] |367N\/C |078|089|378|389|999)/.test(line),'未知 IPC 记录')
  }
  return parts
}

function readBom(text){
  const lines=text.replace(/^\ufeff/,'').trimEnd().split(/\r?\n/)
  const header=lines.shift().split('\t')
  const find=k=>{
    const n=header.indexOf(k)
    check(n>=0&&header.lastIndexOf(k)===n,'BOM 缺列 '+k)
    return n
  }
  const col=find('Designator'),code=find('Manufacturer Part'),count=find('Quantity')
  const parts=new Map()
  for(const line of lines){
    const a=line.split('\t')
    const refs=a[col]?.split(',')
    check(a[code]&&refs?.length===Number(a[count]),'BOM 物料计数不符')
    for(const ref of refs){
      check(/^[A-Z]+\d+$/.test(ref)&&!parts.has(ref),'BOM 位号 '+ref)
      parts.set(ref,a[code])
    }
  }
  return parts
}

function readProgram(src){
  const text=src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,'')
  const read=k=>{
    const m=[...text.matchAll(new RegExp('^#define\\s+'+k+'\\s+(?:"([^"\\n]+)"|(\\d+)u)\\s*$','gm'))]
    check(m.length===1,'固件宏 '+k)
    return m[0][1]??Number(m[0][2])
  }
  const start=text.match(/static const Port port\[PORTS\]=\{([\s\S]*?)\};/)
  check(start,'未找到固件端口表')
  const rows=start[1].trim().split(/\r?\n/).map(line=>{
    const cells=line.match(/^\s*\{([A-Z0-9_]+)((?:,\d+){10})\},\s*$/)
    check(cells,'固件端口定义不完整')
    const [channel,slot,tx,rx,af,en,led,div,format,stop]=cells[2].slice(1).split(',').map(Number)
    return {mode:cells[1],channel,slot,tx,rx,af,en,led,div,format,stop}
  })
  check(rows.length===read('PORTS')&&rows.length>=1&&rows.length<=4,'固件端口数')
  return {read,rows}
}

// LQFP48 numbering is fixed. Exclude oscillator, debug, boot and power pins.
// USART1 on PA9/10 belongs to the host. PB3/4 are JTAG on F1 after reset.
const terminals=[10,11,12,13,14,15,16,17,29,30,31,32,33,34,37,38,18,19,20,39,40,41,42,43,45,46,21,22,25,26,27,28]
const gpio=p=>p===255?undefined:'P'+(p<16?'A':'B')+(p%16)
const names={CAN_BUS:'CAN',HALF:'RS-485',FULL:'RS-422',RS232:'RS-232',TTL:'TTL'}
const profileTypes={CAN_BUS:'can',HALF:'485',FULL:'422',RS232:'232',TTL:'uart'}
const cap='CC0603KRX7R9BB104',bias='RC0603FR-0710KL',light='LTST-C190KRKT'
const hundreds='RC0603FR-07100RL',limit='RC0603FR-072K2L',button='B3F-6020'
const header=n=>'TSW-10'+n+'-07-G-S'
const pinCode=(series,channel)=>({
  0:[12,11,4],2:[2,3,1],3:[26,27,4],4:[0,1,4]
})[channel]?.map((c,i)=>series==='103'&&i===2?0:c)

export function testCircuits(files,profile){
  const text=name=>{
    check(files[name],'缺 '+name)
    const b=files[name]
    return b.toString(b[0]===255&&b[1]===254?'utf16le':'utf8')
  }
  const devices=readIpc(text('native/test.ipc')),bom=readBom(text('native/bom.tsv'))
  const {read,rows}=readProgram(text('firmware/board.h'))
  check(!Object.hasOwn(profile,'external5V')||typeof profile.external5V==='boolean','独立供电配置不符')
  const split=profile.external5V===true
  const mcu=bom.get('U1'),series=mcu?.match(/^STM32F(030|072|103)C[8B]T6$/)?.[1]
  check(series&&mcu===read('MCU_NAME')&&mcu===profile.mcu,'主控不匹配')
  const basic=series==='030',f1=series==='103',hz=f1?72000000:48000000,pclk=f1?hz/2:hz
  check(read('TARGET_HZ')===hz&&read('HOST_DIV')===Math.round(hz/921600)&&read('F030')===+!f1,'主时钟或主机分频')
  check(read('MATCH_CODE')===profile.key&&read('IDLE_MS')===profile.idleMs&&read('RX_CAP')===profile.rxSize,'固件配置')
  check(rows.length===profile.ports.length,'固件端口数不符')
  const used=new Set(),asRole=new Map(),asNet=new Map(),passives=[]
  const groups=[]
  let group,pins=0,nc=0
  const section=(title,detail)=>{group={title,detail,probes:[]};groups.push(group)}
  const probe=(label,a,b,joined=true)=>group.probes.push({label,a,b,joined})
  function consume(ref,mpn,n){
    const pads=devices.get(ref)
    check(!used.has(ref)&&mpn&&bom.get(ref)===mpn&&pads?.size===n,ref+' 型号或焊盘数不符')
    used.add(ref)
    return Array.from({length:n},(_,i)=>{
      const p=pads.get(i+1)
      check(p,ref+' 缺少第 '+(i+1)+' 脚')
      return p
    })
  }
  const assign=(p,role)=>{
    pins++
    if(role==null){
      check(p.net==='N/C',p.ref+' 应空置')
      nc++
      return
    }
    check(p.net!=='N/C',p.ref+' 意外悬空')
    check(!asRole.has(role)||asRole.get(role)===p.net,p.ref+' 与 '+role+' 通路不符')
    check(!asNet.has(p.net)||asNet.get(p.net)===role,p.ref+' 连接了不同功能 '+role+' 与 '+asNet.get(p.net))
    asNet.set(p.net,role)
    asRole.set(role,p.net)
  }
  const fixed=(ref,mpn,...roles)=>consume(ref,mpn,roles.length).forEach((p,k)=>assign(p,roles[k]))
  // Board capacitors and resistors here have no polarity. The exporter may
  // reverse their pad numbers for a different routing or rotation.
  const twin=(ref,part,a,b)=>passives.push({pads:consume(ref,part,2),a,b})
  const C=(n,a,b='ground',code=cap)=>twin('C'+n,code,a,b)
  const R=(n,a,b,code=bias)=>twin('R'+n,code,a,b)
  const V='logic',G='ground',supply='switch-out',usb='usb',neg='d-',pos='d+'
  const external='jack-in',safe='diode-out',v3='bridge-regulator',brTx='bridge-tx',brRx='bridge-rx'
  const switchIn=split?safe:usb
  const die=Array(48).fill(null)
  const over=(n,role)=>{
    check(Number.isInteger(n)&&n>=1&&n<=48&&die[n-1]===null,'主控脚冲突 '+n)
    die[n-1]=role
    return 'U1.'+n
  }
  const use=(n,role)=>{
    check(![9,10,13,14,15,18,19,...(f1?[20]:[])].includes(n),'占用保留脚 '+role)
    return over(terminals[n],role)
  }
  for(const n of [1,9,24,48,...(basic?[]:[36])])over(n,V)
  for(const n of [8,23,47,...(basic?[]:[35])])over(n,G)
  for(const [n,role]of [[5,'osc-in'],[6,'osc-out'],[7,'reset'],[44,'boot'],[30,'pc-tx'],[31,'pc-rx'],[34,'dio'],[37,'dclk']])
    over(n,role)
  if(!basic){over(20,'mode');R(3,'mode',G)}
  fixed('J1','USB-B01',usb,neg,pos,G,G,G)
  fixed('U10','TPS22918DBVR',switchIn,G,switchIn,'rise',null,supply)
  fixed('U2','AP2112K-3.3TRG1',supply,G,supply,null,V)
  if(split){
    fixed('J4','B2B-XH-A(LF)(SN)',external,G)
    fixed('D5','B240A-13-F',safe,external) // pin 1 cathode, pin 2 anode
    fixed('U9','CH340N',pos,neg,G,null,usb,brTx,brRx,v3)
    fixed('U8','TXU0202DCUR',brTx,G,V,'pc-rx','pc-tx',V,usb,brRx)
    C(22,usb);C(23,v3);C(27,V);C(28,usb)
    for(const [n,line,rail] of [[10,'pc-tx',V],[11,'pc-rx',V],[12,brRx,usb],[13,brTx,usb]])
      R(n,line,rail,'RC0603FR-0747KL')
  }else fixed('U9','CH340N',pos,neg,G,null,V,'pc-rx','pc-tx',V)
  if(bom.get('D4')==='USBLC6-2SC6')fixed('D4','USBLC6-2SC6',neg,G,pos,pos,usb,neg)
  else fixed('D4','TPD2E2U06QDBZRQ1',neg,pos,G)
  fixed('J2',header(5),V,'dio','dclk',G,'reset')
  fixed('J3',header(2),V,'boot')
  fixed('Y1','X32258MOB4SI','osc-out',G,'osc-in',G)
  fixed('SW1',button,'reset',G)
  R(1,'reset',V);R(2,'boot',G)
  for(const n of [1,2,4,...(split?[]:[22,23]),...(basic?[]:[3])])C(n,V)
  C(5,V,G,f1?cap:'CC0603KRX7R9BB103')
  C(6,V,G,'CC0603KRX7R7BB105')
  C(7,V,G,'CC1206KKX7R8BB106')
  C(8,'reset')
  C(9,supply,G,'CC0805KKX7R8BB475')
  C(10,V,G,'CC0805KKX7R8BB475')
  C(11,'osc-in',G,'CC0603JRNPO9BN180')
  C(12,'osc-out',G,'CC0603JRNPO9BN180')
  C(24,usb);C(25,switchIn,G,'CC0603KRX7R7BB105');C(26,'rise',G,'CC0603KRX7R9BB102')
  section('USB 与供电',split?'J1 与 J4 共地，两个正极分开。断电裸板上 D5、U10、U8 和稳压器焊位不跨接。':
    '裸板上的开关和稳压器焊位不跨接。')
  if(split){
    probe('VBUS → USB 串口桥','J1.1','U9.5')
    probe('VBUS → 转换器 B 侧','J1.1','U8.7')
    probe('外接 5 V → D5 阳极','J4.1','D5.2')
    probe('外部输入共地','J4.2','J1.4')
    probe('D5 阴极 → 开关输入','D5.1','U10.1')
    probe('D5 阴极 → 开关使能','D5.1','U10.3')
    probe('转换器 A 侧','J2.1','U8.3')
    probe('转换器使能','J2.1','U8.6')
    probe('转换器地','J2.4','U8.2')
  }else probe('VBUS','J1.1','U10.1')
  probe('开关后 5 V','U10.6','U2.1')
  probe('3V3 参考','U2.5','J2.1')
  probe('共地','J1.4','J2.4')
  if(!split){
    probe('3V3 对地','J2.1','J2.4',false)
    probe('VBUS 对地','J1.1','J1.4',false)
  }
  probe('USB D−','J1.2','U9.2')
  probe('USB D+','J1.3','U9.1')
  probe('USB 两线','J1.2','J1.3',false)
  if(split){
    probe('USB 串口桥 TX → B2','U9.6','U8.1')
    probe('A2Y → PA10','U8.4','U1.31')
    probe('PA9 → A1','U1.30','U8.5')
    probe('B1Y → USB 串口桥 RX','U8.8','U9.7')
    // The independent anchors determine the actual pad number on each
    // non-polar part. IPC net names can be arbitrary and pads may rotate.
    const rails=[['VBUS',usb,'J1.1'],['EXT5V',external,'J4.1'],['VIN_SAFE',safe,'D5.1'],
      ['开关后 5 V',supply,'U10.6'],['3V3',V,'J2.1'],['USB_V3',v3,'U9.8'],['地',G,'J2.4']]
    const signals=[['TX1','pc-tx','U1.30'],['RX1','pc-rx','U1.31'],['BR_RX',brRx,'U9.7'],['BR_TX',brTx,'U9.6']]
    for(const [name,role,anchor] of [...rails,...signals]){
      for(const {pads:[p,q],a,b} of passives){
        if(!/^(C(9|2[234578])|R1[0-3])\./.test(p.ref)||a!==role&&b!==role)continue
        const end=p.net===asRole.get(role)?p:q
        probe(name+' → '+end.ref.split('.')[0],anchor,end.ref)
      }
    }
    for(const nodes of [rails,signals]){
      for(const [i,[name,,a]] of nodes.entries())for(const [other,,b] of nodes.slice(i+1))
        probe(name+' 对 '+other,a,b,false)
    }
  }else{
    probe('PC → PA10','U9.6','U1.31')
    probe('PA9 → PC','U1.30','U9.7')
  }
  section('启动与调试','J2 只取电压参考。启动跳帽和许可按键按当前版本核对。')
  probe('SWDIO','J2.2','U1.34')
  probe('SWCLK','J2.3','U1.37')
  probe('NRST','J2.5','U1.7')
  probe('BOOT0','J3.2','U1.44')
  probe('晶体输入','Y1.3','U1.5')
  probe('晶体输出','Y1.1','U1.6')
  const key=read('KEY'),run=read('RUN')
  check(gpio(key)===(profile.keyPin??undefined)&&gpio(run)===(profile.run??undefined),'固件按钮与许可指示')
  if(key!==255){
    const point=use(key,'arm')
    fixed('SW2',button,'arm',G);R(8,'arm',V)
    probe('许可键 '+gpio(key),'SW2.1',point)
  }
  if(run!==255){
    const point=use(run,'run')
    fixed('D1',light,'run','status');R(6,V,'status',limit)
    probe('许可灯 '+gpio(run),'D1.1',point)
  }
  let serial=0,can=255
  const active=new Set()
  for(const [index,d] of rows.entries()){
    const e=profile.ports[index],k=index+1,out='P'+k,mode=d.mode
    const h='J'+(10+k),u='U'+(10+k),v='U'+(20+k),j='J'+(20+k)
    const pin=(ref,no)=>ref+'.'+no
    const jack=no=>pin(h,no),chip=no=>pin(u,no)
    const ctl=mode==='CAN_BUS',logic=mode==='TTL'
    const slot=ctl?255:serial++
    const channel=ctl?0:d.channel,a=pinCode(series,channel)
    const gpioNames=['tx','rx','en','led']
    check(Object.hasOwn(names,mode)&&e.i===index&&e.type===profileTypes[mode]&&e.controller===(ctl?'can':channel)&&
      d.slot===slot&&d.channel===channel&&(ctl?channel===0:channel>0)&&
      !active.has(channel)&&a&&a[0]===d.tx&&a[1]===d.rx&&a[2]===d.af&&e.af===d.af&&
      gpioNames.every(n=>gpio(d[n])===(e[n]??undefined)),out+' 通道、收发脚或复用不符')
    check(!(basic&&channel!==2)&&!(f1&&channel===4),'主控缺少对应外设')
    active.add(channel)
    if(ctl){
      can=index
      const t=read('CAN_BTR'),prescaler=1+(t&1023),bs1=1+((t>>16)&15),bs2=1+((t>>20)&7)
      check(!d.div&&!d.format&&!d.stop&&t===e.timing.btr&&e.rate*(1+bs1+bs2)*prescaler===pclk&&
        1+((t>>24)&3)<=bs2&&t<0x40000000,'CAN 位时序')
    }else{
      const flags=({'8E1':5120,'8O1':5632,'8N1':0,'8N2':0})[e.format]
      check(flags!==undefined&&d.format===flags&&d.stop===(e.format==='8N2'?8192:0)&&d.div===Math.round(pclk/e.rate)&&
        Math.abs(pclk/d.div/e.rate-1)<=.015,out+' 串口参数')
    }
    const role=name=>out+'/'+name
    const tx=role('data-out'),rx=role('data-in'),lamp=role('lamp'),en=role('gate'),led=role('indicator')
    const txPin=use(d.tx,tx),rxPin=use(d.rx,rx)
    const gating=d.en!==255,enabled=gating?use(d.en,en):null
    const gate=ctl?e.part==='TCAN330DR':logic?e.part==='TXU0101DBVR':true
    check(gating===gate&&(!logic||gate===!!e.txHiZ)&&(!ctl||gate===e.hwSilent),out+' 许可脚配置')
    const c=k*10+21
    const known=bom.get(u)??'3V3'
    check(known===e.part,out+' 实装料号与程序不同')
    // Independent limits from the TI switching tables. Typical rise times
    // alone must never pass a guaranteed lower-bound request.
    if(e.cmV!=null||e.edgeNs!=null||e.slowEdge!=null){
      const minNs={THVD1410DR:250,THVD1450DR:1,THVD2410DR:240,THVD2450DR:0,THVD1452DR:1,SN65HVD1470DR:100}
      check(Object.hasOwn(minNs,known)&&minNs[known]>=Math.max(e.slowEdge?100:0,e.edgeNs??0),out+' 差分驱动边沿条件')
      if(e.cmV!=null)check(mode==='HALF'&&e.cmV>0&&e.cmV<=(known.startsWith('THVD24')?25:15),out+' 收发器共模输入条件')
    }
    const title=out+(e.peer?' · '+e.peer:'')+' · '+names[mode]+' · '+h
    const enable=ctl?gate?'S 上拉，默认静默':'无 S 脚，控制器只听':mode==='HALF'?'DE 和 /RE 共控，默认接收':
      mode==='FULL'?'DE 下拉，接收常开':mode==='RS232'?'/FORCEOFF 下拉，接收常开':
        gate?'TX 受 OE 控制，默认高阻，RX 常开':'TX 需断开跳帽才物理隔离'
    section(title,(known==='3V3'?'3.3 V 直连':known)+' · '+(ctl?'bxCAN':'USART'+channel)+' · '+e.speed+' · '+enable+'。')
    const lines=ctl?['L','H']:mode==='HALF'?['A','B']:mode==='FULL'?['Y','Z','B','A']:
      logic&&devices.get(h)?.size===4?['TX','RX','REF']:['TX','RX']
    check([...lines,'GND'].join('/')===e.wires.join('/'),out+' 外部针序')
    const connector=e.connector==='screw'?'JL102-3500'+(lines.length+1)+'G01':header(lines.length+1)
    fixed(h,connector,...lines.map(role),G)
    let driver,receiver,control
    const txTitle='发 '+gpio(d.tx),rxTitle='收 '+gpio(d.rx)
    const txInput=n=>{driver=chip(n)}
    const rxOutput=n=>{receiver=chip(n)}
    const gateInput=n=>{control=chip(n)}
    if(!logic){
      C(c,V)
      R(70+k,tx,V)
      if(gating)R(30+k,en,ctl?V:G)
    }
    if(ctl||mode==='HALF'||mode==='FULL'){
      if(ctl){
        check(['TCAN330DR','TCAN332DR'].includes(known),'CAN 型号')
        fixed(u,known,tx,G,V,rx,gate?G:null,role('L'),role('H'),gate?en:null)
        fixed('D'+(20+k),'ESD2CAN24DBZRQ1',role('L'),role('H'),G)
        txInput(1);rxOutput(4)
        if(gate)gateInput(8)
      }else if(mode==='HALF'){
        check(['THVD1450DR','THVD2450DR'].includes(known)||['THVD1410DR','THVD2410DR'].includes(known)&&e.rate<=500000,'半双工型号或速率')
        fixed(u,known,rx,en,en,tx,G,role('A'),role('B'),V)
        txInput(4);rxOutput(1);gateInput(3)
      }else{
        check(known==='THVD1452DR'||known==='SN65HVD1470DR'&&e.rate<=400000,'全双工型号或速率')
        fixed(u,known,null,rx,G,en,tx,G,G,null,role('Y'),role('Z'),role('B'),role('A'),V,V)
        txInput(5);rxOutput(2);gateInput(4)
      }
      const first=mode==='FULL'?9:6
      lines.forEach((line,i)=>probe(line+' 端子',jack(i+1),chip(first+i)))
      if(e.term){
        const l=lines.length
        fixed(j,header(2),role(lines[l-2]),role('join'))
        const ohms=e.terminationOhm??120
        check(ohms===120||ohms===100&&mode==='FULL','接收端阻值和制式不匹配')
        fixed('R'+(40+k),ohms===100?'PS06W2F1000T5E':'RC1206FR-07120RL',role('join'),role(lines[l-1]))
        probe('端接分支',jack(l-1),pin(j,1))
        probe('端接电阻',pin(j,2),pin('R'+(40+k),1))
      }
      if(mode==='FULL')probe('接收差分对',jack(3),jack(4),false)
    }else if(mode==='RS232'){
      check(known==='TRSF3221EIPWR'||known==='TRS3221EIPWR'&&e.rate<=250000,'RS-232 型号或速率')
      const [a,b,c1,d1,vp,vm]=['C1+','C1-','C2+','C2-','V+','V-'].map(role)
      fixed(u,known,G,a,vp,b,c1,d1,vm,role('RX'),rx,null,tx,V,role('TX'),G,V,en)
      C(c+1,a,b);C(c+2,c1,d1);C(c+3,vp);C(c+4,vm)
      txInput(11);rxOutput(9);gateInput(16)
      probe('TX 发出',chip(13),jack(1))
      probe('RX 进入',jack(2),chip(8))
      probe('电荷泵正负轨',chip(3),chip(7),false)
    }else{
      const ext=lines.length===3,ref=ext?role('REF'):V,buffer=bom.has(u)
      const from=buffer?role('buffer'):tx,to=ext?role('input'):rx,launch=role('link')
      check(ext===(e.level!==3.3||e.targetRef===true)&&buffer===(gate||ext),'逻辑电平转换与针序不符')
      R(30+k,tx,V)
      fixed('R'+(50+k),hundreds,from,launch)
      fixed('R'+(60+k),hundreds,to,role('RX'))
      fixed(j,header(2),launch,role('TX'))
      if(buffer){
        C(c,V);C(c+1,ref)
        R(70+k,to,ref,'RC0603FR-0747KL')
      }
      if(gate){
        fixed(u,'TXU0101DBVR',V,G,tx,from,en,ref)
        R(80+k,en,G)
        txInput(3);gateInput(5)
        if(ext){
          fixed(v,'TXU0101DBVR',ref,G,to,rx,ref,V)
          C(c+2,ref);C(c+3,V)
          receiver=pin(v,4)
          probe('接收常开',jack(3),pin(v,5))
        }
      }else if(ext){
        fixed(u,'TXU0202DCUR',to,G,V,rx,tx,V,ref,from)
        txInput(5);rxOutput(4)
      }
      const txR='R'+(50+k),rxR='R'+(60+k)
      if(!driver)driver=pin(txR,1)
      else probe('发送缓冲',chip(gate?4:8),pin(txR,1))
      if(!receiver)receiver=pin(rxR,1)
      else probe('接收输入',pin(rxR,1),gate?pin(v,3):chip(1))
      probe('TX 跳帽前',pin(txR,2),pin(j,1))
      probe('TX 跳帽后',pin(j,2),jack(1))
      probe('RX 端子',jack(2),pin(rxR,2))
      probe('空跳帽两端',pin(j,1),pin(j,2),false)
      if(ext){
        probe('目标参考',jack(3),chip(gate?6:7))
        probe('REF 对 3V3',jack(3),'J2.1',false)
      }
    }
    probe(txTitle,txPin,driver)
    probe(rxTitle,receiver,rxPin)
    if(gating)probe('控制 '+gpio(d.en),enabled,control)
    probe(lines[0]+' 与 '+lines[1],jack(1),jack(2),false)
    probe('板地',jack(lines.length+1),'J2.4')
    if(d.led!==255){
      const lampPin=use(d.led,lamp)
      fixed('D'+(10+k),light,lamp,led)
      R(20+k,V,led,limit)
      probe('活动灯 '+gpio(d.led),lampPin,pin('D'+(10+k),1))
    }
  }
  check(read('CAN_INDEX')===can&&read('HAS_CAN')===+(can!==255)&&read('SERIALS')===serial,'固件通道统计')
  fixed('U1',mcu,...die)
  for(const {pads:[p,q],a,b}of passives){
    check(asRole.has(a)&&asRole.has(b),'未定义 '+p.ref+' 的电路节点')
    if(p.net===asRole.get(a)){assign(p,a);assign(q,b)}
    else{assign(p,b);assign(q,a)}
  }
  check(used.size===devices.size&&used.size===bom.size,'存在未审核的器件或位号')
  const map=new Map([...devices.values()].flatMap(row=>[...row.values()].map(p=>[p.ref,p])))
  const all=groups.flatMap(g=>g.probes)
  for(const p of all){
    const a=map.get(p.a),b=map.get(p.b)
    check(a&&b&&a.ref!==b.ref&&a.net!=='N/C'&&b.net!=='N/C'&&(a.net===b.net)===p.joined,'探针对 '+p.label)
  }
  const stats={parts:used.size,pins,nets:asNet.size,nc,ports:rows.length,joined:all.filter(p=>p.joined).length,separate:all.filter(p=>!p.joined).length}
  return {stats,groups,map}
}
