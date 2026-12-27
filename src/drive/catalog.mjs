import {part} from '../stm32/catalog.mjs'
import {passive,mm,body,smd,th} from '../stm32/parts.mjs'
import {bridges} from './config.mjs'

export const source={
  tb:part('Toshiba','TB6612FNG','SSOP24-P-300-0.65A，1 脚在左下，输出和回流的并联脚必须全接',
    'https://toshiba.semicon-storage.com/info/TB6612FNG_datasheet_en_20141001.pdf?did=10660&prodName=TB6612FNG','C88224'),
  ti:part('Texas Instruments','DRV8833PWR','PW 16 引脚 TSSOP，无裸露焊盘，1 脚左下。不可替换成 PWP',
    'https://www.ti.com/lit/ds/symlink/drv8833.pdf','C544801'),
  latch:part('Texas Instruments','SN74LVC1G74DCTR','DCT 8 引脚，1 脚在左上。5 脚 Q 正相，3 脚反相悬空，低电平异步清除',
    'https://www.ti.com/lit/ds/symlink/sn74lvc1g74.pdf','C840104'),
  filter:part('Texas Instruments','SN74LVC1G17DBVR','DBV 5 引脚施密特缓冲，1 脚左下。2 输入、4 输出，停机回路整形',
    'https://www.ti.com/lit/ds/symlink/sn74lvc1g17.pdf','C7836'),
  opto:part('Everlight','EL817(C)','DIP-4，列距 7.62 mm，1 阳极、2 阴极、3 发射极、4 集电极。动力在场联锁，整板共地',
    'https://jlcpcb.com/partdetail/EverlightElec-EL817_C/C181889','C181889'),
  port:part('Cixi Kefa Elec','KF301-5.0-2P','蓝色 2 位，5.00 mm 脚距、1.20 mm 成品孔，进线朝下板边，螺钉朝上',
    'https://jlcpcb.com/partdetail/KF301-5.0-2P/C474881','C474881'),
  bulk:part('Nichicon','UHE1E221MPD1TD','220 µF / 25 V，Φ8，脚距 3.5 mm，1 脚正极朝下，负极带朝上',
    'https://jlcpcb.com/partdetail/Nichicon-UHE1E221MPD1TD/C1584439','C1584439'),
  vreg:part('Samsung Electro-Mechanics','CL21B225KOFNNNE','0805，2.2 µF，X7R，VINT 本地旁路',
    'https://jlcpcb.com/partdetail/28984-CL21B225KOFNNNE/C28234','C28234'),
  reverse:part('Alpha & Omega Semiconductor','AO3401A','SOT-23，1 G、2 S 接保护后 VM、3 D 接电源输入，反向安装以利用体二极管起动',
    'https://www.aosmd.com/sites/default/files/res/datasheets/AO3401A.pdf','C15127'),
  tvs:part('Bourns','SMAJ6.5A-Q','单向 SMA，色带阴极朝 VM，6.5 V 工作反向电压。不能代替限流或吸收持续回馈',
    'https://jlcpcb.com/partdetail/BOURNS-SMAJ6_5AQ/C3699537','C3699537')
}

export function terminal(ref,value,x,y,n1,n2){
  return {ref,value,x,y,kind:'screw',source:source.port,price:.85,body:body(x,y,10.7,8),
    footprint:'KF301_2P_5.00_S',pads:[n1,n2].map((net,i)=>({...th(i+1,net,net,x+(i-.5)*5,y,1.2),diameter:2.5}))}
}
function inline(ref,kind,value,x,y,source,price,w,h,footprint,names,nets,pad){
  return {ref,kind,value,x,y,source,price,body:body(x,y,w,h),footprint,
    pads:names.map((name,i)=>pad(i,name,nets[i]))}
}
export function bridge(x,y,d){
  const paired=d.axes===2,tb=d.driver==='TB6612FNG'
  const sel=bridges.find(c=>c.model===d.driver)
  const names=tb?'AO1 AO1 PGND1 PGND1 AO2 AO2 BO2 BO2 PGND2 PGND2 BO1 BO1 VM2 VM3 PWMB BIN2 BIN1 GND STBY VCC AIN1 AIN2 PWMA VM1':
    'nSLEEP AOUT1 AISEN AOUT2 BOUT2 BISEN BOUT1 nFAULT BIN1 BIN2 VCP VM GND VINT AIN2 AIN1'
  const b1=paired?'MB1':null,b2=paired?'MB2':null,db1=paired?'DB1':'GND',db2=paired?'DB2':'GND'
  // Unused output pairs on a TB6612 still join their two pads locally.
  const nets=tb?['MA1','MA1','GND','GND','MA2','MA2',b2??'B2_FREE',b2??'B2_FREE','GND','GND',b1??'B1_FREE',b1??'B1_FREE',
      'VM','VM',paired?'PWM_B':'GND',db2,db1,'GND','DRIVE_GO','3V3','DA1','DA2','PWM_A','VM']:
    ['DRIVE_GO','MA1','GND','MA2',b2,'GND',b1,'FAULT_N',db1,db2,'PUMP','VM','GND','VINT','DA2','DA1']
  const count=nets.length/2
  return inline('U11','bridge',tb?'TB6612FNG':'DRV8833',x,y,tb?source.tb:source.ti,sel.price,tb?7.8:5,tb?5.6:4.4,
    tb?'SSOP24_P065_7.8x5.6_S':'TSSOP16_PW_P065_S',names.split(' '),nets,
    (i,name,net)=>smd(i+1,name,net,x+(i<count?i-(count-1)/2:1.5*count-.5-i)*.65,
      y+(i<count?1:-1)*(tb?3.5:2.9),.38,tb?1.5:1.45))
}

