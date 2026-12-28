import {isDeepStrictEqual as same} from 'node:util'

// Nominal JLC04161H-7628 build. Values in mm, excluding mask and ink.
// Physical order is defined by zIndex, never by the numeric layer name.
export function innerStack(rail='3V3'){
  if(!['3V3','5V'].includes(rail))throw new Error('四层电源平面需要唯一的逻辑电源网络。')
  const layer=(id,zIndex,mm,name,net)=>({id,zIndex,mm,name,...(net?{net}:{})})
  return {
    count:4,reference:'JLC04161H-7628',nominalMm:1.6,
    layers:[layer(1,1000,.035,'TOP'),layer(361,1001,.2104,'PP 7628 A'),
      layer(15,1002,.0152,'L2 GND','GND'),layer(362,1003,1.065,'FR4 CORE'),
      layer(16,1004,.0152,'L3 '+rail,rail),layer(363,1005,.2104,'PP 7628 B'),
      layer(2,9000,.035,'BOTTOM')]
  }
}

export const planes=b=>b.stackup?.layers.filter(l=>l.net)??[]
export const planeNet=b=>b.stackup?.layers.find(l=>l.id===16)?.net
export const countLayers=b=>b.stackup?.count??2
export const totalMm=profile=>+profile.layers.reduce((n,l)=>n+l.mm,0).toFixed(4)
export function stackValid(b,s){
  return (s.layerCount===4?same(b.stackup,innerStack(s.rail??'3V3')):!b.stackup)
}

export function editorStackMatches(b,raw){
  if(!b.stackup)return true
  const scale=raw?.unit==='mil'?.0254:raw?.unit==='mm'?1:null
  if(!scale||!Array.isArray(raw.layers))return false
  const actual=raw.layers.filter(l=>l.kind==='copper'||l.kind==='dielectric')
  return actual.length===b.stackup.layers.length&&b.stackup.layers.every(({id,zIndex,mm,name,net},i)=>{
    const a=actual[i]
    return a.layerId===id&&a.zIndex===zIndex&&Math.abs(a.thickness*scale-mm)<.0001&&
      (id>=361?a.kind==='dielectric':a.kind==='copper')&&(!net||a.layerType==='SIGNAL'&&a.layerName===name)
  })
}

export const automaticLayers=r=>r.layerCount==='auto'||r.usbLink&&r.layerCount===undefined

export function chooseLayers(s){
  if(s.layerCount===2||s.layerCount===4)return s.layerCount
  const channels=(s.adc??0)+(s.pwm??0)+(s.gpio??0)
  const devices=[s.humidity,s.light,s.thermometer,s.tilt,s.logging,s.buzzer].filter(Boolean).length
  return s.usbLink||channels>=10||devices>=3&&channels>=3?4:2
}

export function stackSelection(s,explicit){
  const count=s.layerCount??2
  const how=explicit===4||explicit===2?'按指定层数。':
    count===4?(s.hub?'USB 与差分接口就近参考连续地平面，收发器分别去耦。':s.meter?'独立低压逻辑电源和参考地，分流通道只在顶层串接。':s.capture?'USB 与并行输入优先参考连续地，逻辑电源独立铺铜。':s.drive?'调速功率回路和 USB 使用连续参考地，动力单独走顶层。':s.usbLink?'USB 数据对就近参考地，数字模块和模拟输入分别就近取电。':'为供电与回流单独留层。'):'保留双层以简化制板。'
  return {count,reason:how+(count===4?'L1 元件与信号，L2 GND，L3 '+(s.rail??'3V3')+'，L4 信号。':'顶层装配，底层实铺 GND。')}
}

export function readLayers(text,put,issues){
  const values={'单':1,'一':1,'双':2,'两':2,'二':2,'三':3,'四':4,'六':6,'八':8,'十':10}
  let s=text.replace(/不(?:只|仅)?(?:局限|限)(?:于)?(?:双|两|二|2)层(?:板)?|(?:自动|自己|自主|按需)(?:决定|选择|确定|选)(?:做|用|PCB|板子|板)?(?:几层|层数|层|叠层)|(?:PCB|板)?(?:层数|叠层)(?:由?(?:你|愿板))?(?:自选|不限|自动|自主|按需|自己)(?:选择|决定|确定|选)?|(?:选|用|做)几层(?:板)?(?:由愿板)?(?:自动|自主|自己)(?:选择|决定|确定)/g,()=>put('layerCount','auto'))
  s=s.replace(/(不要|不用|不需要|禁止|避免|不做|不要做)?(\d+|[单双一两二三四五六七八九十]+)(?:个)?(?:铜)?层(?:PCB|电路板|板)?/g,(_,negative,n)=>{
    const count=values[n]??+n
    if(![2,4].includes(count)){issues.add('已验证的铜层数为 2 或 4，不能按其他层数出图。');return ''}
    return put('layerCount',negative?6-count:count)
  })
  s=s.replace(/(?:独立|单独)(?:内层)?地平面|多层(?:PCB|电路板|板)|内层(?:电源|地)|(?:电源层和地层|地层和电源层)/g,()=>put('layerCount',4))
  return s
}
