const num=n=>String(n).padStart(2,'0')
const round=n=>Math.round(n*1000)/1000
export const marks={
  'usb-midi':[1,-1,[3.68,-3.95],[3.68,-3.2]],'io-bank':[-1,-1,[-4.12,-3.8],[-4.12,-3.15]],
  inverter:[-1,-1,[-2.17,-1.35],[-2.17,-.67]],buffer:[-1,-1,[-2.17,-1.35],[-2.17,-.67]],
  dac:[1,-1,[1.56,-2.71],[1.56,-2.13]],soic:[1,1,[2.38,2.81],[3.06,2.81]],
  pot:[1,-1,[3.97,-7.4],[3.97,-6.6]]
}
export const stripLabel=(t,i)=>i===t.knobs&&t.crossfade?'X-FADE':i===t.knobs-Number(t.crossfade)&&t.master?'MASTER':'CH '+num(i)
const title=t=>t.noteBase!==undefined?'NOTE':t.windowLowMv!==undefined?'WINDOW':t.keyMode==='first'?'QUIZ':t.keyMode==='radio'?'SELECT':t.host==='midi'?'STUDIO':t.analogOutputs?'SETPOINT':t.contacts?'CONTACT':t.analogInputs?'MONITOR':t.logicOutputs?'DIGITAL':'CONTROL'
const number=c=>Number(c.ref.match(/\d+/)[0])

export function surfaceInk(c,board,g,{line,text,free,glyph}){
  const {x,y,kind}=c,t=board.stm32.surface
  const n=number(c)
  const label=(value,u,v,size=.92,stroke=.15)=>{
    if(!free(glyph(x+u,y+v,value,size),.1))return false
    text(g,x+u,y+v,value,size,stroke)
    return true
  }
  const mark=marks[kind]
  if(mark){
    const [, ,a,b]=mark
    const [u,v]=a
    line([a,b,u===b[0]?[u+.37*Math.sign(u),(v+b[1])/2]:[(u+b[0])/2,v+.35],a],.155)
  }
  if(kind==='pot'){
    const polar=(deg,r)=>[round(Math.sin(deg*Math.PI/180)*r),round(-Math.cos(deg*Math.PI/180)*r)]
    for(const sign of [-1,1]){
      for(let i=0;i<12;i++){
        const a=sign*(40+i*10)
        line([polar(a,7.53),polar(a,i%5===0?8.78:8.13)],i%5===0?.23:.15)
      }
      line([[-3.13*sign,-4.85],[-4.5*sign,-4.85],[-4.5*sign,-3.45]],.16)
      line([[-4.5*sign,2.8],[-4.5*sign,4.16],[-3.13*sign,4.16]],.16)
    }
    g.paths.push({circle:[x,y,3.12],width:.18})
    g.label={x,y}
    const name=stripLabel(t,n)
    label(name,0,10.05,1.35,.205)||label(name,0,11.8,1.18,.19)
    return true
  }
  if(kind==='din'){
    for(const s of [-1,1]){
      line([[s*10,-6.4],[s*10,8.2],[s*8.7,8.2]],.18)
      line([[s*4.25,-6.4],[s*9.95,-6.4]],.2)
    }
    line([[-2.2,-1],[0,-2.9],[2.2,-1]],.22)
    text(g,x,y+1.4,'MIDI OUT',1.15,.2)
    g.label={x,y:y+3}
    return true
  }
  if(mark){
    const w=c.body.width/2,h=c.body.height/2
    const vertical=kind==='io-bank'||kind==='inverter'||kind==='buffer'||kind==='soic'
    if(vertical){
      for(const s of [-1,1])line([[-w,s*(h+.16)],[w,s*(h+.16)]],.16)
    }else for(const s of [-1,1])line([[s*(w+.16),-h],[s*(w+.16),h]],.16)
    if(!['buffer','inverter'].includes(kind))g.label={x,y}
    return true
  }
  if(kind==='button'){
    line([[-3.8,-2.68],[-3.3,-3.18],[3.8,-3.18],[3.8,3.18],[-3.8,3.18],[-3.8,-2.68]],.17)
    g.paths.push({circle:[x,y,1.28],width:.15})
    g.label={x,y}
    const value=n===1?'RESET':n>=21?'SCENE '+(n-20):t.noteBase!==undefined?'N '+(t.noteBase+n-3):t.knobs&&n-2<=t.knobs&&t.host==='midi'?'MUTE '+num(n-2):'KEY '+num(n-2)
    label(value,0,4.89,1.01,.16)||label(value,0,-4.89)
    return true
  }
  if(kind==='header'){
    const [first]=c.pads,last=c.pads.at(-1)
    const sign=last.x>first.x?1:-1,a=c.body.width/2+.04,d=1.32
    line([[-a+.4,-d],[a,-d],[a,d],[-a,d],[-a,-d+.4],[-a+.4,-d]].map(([u,v])=>[u*sign,v]))
    const ref=c.ref
    const names=ref==='J2'?['VT','IO','CK','G','RST']:ref==='J3'?['3V','B0']:ref==='J1'?['5V','G']:
      [(n<30?'A':n<40?'K':n<50?'V':'Q')+(n%10+1),'G']
    c.pads.forEach((p,i)=>text(g,p.x,ref==='J2'||ref==='J3'||ref==='J1'?1.08:board.heightMm-1.1,names[i],.77,.13))
    return true
  }
  return false
}

