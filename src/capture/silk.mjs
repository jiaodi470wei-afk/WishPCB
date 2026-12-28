import {channelRole} from '../../web/capture.js'
const pair=i=>String(i).padStart(2,'0')
export function receiverMark(c){
  return c.pads.length===20?[-1,1,[-3.72,2.72],[-3.72,3.5]]:[-1,1,[-1.72,1.04],[-1.72,1.7]]
}

export function captureInk(c,board,g,{line,text,free,glyph}){
  const {kind,ref,x,y}=c
  const label=(s,u,v,h=.86,b=.14)=>{
    if(!free(glyph(x+u,y+v,s,h),.09))return false
    text(g,x+u,y+v,s,h,b)
    return true
  }
  if(kind==='receiver'){
    const [,,a,b]=receiverMark(c)
    line([a,b,[a[0]-.36,(a[1]+b[1])/2],a],.155)
    const big=c.pads.length===20,dx=big?3.55:1.68
    for(const k of [-1,1]){
      const xx=dx*k
      line([[xx,big?-2.25:-.77],[xx,big?2.25:.77]],.15)
    }
    if(big)line([[-3.55,1.7],[-3.12,2.15],[-2.84,2.15]],.15)
    g.label={x,y}
    return true
  }
  if(kind==='line-esd'){
    for(const p of [-1,1])line([[-1.5,.86*p],[0,.86*p],[1.5,.86*p]],.145)
    return true
  }
  if(kind!=='header'||!/^J(2[0-7]|12)$/.test(ref))return false
  // Independent keyed legends even for very sparse, one-input builds.
  const cal=ref==='J12'
  line([[-2.18,-1.34],[2.58,-1.34],[2.58,1.34],[-2.58,1.34],[-2.58,-.94],[-2.18,-1.34]],.155)
  line([[0,-1.34],[0,1.34]],.155)
  if(cal){
    label('CAL',-1.61,2.59,.9,.15)
    label('G',1.27,2.59,.9,.15)
    const hz=board.stm32.capture.testHz
    label((hz<1000?hz+' Hz':hz/1000+' kHz')+'  3V3',0,-2.75,.9,.15)
  }else{
    label('D'+(Number(ref.slice(1))-20),-1.27,2.62,.94,.16)
    label('G',1.27,2.62,.9,.15)
  }
  return true
}

export function captureLegend(board,result,base,{text,free,box,glyph,reserved}){
  const t=board.stm32.capture,w=board.widthMm,h=board.heightMm
  for(const item of result.values())for(const p of item.paths)if(p.circle){
    const [x,y,r]=p.circle
    reserved.push(box(x,y,2*r+p.width,2*r+p.width))
  }
  const tag=(x,y,s,z=.94,r=.15)=>{
    if(!free(glyph(x,y,s,z),.1))return false
    text(base,x,y,s,z,r)
    return true
  }
  function stroke(x,y,points,width=.17){
    base.paths.push({points:points.map(([u,v])=>[x+u,y+v]),width})
  }
  // Edge-aligned channel references and probe-side TVS row.
  for(const c of board.components){
    const {ref,x,y}=c
    const g=result.get(ref)
    if(g.label)continue
    const candidates=/^J2\d$/.test(ref)?[[.73,-2.36]]:
      /^D1\d$/.test(ref)?[[1.25,-1.66],[-3.32,0],[-2.72,1.32]]:
      /^R2\d$/.test(ref)?[[-2.28,0]]:/^R3\d$/.test(ref)?[[2.98,0]]:
      /^R4\d$/.test(ref)?[[-2.24,0],[2.24,0]]:
      /^C4\d$/.test(ref)?[[0,-1.72],[-.375,-1.72],[.275,-1.72],[0,1.75]]:
      ref==='J12'?[[4.3,0],[-4.35,0]]:[]
    for(const [u,v] of candidates){
      const label=glyph(x+u,y+v,ref,.82)
      if(!free(label,.12))continue
      g.label={x:x+u,y:y+v};reserved.push(label)
      break
    }
  }
  // Keep the complete row readable from the connector side. A missing
  // label must never shift its neighbour into the wrong probe column.
  if(t.protocols.length){
    const names=t.io.map(({ref,i})=>{
      const role=channelRole(t,i).replace('UART ','U-').replace('CS_N','CSn').replace('BIT ','B')
      return [board.components.find(c=>c.ref===ref).x,h-16.86,role]
    })
    if(names.every(([x,y,s])=>free(glyph(x,y,s,.837),.11))){
      for(const [x,y,s] of names)tag(x,y,s,.837,.145)
    }
  }
  const name='WISHPCB'
  const x=11.25
  let branded=false
  if(free(box(x,9,11,5.25))){
    stroke(x,7.85,[[-4.68,1],[-3,1],[-3,-1],[-.88,-1],[-.88,1],[.98,1],[.98,-1],[3,-1],[3,1],[4.68,1]],.23)
    branded=tag(x,10.75,name,1.29,.207)
    reserved.push(box(x,7.85,10,2.6))
  }
  tag(w-15.8,3.2,'USB   /   5V',.96)
  if(t.indicator)tag(w-37,26.3,'RUN',.93)
  const a=w-14.875
  const title='LOGIC  '+pair(t.channels)
  const speed=t.sampleHz>=1e6?t.sampleHz/1e6+' MS/s':t.sampleHz/1000+' kS/s'
  const range=(start,end)=>'D'+start+(start===end?'':'-'+end)
  const lines=[]
  if(t.lowChannels)lines.push(range(0,t.lowChannels-1)+'   1V8/2V5')
  if(t.lowChannels<t.channels)lines.push(range(t.lowChannels,t.channels-1)+'   3V3/5V')
  if(free(box(a,h-9.35,18.6,11.8),.11)){
    tag(a,h-13.22,title,1.52,.235)
    tag(a,h-10.62,speed+'   '+(board.stackup?'4L':'2L'),.92)
    stroke(a,h-9.08,[[-7.65,0],[7.65,0]],.165)
    for(const [i,label]of lines.entries())tag(a,h-7.46+2.04*i,label,.91)
    if(lines.length===1)tag(a,h-5.42,'G  =  GND',.9)
    reserved.push(box(a,h-9.35,18.6,11.8))
  }
  return branded
}
