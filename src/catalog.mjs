// 价格单位为分。外设采用 3.3 V I²C 线束，金额含线束，不代表实时采购报价。
export const features = {
  temperature:'温湿度', light:'光照', pressure:'气压', motion:'姿态',
  display:'OLED 显示', clock:'实时时钟', ambient:'明暗感应', led:'红色指示灯', button:'按键',thermometer:'板载测温',
  pullups:'I²C 板载上拉'
}
export const controllers = {
  panel: {name:'按键灯板',price:12,wifi:false},
  lm393: {name:'LM393P',price:145,pins:8,wifi:false},
  tlc555: {name:'TLC555CP',price:395,pins:4,wifi:false},
  esp32c3: {name:'ESP32-C3 SuperMini', price:1180, pins:8, wifi:true},
  xiao: {name:'Seeed XIAO RP2040', price:3250, pins:7, wifi:false},
  passive: {name:'I2C IN', price:15, wifi:false}
}
export const modules = {
  SHT30:  {functions:['temperature'], address:'0x44', price:795, ma:10, setting:'ADDR 接低'},
  AHT20:  {functions:['temperature'], address:'0x38', price:475, ma:10, setting:'固定地址'},
  BME280: {functions:['temperature','pressure'], address:'0x76', price:1195, ma:10, setting:'CSB 接高、SDO 接低'},
  BMP280: {functions:['pressure'], address:'0x76', price:525, ma:10, setting:'CSB 接高、SDO 接低'},
  BH1750: {functions:['light'], address:'0x23', price:495, ma:10, setting:'ADDR 接低'},
  MPU6050:{functions:['motion'], address:'0x68', price:830, ma:10, setting:'AD0 接低'},
  SSD1306:{functions:['display'], address:'0x3C', price:980, ma:35, setting:'128×64，SA0 接低'},
  DS3231: {functions:['clock'], address:'0x68', price:720, ma:10, setting:'固定地址，选无充电电路模块'}
}
// 3.3 V ±5%，红灯 Vf 下限按 1.8 V，电阻按 ±5%。从 E24 取满足上限的最小值。
export function ledDesign(maxMa=4){
  const ohms=[470,510,560,620,680,750,820,910,1000,1100,1200,1300,1500,1600,1800,2000,2200,2400,2700,3000,3300,3600]
    .find(r=>(3465-1800)/(.95*r)<=maxMa)
  if(!ohms)throw new RangeError('指示灯电流上限过低')
  return {ohms,maxMa,nominal:1300/ohms,worst:1665/(.95*ohms),powerMw:1.665**2*1000/(.95*ohms)}
}

export const bus = ['GND','3V3','SDA','SCL']
const pad = (n,name,net,x,y) => ({number:String(n),name,net,x,y,drill:1,diameter:1.75})
function part(ref,kind,value,footprint,width,height,pads,locked) {
  return {ref,kind,value,footprint,locked,x:0,y:0,body:{x:-width/2,y:-height/2,width,height},pads}
}
function header(ref,name,address,locked) {
  const c = part(ref,ref==='J0'?'upstream':'header',name,'PinHeader-1x04-P2.54',2.54,10.16,
    bus.map((net,i)=>pad(i+1,net,net,0,i*2.54-3.81)),locked)
  if(address)c.address=address
  return c
}

function controller(spec,hasBus) {
  const model = controllers[spec.controller]
  if(spec.controller==='passive')return header('J0',model.name,null,true)
  const xiao=spec.controller==='xiao'
  // 顶视 USB 向上。右排、左排分别自上至下编号。
  const right = xiao ? ['5V','GND','3V3','GPIO3','GPIO4','GPIO2','GPIO1']
    : ['5V','GND','3V3','GPIO4','GPIO3','GPIO2','GPIO1','GPIO0']
  const left = (xiao?[26,27,28,29,6,7,0]:[5,6,7,8,9,10,20,21]).map(n=>'GPIO'+n)
  const nets = {GND:'GND'}
  if(hasBus)Object.assign(nets,{'3V3':'3V3',[xiao?'GPIO6':'GPIO4']:'SDA',[xiao?'GPIO7':'GPIO3']:'SCL'})
  if(spec.ambient){
    nets['3V3']='3V3'
    nets[xiao?'GPIO28':'GPIO0']='LIGHT_ADC'
  }
  if(spec.led)nets[xiao?'GPIO26':'GPIO5']='LED_OUT'
  if(spec.button)nets[xiao?'GPIO27':'GPIO6']='KEY'
  if(spec.thermometer){
    nets['3V3']='3V3'
    nets[xiao?'GPIO4':'GPIO1']='ONEWIRE'
  }
  const pads = [...right,...left].map((name,i)=>pad(i+1,name,nets[name]??null,
    i<right.length?7.62:-7.62,(xiao?-7.62:-8.25)+(i%right.length)*2.54))
  return part('U1','controller',model.name,xiao?'XIAO-2x07-P2.54-W15.24':'SuperMini-2x08-P2.54-W15.24',
    xiao?17.8:18,xiao?21:22.5,pads,true)
}