export function latch(x,y){
  return inline('U12','latch','1G74',x,y,source.latch,1.52,2.05,2.95,'DCT8_P0.65_W',
    ['CLK','D','/Q','GND','Q','/CLR','/PRE','VCC'],['ARM_CLK','3V3',null,'GND','DRIVE_GO','CLEAR_N','3V3','3V3'],
    (i,name,net)=>smd(i+1,name,net,x+(i<4?-1.9:1.9),y+(i<4?i-1.5:5.5-i)*.65,1.1,.4))
}

export function schmitt(x,y){
  const rows=[['NC',null,-.95,1.25],['A','STOP_IN',0,1.25],['GND','GND',.95,1.25],['Y','CLEAR_N',.95,-1.25],['VCC','3V3',-.95,-1.25]]
  return inline('U14','schmitt','1G17',x,y,source.filter,.63,3,1.6,'SOT23_5_N',
    rows.map(p=>p[0]),rows.map(p=>p[1]),(i,name,net)=>smd(i+1,name,net,x+rows[i][2],y+rows[i][3],.65,1.1))
}

export function isolator(x,y){
  return inline('U13','opto','EL817C',x,y,source.opto,.65,6.5,4.8,'DIP4_P2.54_7.62_W',
    ['A','K','E','C'],['VM_LED','GND','LOOP_SRC','PERMIT'],
    (i,name,net)=>th(i+1,name,net,x+(i<2?-3.81:3.81),y+(i===0||i===3?-1.27:1.27),.9))
}

export function motorSupply(x,y){
  const fet={ref:'Q1',kind:'pmos',source:source.reverse,value:'AO3401A',footprint:'SOT23_D_S',price:.43,x,y,
    body:body(x,y,3,1.6),pads:[smd(1,'G','GND',x+.95,y-1.1,.7,1.05),smd(2,'S','VM',x-.95,y-1.1,.7,1.05),smd(3,'D','VM_IN',x,y+1.1,.7,1.05)]}
  const clamp={ref:'D5',kind:'tvs',source:source.tvs,value:'SMAJ6.5A',price:1.12,x:x-1,y:y-5,
    body:body(x-1,y-5,5.4,2.8),footprint:'DO214AC_K_W',
    pads:[smd(1,'K','VM',x-3.15,y-5,2.2,1.9),smd(2,'A','GND',x+1.15,y-5,2.2,1.9)]}
  const u=mm(x-9),v=mm(y-1.5)
  const bulk={ref:'C45',kind:'polar',polarized:true,value:'220uF',x:u,y:v,source:source.bulk,price:1.18,
    body:body(u,v,8.5,8.5),footprint:'CP_D8_P3.5_V',pads:[th(1,'+','VM',u,v+1.75,.9),th(2,'-','GND',u,v-1.75,.9)]}
  return [fet,clamp,bulk]
}

export function driverCaps(x,y,d){
  const cap=(ref,val,a,b,n='VM',other='GND',vertical=false)=>passive(ref,val,x+a,y+b,n,other,vertical)
  if(d.driver==='TB6612FNG')return [
    cap('C40','100nF',-5.625,-3.25,'VM','GND',true),cap('C41','10uF',-9,-2.625,'VM','GND',true),
    cap('C42','100nF',5.625,-3.25,'VM','GND',true),cap('C43','100nF',-.75,-6.25,'GND','3V3',true),
    cap('C44','10uF',9,-3.125,'3V3','GND',true)]
  const local=cap('C43','4.7uF',-1.25,-5.75,'GND','VINT',true)
  return [cap('C40','100nF',4.25,-3.25,'VM','GND',true),cap('C41','10uF',7,-2.75,'VM','GND',true),
    cap('C42','10nF',1.125,-4.875,'VM','PUMP'),{...local,source:source.vreg,value:'2.2uF'},
    cap('C44','10uF',9.75,-3.625,'VM','GND',true),cap('R45','10K',5.625,3.25,'3V3','FAULT_N',true)]
}
