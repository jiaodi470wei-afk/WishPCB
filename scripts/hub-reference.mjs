// Analyze real L2 positive images in the board coordinate system, independent
// of the routing objective. A passing result is not an impedance simulation.
import assert from 'node:assert/strict'
import {checkPlane} from '../src/eda/plot-check.mjs'
import {unpackPlots} from '../src/eda/manufacture.mjs'
import {pathQuality} from '../src/hub/check.mjs'

const rounded=n=>Math.round(n*1000)/1000
export function projectedPaths(board,nets,sample,pitch=.025){
  const result=[]
  for(const net of nets){
    const segments=board.traces.filter(t=>t.net===net)
    assert.ok(segments.length&&segments.every(t=>t.layer==='top'),net+' 应全程走顶层')
    const pth=board.components.flatMap(c=>c.pads.filter(p=>!p.smd&&p.net===net))
    let checked=0,launches=0,length=0,uncovered=0,edgeMissing=0,centerMissing=0,first
    for(const t of segments){
      for(let i=1;i<t.points.length;i++){
        const [x,y]=t.points[i-1],[u,v]=t.points[i]
        const dx=u-x,dy=v-y,mm=Math.hypot(dx,dy)
        assert.ok(mm>0&&t.width>0)
        const steps=Math.ceil(mm/pitch),side=Math.ceil(t.width/(2*pitch))
        for(let j=0;j<=steps;j++){
          const a=x+dx*j/steps,b=y+dy*j/steps
          // Ignore only same-net drilled header lands. Evaluate the rest
          // at full trace width, including all surface-mounted pads.
          if(pth.some(p=>Math.max(Math.abs(p.x-a),Math.abs(p.y-b))<=p.diameter/2+.325)){
            launches++
            continue
          }
          checked++
          const center=sample(a,b)
          let edge=true
          for(let k=1;k<=side;k++){
            const d=k*t.width/(2*mm*side)
            if(!sample(a-d*dy,b+d*dx)||!sample(a+d*dy,b-d*dx)){edge=false;break}
          }
          if(j>0)length+=mm/steps
          if(!center)centerMissing++
          if(!edge)edgeMissing++
          if(!center||!edge){
            first??=[rounded(a),rounded(b)]
            if(j>0)uncovered+=mm/steps
          }
        }
      }
    }
    assert.ok(checked>0)
    result.push({net,checked,launches,mm:rounded(length),uncovered:rounded(uncovered),centerMissing,edgeMissing,...(first?{first}:{})})
  }
  return result
}
export function inspectReference(board,gerber){
  const nets=pathQuality(board).pairs.flatMap(p=>p.nets)
  if(!nets.length)return []
  const data=unpackPlots(gerber)
  const layer=board.stackup?15:2
  const text=data.get(board.stackup?'Gerber_InnerLayer1.G1':'Gerber_BottomLayer.GBL').toString('utf8')
  let readings
  checkPlane(board,text,layer,'GND',(sample,step)=>{readings=projectedPaths(board,nets,sample,step)})
  return readings
}