export function faceplate(board,groups,base,{text,free,box,glyph,reserved}){
  const t=board.stm32.surface,w=board.widthMm,h=board.heightMm
  // A long uninterrupted band makes the channel pitch visible on a
  // finished unit. Keep it clear of both panel openings and pad masks.
  const line=(x,y,u,v,width=.16)=>base.paths.push({points:[[x,y],[u,v]],width})
  const part=ref=>board.components.find(c=>c.ref===ref)
  const label=(value,x,y,size=.94,stroke=.145)=>{
    if(!free(glyph(x,y,value,size)))return false
    text(base,x,y,value,size,stroke)
    return true
  }
  const first=part('RV1'),sw=part('SW3'),d=part('D11')??part('D41')
  const pitch=t.size.pitch
  if(first){
    const mark=first.y-13.3
    const width=pitch*.62
    for(const c of board.components.filter(q=>q.kind==='pot')){
      if(free(box(c.x,mark,width,.36)))line(c.x-width/2,mark,c.x+width/2,mark,.2)
    }
  }
  if(t.host==='midi'&&t.din&&t.pickup&&d&&sw&&t.keys<t.knobs){
    const x=part('RV'+(t.keys+1)).x+pitch*(t.knobs-t.keys-1)/2
    const y=sw.y
    label('MUTE    /    RED',x,y-2.6,1.06,.18)
    label('PICKUP   /   GREEN',x,y+.3,1.06,.18)
    label('USB MIDI    +    DIN',x,y+4.55,.9,.145)
  }
  for(const c of board.components){
    const g=groups.get(c.ref),n=number(c)
    if(g.label||!c.pads.length)continue
    const offsets=c.kind==='header'?[[0,c.y>h/2?-2.3:2.3]]:
      c.kind==='led'?[[0,1.8],[0,2.14]]:c.kind==='resistor'&&n>=40&&n<100?[[0,-1.8],[0,-2.14]]:[]
    for(const [a,b]of offsets){
      const x=c.x+a,y=c.y+b
      if(!free(glyph(x,y,c.ref,.82),.1))continue
      g.label={x,y}
      reserved.push(glyph(x,y,c.ref,.82))
      break
    }
  }
  const badge=title(t)+'  /  '+(board.stackup?'4L':'2L')
  const mcu=part('U1')
  const spots=[...[30,25,28,32,26,23,19].flatMap(y=>[w-45,w-53,mcu.x+24,24].map(x=>[x,y])),
    ...[h-10,h-14,10].flatMap(y=>[w-18,18,w/2].map(x=>[x,y]))]
  for(const [x,y] of spots){
    if(!free(box(x,y,23,7.2),.2))continue
    for(const [i,o] of [-9.8,-8.35,-6.9].entries()){
      const split=y+[-.9,1.2,.15][i]
      line(x+o,y-2.25,x+o,split-.45,.2)
      line(x+o-.49,split,x+o+.49,split,.39)
      line(x+o,split+.45,x+o,y+2.25,.2)
    }
    text(base,x+2.15,y-1.15,'WISHPCB',1.62,.265)
    line(x-3.7,y+.35,x+8,y+.35)
    text(base,x+2.15,y+1.85,badge,.9,.148)
    return true
  }
  return false
}