// 按覆盖集合枚举，任何候选都必须满足所有功能与指定型号，改版继承已选模块。
export function combinations(spec,previous) {
  const old=previous?.components.filter(c=>/^J[1-9]/.test(c.ref))??[]
  const needs=Object.keys(features).filter(k=>spec[k]&&!['led','button','ambient','thermometer','pullups'].includes(k))
  const keep=old.filter(c=>modules[c.value].functions.every(k=>needs.includes(k)))
  const required=new Set([...keep.map(c=>c.value),...spec.models])
  const options=[]
  function visit(names) {
    const missing=needs.find(k=>!names.some(n=>modules[n].functions.includes(k)))
    if(!missing){ options.push(names);return }
    for(const [name,m] of Object.entries(modules)) {
      if(m.functions.includes(missing)&&m.functions.every(k=>needs.includes(k)))visit([...names,name])
    }
  }
  visit([...required])
  return options
}

export function materialize(spec,names,previous,{modern=false}={}) {
  const parts=[controller(spec,names.length>0)]
  const old=previous?.components??[]
  const used=new Set(old.map(c=>c.ref))
  let next=1
  const lock=(c)=>!previous || (c?.locked??c?.ref==='J1')
  for(const name of names){
    const before=old.find(c=>c.value===name)
    while(used.has('J'+next))next++
    const ref=before?.ref??'J'+next++
    const shift=name==='MPU6050'&&names.includes('DS3231')&&before?.locked!==true
    const address=shift?'0x69':before?.address??modules[name].address
    parts.push(header(ref,name,address,lock(before)))
  }
  const discrete=(ref,kind,value,footprint,w,h,pitch,labels,nets)=>{
    parts.push(part(ref,kind,value,footprint,w,h,
      labels.map((s,i)=>pad(i+1,s,nets[i],(i-.5)*pitch,0)),lock(old.find(c=>c.ref===ref))))
  }
  if(spec.led) {
    discrete('R1','resistor',ledDesign(spec.ledMaxMa).ohms+'R','Axial-P7.62',9.6,2.8,7.62,['1','2'],['LED_OUT','LED_A'])
    discrete('D1','led','RED','LED-D3-P2.54',4.5,4,2.54,['K','A'],['GND','LED_A'])
  }
  if(spec.button)discrete('SW1','button','KEY','SW-NO-2P-P6.5',8.5,6,6.5,['1','2'],['KEY','GND'])
  if(spec.ambient){
    discrete('R2','photoresistor','GL5528','LDR-D5-P3.4',5.8,5.8,3.4,['1','2'],['3V3','LDR_DIV'])
    discrete('R3','resistor','4K7','Axial-P7.62',9.6,2.8,7.62,['1','2'],['LDR_DIV','LIGHT_ADC'])
    discrete('R4','resistor','10K','Axial-P7.62',9.6,2.8,7.62,['1','2'],['LIGHT_ADC','GND'])
    discrete('C1','capacitor','100nF','Ceramic-P5.08',7,3.5,5.08,['1','2'],['LIGHT_ADC','GND'])
    // XIAO 的 ADC 在左排。把通孔封装的引脚沿 Y 排列，给板边的滤波电容留出空间。
    const prior=old.find(c=>c.ref==='C1')
    if(prior?.pitchAxis==='y'||(!prior&&modern&&spec.controller==='xiao')){
      const c=parts.at(-1)
      c.footprint+='-V'
      c.pitchAxis='y'
      c.body={x:-1.7,y:-3.5,width:3.4,height:7}
      for(const p of c.pads){p.y=p.x;p.x=0}
    }
  }
  if(spec.thermometer){
    // TO-92 平面朝向板图下方。中间 DQ 引脚向平面侧预弯 1.27 mm，给钻孔留足焊环。
    const sensor=part('U2','thermometer','DS18B20+','TO-92-3-Staggered-P1.27',5.8,5.2,
      [['GND','GND',-1.27,0],['DQ','ONEWIRE',0,1.27],['VDD','3V3',1.27,0]].map(
        ([key,net,x,y],i)=>({...pad(i+1,key,net,x,y),drill:.85,diameter:1.4})),lock(old.find(c=>c.ref==='U2')))
    parts.push(sensor)
    discrete('R5','resistor','4K7','Axial-P7.62-RL',9.6,2.8,-7.62,['1','2'],['3V3','ONEWIRE'])
    discrete('C2','capacitor','100nF','Ceramic-P5.08-RL',7,3.5,-5.08,['1','2'],['3V3','GND'])
  }
  if(spec.pullups){
    for(const [ref,net] of [['R6','SDA'],['R7','SCL']])
      discrete(ref,'resistor','4K7','Axial-P7.62-RL',9.6,2.8,-7.62,['1','2'],['3V3',net])
    const cap=part('C3','capacitor','100nF','Ceramic-P5.08-VR',3.4,7,
      [pad(1,'1','3V3',0,2.54),pad(2,'2','GND',0,-2.54)],lock(old.find(c=>c.ref==='C3')))
    cap.pitchAxis='y'
    parts.push(cap)
  }
  for(const c of parts) {
    if(c.kind==='header')c.features=modules[c.value].functions.slice()
    if(['resistor','led','button'].includes(c.kind))c.features=[c.kind==='button'?'button':'led']
    if(['R2','R3','R4','C1'].includes(c.ref))c.features=['ambient']
    if(['U2','R5','C2'].includes(c.ref))c.features=['thermometer']
    if(['R6','R7','C3'].includes(c.ref))c.features=['pullups']
    if(c.features?.length===1)c.feature=c.features[0]
  }
  return parts
}

