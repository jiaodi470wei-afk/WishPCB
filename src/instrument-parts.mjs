// 可组合仪表的器件库。所有金额都是单板估算，单位为分。直插件按顶视方向编号。
import {analogPins,oneWirePin,rangeFor,frameSize,isCurrent,scaleLabel} from './input-channels.mjs'
import {addWireParts} from './rs485.mjs'
import {sourceFor} from './sourcing.mjs'
import {modules} from './catalog.mjs'
import {kLabel} from './threshold.mjs'

const xiaoDoc='https://files.seeedstudio.com/wiki/XIAO/Seeed-Studio-XIAO-Series-SOM-Datasheet.pdf'
export const cpus={
  rp2040:{model:'XIAO RP2040',sku:'102010428',price:3250,radio:false,ceiling:3,
    pins:[26,27,28,29,6,7,0,1,2,4,3]},
  c3:{model:'XIAO ESP32C3',sku:'113991054',price:2980,radio:true,ceiling:2.25,
    pins:[2,3,4,5,6,7,21,20,8,9,10]}
}
export const memories=[
  {model:'24LC64',bytes:8192,page:32,price:245},
  {model:'24LC256',bytes:32768,page:64,price:568},
  {model:'24LC512',bytes:65536,page:128,price:1160}
]
export const needsBus=s=>s.sensor==='DHT20'||s.display||s.clock||s.light||s.logging
export const boardSource=(maker,mpn,fit,url,lcsc='')=>({maker,mpn,fit,url,lcsc})
const video='https://cdn-shop.adafruit.com/datasheets/SSD1306.pdf'
export const accessories={
  display:{ref:'J1',name:'SSD1306',link:video,note:'3.3 V 128×64 I²C，地址 0x3C，内置电荷泵'},
  clock:{ref:'J2',name:'DS3231',link:'https://www.analog.com/media/en/technical-documentation/data-sheets/ds3231.pdf',note:'3.3 V 无充电电路，地址 0x68，使用前校时'},
  light:{ref:'J3',name:'BH1750',link:'https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/6165/bh1750fvi-e.pdf',note:'3.3 V，ADDR 拉低，地址 0x23'}
}

// 以实际量程和芯片 ADC 窗口选取 E24 分压值。考虑输入高 5%、电阻偏差及电源余量。
export const adcCeiling=s=>s.externalAdc?3:cpus[s.cpu].ceiling
// 接受有源、共地且受限流的低压信号。本板不为二线制变送器供电。
// 在核对过的两个料号中选 20 mA 时压降较大的一个，按 22 mA 和 +1% 验证输入窗口与 50% 功耗降额。
export function currentFrontEnd(cpu,externalAdc=false){
  const limit=adcCeiling({cpu,externalAdc})
  for(const ohms of [120,100]){
    const high=.022*ohms*1.01,watts=.022*high
    if(high<=limit&&watts<=1/12)return {ohms,seriesK:1,high,watts,tauUs:100*(1+ohms/1000)}
  }
  throw new Error('采样电阻压降或功耗超限。')
}

export function adcDivider(cpu,range,externalAdc=false){
  const ceiling=adcCeiling({cpu,externalAdc})
  const series=[1,1.2,1.5,1.8,2.2,2.7,3.3,3.9,4.7,5.6,6.8,8.2,10,12,15,18,22,27,33,39]
  const options=[]
  for(const top of series)for(const bottom of series){
    const k=bottom/(top+bottom),high=1.05*range*bottom*1.01/(top*.99+bottom*1.01)
    const r=top*bottom/(top+bottom)
    if(top+bottom<18||top+bottom>55||r>12||high>ceiling)continue
    options.push({top,bottom,k,high,tauUs:r*100,nominal:range*k})
  }
  const best=options.sort((a,b)=>b.nominal-a.nominal||a.tauUs-b.tauUs)[0]
  if(!best)throw new Error('没有符合 ADC 输入窗口的分压组合。')
  return best
}

