import {part} from '../stm32/catalog.mjs'

// TI SBOS448G (SOIC pinout, not SOT-23) and SBOS547C (DGS).
// The PGA does not change the INA219 raw register's weight. Model the
// coarser conversion granularity separately for single-shot, 12 bit use.
function monitor(id,mpn,code,fit,price,pins,packageId,land,busUv,rawNv,ranges){
  const source=part('Texas Instruments',mpn,fit,'https://www.ti.com/lit/ds/symlink/'+id+'.pdf',code)
  return {id,source,price,pins:pins.split(' '),packageId,land,busUv,rawNv,ranges}
}

export const monitors=[
  monitor('ina219','INA219AIDR','C138706','D / SOIC-8，顶视 1 脚在右上方，IN− 同时读取负载侧电压',6.8,
    'A1 A0 SDA SCL VS GND IN- IN+','SOIC8_3.9x4.9_P1.27_N',[4.9,3.9,1.27,5.4,.6,1.55],4000,10000,
    [100,125,150,200].map((offsetUv,i)=>({offsetUv,fsUv:40000<<i,stepNv:10000<<i,config:0x219b|(i<<11)}))),
  monitor('ina226','INA226AIDGSR','C49851','DGS / VSSOP-10，顶视 1 脚在右上方，VBUS 与 IN− 在负载端取样，ALERT 空置',12.8,
    'A1 A0 ALERT SDA SCL VS GND VBUS IN- IN+','VSSOP10_3x3_P0.50_N',[3,3,.5,4.4,.3,1.45],1250,2500,
    [{offsetUv:10,fsUv:81920,stepNv:2500,config:0x4123}])
]

export const shunts=[
  [10,3,100,'PA2512FKF7T0R01E','C723413',1.32],
  [20,3,100,'PA2512FKF7T0R02E','C728331',1.32],
  [30,2,100,'PA2512FKF7W0R03E','C723708',1.28],
  [40,2,50,'PE2512DKE7W0R04L','C4195200',1.62,.5],
  [50,2,50,'PA2512FKE7W0R05E','C375690',1.05],
  [100,1,100,'PT2512FK-070R1L','C875838',.65],
  [200,2,100,'PE2512FKF7W0R2L','C20160640',1.18]
].map(([mOhm,watts,ppm,mpn,code,price,tolerance=1])=>({mOhm,watts,ppm,price,tolerance,
  source:part('YAGEO',mpn,'2512 / '+mOhm+' mΩ / ±'+tolerance+'% / '+watts+' W @70°C，温漂 ±'+ppm+' ppm/°C，两端分开引出力线及取样线',
    'https://www.yageogroup.com/download/specsheet/'+mpn,code)}))

export const stores=[
  ['FM24CL64B-GTR','C9829',8192,15.5,'fm24cl64b-64-kbit-8-k-8'],
  ['FM24V02A-GTR','C382041',32768,33,'fm24v02a-256-kbit-32k-8']
].map(([mpn,code,bytes,price,slug])=>({bytes,price,
  source:part('Infineon Technologies',mpn,'SOIC-8 / '+bytes+' B 串行 F-RAM，3.3 V，1 脚左下，A2..0 和 WP 接地',
    'https://www.infineon.com/assets/row/public/documents/10/49/infineon-'+slug+'-serial-i2c-f-ram-datasheet-en.pdf',code)}))

export const ids=i=>({port:'J'+(11+i),monitor:'U'+(11+i),cap:'C'+(31+i),shunt:'R'+(31+i),led:'D'+(11+i),limit:'R'+(41+i)})
export const signals=i=>({out:'LOAD'+(i+1),input:'SRC'+(i+1),alarm:'TRIP'+(i+1),anode:'LED'+(i+1)})
// LQFP48 escape order, skipping the PB2 boot strap.
export const fanPins='PA0 PA1 PA2 PA3 PA4 PA5 PA6 PA7 PB0 PB1 PB10 PB11'.split(' ')
export const busNet=n=>n===2?['MEM_CK','MEM_DA']:['SCL'+(n+1),'SDA'+(n+1)]
export const pullRefs=n=>['R'+(21+2*n),'R'+(22+2*n)]
export const forceNet=/^(SRC|LOAD)[1-8]$/
export const clockNet=/^(SCL|SDA)[12]$/
export const monitorFor=a=>monitors.find(d=>d.id===a.type)
export const shuntFor=a=>shunts.find(d=>d.mOhm===a.mOhm)
export const memoryFor=t=>stores.find(d=>d.bytes===t.memoryBytes)

export function monitorMap(a){
  const {input,out}=signals(a.i)
  const [SCL,SDA]=busNet(a.bus)
  const strap=n=>a.address&n?'3V3':'GND'
  return {A1:strap(4),A0:strap(1),ALERT:null,SDA,SCL,VS:'3V3',GND:'GND',VBUS:out,'IN-':out,'IN+':input}
}
