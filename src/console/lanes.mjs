// Use the actual endpoints, not a stored board. Each proposed lane is
// independently checked for continuity, inherited copper and clearance.
export function surfaceLanes(b,{lane,pad,point},mode=0){
  const t=b.stm32.surface,u=b.components[0]
  const netPin=(c,net)=>c.ref+'.'+c.pads.find(p=>p.net===net)?.number
  for(const lamp of b.components.filter(c=>c.kind==='led')){
    const resistor=b.components.find(c=>c.kind==='resistor'&&c.pads[1].net===lamp.pads[1].net)
    if(resistor)lane(lamp.ref+'.2',resistor.ref+'.2')
  }
  if(pad('R3.1'))lane('U1.20','R3.1',[[u.x+.75,u.y+6.75]])
  if(t.i2c){
    const {x,y}=u
    lane('U1.42','R5.2',[[x+.25,y-5.75],[x+2.75,y-8.25]])
    lane('U1.43','R4.2',[[x-.25,y-7.75]])
  }
  const signals=[]
  for(let i=0;i<t.adc;i++){
    const r='R'+(20+i),c='C'+(30+i)
    lane(r+'.1',c+'.1')
    const pot=i<t.knobs
    const id=pot?'RV'+(i+1)+'.2':'J'+(20+i-t.knobs)+'.1'
    lane(r+'.2',id)
    if(!pot)continue
    const first=netPin(u,'AIN'+i)
    const [x,y]=point(pad(first))
    const [a,z]=point(pad(r+'.1')),[d]=point(pad(c+'.1'))
    signals.push({i,x,y,a,d,z,first,c:c+'.1',r:r+'.1'})
  }
  const left=signals.filter(p=>p.d<u.x-4)
  const right=signals.filter(p=>p.a>u.x+4)
  // Parallel combs converge towards the package. The longer traces leave
  // the row earlier. Diagonal escape is staggered by at least 0.5 mm.
  for(const [j,{i,x,y,d,z,first,c}]of left.entries()){
    const level=z-4.5+.75*j
    const bends=[]
    let sx=x,sy=u.y+7.5+Math.max(0,i-3)*.375
    if(i<3){
      const knee=u.x-7.25+i*.5
      sx=u.x-8.5+i*.75
      bends.push([knee,y],[sx,y+knee-sx])
    }
    if(level<=sy||sx<=d)continue
    bends.push([sx,sy])
    if(sx-d<z-sy)bends.push([d,sy+sx-d])
    else bends.push([sx-level+sy,level],[d+z-level,level])
    lane(first,c,bends)
  }
  for(const [j,{i,x,a,z,first,r}]of [...right].reverse().entries()){
    if(i<3)continue
    const y=u.y+10.25+.25*j
    const level=z-4.5+.75*j
    if(a<=x||level<=y)continue
    const bends=[[x,y]]
    if(a-x<z-y)bends.push([a,y+a-x])
    else bends.push([x+level-y,level],[a-z+level,level])
    lane(first,r,bends)
  }
  if(b.stm32.tidy&&t.banks.length&&mode!==4&&mode!==5)panelRows(b,t,{lane,point,pad,netPin},mode)
  for(let i=0;i<t.contacts;i++){
    lane('R'+(100+i)+'.2','J'+(30+i)+'.1')
    lane('R'+(100+i)+'.1','R'+(110+i)+'.2')
    lane('R'+(100+i)+'.1','C'+(50+i)+'.1')
  }
  for(let i=0;i<t.logicOutputs;i++){
    lane('R'+(130+i)+'.2','J'+(50+i)+'.1')
    lane('R'+(130+i)+'.1','R'+(140+i)+'.1')
  }
  for(let i=0;i<t.analogOutputs;i++)lane('R'+(120+i)+'.2','J'+(40+i)+'.1')
}

// Escape adjacent scan lines in terminal order, leaving space between
// the two banks for the clock and data trunk. A rejected lane is simply
// returned to the general router, as are non-uniform connector rows.
function panelRows(b,t,{lane,point,pad,netPin},mode){
  const parts=new Map(b.components.map(c=>[c.ref,c]))
  const banks=t.banks.map(o=>parts.get(o.ref))
  if(banks.length===2&&t.knobs&&mode!==3){
    const [a,z]=banks
    for(const clk of [true,false]){
      const n=clk?'22':'23',p=a.ref+'.'+n,q=z.ref+'.'+n
      const [x,y]=point(pad(p)),[u,v]=point(pad(q))
      const top=a.y-(clk?7.625:8.375)
      const start=x+1.125
      const end=u-(clk?1.875:1.125)
      if(end-v+top>start+y-top)lane(p,q,[[start,y],[start+y-top,top],[end-v+top,top],[end,v]])
    }
  }
  for(const ic of banks){
    const signals=t.io.filter(e=>e.bank===ic.ref)
    const route=(e,ref)=>{
      const pin=netPin(ic,e.net)
      const [x,y]=point(pad(pin)),[u,v]=point(pad(ref))
      const dir=Math.sign(u-x)
      if(dir!==Math.sign(x-ic.x))return
      const length=Math.abs(u-x)
      if(e.type==='key'){
        if(length<1||v-y<2)return
        const run=length>v-y?Math.min(v-y-1,(v-y)*.625):length-1
        const span=Math.floor(run*8)/8
        if(span<=0)return
        if(t.pickup&&dir<0&&length>t.size.pitch&&length-span>3){
          lane(pin,ref,[[x-1,y],[x-1.625,y+.625],[u+span,y+.625],[u,y+.625+span]])
        }else lane(pin,ref,[[u-dir*span,y],[u,y+span]])
      }else if(length>t.size.pitch*.86){
        const side=signals.filter(q=>['light','pick'].includes(q.type)&&(q.bit>=8)===(e.bit>=8))
        const count=side.length,order=e.bit>=8?15-e.bit:e.bit
        const dense=t.pickup&&dir>0&&count>4&&order<4
        const level=dense?ic.y-4.125-(count-3-order)*.625:ic.y-(t.pickup?(e.type==='pick'&&dir>0||e.type==='light'&&dir<0?4.875:4.125):4.25)
        const start=x+dir*(dir<0?1:dense?1:1.125)
        const finish=u-1
        const high=v-3.25
        if(level>=high||level>=y)return
        const escape=.625+.5*order
        const via=dense?[
          [start+escape,y-escape],[start+escape,level+1],[start+escape+1,level]
        ]:[[start+dir*(y-level),level]]
        lane(pin,ref,[[start,y],...via,[finish-dir*(high-level),level],[finish,high],[finish,v-1]])
      }else if(dir<0&&t.pickup&&e.type==='light'&&length>7){
        const level=v-3.375
        lane(pin,ref,[[x-1,y],[x-1-y+level,level],[u+1.25,level],[u+.75,level+.5],[u+.75,v-.75]])
      }else if(dir<0&&length>3&&y>v&&y-v<.75){
        lane(pin,ref,[[x-1,y],[x-1-.75+y-v,v+.75],[u+.75,v+.75]])
      }else if(length>3&&y>=v){
        lane(pin,ref,[[u-dir*(y-v),y]])
      }
    }
    for(const e of signals.filter(e=>e.type==='key'||e.type==='light'||e.type==='pick')){
      const ref=e.type==='key'?'SW'+(e.index+3):'D'+(e.index+(e.type==='pick'?41:11))
      route(e,ref+'.1')
    }
  }
}
