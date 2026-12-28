import {screw,isJL,shiftRows} from './connection.mjs'
import {peerTag} from './lab-terms.mjs'
import {ids,label} from './catalog.mjs'
import {slotCenter} from './layout.mjs'

export function hubMark(c){
  if(c.kind==='can-esd')return [-1,1,[-1.68,.78],[-1.68,1.38]]
  if(c.kind!=='interface')return
  if(c.footprint.includes('DBV'))return c.footprint.endsWith('R90')?[1,-1,[.63,-2.23],[1.27,-2.23]]:[-1,1,[-1.27,2.23],[-.63,2.23]]
  if(c.ref==='U8')return [1,-1,[1.25,-.88],[1.25,-1.52]]
  if(c.footprint.includes('DCU'))return [1,1,[1.29,1.32],[1.84,1.32]]
  if(c.footprint.includes('PW'))return [-1,1,[-2.95,2.52],[-2.95,3.18]]
  const u=c.pads.length===14?3.81:1.905
  return [1,-1,[u-.32,-3.98],[u+.32,-3.98]]
}
export function hubInk(c,b,g,{line,text,glyph,reserved}){
  const {kind,x,y,body}=c
  const mark=hubMark(c)
  if(mark){
    const [sx,,a,z]=mark
    if(c.footprint.includes('DBV'))line([a,z,[(a[0]+z[0])/2,Math.sign(a[1])*2.56],a])
    else if(c.ref==='U8')line([a,z,[1.6,-1.2],a])
    else if(c.footprint.includes('DCU'))line([a,z,[1.565,1.68],a])
    else if(a[1]===z[1])line([a,z,[(a[0]+z[0])/2,-4.39],a])
    else line([a,z,[a[0]+sx*.3,(a[1]+z[1])/2],a])
    if(kind==='can-esd'){
      line([[-1.54,-.75],[-1.54,-.1],[1.54,-.1],[1.54,-.75]])
    }else{
      for(const sign of [-1,1]){
        if(c.footprint.includes('DCU'))line([[-.75,sign*1.22],[0,sign*1.22],[.75,sign*1.22]])
        else{
          const w=body.width/2+.15,h=body.height/2-.25
          line([[sign*w,-h],[sign*w,0],[sign*w,h]])
        }
      }
      if(!c.footprint.includes('DCU'))g.label={x,y}
    }
    return true
  }
  if(c.ref==='J4'){
    line([[-3.8,-3.44],[3.14,-3.44],[3.8,-2.78],[3.8,2.44],[-3.8,2.44],[-3.8,-3.44]])
    line([[-.49,-3.43],[-.49,-2.82],[.49,-2.82],[.49,-3.43]])
    text(g,x-2,.76,'G',.75,.14)
    text(g,x+1.65,.76,'+5V',.75,.14)
    return true
  }
  if(c.ref==='D5'){
    for(const s of [-1,1])line([[-3.55,s*1.06],[-3.55,s*1.62],[3.55,s*1.62],[3.55,s*1.06]])
    line([[3.6,-1.6],[3.6,1.6]],.22)
    line([[3.99,-1.6],[3.99,1.6]],.17)
    return true
  }
  if(kind!=='header'||!/^J[12][1-4]$/.test(c.ref))return false
  if(isJL(c)){
    // The outer line marks the clearance envelope. Put the wire legend
    // outside the plastic body, readable after hand assembly.
    const w=body.width/2,h=body.height/2
    line([[-w+.75,-h],[w,-h],[w,h],[-w,h],[-w,-h+.75],[-w+.75,-h]])
    // line() translates footprint-relative coordinates. Text is absolute.
    const one=c.pads[0].x-x
    line([[one-.85,-4.5],[one+.85,-4.5],[one,-3.65],[one-.85,-4.5]])
    for(const p of c.pads){
      const name=p.net.split('_').at(-1)
      const key=({GND:'G',Y:'Y+',Z:'Z-',A:'A+',B:'B-'})[name]??name
      text(g,p.x,y+6.86,key,.9,.15)
      const u=p.x-x
      line([[u-1,4.8],[u-1,4.1],[u+1,4.1],[u+1,4.8]])
    }
    g.label={x:x-w+1.75,y:y-h-1.02}
    reserved.push(glyph(g.label.x,g.label.y,c.ref,.82))
    return true
  }
  const end=body.width/2+.04,h=1.31
  line([[-end+.45,-h],[end,-h],[end,h],[-end,h],[-end,-h+.45],[-end+.45,-h]])
  line([[-end+2.58,-h],[-end+2.58,h]])
  if(c.ref[1]==='1'){
    const names={GND:'G',REF:'REF',TX:'TX',RX:'RX'}
    for(const p of c.pads){
      const k=p.net.split('_').at(-1)
      text(g,p.x,y+2.23,names[k]??k,k==='REF'?.73:.84,.14)
    }
    g.label={x:x-end-2.1,y}
  }else{
    const tx=c.value==='TX LINK'
    text(g,x,y-2.35,tx?'TX ON':c.value,.87,.145)
    g.label={x,y:y+2.44}
  }
  reserved.push(glyph(g.label.x,g.label.y,c.ref,.82))
  return true
}

