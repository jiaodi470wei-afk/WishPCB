// Only populated variants are candidates. The clock and memory limits are for the named part,
// not for the whole STM32 family. Reference prices in CNY are engineering estimates.
const st='https://www.st.com/resource/en/datasheet/'
const f1=st+'stm32f103c8.pdf'
const f0=st+'stm32f030c8.pdf'
export const devices=[
  {model:'STM32F030C8T6',series:'F030',core:'M0',flashKB:64,ramKB:8,maxMHz:48,hsiMaxMHz:48,price:6,lcsc:'C23922',url:f0},
  {model:'STM32F103C8T6',series:'F103',core:'M3',flashKB:64,ramKB:20,maxMHz:72,hsiMaxMHz:64,price:12,lcsc:'C8734',url:f1},
  {model:'STM32F103CBT6',series:'F103',core:'M3',flashKB:128,ramKB:20,maxMHz:72,hsiMaxMHz:64,price:17,lcsc:'C8304',url:f1}
]
// DMA capture has its own peripheral, startup and firmware validation.
// DS9118 Fig. 4 / RM0316. Only the 40 KiB on the system bus is DMA RAM.
// The other 8 KiB of CCM is unavailable to this sampler.
export const timingDevices=[
  {model:'STM32F303CCT6',series:'F303',core:'M4',flashKB:256,ramKB:40,ccmKB:8,maxMHz:72,hsiMaxMHz:64,price:29.5,lcsc:'C81523',url:st+'stm32f303cc.pdf'}
]
// DS9826 LQFP48. USART4 uses PA0 / PA1, pin 36 is VDDIO2.
export const communicationDevices=['C8','CB'].map((part,i)=>({
  model:'STM32F072'+part+'T6',series:'F072',core:'M0',flashKB:i?128:64,ramKB:16,maxMHz:48,hsiMaxMHz:48,
  price:i?19.3:15.7,lcsc:i?'C81720':'C80488',url:st+'stm32f072'+part.toLowerCase()+'.pdf'
}))
export const byName=(model,timing=false,hub=false)=>devices.find(d=>d.model===model)??
  (timing?timingDevices.find(d=>d.model===model):undefined)??(hub?communicationDevices.find(d=>d.model===model):undefined)

const f103Pins=[
  'VBAT PC13 PC14 PC15 PD0 PD1 NRST VSSA VDDA PA0 PA1 PA2',
  'PA3 PA4 PA5 PA6 PA7 PB0 PB1 PB2 PB10 PB11 VSS_1 VDD_1',
  'PB12 PB13 PB14 PB15 PA8 PA9 PA10 PA11 PA12 PA13 VSS_2 VDD_2',
  'PA14 PA15 PB3 PB4 PB5 PB6 PB7 BOOT0 PB8 PB9 VSS_3 VDD_3'
].join(' ').split(' ')
// DS9773, LQFP48 x8 column. Identical outline does not mean pin-compatible.
const f030Pins=f103Pins.map((name,i)=>({1:'VDD',5:'PF0',6:'PF1',35:'PF6',36:'PF7'}[i+1]??name))
const f303Pins=f103Pins.map((name,i)=>({5:'PF0',6:'PF1'}[i+1]??name))
const f072Pins=f303Pins.map((name,i)=>i===35?'VDDIO2':name)
export function pinsFor(d){return [...(d.series==='F072'?f072Pins:d.series==='F030'?f030Pins:d.series==='F303'?f303Pins:f103Pins)]}

export const releasedJtag=({device,pinout})=>device.series==='F103'?['PA15','PB3','PB4'].filter(p=>pinout[p]?.role==='GPIO'):[]

export const part=(maker,mpn,fit,url,lcsc='')=>({maker,mpn,fit,url,lcsc})
export const regulator=part('Diodes Incorporated','AP2112K-3.3TRG1','SOT-25，固定 3.3 V，EN 接输入，4 脚悬空',
  'https://www.diodes.com/assets/Datasheets/AP2112.pdf','C51118')
export const crystal=part('YXC','X32258MOB4SI','YSX321SL 3225，8 MHz，CL 12 pF，ESR ≤ 150 Ω，2 / 4 脚接地',
  'https://datasheet.lcsc.com/datasheet/pdf/55cc440413c171e448b6351b146536e5.pdf?productCode=C2682775','C2682775')
export const diode=part('Lite-On','LTST-C190KRKT','0603 红色，1 脚为阴极 K，低电平点亮',
  'https://optoelectronics.liteon.com/upload/download/DS22-2000-023/LTST-C190KRKT.pdf')
const yageo='https://www.yageogroup.com/download/specsheet/'
const caps={
  '1nF':['CC0603KRX7R9BB102','0603 / X7R / 50 V / ±10%'],
  '100nF':['CC0603KRX7R9BB104','0603 / X7R / 50 V / ±10%'],
  '10nF':['CC0603KRX7R9BB103','0603 / X7R / 50 V / ±10%'],
  '1uF':['CC0603KRX7R7BB105','0603 / X7R / 16 V / ±10%'],
  '4.7uF':['CC0805KKX7R8BB475','0805 / X7R / 25 V / ±10%，确认偏压下有效容量 ≥ 1 µF'],
  '10uF':['CC1206KKX7R8BB106','1206 / X7R / 25 V / ±10%'],
  '18pF':['CC0603JRNPO9BN180','0603 / C0G / 50 V / ±5%，按实测寄生微调']
}
export function passiveSource(kind,value){
  if(kind==='resistor'){
    const mpn='RC0603FR-07'+value.toUpperCase()+'L'
    return part('YAGEO',mpn,'0603 / ±1% / 0.1 W',yageo+mpn)
  }
  if(kind==='led')return diode
  const [mpn,fit]=caps[value]
  return part('YAGEO',mpn,fit,yageo+mpn,value==='4.7uF'?'C354262':'')
}
export function headerSource(n){
  return part('Samtec','TSW-1'+String(n).padStart(2,'0')+'-07-G-S','单排直针，2.54 mm 间距，0.635 mm 方针，成品孔径 1.02 mm',
    'https://suddendocs.samtec.com/prints/tsw-1xx-xx-x-s-xx-xxx-xx-mkt.pdf')
}
