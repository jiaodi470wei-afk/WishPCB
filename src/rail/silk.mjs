import {ids} from './catalog.mjs'
import {gap,land} from '../stm32/geometry.mjs'

export function meterMark(c){
  if(c.kind==='screw')return [-1,0,[-5.3,-3.4],[-4.6,-4.1]]
  if(c.kind==='fram')return [-1,1,[-2.7,2.39],[-2.7,3.04]]
  if(c.kind==='current-monitor')return c.pads.length===10?
    [1,-1,[1.65,-2.56],[1.65,-1.91]]:[1,-1,[2.69,-3.04],[2.69,-2.39]]
}

const captions=[[-2.5,'OUT+'],[2.5,'IN+']]
export function meterInk(c,b,g,{line,text}){
  const {kind,x,y}=c
  if(kind==='screw'){
    line([[-5.3,-3.4],[-4.6,-4.1],[5.3,-4.1],[5.3,4.1],[-5.3,4.1],[-5.3,-3.4]],.17)
    line([[0,-4.1],[0,-1.05]])
    line([[-5.3,1.85],[5.3,1.85]])
    for(const [dx,s] of captions){
      line([[dx-.65,3.33],[dx,3.8],[dx+.65,3.33]],.18)
      text(g,x+dx,y-5.52,s,1.02,.174)
    }
    g.label={x,y:y+2.89}
    return true
  }
  if(kind==='current-monitor'||kind==='fram'){
    const [sx,,a,z]=meterMark(c)
    line([a,z,[a[0]+sx*.42,(a[1]+z[1])/2],a],.15)
    const w=c.body.width/2+.18,h=c.body.height/2-.12
    for(const side of [-1,1])line([[w*side,-h],[w*side,0],[w*side,h]])
    g.label={x,y}
    return true
  }
  if(c.ref==='J10'){
    line([[-1.37,-2.14],[-.88,-2.63],[1.37,-2.63],[1.37,2.63],[-1.37,2.63],[-1.37,-2.14]],.16)
    line([[-1.37,0],[1.37,0]])
    text(g,x+4.38,y-.9,'REF',1.03,.165)
    text(g,x+4.38,y+.99,'GND',1.03,.165)
    line([[2.42,2.55],[6.34,2.55]])
    line([[3.12,3.07],[5.64,3.07]])
    line([[3.8,3.59],[4.96,3.59]])
    return true
  }
  return false
}

export function terminalClearance(board){
  const lands=board.components.flatMap(c=>c.pads.map(p=>land(p,c.ref+'.'+p.number)))
  for(const c of board.components.filter(c=>c.kind==='screw')){
    for(const [dx,s] of captions){
      const x=c.x+dx,y=c.y-5.52,w=s.length*.52+.1
      const o=lands.find(l=>gap({rect:true,x:x-w,y:y-.68,u:x+w,v:y+.68,r:0},l)<.16)
      if(o)return c.ref+' 标注接近 '+o.ref
    }
  }
}

export function meterLegend(board,result,base,{text,free,box,glyph,reserved}){
  const {widthMm:w,heightMm:h,stm32:{meter:t}}=board
  const find=id=>board.components.find(c=>c.ref===id)
  for(const item of result.values())for(const p of item.paths)if(p.circle){
    const [x,y,r]=p.circle
    reserved.push(box(x,y,2*r+p.width,2*r+p.width))
  }
  const mark=(x,y,s,size=.95,stroke=.155)=>{
    if(!free(glyph(x,y,s,size),.095))return false
    text(base,x,y,s,size,stroke)
    return true
  }
  function stroke(points,width=.155){base.paths.push({points,width})}
  const top=find('U11').pads[0].y
  const xs=t.io.map(e=>find(ids(e.i).port).x)
  const pitch=xs.length>1?xs[1]-xs[0]:20
  // Symmetric dividers, current direction and ratings stay in the same
  // column as the shunt. Connector labels live outside the assembled body.
  for(const i of [...xs.keys(),xs.length]){
    const x=xs[0]+pitch*(i-.5),y=top-2.875
    const slot=box(x,(h-1.65+y)/2,.2,h-1.65-y)
    if(free(slot,.08)){
      stroke([[x,y],[x,h-1.65]],.16)
      reserved.push(slot)
    }
  }
  for(const e of t.io){
    const {i,mV,mA}=e,ref=ids(i),x=xs[i]
    const v=String(mV/1000)+'V',limit=mA%1000?mA+'mA':mA/1000+'A'
    const cx=x+4.66
    mark(cx,top+1.05,v,.98,.16)
    mark(cx,top+3.28,limit,limit.length>5?.78:.9,.145)
    mark(x,h-17.33,'CH '+(i+1),1.17,.193)
    const at=(id,choices)=>{
      const g=result.get(id)
      if(!g||g.label)return
      const c=find(id)
      for(const [u,v] of choices){
        const q=glyph(c.x+u,c.y+v,id,.82)
        if(!free(q,.1))continue
        g.label={x:c.x+u,y:c.y+v}
        reserved.push(q)
        return
      }
    }
    at(ref.shunt,[[-5.68,0],[5.68,0]])
    at(ref.led,[[-3.66,0],[-3.66,-.65],[0,-1.95]])
    at(ref.limit,[[3.36,0],[3.36,-.65],[0,-1.95]])
    at(ref.cap,[[0,1.95],[0,-1.95],[-.45,1.85]])
  }
  const x=11.25,y=8.2
  const brand=box(x,y+1.1,11.3,6)
  let branded=false
  if(free(brand,.13)){
    stroke([[-4.9,0],[-2.6,0],[-1.85,-1.05],[-.65,1.24],[.7,-1.42],[1.93,.85],[2.6,0],[4.9,0]]
      .map(([u,v])=>[x+u,y+v]),.235)
    branded=mark(x,y+2.98,'WISHPCB',1.31,.21)
    reserved.push(brand)
  }
  if(t.indicator)mark(w-37,26.36,'RUN')
  mark(w-15.8,3.16,'USB   /   5V',.98)
  const title='RAIL  '+String(t.channels).padStart(2,'0')
  for(const [a,d] of [[w-11.45,37.1],[11.65,37.5],[w-10,37.5],[15,h-37],[w-18,4]]){
    if(!mark(a,d,title,1.35,.21))continue
    mark(a,d+2.75,'DC  /  COMMON GND',.81,.14)
    break
  }
  return branded
}
