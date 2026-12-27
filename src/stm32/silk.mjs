import {gap,land,segment,copper} from './geometry.mjs'
import {edgeDistance,boxDistance} from '../outline.mjs'

const box=(x,y,w,h)=>({rect:true,x:x-w/2,y:y-h/2,u:x+w/2,v:y+h/2,r:0})
const glyph=(x,y,s,size)=>box(x,y,s.length*size*.95+.22,size*1.22+.2)
const bounds=g=>[g.x,g.y,g.u,g.v]
const short=net=>({SWDIO:'DIO',SWCLK:'CLK',NRST:'RST',BOOT0:'B0',MISO:'MI',MOSI:'MO',GND:'G',
  PWM1:'P1',PWM2:'P2',PWM3:'P3',PWM4:'P4',AIN0:'A0',AIN1:'A1',AIN2:'A2',AIN3:'A3'}[net]??net.replace(/^AIN/,'A').replace(/^PWM/,'P').replace(/^P([ABCDF])(\d+)$/,'$1$2'))

export function makeSilk(board){
  const {widthMm:w,heightMm:h}=board
  const result=new Map(),base={paths:[],labels:[]}
  const opening=board.components.flatMap(c=>c.pads.map(p=>land(p))).concat(board.holes.map(p=>segment(p.x,p.y,p.x,p.y,p.drill/2)))
  const reserved=[...opening,...board.components.map(c=>box(c.x,c.y,c.body.width,c.body.height))]
  const free=(g,margin=.15)=>boxDistance(board,...bounds(g))>.32&&reserved.every(p=>gap(p,g)>=margin)
  function text(group,x,y,value,size=.88,stroke=.14){
    group.labels.push({x,y,value,size,stroke})
    reserved.push(glyph(x,y,value,size))
  }
  for(const hole of board.holes){
    base.paths.push({circle:[hole.x,hole.y,1.92],width:.15})
    reserved.push(box(hole.x,hole.y,4.1,4.1))
  }
  for(const c of board.components){
    const {kind,x,y,body:b}=c
    const paths=[],labels=[],g={paths,labels,label:null}
    result.set(c.ref,g)
    function draw(points,width=.15){
      const segments=points.slice(1).map(([u,v],n)=>segment(...points[n],u,v,width/2))
      if(segments.some(s=>opening.some(p=>gap(s,p)<.145)||edgeDistance(board,s.x,s.y)<.3||edgeDistance(board,s.u,s.v)<.3))return
      paths.push({points,width})
      reserved.push(...segments)
    }
    function line(points,width){draw(points.map(([a,d])=>[x+a,y+d]),width)}
    if(kind==='header'||kind==='button'){
      const a=b.width/2+(kind==='button'?.75:.04),d=b.height/2+(kind==='button'?.17:.04),k=.32
      line([[-a+k,-d],[a,-d],[a,d],[-a,d],[-a,-d+k],[-a+k,-d]])
      if(kind==='button'){
        paths.push({circle:[x,y,1.28],width:.15})
        text(g,x,y,c.ref==='SW1'?'RST':'KEY',.74,.13)
      }else{
        const first=c.pads[0],vertical=c.pitchAxis==='y'
        if(vertical)line([[-a,first.y-y+1.27],[a,first.y-y+1.27]])
        else line([[first.x-x+1.27,-d],[first.x-x+1.27,d]])
        for(const p of c.pads){
          const u=vertical?(x<w/2?1.04:w-6.25):p.x
          const v=vertical?p.y:(y<h/2?1.02:h-1.02)
          text(g,u,v,short(p.net),vertical?.83:.79,.13)
        }
      }
    }else if(kind==='pwm-bank'){
      line([[-1,-4.75],[1.9,-4.75],[1.9,4.75],[-1.9,4.75],[-1.9,-3.85],[-1,-4.75]],.16)
      paths.push({circle:[x-2.95,y-5.05,.21],width:.17})
      g.label={x,y}
      text(g,x,y+1.5,'PWM',.8,.14)
    }else if(kind==='mcu'&&board.core){
      const a=board.core.device.family==='avr'?3.3:1.85
      line([[-a+.8,-3],[a,-3],[a,3],[-a,3],[-a,-2.2],[-a+.8,-3]],.16)
      const r=a===3.3?4.1:3.15
      paths.push({circle:[x-r,y-4.05,.25],width:.2})
      g.label={x,y}
      text(g,x,y+1.55,a===3.3?'AVR':'V003',.76,.13)
    }else if(kind==='isp'){
      line([[-1.95,-3.85],[2.55,-3.85],[2.55,3.85],[-2.55,3.85],[-2.55,-3.25],[-1.95,-3.85]])
      line([[-2.55,-1.27],[0,-1.27],[0,-3.85]])
      text(g,x-1.25,y-4.61,'1',.84)
      text(g,x+1.25,y-4.61,'2',.84)
    }else if(kind==='humidity'&&c.pads[0].smd){
      line([[-1.3,-.4],[-.77,-.93],[1.05,-.93]])
      line([[-1.05,.93],[1.05,.93]])
      line([[-1.82,-.4],[-1.48,-.6],[-1.48,-.2],[-1.82,-.4]])
    }else if(kind==='als'||kind==='humidity'){
      const a=b.width/2+.16,v=b.height/2+.15
      line([[-a+.75,-v],[a,-v],[a,v],[a-.85,v]])
      line([[-a,-v+.75],[-a+.75,-v]])
      line([[-a,-v+.75],[-a,v],[-a+.85,v]])
      if(kind==='humidity')line([[-a,v],[a,v]])
      const p=c.pads[0]
      line([[p.x-x-1.55,p.y-y],[p.x-x-1.1,p.y-y-.25],[p.x-x-1.1,p.y-y+.25],[p.x-x-1.55,p.y-y]])
    }else if(kind==='nmos'){
      for(const sign of [-1,1])line([[-1.75,sign*1.62],[0,sign*1.62],[1.75,sign*1.62]])
      line([[-.42,-1.62],[-.42,-1],[-.3,-1]],.14)
    }else if(kind==='buzzer'){
      paths.push({circle:[x,y,4.92],width:.16})
      line([[-2.6,-2.5],[-1.4,-2.5]],.2);line([[-2,-3.1],[-2,-1.9]],.2)
      line([[-2.6,2.5],[-1.4,2.5]],.2)
      g.label={x,y}
    }else if(kind==='mcu'){
      line([[-2.35,-3.3],[3.3,-3.3],[3.3,3.3],[-3.3,3.3],[-3.3,-2.35],[-2.35,-3.3]],.16)
      paths.push({circle:[x-4.15,y-4.15,.28],width:.24})
      g.label={x,y}
      text(g,x,y+1.52,board.stm32.device.series,.82)
    }else if(kind==='soic'){
      line([[-1.6,-1.8],[-1.03,-2.38],[1.6,-2.38],[1.6,2.38],[-1.6,2.38],[-1.6,-1.8]])
      paths.push({circle:[x-2.7,y-2.85,.2],width:.18})
      g.label={x,y}
    }else if(kind==='ldo'){
      for(const sign of [1,-1])line([[-1.55,sign*1.55],[0,sign*1.55],[1.55,sign*1.55]])
      line([[-1.55,-1.55],[-1.55,-1.84],[-1.2,-1.55]],.14)
    }else if(kind==='crystal'){
      for(const sign of [1,-1])line([[-1.82,sign*1.75],[0,sign*1.75],[1.82,sign*1.75]])
      for(const sign of [1,-1])line([[sign*2.08,-1.35],[sign*2.08,1.35]])
    }else{
      const vertical=c.pads[0].x===c.pads[1].x
      const [p]=c.pads
      const a=(vertical?p.height:p.width)/2+Math.abs(p.x-x)+Math.abs(p.y-y)
      const d=(vertical?p.width:p.height)/2+.27
      const stroke=points=>line(points.map(([s,t])=>vertical?[t,s]:[s,t]),.135)
      for(const sign of [-1,1])stroke([[-a,d*sign],[0,d*sign],[a,d*sign]])
      if(kind==='led'||kind==='schottky')stroke([[-a-.3,-d],[-a-.3,d]])
    }
  }
  // Mechanical footprints and connector labels have priority over reference text.
  const size=.82
  const order=[...board.components].sort((a,b)=>Number(b.kind==='header')-Number(a.kind==='header'))
  for(const c of order){
    const g=result.get(c.ref)
    if(g.label)continue
    const {x,y,kind,body}=c
    const dx=(body.width+c.ref.length*.8)/2+.68,dy=body.height/2+1.05
    const options=[]
    if(kind==='header'){
      if(c.pitchAxis==='y')options.push([x+(x>w/2?-6.7:2.8),y])
      else options.push([x,y+(y>h/2?-2.42:2.42)])
    }
    for(let r=0;r<=5;r+=.4)for(const s of [0,.8,-.8,1.6,-1.6,2.4,-2.4]){
      if(Math.abs(s)>r+.4)continue
      for(const v of [-1,1])options.push([x+s,y+v*(dy+r)],[x+v*(dx+r),y+s])
    }
    const position=options.find(([u,v])=>free(glyph(u,v,c.ref,size),.12))
    if(position){
      const [u,v]=position
      g.label={x:u,y:v}
      reserved.push(glyph(u,v,c.ref,size))
    }
  }
  // Prefer a clear patch near the corner. Avoid stitching vias through the letters
  // and minimise crossings in the two-layer editor view as well as on the PCB.
  const title='WISHPCB',tag=board.core?board.core.device.model.replace('ATmega','M'):board.stm32.device.model.slice(5)
  const traces=copper(board).filter(p=>p.kind==='via'||p.kind==='track')
  const positions=[]
  for(const y of [10,12.5,15,h-11,h-14,8,h-8,h/2])for(const x of [w-15,w-18,w-12,14,11,17,w/2,w/2+9,w/2-9])
    positions.push([x,y])
  let best,least=Infinity
  for(const [x,y] of positions){
    const r=box(x,y,11.8,4.45)
    if(!free(r,.24))continue
    let penalty=0
    for(const p of traces)if(gap(p,r)<.18){
      penalty+=p.kind==='via'?1000:p.layers===1?4:1
      if(penalty>=least)break
    }
    if(penalty<least){best=[x,y];least=penalty}
    if(!least)break
  }
  if(best&&least<1000){
    const [x,y]=best
    text(base,x,y-.98,title,1.36,.2)
    text(base,x,y+1.13,tag,.88,.145)
  }
  result.set('board',base)
  return result
}