const pad=(n,name,net,x,y,drill=1,diameter=1.75)=>({number:String(n),name,net,x,y,drill,diameter})
const pair=(pitch,p,q,vertical=false,reverse=false)=>{
  const a=(reverse?1:-1)*pitch/2
  return [pad(1,'1',p,vertical?0:a,vertical?a:0),pad(2,'2',q,vertical?0:-a,vertical?-a:0)]
}
function dip(names,nets){
  const total=nets.length,rows=total/2
  return nets.map((net,i)=>pad(i+1,names[i],net,i<rows?-3.81:3.81,((i<rows?i:total-1-i)-(rows-1)/2)*2.54,.9,1.63))
}
function controllerPads(s){
  const map=cpus[s.cpu].pins
  const net={}
  if(needsBus(s)){net[4]='SDA';net[5]='SCL'}
  if(s.sensor==='DS18B20')net[oneWirePin(s)]='DQ'
  if(s.fan)net[10]='FAN_EN'
  // 有线板使用 UART0，把可重映射的软件 SPI 数据线分配给 D0 和 D9。
  if(s.rs485)Object.assign(net,{6:'RS_TX',7:'RS_RX',8:'RS_EN'})
  if(s.externalAdc)Object.assign(net,{1:'SPI_CS',2:'SPI_CLK',[s.rs485?0:6]:'SPI_MOSI',[s.rs485?9:7]:'SPI_MISO'})
  else for(let i=1;i<=s.inputs;i++)net[analogPins[i-1]]='ADC'+i
  return ['5V','GND','3V3',10,9,8,7,0,1,2,3,4,5,6].map((d,i)=>pad(i+1,
    typeof d==='number'?'GPIO'+map[d]:d,typeof d==='number'?net[d]??null:d==='5V'?null:d,
    i<7?7.62:-7.62,(i%7-3)*2.54,1.02))
}
export function instrumentParts(s,previous){
  const components=[],choices=[],items=[],extras=[]
  let cents=0
  const add=(ref,kind,value,footprint,w,h,pads,price,reason,source,extra={})=>{
    const old=previous?.components.find(c=>c.ref===ref)
    const component={ref,kind,value,footprint,x:0,y:0,locked:old?.locked??!['memory','resistor'].includes(kind),feature:'instrument',
      body:{x:-w/2,y:-h/2,width:w,height:h},pads,...extra}
    if(/^R[1-4][12]$/.test(ref)&&s.lockedRanges?.includes(Number(ref[1])))component.locked=true
    component.source=source??sourceFor(component)
    components.push(component)
    choices.push({ref,model:value,reason})
    const {mpn,fit}=component.source
    items.push({ref,name:mpn+' · '+fit,count:1,price:price/100,total:price/100})
    cents+=price
  }
  const extra=(ref,name,count,price)=>{
    const item={ref,name,count,price:price/100,total:price*count/100}
    items.push(item);extras.push(item);cents+=count*price
  }
  const resistor=(ref,k,p,q,reason,reverse=false)=>
    add(ref,'resistor',kLabel(k),'Axial-P7.62'+(reverse?'-RL':''),9.6,2.8,pair(7.62,p,q,false,reverse),6,reason)
  const cap=(ref,p,why,vertical=false,reverse=false)=>
    add(ref,'capacitor','100nF','Ceramic-P5.00'+(vertical?'-V':'')+(reverse?'-R':''),vertical?3.5:7.9,vertical?7.9:3.5,
      pair(5,p,'GND',vertical,reverse),10,why,null,vertical?{pitchAxis:'y'}:{})
  const connector=(ref,name,nets,desc,feature,extraFields={})=>{
    const n=nets.length
    add(ref,feature?'header':'terminal',name,'PinHeader-1x0'+n+'-P2.54',2.54,n*2.54,
      nets.map((net,i)=>pad(i+1,net,net,0,(i-(n-1)/2)*2.54,1.02)),n===2?12:15,desc,
      n===2?sourceFor({kind:'power'}):n===3?boardSource('XKB Connection','X6511WV-03H-C60D30','单排 1×3，2.54 mm，孔径 1.02 mm',
        'https://www.lcsc.com/product-detail/C706875.html','C706875'):boardSource('Samtec','TSW-104-07-G-S','单排 1×4，2.54 mm，按网名用线束接模块',
      'https://www.samtec.com/products/tsw-104-07-g-s'),{...extraFields})
  }
  const cpu=cpus[s.cpu]
  add('U1','controller',cpu.model,'XIAO-Socket-2x07-P2.54-W15.24',18,21,controllerPads(s),cpu.price,
    (s.wifi?'需要 Wi-Fi，外接天线。':'USB-C 供电，串口输出。')+'仅使用 3.3 V 逻辑，保留 5V 脚悬空。',
    boardSource('Seeed Studio',cpu.sku,'XIAO 模块配 2×7 引脚，左右排距 15.24 mm，USB-C 朝上',xiaoDoc))
  extra('U1 座','配套 1×7 母座，2.54 mm 间距，配已装排针的 XIAO',2,35)
  cap('C1','3V3','U1 电源输出就近去耦',true,true)
  if(needsBus(s)){
    for(const [ref,net] of [['R1','SDA'],['R2','SCL']])resistor(ref,4.7,'3V3',net,'I²C '+net+' 上拉到 3.3 V，移除外置模块重复上拉',true)
  }
  if(s.sensor==='DHT20'){
    add('U2','humidity','DHT20','DHT20-SIP4-P2.54',13.2,6.4,
      ['3V3','SDA','GND','SCL'].map((net,i)=>pad(i+1,['VDD','SDA','GND','SCL'][i],net,(i-1.5)*2.54,0,.95,1.7)),
      682,'直接测量空气温度和相对湿度，I²C 地址 0x38，避开主控和驱动热源。',
      boardSource('ASAIR','DHT20','四脚直插，2.54 mm，网格面朝板图下方，1 脚在左',
        'https://www.aosong.com/userfiles/files/media/Data%20Sheet%20DHT20%20%20A1.pdf'),{address:'0x38'})
    cap('C2','3V3','DHT20 1、3 脚间本地去耦')
  }else if(s.sensor==='DS18B20'){
    add('U2','thermometer','DS18B20+','TO-92-3-Staggered-P1.27',5.8,5.2,
      [pad(1,'GND','GND',-1.27,0,.85,1.4),pad(2,'DQ','DQ',0,1.27,.85,1.4),pad(3,'VDD','3V3',1.27,0,.85,1.4)],
      2190,'独立数字温度计，三线供电，单总线连接 U1.D'+oneWirePin(s)+'。',boardSource('Analog Devices','DS18B20+',
        'TO-92，平面朝下方，DQ 向平面侧预弯 1.27 mm','https://www.analog.com/media/en/technical-documentation/data-sheets/ds18b20.pdf','C9753'))
    resistor('R3',4.7,'3V3','DQ','单总线数据上拉',true)
    cap('C2','3V3','DS18B20+ 本地去耦',false,true)
  }
  if(s.logging){
    const memory=memories.find(m=>m.model===s.memory)
    const name=memory.model
    add('U3','memory',name,'PDIP-8-P2.54-W7.62',10.5,10.6,
      dip(['A0','A1','A2','VSS','SDA','SCL','WP','VCC'],['GND','GND','GND','GND','SDA','SCL','GND','3V3']),
      memory.price,'每条 '+frameSize(s)+' 字节，可存 '+memory.bytes/frameSize(s)+' 条。A0 至 A2、WP 接地，0x50，可写。',
      boardSource('Microchip',name+'-I/P','PDIP-8 直插，凹口朝板图上方，排距 7.62 mm',
        'https://www.microchip.com/en-us/product/'+name),{address:'0x50'})
    cap('C3','3V3','EEPROM 的 8 脚电源旁路',true)
  }
  for(const [feature,{ref,name,note}] of Object.entries(accessories))if(s[feature]){
    const m=modules[name]
    connector(ref,name,['GND','3V3','SDA','SCL'],'外接 '+note,true,{address:m.address,features:[feature]})
    extra(ref+' 外接',name+' 模块和短线束，'+note,1,m.price)
  }
  if(s.externalAdc){
    const channels=Array.from({length:4},(_,i)=>i<s.inputs?'ADC'+(i+1):null)
    add('U5','converter','MCP3204','PDIP-14-P2.54-W7.62',10.5,19.8,
      dip(['CH0','CH1','CH2','CH3','NC','NC','DGND','CS','DIN','DOUT','CLK','AGND','VREF','VDD'],
        [...channels,null,null,'GND','SPI_CS','SPI_MOSI','SPI_MISO','SPI_CLK','GND','3V3','3V3']),
      2960,'四通道 12 位逐次逼近 ADC，按序单端读取。VREF 与 VDD 同接 3.3 V，参考电压需实测。',
      boardSource('Microchip','MCP3204-CI/P','PDIP-14，排距 7.62 mm，凹口朝上，CH0 在左上角',
        'https://ww1.microchip.com/downloads/en/DeviceDoc/21298e.pdf','C636799'))
    add('C6','capacitor','1uF','Ceramic-P5.08-V',4.3,7.4,pair(5.08,'3V3','GND',true),125,
      'U5 电源与基准共用 3.3 V，就近接 1 µF 旁路至模拟地。',boardSource('KEMET','C330C105K5R5TA',
        '1 µF 50 V X7R ±10%，径向直插，脚距 5.08 mm',
        'https://search.kemet.com/component-documentation/download/specsheet/C330C105K5R5TA'),{pitchAxis:'y'})
    resistor('R6',10,'3V3','SPI_CS',s.rs485?'U5 片选上拉，主控复位时保持片选无效。':'U5 片选上拉，复位阶段不响应 D6 上的引导消息')
    resistor('R7',10,'3V3','SPI_MISO','数据线空闲上拉，程序检查释放电平和应答空位，防止误收全零或全一。',true)
  }
  for(let n=1;n<=s.inputs;n++){
    const full=rangeFor(s,n),net='ADC'+n
    if(isCurrent(full)){
      const {ohms,seriesK,tauUs}=currentFrontEnd(s.cpu,s.externalAdc)
      connector('J1'+n,'IIN'+n,['IN'+n,'GND'],scaleLabel(full)+' 有源共地输入，1 脚接限流信号，2 脚共地，不能接电压源或回路电源',
        null,{currentMa:full})
      resistor('R'+n+'1',seriesK,'IN'+n,net,'串联滤波电阻，采样电流经旁路采样电阻回地')
      add('R'+n+'2','resistor',ohms+'R','Axial-P7.62',9.6,2.8,pair(7.62,'IN'+n,'GND'),6,
        '直接跨接输入与地，20 mA 时标称 '+(ohms*.02).toFixed(2)+' V',
        boardSource('YAGEO','MFR-12FRF52-'+ohms+'R','MFR-12 金属膜 1/6 W ±1%，轴向预弯 7.62 mm',
          'https://yageogroup.com/content/Resource%20Library/Datasheet/YAGEO-MFR_DATASHEET.pdf',ohms===120?'C1743276':''))
      const vertical=!s.externalAdc&&(s.inputs<3||n<=s.verticalFilters)
      cap('C1'+n,net,'电流输入低通滤波，标称时间常数 '+tauUs.toFixed(1)+' μs',vertical,!vertical)
      continue
    }
    const r=adcDivider(s.cpu,full,s.externalAdc)
    connector('J1'+n,'VIN'+n,['IN'+n,'GND'],'低阻信号源，输入 0–'+full+' V 直流，1 脚信号，2 脚地')
    resistor('R'+n+'1',r.top,'IN'+n,net,'按量程和 ADC 窗口选择上臂，输入不得超出额定范围')
    resistor('R'+n+'2',r.bottom,net,'GND','下臂与上臂配对，标称分压比 '+r.k.toFixed(4),true)
    const vertical=!s.externalAdc&&(s.inputs<3||n<=s.verticalFilters)
    cap('C1'+n,net,'ADC 前低通滤波，标称时间常数 '+r.tauUs.toFixed(1)+' μs',vertical,!vertical)
    if(s.inputMarkings)components.find(c=>c.ref==='J1'+n).rangeV=full
  }
  if(s.fan){
    const input=['I1','I2','I3','I4','I5','I6','I7','GND','COM','O7','O6','O5','O4','O3','O2','O1']
    add('U4','sink','TBD62003APG','DIP-16-P2.54-W7.62',10.5,20.6,
      dip(input,['FAN_EN',...Array(7).fill('GND'),'FAN_5V',...Array(6).fill(null),'FAN_NEG']),
      655,'3.3 V 输入的低侧开关。通道 1 控制风扇，COM 接外供正极，未用输入接地，未用输出悬空。',
      boardSource('Toshiba','TBD62003APG','DIP-16，凹口朝上，COM 为钳位公共端',
        'https://toshiba.semicon-storage.com/info/TBD62003APG_datasheet_en_20150724.pdf?did=29886&prodName=TBD62003APG'))
    connector('J4','FAN DC',['FAN_5V','GND'],'外接限流的稳压 5 V 电源，1 正 2 地，不能用主控 5V 脚供电')
    connector('J5','FAN OUT',['FAN_5V','FAN_NEG'],'外接两线 5 V 小风扇，1 正、2 受控负极，负极不得另接地')
    resistor('R5',10,'FAN_EN','GND','输入下拉，主控高阻时保持关闭')
    cap('C4','FAN_5V','风扇电源入口高频旁路')
    add('C5','polar','47uF','Radial-D5-P2.00',5.6,5.6,[pad(1,'+','FAN_5V',0,-1,.8,1.45),pad(2,'-','GND',0,1,.8,1.45)],
      72,'风扇支路本地储能，注意极性，实际启动电流须复核。',
      boardSource('Panasonic','EEU-FC1C470','47 µF 16 V，直径 5 mm，脚距 2 mm，正极在上',
        'https://www.digikey.com/en/products/detail/panasonic-industry/EEU-FC1C470/356100'),{pitchAxis:'y'})
  }
  if(s.rs485)addWireParts(s,{add,dip,pair,connector,cap,resistor,source:boardSource,extra})
  return {components,choices,extras,bom:{items,unit:cents/100,batch:cents*s.quantity/100,estimated:true}}
}