export function costSheet(spec,parts) {
  const rows=[]
  for(const c of parts){
    const ref=c.ref
    if(ref==='U1'){
      const u=controllers[spec.controller]
      rows.push([ref,u.name+'（带排针）',1,u.price],['U1 座','单排母座 1×'+u.pins+' · 2.54 mm',2,35])
    } else if(ref.startsWith('J')){
      rows.push([ref,'直排针 1×4 · 2.54 mm',1,15])
      if(ref!=='J0')rows.push([ref+' 外接',c.value+' 模块及连接线',1,modules[c.value].price])
    } else if(ref==='R1')rows.push([ref,'小型轴向电阻 '+ledDesign(spec.ledMaxMa).ohms+' Ω ≥1/8 W · 本体长 ≤4.2 mm · 跨距 7.62 mm',1,4])
    else if(ref==='U2')rows.push([ref,'DS18B20+ 数字温度计 · TO-92 · 参考 C9753',1,2190])
    else if(ref==='R2')rows.push([ref,'GL5528 光敏电阻 · 3.4 mm · 参考 C10081',1,35])
    else if(['R3','R4','R5','R6','R7'].includes(ref))rows.push([ref,'小型轴向电阻 '+(ref==='R4'?'10':'4.7')+' kΩ 1% · 本体长 ≤4.2 mm · 跨距 7.62 mm',1,5])
    else if(['C1','C2','C3'].includes(ref))rows.push([ref,'陶瓷电容 100 nF ≥10 V · 跨距 5.08 mm',1,9])
    else if(ref==='D1')rows.push([ref,'红色 LED Φ3 · 2.54 mm',1,12])
    else if(ref==='SW1')rows.push([ref,'两脚常开轻触按键 · 跨距 6.50 mm',1,25])
  }
  const cents=rows.reduce((s,[,,n,price])=>s+n*price,0)
  return {
    items: rows.map(([ref,name,count,price])=>({ref,name,count,price:price/100,total:count*price/100})),
    unit:cents/100,batch:cents*spec.quantity/100,estimated:true
  }
}
