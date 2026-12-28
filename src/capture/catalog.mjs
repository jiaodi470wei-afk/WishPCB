import {part} from '../stm32/catalog.mjs'
import {mm,body,smd,passive} from '../stm32/parts.mjs'

// Absolute maximum ratings aren't logic thresholds. All inputs are passive
// taps with respect to the target. No probe pin exports a supply.
const logic=(mpn,lcsc,fit)=>part('Texas Instruments',mpn,fit,
  'https://www.ti.com/lit/ds/symlink/'+mpn.replace(/(DBVR|PWR)$/,'').toLowerCase()+'.pdf',lcsc)
export const gates={
  shift:{lanes:1,low:true,price:1.39,source:logic('SN74LV1T34DBVR','C100024',
    'DBV5，2 入 4 出，同相低阈值，1 脚空。3V3 单电源，输入须满足转换速率限制')},
  clean:{lanes:1,schmitt:true,price:.72,source:logic('SN74LVC1G17DBVR','C7836',
    'DBV5，2 入 4 出，同相施密特，1 脚空。3V3 单电源')},
  pair:{lanes:2,schmitt:true,price:.94,source:logic('SN74LVC2G17DBVR','C10429',
    'DBV6，1→6、3→4，2 脚接地、5 脚电源，双同相施密特')},
  octal:{lanes:8,price:2.31,source:logic('SN74LVC541APWR','C113281',
    'PW20，脚距 0.65 mm，双低有效使能接地，输入 A1 至 A8，未用输入接地')},
  wide:{lanes:8,low:true,price:5.78,source:logic('SN74LV8T245PWR','C20345798',
    'PW20，脚距 0.65 mm，DIR 固定高，OE 低，只允许 A 到 B，未用 A 接地')}
}
export const suppressor=part('Nexperia','PESD5V0U1BA,115','SOD323 双向低容静电抑制，5 V 工作反向电压，无极性',
  'https://assets.nexperia.com/documents/data-sheet/PESD5V0U1BA.pdf','C552574')

export const seq=(n,f)=>Array.from({length:n},(_,i)=>f(i))
export const inNet=i=>'IN'+i, gateNet=i=>'A'+i, buffered=i=>'Y'+i, sampleNet=i=>'D'+i
export const jack=i=>'J'+(20+i), tvs=i=>'D'+(10+i), series=i=>'R'+(20+i), bias=i=>'R'+(30+i), damp=i=>'R'+(40+i)
export function network(ref,value,...args){
  const c=passive(ref,value,...args)
  const code={'47K':'C105579','33R':'C108661'}[value]
  if(code)c.source={...c.source,lcsc:code}
  return c
}

export function shunt(i,x,y){
  return {ref:tvs(i),kind:'line-esd',value:'PESD5V0U1BA',source:suppressor,x,y,price:.58,
    body:body(x,y,1.8,1.35),footprint:'SOD323_SC76',pads:[
      smd(1,'IO',inNet(i),x-1.125,y,.8,.8),smd(2,'RET','GND',x+1.125,y,.8,.8)]}
}

// Package rotated with pin 1 at lower left, input lands facing the
// connector row. Channel order survives both orientation and pad numbering.
export function pinRows({type,start,count}){
  const label=i=>i<count?gateNet(i+start):'GND'
  const output=i=>i<count?buffered(i+start):null
  const n=gates[type].lanes
  if(n===1)return [['NC',null],['A',label(0)],['GND','GND'],['Y',output(0)],['VCC','3V3']]
  if(n===2)return [['1A',label(0)],['GND','GND'],['2A',label(1)],['2Y',output(1)],['VCC','3V3'],['1Y',output(0)]]
  const shift=type==='wide'
  return [shift?['DIR','3V3']:['OE1','GND'],...seq(n,i=>['A'+(i+1),label(i)]),['GND','GND'],
    ...seq(n,i=>[(shift?'B':'Y')+(8-i),output(7-i)]),[shift?'OE':'OE2','GND'],['VCC','3V3']]
}

export function frontend(g,x,y){
  const {price,source,lanes}=gates[g.type],many=lanes===8
  const rows=pinRows(g),first=many?10:3
  const half=many?2.9:1.3,span=many?.65:.95
  const pads=rows.map(([name,net],i)=>{
    const pos=i<first?i:rows.length-1-i+(rows.length===5&&i===3?1:0)
    return smd(i+1,name,net,x+(pos-(first-1)/2)*span,y+(i<first?half:-half),many?.45:.6,many?1.5:1.1)
  })
  const c={ref:g.ref,kind:'receiver',value:source.mpn,source,x,y,price,pads,body:body(x,y,many?6.5:3,many?4.4:1.75),
    footprint:many?'TSSOP20_P0.65_S':'DBV'+rows.length+'_P0.95_S'}
  // For DBV6 the supply is the middle land. Keep the capacitor above it
  // between the outgoing tracks. DBV5 and PW20 have VCC in the far corner.
  const cap=lanes===2?passive(g.cap,'100nF',x,y-3.75,'GND','3V3',true):
    passive(g.cap,'100nF',mm(x-(many?5.125:3.125)),mm(y-half),'GND','3V3')
  return [c,cap]
}
