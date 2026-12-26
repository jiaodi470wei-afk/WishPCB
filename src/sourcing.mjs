// 感应板和按键板的实物参考。标准件按系列订货规则组合，料号不等同于实时库存或报价。
import {kLabel} from './threshold.mjs'
const murata='https://pim.murata.com/asset/pim4/ceramicCapacitorLead/RDE_X7R_X7S_25V-100V_E_PDF_CERAMICCAPACITORLEAD?lastModifiedDatetime=20250909130222'
const mfr='https://www.yageogroup.com/content/Resource%20Library/Datasheet/YAGEO-MFR_DATASHEET.pdf'
const parts={
  button:['OMRON','B3F-6020','C2733617','常开两脚，6×6 mm，高 5 mm，脚距 5.00 mm，孔径 1.05 mm','https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf'],
  GREEN:['Kingbright','WP710A10LGD','','低电流绿灯，Φ3 mm，跨距 2.54 mm，平边朝 K','https://www.kingbrightusa.com/images/catalog/spec/WP710A10LGD.pdf'],
  YELLOW:['Kingbright','WP710A10LYD','','低电流黄灯，Φ3 mm，跨距 2.54 mm，平边朝 K','https://www.kingbrightusa.com/images/catalog/spec/WP710A10LYD.pdf'],
  comparator:['Texas Instruments','LM393P','C5209','直插 PDIP-8，排距 7.62 mm，缺口朝上','https://www.ti.com/lit/ds/symlink/lm393.pdf'],
  power:['XKB Connection','X6511WV-02H-C60D30','C706874','单排 1×2，跨距 2.54 mm，建议孔径 1.02 mm','https://datasheet.lcsc.com/datasheet/pdf/418a918ff249aca424d0b4f258558b75.pdf?productCode=C706874'],
  led:['Kingbright','WP710A10LID','','低电流红灯，Φ3 mm，跨距 2.54 mm，平边朝 K','https://www.kingbrightusa.com/images/catalog/spec/WP710A10LID.pdf'],
  photoresistor:['JCHL','GL5528(10-20)','C10081','跨距 3.4 mm，遮挡 D1 的直接光线','https://www.lcsc.com/product-detail/Photoresistors_JCHL-Shenzhen-Jing-Chuang-He-Li-Tech-GL5528-10-20_C10081.html'],
  thermistor:['JDT','MF52A103F3950 (J1)','C56508589','R25 10 kΩ，B25/50 3950 K，预弯至 2.54 mm','https://datasheet.lcsc.com/datasheet/pdf/53d050474805d1a7514de53424256519.pdf?productCode=C56508589'],
  '100nF':['Murata','RDER71H104K0K1H03B','','50 V X7R ±10%，跨距 5 mm，本体宽 4 mm，厚 2.5 mm',murata],
  '1uF':['Murata','RDER71H105K2K1H03B','','50 V X7R ±10%，跨距 5 mm，本体宽 5.5 mm，厚 3.15 mm',murata]
}

export function sourceFor(c){
  const row=parts[c.kind==='capacitor'||c.kind==='led'&&c.value!=='RED'?c.value:c.kind]
  if(c.kind==='resistor'){
    const code=c.value.endsWith('R')?kLabel(parseFloat(c.value)/1000):c.value
    return {maker:'YAGEO',mpn:'MFR-12FRF52-'+code,lcsc:'',fit:'MFR-12 系列 1/6 W ±1%，轴向预弯至 7.62 mm，按订货规则选值',url:mfr}
  }
  if(!row)throw new Error('缺少参考器件 '+c.ref)
  const [maker,mpn,lcsc,fit,url]=row
  return {maker,mpn,lcsc,fit,url}
}

export function supplyFields(c){
  if(!c.source)return {}
  // 本地封装没有与立创云库绑定。商城货号只作备料参考，不能伪装成官方器件关联。
  const {maker,mpn}=c.source
  return {'Manufacturer Part':mpn,Manufacturer:maker}
}

export function purchaseList(v){
  const groups=new Map()
  for(const c of v.board.components){
    if(!c.source)continue
    const {maker,mpn}=c.source,key=maker+'|'+mpn
    if(!groups.has(key))groups.set(key,{...c.source,value:c.value,refs:[],count:0,total:0})
    const row=groups.get(key)
    // 一种排针可能同时用于输入、负载和供电。按订货号合并采购数量，保留所有用途。
    if(!row.value.split(' / ').includes(c.value))row.value+=' / '+c.value
    row.refs.push(c.ref)
    row.count++
    row.total+=v.spec.quantity
  }
  return [...groups.values()]
}

export function purchasing(v){
  const orders=purchaseList(v)
  if(!orders.length)return {}
  const csv=[['参考制造商','参考制造商料号','立创编号','元件值','位号','每板用量','整批净用量','规格与装配','参考资料'],
    ...orders.map(p=>[p.maker,p.mpn,p.lcsc,p.value,p.refs.join(' '),p.count,p.total,p.fit,p.url])]
  return {'procurement.csv':'\ufeff'+csv.map(row=>row.map(value=>'"'+String(value).replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n'}
}
