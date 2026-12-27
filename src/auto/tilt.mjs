import {part} from '../stm32/catalog.mjs'
import {mm,body,smd,passive} from '../stm32/parts.mjs'

// ADXL343 Rev A figs 3, 49 and ADXL345 Rev G figs 3, 59. These two
// specific order codes have the same land pattern and register map used here.
export const accelerometers=[
  ['ADXL343','C579454',33.20],['ADXL345','C9667',46.70]
].map(([model,code,unit])=>({model,unit,source:part('Analog Devices',model+'BCCZ-RL7',
  'LGA-14 / 3 × 5 mm，左上 1 脚，0x53，焊膏回流装配，板面朝上时 Z 轴约 +1 g',
  'https://www.analog.com/media/en/technical-documentation/data-sheets/'+model+'.pdf',code)}))

export function accelChoices(r,boardCost){
  if(!r.tilt)return []
  const choices=accelerometers.map(({model,unit,source})=>({model,unit,mpn:source.mpn,lcsc:source.lcsc,
    eligible:!r.accelerometer||r.accelerometer===model}))
  const best=choices.filter(t=>t.eligible).sort((a,b)=>a.unit-b.unit)[0]
  if(!best)throw Error('没有符合约束的加速度计。')
  return choices.map(c=>{
    const estimate=Number.isFinite(boardCost)?+(boardCost-best.unit+c.unit).toFixed(2):null
    const over=estimate!==null&&estimate>r.budgetCny
    const reason=!c.eligible?'不符合指定的型号。':over?'整板估价超出 ¥'+r.budgetCny+' 预算。':
      c!==best?'同封装和总线，估价较高。':r.accelerometer?'按指定型号选用。':'静态倾角使用三轴重力分量，满足要求且估价较低。'
    return {...c,selected:c===best,eligible:c.eligible&&!over,estimate,reason}
  })
}
export function tiltConfig(r){
  if(!r.tilt)return {}
  const model=accelChoices(r).find(c=>c.selected).model
  return {tilt:true,tiltPart:model,zeroKey:!!r.zeroKey,holdMs:r.holdMs??0}
}
export function describeTilt(s){
  return s.tilt?s.tiltPart+' / 0x53，±2 g，按三轴重力向量计算相对角度。'+
    (s.zeroKey?'放稳后按 SW2 校零，掉电重置。':'上电默认基准为元件面向上。')+
    (s.holdMs?'连续超限 '+s.holdMs/1000+' 秒才触发。':''):''
}
export function tiltParts(model,x,y){
  const d=accelerometers.find(q=>q.model===model)
  if(!d)throw Error('未知的三轴加速度计。')
  // CS ties to VDDIO for I²C, ALT ADDRESS ties low. Leave reserved 3
  // and 11 unconnected as specified. Pin 1 is at the upper left, top view.
  const pins='VDD_IO GND RSV3 GND GND VS CS INT1 INT2 NC RSV11 SDO SDA SCL'.split(' ')
  const nets=['3V3','GND',null,'GND','GND','ACC_VS','3V3',null,null,null,null,'GND','SDA','SCL']
  const pads=pins.map((name,i)=>{
    const end=i===6||i===13
    const a=end?0:i<6?-1.098:1.098
    const b=end?(i===6?2.098:-2.098):i<6?-.8*(2.5-i):.8*(9.5-i)
    return smd(i+1,name,nets[i],x+a,y+b,end?.55:1.145,end?1.145:.55)
  })
  const px=mm(x-5.625),py=mm(y+.7)
  return [{ref:'U8',kind:'accelerometer',value:model,x,y,pads,body:body(x,y,3,5),price:d.unit,
    footprint:'LGA-14_3x5_P0.80_ADXL34x',source:d.source},
    passive('C19','100nF',x-3.125,y-1.375,'3V3','GND',true),
    passive('C21','100nF',x-3.125,y+1.375,'GND','ACC_VS',true),
    // AVX TAJ A, 3216-18. Positive stripe is at the bottom. Reflow lands
    // 1.4 × 1.8 with 1.2 mm separation (AVX application guide §6.9.1).
    {ref:'C20',kind:'capacitor',polarized:true,value:'1uF',x:px,y:py,
      footprint:'TAJ-A_3216-18_P2.60_POS_BOTTOM',price:3.6,body:body(px,py,1.6,3.2),
      pads:[smd(1,'+','ACC_VS',px,py+1.3,1.8,1.4),smd(2,'-','GND',px,py-1.3,1.8,1.4)],
      source:part('KYOCERA AVX','TAJA105K016RNJ','A 壳 / 1 µF / 16 V / ±10% 钽电容，正极色带对准 + 号',
        'https://datasheets.kyocera-avx.com/TAJ.pdf','C7174')},
    passive('R13','10R',x-8.375,y+2,'3V3','ACC_VS')]
}
