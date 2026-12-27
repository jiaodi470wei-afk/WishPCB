import {part} from './catalog.mjs'

const tmp=part('Texas Instruments','TMP75AIDR',
  'SOIC-8 D，3.3 V，A0～A2 接地，7 位地址 0x48，ALERT 通过 R9 上拉',
  'https://www.ti.com/lit/ds/symlink/tmp75.pdf','C30389')
const eeprom=(name,capacityKB,page,price,lcsc,url)=>({
  name,capacityKB,page,price,source:part('Microchip Technology',name,
    'SOIC-8 SN，3.3 V，'+capacityKB+' KB，'+page+' 字节页，7 位地址 0x50，WP 接地',url,lcsc)
})
export const memories=[
  eeprom('AT24C64D-SSHM-T',8,32,1.6,'C6487','https://ww1.microchip.com/downloads/aemDocuments/documents/MPD/ProductDocuments/DataSheets/AT24C64D-64-Kbit-I2C-Serial-EEPROM-Industrial-Grade-DS20005937.pdf'),
  eeprom('AT24C256C-SSHL-T',32,64,2.7,'C6482','https://ww1.microchip.com/downloads/aemDocuments/documents/MPD/ProductDocuments/DataSheets/AT24C256C-I%C2%B2C-Compatible-%28Two-Wire%29-Serial-EEPROM-256-Kbit-%2832%2C768x8%29-Data-Sheet-DS20006042.pdf'),
  eeprom('AT24C512C-SSHM-T',64,128,4.4,'C54668','https://ww1.microchip.com/downloads/aemDocuments/documents/MPD/ProductDocuments/DataSheets/AT24C512C-I%C2%B2C-Compatible-%28Two-Wire%29-Serial-EEPROM-512-Kbit-%2865%2C536x8%29-20006161C.pdf')
]
export const recordBytes=16
export const byEeprom=name=>memories.find(c=>c.name===name)

// Keep explicit requirements separate from derived bus, memory and time budgets.
export function instruments(req){
  if(!(req.thermometer||req.eeprom||req.logging||req.storageKB||req.memoryPart||req.intervalS||req.historyHours))return null
  if(req.logging===false&&(req.intervalS||req.historyHours))throw new Error('已取消记录，不能同时要求采样周期或保存时长。')
  if(req.eeprom===false&&(req.logging||req.storageKB||req.memoryPart))throw new Error('保存数据需要板载 EEPROM。')
  if(req.logging&&req.thermometer===false)throw new Error('温度记录需要板载测温芯片。')
  if(req.i2c===false)throw new Error('板载测温和 EEPROM 均需要 I2C1 与上拉电阻。')
  const thermometer=req.thermometer||req.logging||false
  const intervalS=req.logging?req.intervalS??300:0,historyHours=req.logging?req.historyHours??24:0
  if(req.logging&&(intervalS<1||intervalS>86400||historyHours<=0))throw new Error('记录周期支持 1 秒至 24 小时，保留时长必须为正。')
  const records=req.logging?Math.ceil(historyHours*3600/intervalS):0
  const neededBytes=Math.max((req.storageKB??0)*1024,records*recordBytes)
  const storage=req.eeprom||neededBytes||req.memoryPart
  const memory=storage?memories.find(m=>(!req.memoryPart||req.memoryPart===m.name)&&m.capacityKB*1024>=neededBytes):null
  if(storage&&!memory)throw new Error('需要 '+neededBytes+' 字节'+(records?'（'+records+' 条 × '+recordBytes+' 字节）':'')+
    '，'+(req.memoryPart?req.memoryPart+' 容量不足':'当前最大单片 EEPROM 为 65536 字节')+'。请调整记录间隔、保留时间或容量。')
  if(!thermometer&&!memory)return null
  return {thermometer,memory:memory?.name??null,capacityKB:memory?.capacityKB??0,page:memory?.page??0,
    records,slots:memory?memory.capacityKB*1024/recordBytes:0,intervalS,historyHours}
}

// TI D0008A and Microchip SN both recommend 1.55 x 0.60 mm lands on
// a 1.27 mm pitch and 5.40 mm row spacing. Pin numbering is a top view.
function soic(ref,value,x,y,source,price,pairs){
  const mm=n=>Math.round(1000*n)/1000
  const pads=pairs.map(([name,net],i)=>({
    number:String(i+1),name,net,x:mm(x+(i<4?-2.7:2.7)),y:mm(y+((i<4?i:7-i)-1.5)*1.27),
    width:1.55,height:.6,smd:true,drill:0
  }))
  return {ref,value,kind:'soic',x:mm(x),y:mm(y),source,price,footprint:'SOIC-8_3.90x4.90_P1.27',
    body:{x:mm(x-1.95),y:mm(y-2.45),width:3.9,height:4.9},pads}
}

export function auxiliaryParts(spec,passive){
  const a=spec.accessories
  if(!a)return []
  const out=[],x=spec.widthMm-13.5
  const decouple=(ref,y)=>passive(ref,'100nF',x+4.875,y-1.155,'3V3','GND',true)
  if(a.thermometer){
    out.push(soic('U3','TMP75',x,10,tmp,6.8,[
      ['SDA','SDA'],['SCL','SCL'],['ALERT','ALERT_N'],['GND','GND'],
      ['A2','GND'],['A1','GND'],['A0','GND'],['V+','3V3']
    ]),decouple('C13',10),passive('R9','4K7',x-5.125,9.875,'3V3','ALERT_N',true))
  }
  if(a.memory){
    const m=byEeprom(a.memory)
    out.push(soic('U4',m.name.split('-')[0],x,18.75,m.source,m.price,[
      ['A0','GND'],['A1','GND'],['A2','GND'],['GND','GND'],
      ['SDA','SDA'],['SCL','SCL'],['WP','GND'],['VCC','3V3']
    ]),decouple('C14',18.75))
  }
  return out
}

export function describeInstruments(spec){
  const rows=[],a=spec.accessories
  if(a?.thermometer)rows.push({ref:'U3',model:tmp.mpn,reason:'板上测温，I²C 地址 0x48，R9 上拉 ALERT，软件轮询温度。'})
  if(a?.memory)rows.push({ref:'U4',model:a.memory,reason:
    a.capacityKB+' KB EEPROM，I²C 地址 0x50，每页 '+a.page+' 字节。'+(a.records?
    '每 '+a.intervalS+' 秒采一次，保留 '+a.historyHours+' 小时需 '+a.records+' 条 × 16 字节，共 '+a.records*recordBytes+' 字节。可容纳 '+a.slots+' 条。':
    '按所需容量选择，WP 接地，写入前先确认数据用途。')})
  return rows
}
