import {part,devices as st} from '../stm32/catalog.mjs'

// Package order is a TOP view, pin 1 first. Only default alternate functions are used.
// Reserving the programming pins before matching prevents e.g. an ISP LED loading SCK.
const ch={
  model:'CH32V003F4P6',series:'CH32V003',family:'wch',core:'QingKe V2A',maker:'WCH',
  flashKB:16,ramKB:2,nvm:0,bits:10,clocks:[24,48],price:1.65,package:'TSSOP-20_4.4x6.5_P0.65',
  url:'https://www.wch.cn/downloads/CH32V003DS0_PDF.html',
  pins:'PD4 PD5 PD6 PD7 PA1 PA2 VSS PD0 VDD PC0 PC1 PC2 PC3 PC4 PC5 PC6 PC7 PD1 PD2 PD3'.split(' '),
  fixed:{VDD:'VCC',VSS:'GND',PD1:'SWIO',PD7:'NRST'},
  uart:['PD5','PD6'],bus:['PC1','PC2'],spi:['PC0','PC5','PC7','PC6'],
  analog:['PA2','PA1','PC4','PD2','PD3','PD5','PD6','PD4'],
  timers:{PC3:'TIM1_CH3',PC4:'TIM1_CH4',PD2:'TIM1_CH1',PD3:'TIM2_CH2',PD4:'TIM2_CH1',PA1:'TIM1_CH2',PC0:'TIM2_CH3'},
  outputs:['PD0','PC3','PD3','PD2','PC4','PC0','PC5','PC6','PC7','PD4','PA1','PA2','PD5','PD6','PC1','PC2']
}
function avr(series,flashKB,ramKB,nvm,price){
  return {
    model:'ATmega'+series+'-AU',series:'ATmega'+series,family:'avr',core:'AVR',maker:'Microchip Technology',
    flashKB,ramKB,nvm,bits:10,clocks:[8],price,package:'TQFP-32_7x7_P0.80',
    url:'https://ww1.microchip.com/downloads/aemDocuments/documents/MCU08/ProductDocuments/DataSheets/ATmega48A-PA-88A-PA-168A-PA-328-P-DS-DS40002061B.pdf',
    pins:('PD3 PD4 GND_1 VCC_1 GND_2 VCC_2 PB6 PB7 PD5 PD6 PD7 PB0 PB1 PB2 PB3 PB4 '+
      'PB5 AVCC ADC6 AREF GND_3 ADC7 PC0 PC1 PC2 PC3 PC4 PC5 PC6 PD0 PD1 PD2').split(' '),
    fixed:{VCC_1:'VCC',VCC_2:'VCC',AVCC:'VCC',GND_1:'GND',GND_2:'GND',GND_3:'GND',AREF:'AREF',
      PC6:'NRST',PB3:'MOSI',PB4:'MISO',PB5:'SCK'},
    uart:['PD1','PD0'],bus:['PC4','PC5'],spi:['PB2','PB5','PB4','PB3'],
    analog:['PC0','PC1','PC2','PC3','PC4','PC5','ADC6','ADC7'],
    timers:{PB1:'OC1A',PB2:'OC1B',PD3:'OC2B',PD5:'OC0B',PD6:'OC0A'},
    // PB6/PB7 available on internal RC with AS2=0. ADC6/7 are analog-only.
    outputs:['PD7','PB0','PD4','PD2','PD3','PB1','PB2','PD5','PD6','PC0','PC1','PC2','PC3','PC4','PC5','PD0','PD1','PB6','PB7']
  }
}
export const micros=[ch,avr('168PA',16,1,512,12.8),avr('328P',32,2,1024,18.6)]
export const families=[...micros,...st.map(d=>({...d,family:'st',bits:12,nvm:0}))]
import {timingDevices} from '../stm32/catalog.mjs'
export const captureFamilies=[...families,...timingDevices.map(d=>({...d,family:'st',bits:12,nvm:0}))]
export const byMicro=name=>micros.find(d=>d.model===name)
export const parts={
  pwm:part('NXP','PCA9685PW,118','TSSOP28 SOT361-1，0.65 mm 脚距，A0～A5 及 EXTCLK 接地，0x40，OE 低有效',
    'https://www.nxp.com/docs/en/data-sheet/PCA9685.pdf'),
  light:part('Vishay','VEML7700-TR','顶视图从左到右 1=SCL、2=VDD、3=GND、4=SDA，顶部留透光窗，0x10',
    'https://www.vishay.com/docs/84286/veml7700.pdf'),
  humidity:part('ASAIR','DHT20','SIP4，2.54 mm，网格面朝板图下方，1 脚在左，0x38',
    'https://www.aosong.com/userfiles/files/media/Data%20Sheet%20DHT20%20%20A1.pdf'),
  buzzer:part('Same Sky','CMI-9605IC-0580T','Φ9.6 mm，脚距 5 mm，正极在上，5 V 直流有源电磁蜂鸣器，揭除封条',
    'https://www.sameskydevices.com/product/resource/cmi-9605ic-0580t.pdf'),
  mos:part('Alpha & Omega Semiconductor','AO3400A','SOT-23，1 G、2 S、3 D，低边开关',
    'https://www.aosmd.com/sites/default/files/res/datasheets/AO3400A.pdf'),
  clamp:part('Diodes Incorporated','1N5819HW-7-F','SOD-123，1 脚为阴极，色带朝 5V',
    'https://www.diodes.com/assets/Datasheets/1N5819HW.pdf'),
  isp:part('Samtec','TSW-103-07-G-D','双排 2×3，2.54 mm，针 1 为 MISO，奇数在左，插头红线对准 1',
    'https://suddendocs.samtec.com/prints/tsw-1xx-xx-x-d-xx-xxx-xx-mkt.pdf')
}
