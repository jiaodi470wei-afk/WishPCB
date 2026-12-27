import {part} from '../stm32/catalog.mjs'
import {parts} from './catalog.mjs'

const document='https://sensirion.com/media/documents/33FD6951/6A7C10A0/HT_DS_Datasheet_SHT4x_V7.3.pdf'
const smt=(model,rh,temp,unit)=>({
  model,rh,temp,unit,mount:'smd',address:'0x44',period:1,maxHeight:.59,
  source:part('Sensirion',model+'-AD1B-R2','DFN4 1.5 × 1.5 mm。1 SDA、2 SCL、3 VDD、4 VSS，0x44。中央裸片下不放铜，不盖住感湿孔。',document)
})
// Compare the typical figures at room temperature and mid humidity only.
// No part here is qualified for a guaranteed system-level maximum error.
export const humidityParts=[
  {model:'DHT20',mount:'tht',address:'0x38',rh:3,temp:.5,period:2,unit:6.82,source:parts.humidity},
  smt('SHT40',1.8,.2,10.8),smt('SHT45',1,.1,23.8)
]
export const humidityPart=s=>humidityParts.find(p=>p.model===s.humidityPart)
export const isSht=s=>humidityPart(s)?.mount==='smd'

export function compareSensors(r){
  const period=Math.min(r.sampleSeconds??Infinity,r.logging?r.intervalS??300:Infinity)
  return humidityParts.map(p=>{
    const why=[]
    if(r.humidityModel&&p.model!==r.humidityModel)why.push('指定型号不符')
    if(r.humidityMount&&p.mount!==r.humidityMount)why.push('不符合指定贴装方式')
    if(r.humidityHeight&&(p.maxHeight??Infinity)>r.humidityHeight)why.push('不满足传感器限高')
    if(period<p.period)why.push('读取周期至少 '+p.period+' 秒')
    if(r.typicalRh&&r.typicalRh<p.rh)why.push('典型湿度精度 ±'+p.rh+' %RH')
    if(r.typicalTemperature&&r.typicalTemperature<p.temp)why.push('典型温度精度 ±'+p.temp+' °C')
    return {model:p.model,unit:p.unit,rh:p.rh,temp:p.temp,mount:p.mount,address:p.address,period:p.period,
      reason:why.join('，'),eligible:!why.length}
  })
}

export function selectHumidity(r){
  if(!r.humidity)return {}
  const choices=compareSensors(r)
  const picked=choices.filter(c=>c.eligible).sort((a,b)=>(r.precise?a.rh-b.rh:0)||a.unit-b.unit)[0]
  if(!picked)throw new Error('温湿度传感器无法满足全部条件。'+choices.map(c=>c.model+' '+c.reason).join('。')+'。')
  return {humidityPart:picked.model}
}
export function describeHumidity(s){
  const p=humidityPart(s)
  if(!p)return ''
  return p.model+'，'+(p.mount==='smd'?'DFN 贴片，本体最高 0.59 mm':'直插，2.54 mm 脚距')+
    '，I²C '+p.address+'。室温及中等湿度下典型 ±'+p.rh+' %RH、±'+p.temp+' °C。整板需标定。'
}

export const climateRequest=s=>/SHT4\d/i.test(s)||
  /温湿|湿度|湿温|DHT20/i.test(s)&&/薄型|低矮|扁平|低高度|超薄|贴片|表贴|直插|精度|典型误差|限高|传感器高度|每(?:隔)?(?:1|一)?秒|相对湿度.*%RH/i.test(s)
export function readClimate(s,put,issues,prior){
  if(!/湿度|温湿|SHT4|DHT20/.test(s)&&!prior?.humidity)return s
  const unsupported=/保证|最大(?:误差|偏差)|全(?:温区?|程|范围)|绝对误差|最坏|必须达标|误差(?:不超过|小于|≤)|整板精度/
  if(unsupported.test(s))issues.add('只按器件的室温典型精度筛选，无法承诺整板或全温区误差。')
  if(/(?:整板|整机|总高度|含排针|含连接器|带排针).{0,10}(?:高|薄|MM)|板厚|全部贴片|全贴片|全板表贴/.test(s))
    issues.add('当前限高或贴片要求只针对温湿度探头，整板还包含通孔排针和按键。')
  s=s.replace(/(?:SHT4\d(?:-[A-Z0-9]+)*(?![A-Z0-9])|DHT20(?![A-Z0-9]))/g,(m,at,whole)=>{
    if(/(?:不带|不要|去掉|取消|不装|移除|删除|去除)$/.test(whole.slice(0,at)))return '温湿度'
    const model=m.replace(/-AD1B(?:-R2)?$/,'')
    if(!humidityParts.some(p=>p.model===model))issues.add('该温湿度传感器或地址版本未收录。')
    else put('humidityModel',model)
    return '温湿度'
  })
  if(/SHT4/.test(s))issues.add('温湿度芯片需要使用已校核的完整型号或改为按功能选择。')
  s=s.replace(/(?:温湿度|湿度)?(?:传感器|感湿元件|探头|芯片)(?:本体)?(?:限高|高度|厚度)(?:在|为|小于等于|不超过|最大|不高于|≤|<=|:|=)?(\d+(?:\.\d+)?)(?:MM|毫米)(?:内|以内)?/g,
    (_,n)=>{put('humidityHeight',Number(n));return '温湿度'})
  if(/传感器(?:本体)?(?:限高|高度|厚度)|限高/.test(s))issues.add('仅支持指定温湿度传感器高度不超过多少毫米。')
  s=s.replace(/(?:相对)?(温湿度|湿度|温度|测温)?(?:传感器)?(?:的)?(?:典型)?(?:精度|典型误差)(?:典型值?|目标|要求|约为|约|为|达到|:|=)?(?:±|\+\/-)?(\d+(?:\.\d+)?)(%RH|%|°C|摄氏度|度)/g,
    (_,what,n,u)=>{
      const rh=u.startsWith('%')
      if(rh&&/温度|测温/.test(what)||!rh&&what==='湿度')issues.add('精度单位与被测量不一致。')
      put(rh?'typicalRh':'typicalTemperature',Number(n))
      return '温湿度'
    })
  if(/(?:不要|不用|排除|拒绝|禁止|非)(?:贴片|直插|表贴|薄型)/.test(s))issues.add('请用“贴片温湿度传感器”或“直插温湿度传感器”说明封装。')
  s=s.replace(/(?:更高|较高|高)精度|高精密|精度优先|提高(?:测量|传感器)?精度/g,()=>put('precise',true))
    .replace(/超薄|薄型|低矮|扁平|低高度|贴片(?:式|型)?|表贴(?:式|型)?|SMT|SMD|直插(?:式|型)?/g,m=>put('humidityMount',m.startsWith('直插')?'tht':'smd'))
  return s
}
