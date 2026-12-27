import {part} from '../stm32/catalog.mjs'
import {mm,body,smd,th,passive} from '../stm32/parts.mjs'
const ti=(mpn,fit,lcsc)=>part('Texas Instruments',mpn,fit,'https://www.ti.com/lit/ds/symlink/'+mpn.replace(/(DBVR|PWR)$/,'').toLowerCase()+'.pdf',lcsc)
const item=(maker,mpn,fit,code)=>part(maker,mpn,fit,'https://www.lcsc.com/product-detail/'+code+'.html',code)
export const catalog={
  din:part('Same Sky','SDS-50J','5 针 180°，开口朝上板边。1、3 脚不接，2 脚和两个屏蔽脚接地，两个定位孔 Ø2.40',
    'https://www.sameskydevices.com/product/resource/sds-j.pdf','C6216157'),
  knob:part('Bourns','PTV09A-4020F-B103','卧式后装无套筒，线性 10 kΩ，20 mm D 轴。元件面看端子向上，1 脚在右。两个金属耳接地，先试装并核对旋向',
    'https://www.bourns.com/docs/product-datasheets/ptv09.pdf','C5848782'),
  bank:ti('TCA9555PWR','PW TSSOP24，P00 从 4 脚起，INT 悬空，用输入寄存器轮询。A0 选择地址','C465732'),
  dac:part('Microchip Technology','MCP4728-E/UN','MSOP10，地址 0x60，LDAC 接地。模拟输出经限流电阻，只接高阻输入',
    'https://ww1.microchip.com/downloads/aemDocuments/documents/OTH/ProductDocuments/DataSheets/22187E.pdf','C108207'),
  midi:part('WCH','CH345T','SSOP20，5.3 mm 体宽、0.65 mm 脚距，顶视 1 脚右上。V3 与 VCC 接 3V3，NC 脚不连接',
    'https://atta.szlcsc.com/upload/public/pdf/source/20250604/B15704CCF5FD70BABDBBD7FE00CE941F.pdf','C5246448'),
  inv:ti('SN74LVC1G14DBVR','DBV 5 脚，2 输入，4 反相输出，恢复 UART 正常空闲高电平','C7835'),
  buf:ti('SN74LVC1G17DBVR','DBV 5 脚，2 输入，4 同相输出，乐器电流环输出缓冲','C7836'),
  xtal:item('YXC','X322512MSB4SI','3225 四焊盘，12 MHz，负载 20 pF，2、4 接地，1 脚左下','C9002'),
  cap:item('CCTC','TCC0603COG330F500CT','0603，33 pF / C0G，按起振裕度和寄生实测复核','C48543706'),
  feed:item('Stackpole Electronics','RMCF1210JT33R0','1210，33 Ω ±5%，0.5 W，输出 4 脚馈电','C2479818'),
  sink:item('Milliohm','HoLTT1206-1/4W-10R-1%','1206，10 Ω ±1%，0.25 W，输出 5 脚限流','C2904559'),
  green:item('Hubei KENTO Elec','KT-0603G','0603 绿色，1 脚为阴极。低电平点亮，试装核对亮度','C12624')
}

