import {benchLanes} from '../auto/bench-lanes.mjs'
import {ids,monitorFor} from './catalog.mjs'

// Build matched parallel taps off the shunt pads, away from the force
// tracks. Any obstruction here rejects placement. An A* fallback on a
// 0.18 mm track would be electrically connected but unsafe as a force lead.
export function kelvinPaths(t,pad,point){
  const paths=[]
  for(const e of t.io){
    const {port,monitor,shunt}=ids(e.i),n=monitorFor(e).pins.length
    for(const k of [1,2]){
      const a=port+'.'+k,z=shunt+'.'+k,sense=monitor+'.'+(n-2+k)
      const [x,y]=point(pad(z)),[u]=point(pad(sense))
      const sy=y-1.875
      paths.push({a,z,bends:[],width:2,role:'force'})
      paths.push({a:z,z:sense,bends:[[x,sy],[u,sy-Math.abs(u-x)]],width:.2,role:'sense'})
    }
    if(n===10)paths.push({a:monitor+'.9',z:monitor+'.8',bends:[],width:.2,role:'bus'})
  }
  return paths
}

// A trunk crosses each row once, with short T stubs to the inner
// monitors. SDA exits north; SCL uses the corridor under the package.
function trunk(list,dy,{lane,pad,point}){
  if(list.length<2)return
  const first=list[0],last=list.at(-1)
  const [a,y]=point(pad(first)),[b]=point(pad(last))
  const turn=dy>0?.625:-.625
  const top=y+dy
  const mid=list.slice(1,-1).map(k=>[point(pad(k))[0],top])
  if(!lane(first,last,[[a,top-turn],[a+.625,top],...mid,[b-.625,top],[b,top-turn]],.2))return
  mid.forEach((v,i)=>lane(list[i+1],first,[],.2,v))
}

export function meterLanes(b,ctx,mode){
  const {lane,pad,point,kept}=ctx
  const t=b.stm32.meter
  for(const {a,z,bends,width} of kelvinPaths(t,pad,point)){
    if(!kept.has(pad(a).net)&&!lane(a,z,bends,width))throw Error('分流支路直达走线受阻 '+a+' / '+z)
  }
  if(!t.tidy)return
  for(const e of t.io){
    const {led,limit}=ids(e.i)
    if(t.faultLeds)lane(led+'.2',limit+'.2')
  }
  for(const bus of [0,1]){
    const pins=name=>t.io.filter(e=>e.bus===bus).map(e=>ids(e.i).monitor+'.'+(monitorFor(e).pins.indexOf(name)+1))
    trunk(pins('SCL'),1.875,ctx)
    trunk(pins('SDA'),-2.375,ctx)
  }
  benchLanes(t,ctx,mode)
}