export function hubLegend(b,result,base,{text,free,box,glyph,reserved}){
  const {widthMm:w,heightMm:h,stm32:{hub:t}}=b
  const seek=ref=>b.components.find(p=>p.ref===ref)
  const mark=(x,y,str,size=.98,stroke=.16)=>{
    if(!free(glyph(x,y,str,size),.08))return false
    text(base,x,y,str,size,stroke)
    return true
  }
  // Keep the four pull-ups visually paired around the translator. Reserve
  // their narrow slots before the label search for the larger USB parts.
  if(t.external5V){
    const fixes={R13:[[.38,-2.2],[.8,-2.2],[1.2,-2.32],[2.5,-1.8]],R12:[[.38,2.2],[.8,2.2],[1.2,2.32],[2.5,.4]],
      R11:[[-2.55,0],[-2.55,-.6],[-2.55,.6]],R10:[[-2.55,0],[-2.55,.6],[-2.55,-.6]],
      U8:[[2.5,0],[3.1,0],[4.98,1.68]],C27:[[-.6,-2.32],[-1.1,-2.52],[-1.55,-2.2]],
      C28:[[-.18,2.15],[-.8,2.16],[-1,2.4]]}
    for(const [ref,spots] of Object.entries(fixes)){
      const c=seek(ref)
      if(!c)continue
      for(const [dx,dy] of spots){
        const x=c.x+dx,y=c.y+dy,g=glyph(x,y,ref,.82)
        if(!free(g,.12))continue
        result.get(ref).label={x,y}
        reserved.push(g)
        break
      }
    }
  }
  const draw=(points,width=.155)=>base.paths.push({points,width})
  const center=i=>slotCenter(w,t.io.length,i)
  const row=h-shiftRows(t),start=row-34
  for(const e of t.io){
    const x=center(e.slot),ref=ids(e.i),title='P'+(e.i+1)+'   '+label[e.type].replace('-','')
    // The large port ID is a stable wire-side legend, independent of
    // whether MCU pin assignment permutes the connector order.
    const role=peerTag(e)
    if(role)text(base,x,row-33,'P'+(e.i+1)+'  '+label[e.type].replace('-','')+'  '+role,1.02,.165)
    else text(base,x,row-33,title,1.14,.18)
    if(e.slot){
      const sep=(center(e.slot-1)+x)/2
      draw([[sep,start],[sep,h-1.5]])
      reserved.push(box(sep,(start+h-1.5)/2,.35,h-1.5-start))
    }
    const left=x-9.25,right=x+9.25
    draw([[left,row-33.95],[left,row-32.05],[left+1.12,row-32.05]],.2)
    draw([[right,row-33.95],[right,row-32.05],[right-1.12,row-32.05]],.2)
    const led=seek(ref.led)
    if(led?.y===6.125){
      // A column of designators sits to the left of each light. The port ID
      // between those two rows stays clear of the LED polarity stripe.
      const u=led.x-2.25
      for(const c of [led,seek(ref.limit)]){
        if(!free(glyph(u,c.y,c.ref,.82),.1))continue
        result.get(c.ref).label={x:u,y:c.y}
        reserved.push(glyph(u,c.y,c.ref,.82))
      }
      mark(u,4.5625,'P'+(e.i+1),.96,.175)
    }else if(led&&led.y<10)mark(led.x,led.y+2.65,'P'+(e.i+1),.94,.15)
    if(screw(e)){
      if(e.type==='uart')mark(x+3.75,row-10.1,e.level==='ref'?'VREF IN':String(e.level).replace('.','V')+(Number.isInteger(e.level)?'V':''),.91)
      continue
    }
    if(e.type==='uart')mark(x+3.5,h-10.1,e.level==='ref'?'VREF IN':String(e.level).replace('.','V')+(Number.isInteger(e.level)?'V':''),.91)
    if(e.type==='422')mark(x-6.7,h-9.6,'Y+ Z-',.85)
    if(e.type==='485')mark(x,h-8.4,'A+   B-',.91)
    if(e.type==='232')mark(x,h-8.4,'RS232',.91)
    if(e.type==='can')mark(x+6.3,h-8.4,'CAN',.91)
  }
  if(t.indicator){const d=seek('D1');mark(d.x,d.y+2.4,'TX EN',.9)}
  if(t.external5V)mark(w-11,3.16,'USB',.98)
  else mark(w-15.8,3.16,'USB   /   5V',.98)
  for(const [x,y] of [[18,27.5],[18,29.5],[19.5,12],[21,26],[w-30.5,32]]){
    const patch=box(x,y,22,6.5)
    if(!free(patch,.15))continue
    const line=(points,width)=>draw(points.map(([u,v])=>[x+u,y+v]),width)
    for(const dir of [-1,1]){
      const a=dir*1.15
      line([[-9.8,-a],[-5.65,-a],[-5.65-dir*.8,-a-.76]],.225)
      line([[-5.65,-a],[-5.65-dir*.8,-a+.76]],.225)
    }
    text(base,x+3,y-1.3,'WISHPCB',1.4,.223)
    text(base,x+3,y+1.38,'LINK   /   0'+t.io.length,.99,.16)
    reserved.push(patch)
    return true
  }
  return false
}
