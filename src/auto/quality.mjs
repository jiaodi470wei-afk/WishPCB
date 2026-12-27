import {coreFeed} from './feed.mjs'

// Count each physical copper segment once. Branches end on existing copper.
// Drilled ground returns are reported separately from signal layer changes.
export function routeQuality(b,{separatePower=!!(b.stackup||b.stm32?.usbLink)}={}){
  let length=0,bottom=0,bends=0,short=0,sharp=0
  for(const {points:p,layer} of b.traces){
    bends+=p.length-2
    for(let i=1;i<p.length;i++){
      const x=p[i][0]-p[i-1][0],y=p[i][1]-p[i-1][1],d=Math.hypot(x,y)
      length+=d
      if(layer==='bottom')bottom+=d
      if(i>1&&i<p.length-1&&d<.75)short++
      if(i>1&&x*(p[i-1][0]-p[i-2][0])+y*(p[i-1][1]-p[i-2][1])<=0)sharp++
    }
  }
  const vias=b.vias.length,returns=b.vias.filter(v=>v.net==='GND').length
  // A via carrying the logic rail is still a supply via on a two-layer PCB.
  // On a 5 V MCU the logic rail and the input must not be counted twice.
  const rail=b.core?.rail??'3V3'
  const power=separatePower?b.vias.filter(v=>v.net===rail).length:0
  const supply=separatePower?b.vias.filter(v=>v.net!==rail&&['VBUS','5V','3V3','VM','VM_IN'].includes(v.net)).length:0
  const mm=n=>Math.round(n*100)/100
  return {...coreFeed(b),length:mm(length),bottom:mm(bottom),bends,short,sharp,vias,returns,
    ...(separatePower?{power,supply}:{}),changes:vias-returns-power-supply}
}

export function routeScore({length,bottom,bends,short,sharp,changes,detour=0,supply=0,power=0,entry}){
  // A transfer between routed outer layers still costs more than a short
  // tap to the inner rail even when they carry the same voltage.
  return length+1.05*bottom+2.4*bends+3*short+15*sharp+13*changes+1.5*detour+9*supply+(entry===undefined?13:1)*power
}

export function routeSummary(q){
  if(q.supply!==undefined)return '走线总长 '+q.length+' mm，'+q.bends+' 处转角，'+q.changes+' 个信号换层孔，'+q.returns+' 个接地孔，'+(q.supply+(q.power??0))+' 个供电过孔。'
  return '走线总长 '+q.length+' mm，'+q.bends+' 处转角，'+q.changes+' 个非接地过孔，'+q.returns+' 个接地过孔。'
}
