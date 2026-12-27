import {land,gap} from '../stm32/geometry.mjs'

function captions(c,drive){
  if(c.ref==='J13')return [[0,'STOP NC']]
  const labels=({J14:['+'+drive.motorV+'V','GND'],J15:['A1','A2'],J16:['B2','B1']})[c.ref]
  return labels.map((name,i)=>[(i-.5)*5,name])
}

// Fixed external captions must remain visible with plugs installed. Do not
// let an automatic placement hide them or move them onto adjacent lands.
export function terminalClearance(board){
  const lands=board.components.flatMap(c=>c.pads.map(p=>land(p,c.ref+'.'+p.number)))
  for(const c of board.components.filter(c=>c.kind==='screw')){
    for(const [dx,str] of captions(c,board.stm32.drive)){
      const x=c.x+dx,y=c.y-5.38,w=str.length*.5+.08
      const label={rect:true,x:x-w,y:y-.63,u:x+w,v:y+.63,r:0}
      const p=lands.find(o=>gap(label,o)<.16)
      if(p)return c.ref+' 的 '+str+' 标注过于接近 '+p.ref
    }
  }
}

// Component-local millimetres, viewed from the assembly side.
export function driveInk(c,drive,g,{line,text}){
  const {kind,x,y}=c
  function side(a,b,h){
    for(const s of [-1,1])line([[a*s,-h],[b*s,-h],[b*s,h],[a*s,h]])
  }
  if(kind==='screw'){
    line([[-5.3,-3.4],[-4.6,-4.1],[5.3,-4.1],[5.3,4.1],[-5.3,4.1],[-5.3,-3.4]])
    line([[0,-4.1],[0,1.7]])
    line([[-5.3,1.85],[5.3,1.85]])
    for(const dx of [-2.5,2.5])line([[dx-.55,3.36],[dx,3.85],[dx+.55,3.36]],.18)
    for(const [dx,name] of captions(c,drive))text(g,x+dx,y-5.38,name,1.01,.16)
    g.label={x,y:y+2.86}
  }else if(kind==='bridge'){
    const tb=c.pads.length===24
    const u=tb?4.15:2.85
    side(u-.55,u,tb?2.45:1.92)
    line([[-u,3.1],[-u,3.75],[-u-.48,3.42],[-u,3.1]],.16)
    g.label={x,y:y-.65}
    text(g,x,y+.72,tb?'6612':'8833',.8,.14)
  }else if(kind==='latch'){
    for(const s of [-1,1])line([[-1.4,s*1.52],[0,s*1.52],[1.4,s*1.52]])
    line([[-2.49,-1.94],[-1.91,-1.94],[-2.2,-1.53],[-2.49,-1.94]],.15)
    g.label={x,y}
  }else if(kind==='schmitt'||kind==='pmos'){
    side(1.63,1.82,.48)
    if(kind==='schmitt')g.label={x,y}
    const s=kind==='pmos'?-1:1
    line([[-1.72*s,1.05*s],[-1.72*s,1.65*s],[-2.09*s,1.35*s],[-1.72*s,1.05*s]],.15)
  }else if(kind==='opto'){
    line([[-3.26,-2.5],[3.26,-2.5],[3.26,-2.31]])
    line([[-3.26,2.3],[-3.26,2.5],[3.26,2.5]])
    line([[-2.18,-1.68],[-2.18,-1.04],[-2.61,-1.36],[-2.18,-1.68]],.16)
    g.label={x,y}
  }else if(kind==='tvs'){
    for(const s of [-1,1])line([[-3.64,s*1.32],[0,s*1.32],[3.5,s*1.32]])
    line([[-3.64,-1.32],[-3.64,1.32]],.21)
    line([[-.6,-1.27],[-.6,1.27]],.22)
  }else if(kind==='polar'){
    g.paths.push({circle:[x,y,4.12],width:.16})
    line([[-2.31,2.55],[-1.29,2.55]],.18)
    line([[-1.8,2.04],[-1.8,3.06]],.18)
    line([[-1.88,-3.1],[1.88,-3.1]],.2)
    g.label={x,y}
  }else return false
  return true
}
