import {coreFeed} from './feed.mjs'

// Count each physical copper segment once. Branches end on existing copper.
// Drilled ground returns are reported separately from signal layer changes.
export function routeQuality(b){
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
  const mm=n=>Math.round(n*100)/100
  return {...coreFeed(b),length:mm(length),bottom:mm(bottom),bends,short,sharp,vias,returns,changes:vias-returns}
}

export function routeScore({length,bottom,bends,short,sharp,changes,detour=0}){
  return length+1.05*bottom+2.4*bends+3*short+15*sharp+13*changes+1.5*detour
}

export function routeSummary(q){
  return '走线总长 '+q.length+' mm，'+q.bends+' 处转角，'+q.changes+' 个非接地过孔，'+q.returns+' 个接地过孔。'
}