function chip(ref,kind,x,y,source,price,footprint,w,h,rows,loc){
  return {ref,kind,x:mm(x),y:mm(y),value:source.mpn,price,source,footprint,body:body(x,y,w,h),
    pads:rows.map(([name,net],i)=>{
      const [dx,dy,p,q]=loc(i)
      return smd(i+1,name,net,x+dx,y+dy,p,q)
    })}
}
export function rotary(i,x,y){
  const seen=[['CCW','GND',2.5,-7],['WIPER','IN'+i,0,-7],['CW','3V3',-2.5,-7],
    ['MP1','GND',5.3,0],['MP2','GND',-5.3,0]]
  return {ref:'RV'+(i+1),kind:'pot',value:'10K LIN',price:6.8,x,y,source:catalog.knob,
    body:body(x,y-.95,11.4,10.5),footprint:'PTV09A_4_10.6x7_N',
    pads:seen.map(([name,net,a,b],n)=>({...th(n+1,name,net,x+a,y+b,n<3?1.05:2.3),diameter:n<3?1.85:3.35}))}
}
export function expander(t,x,y){
  const pin=t.signals.map((net,i)=>['P'+(i>>3)+(i%8),net])
  const rows=[['INT_N',null],['A1','GND'],['A2','GND'],...pin.slice(0,8),['GND','GND'],...pin.slice(8),
    ['A0',t.address&1?'3V3':'GND'],['SCL','SCL'],['SDA','SDA'],['VCC','3V3']]
  return [chip(t.ref,'io-bank',x,y,catalog.bank,5.4,'TSSOP24_PW_4.4_P0.65',4.4,7.8,rows,
    i=>[i<12?-2.9:2.9,((i<12?i:23-i)-5.5)*.65,1.5,.35]),
    passive('C'+(40+(t.address&1)),'100nF',x+2.125,y-5.5,'GND','3V3')]
}
export function converter(t,x,y){
  const rows=[['VDD','3V3'],['SCL','SCL'],['SDA','SDA'],['LDAC_N','GND'],['RDY',null],
    ...[0,1,2,3].map(i=>['OUT'+'ABCD'[i],i<t.analogOutputs?'DAC'+(i+1):null]),['VSS','GND']]
  return [chip('U15','dac',x,y,catalog.dac,19.5,'MSOP10_3x3_P0.50_N',3,3,rows,
    i=>[(i<5?2-i:i-7)*.5,i<5?-2.15:2.15,.3,1.15]),
    passive('C42','100nF',x+2.75,y-1.375,'3V3','GND',true)]
}
export function logicGate(ref,key,x,y,input,output){
  return [chip(ref,key==='inv'?'inverter':'buffer',x,y,catalog[key],.65,'DBV5_P0.95',1.6,2.95,
    [['NC',null],['A',input],['GND','GND'],['Y',output],['VCC','3V3']],
    i=>[i<3?-1.35:1.35,(i<3?i-1:7-2*i)*.95,1,.6]),
    passive(key==='inv'?'C43':'C44','100nF',x+3.25,y-.25,'3V3','GND',true)]
}
export function loopResistor(ref,key,x,y,a,b){
  const feed=key==='feed'
  return {ref,x,y,value:feed?'33R':'10R',kind:'resistor',source:catalog[key],price:.16,footprint:feed?'R_1210_H':'R_1206_H',
    body:body(x,y,3.2,feed?2.5:1.6),pads:[a,b].map((net,i)=>smd(i+1,String(i+1),net,x+(i-.5)*2.8,y,1.3,feed?2.7:1.8))}
}
export const bridgePins=[
  ['RST','GND'],['ACT_N',null],['MOUT','MOUT'],['MIN','TX1'],['V3','3V3'],['UD+','USB_P'],['UD-','USB_N'],
  ['GND1','GND'],['XI','USB_XI'],['XO','USB_XO'],['NC1',null],['NC2',null],['LEDO',null],['LEDI',null],
  ['MUX',null],['ACK',null],['GND2','GND'],['NC3',null],['VCC','3V3'],['NOS_N',null]
]
export function musicBridge(x,y){
  return chip('U9','usb-midi',x,y,catalog.midi,7.8,'SSOP20_5.3_P0.65_N',7.2,5.3,bridgePins,
    i=>[(i<10?4.5-i:i-14.5)*.65,i<10?-3.5:3.5,.35,1.5])
}
export function bridgeClock(x,y){
  const rows=[['XO','USB_XO'],['GND1','GND'],['XI','USB_XI'],['GND2','GND']]
  return {...chip('Y2','crystal',x,y,catalog.xtal,1.12,'YSX3225_4P',3.2,2.5,rows,
    i=>[i===0||i===3?-1.1:1.1,i<2?.85:-.85,1.4,1.2]),value:'12MHz / 20pF'}
}
export const bridgeCap=(id,...args)=>({...passive(id,'18pF',...args),value:'33pF',source:catalog.cap})

// SDS-50J, drawing p.3, TOP VIEW rotated 180 degrees. The front
// projects 0.5 mm beyond the PCB. H5/H6 are unplated locating holes.
export function dinJack(port){
  const x=19,y=7.4
  const loc=[[-7.5,12],[0,12],[7.5,12],[-5,14.5],[5,14.5],[2.5,2],[-2.5,2]]
  return {ref:port.ref,kind:'din',value:port.label,x,y,price:7.5,source:catalog.din,footprint:'SDS-50J_N',
    body:body(x,y,20,15.8),pads:loc.map(([a,b],i)=>({...th(i+1,['N1','SH','N3','SOURCE','SINK','E1','E2'][i],port.signals[i],x+a,b,1.3),diameter:2.2}))}
}
export function locatingHoles(c){
  return [-1,1].map((sign,i)=>({id:'H'+(5+i),owner:c.ref,drill:2.4,x:c.x+7.5*sign,y:7}))
}
