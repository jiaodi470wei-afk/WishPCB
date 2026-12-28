// Procedural preview. Mechanical clearance uses the separate envelope
// model. Textures below come from actual pad, track and legend coordinates.
function fitTextures(m){
  const {w,h,r}=m,px=Math.min(30,Math.floor(4040/Math.max(w,h)))
  function texture(side,raw){
    const c=document.createElement('canvas')
    c.width=w*px;c.height=h*px
    const p=c.getContext('2d')
    const circle=(x,y,s)=>{p.beginPath();p.arc(x,y,s,0,Math.PI*2);p.fill()}
    const rect=(x,y,a,b,s=0)=>{p.beginPath();p.roundRect(x,y,a,b,s);p.fill()}
    const track=pts=>{p.beginPath();for(const [x,y]of pts)p.lineTo(x,y);p.stroke()}
    p.scale(px,px)
    p.fillStyle=side==='top'?'#0b624f':'#155546'
    p.beginPath();p.roundRect(0,0,w,h,r);p.fill();p.clip()
    p.lineCap=p.lineJoin='round'
    for(const edge of m.traces)if(edge.layer===side){
      p.lineWidth=edge.width
      p.strokeStyle=raw?'#d6b564':edge.net==='GND'?'#20765e':'#398263'
      track(edge.points)
    }
    for(const v of m.vias){
      p.fillStyle=raw?'#b99e65':'#3e866a'
      circle(v.x,h-v.y,v.d/2)
      p.fillStyle='#053a31'
      circle(v.x,h-v.y,v.drill/2)
    }
    if(side==='top'){
      for(const item of m.silk){
        p.strokeStyle='#f8f2d5'
        for(const edge of item.paths){
          p.lineWidth=edge.width
          if(edge.circle){p.beginPath();p.arc(...edge.circle,0,Math.PI*2);p.stroke()}
          else if(edge.points)track(edge.points)
        }
        p.fillStyle='#fbf8de'
        p.textAlign='center';p.textBaseline='middle'
        for(const a of item.labels){
          p.font='bold '+(a.size*1.23)+'px Arial, sans-serif'
          p.fillText(a.value,a.x,a.y)
        }
      }
      if(!raw){
        for(const o of m.parts){
          const [x,y,u,v]=o.box
          p.save()
          p.shadowColor='rgba(3,22,19,0.64)'
          p.shadowBlur=px*Math.min(1.5,o.top*.44)
          p.shadowOffsetX=o.top*px*.25
          p.shadowOffsetY=o.top*px*.15
          p.fillStyle='rgba(3,23,18,0.86)'
          rect(x,h-v,u-x,v-y,.12)
          p.restore()
        }
      }
    }
    for(const o of m.parts)for(const d of o.pins)if(side==='top'||d.d){
      p.fillStyle=raw?'#edd18c':'#cfd9cf'
      if(d.round)circle(d.x,h-d.y,d.w/2)
      else rect(d.x-d.w/2,h-d.y-d.h/2,d.w,d.h,.04)
    }
    p.globalCompositeOperation='destination-out'
    p.fillStyle='#000'
    for(const q of [...m.holes,...m.bores])circle(q.x,h-q.y,q.d/2)
    return c
  }
  return [texture('top',false),texture('bottom',false),texture('top',true),texture('bottom',true)]
}

function fitGeometry(m){
  const steel=0xcad1d2,dark=0x28343a,plastic=0x20262f,gold=0xe2b75e
  let data=[],owner=0
  const attrs=12
  const {w,h,r,thickness:t}=m
  const vec=(a,b)=>a.map((x,i)=>b[i]-x)
  const normal=([x,y,z],[a,b,c])=>{
    const n=[y*c-z*b,z*a-x*c,x*b-y*a]
    const q=Math.hypot(...n)
    if(!(q>0))throw Error('零面积三角形')
    return n.map(v=>v/q)
  }
  let texture=0
  function face(color,...p){
    const n=normal(vec(p[0],p[1]),vec(p[0],p[2]))
    const R=(color>>16)/255,G=(color>>8&255)/255,B=(color&255)/255
    const metallic=Number(color===steel||color===gold||color===0xb4bdbe)
    for(let i=1;i+1<p.length;i++){
      for(const j of [0,i,i+1]){
        const [x,y,z]=p[j]
        data.push(x,y,z,...n,R,G,B,texture,owner,metallic)
      }
    }
  }
  function sides(a,b,color,inward=false){
    for(const [i,p]of a.entries()){
      const j=(i+1)%a.length
      if(inward)face(color,p,b[i],b[j],a[j])
      else face(color,p,a[j],b[j],b[i])
    }
  }
  function solid(a,b,color){
    sides(a,b,color)
    face(color,...b)
    face(color,...a.toReversed())
  }
  function chamfer(a,b,c,d,z,k){
    k=Math.min(k,(c-a)*.35,(d-b)*.35)
    if(!k)return [[a,b,z],[c,b,z],[c,d,z],[a,d,z]]
    return [[a+k,b,z],[c-k,b,z],[c,b+k,z],[c,d-k,z],[c-k,d,z],[a+k,d,z],[a,d-k,z],[a,b+k,z]]
  }
  function block(a,b,c,d,z0,z1,color,bevel=0){
    if(!(c>a&&d>b&&z1>z0))throw Error('外形尺寸有误 '+owner)
    const lower=chamfer(a,b,c,d,z0,bevel)
    if(!bevel)return solid(lower,chamfer(a,b,c,d,z1,0),color)
    const k=Math.min((z1-z0)*.24,bevel*.35)
    const upper=chamfer(a,b,c,d,z1-k,bevel)
    const lid=chamfer(a+k,b+k,c-k,d-k,z1,bevel*.75)
    sides(lower,upper,color)
    sides(upper,lid,color)
    face(color,...lid)
    face(color,...lower.toReversed())
  }
  const ring=(x,y,z,r,n)=>Array.from({length:n},(_,i)=>[x+r*Math.cos(i*2*Math.PI/n),y+r*Math.sin(i*2*Math.PI/n),z])
  const cylinder=(x,y,z0,z1,r,color,n=20)=>solid(ring(x,y,z0,r,n),ring(x,y,z1,r,n),color)
  const base=[0,0,w,h]
  const batches={}
  function batch(key,draw){
    const offset=data.length/attrs
    draw()
    batches[key]={offset,n:data.length/attrs-offset}
  }
  batch('board',()=>{
    texture=1
    face(0xffffff,...chamfer(...base,0,0))
    texture=2
    face(0xffffff,...chamfer(...base,-t,0).reverse())
    texture=0
    const arc=[]
    if(!r)arc.push(...chamfer(...base,0,0))
    else{
      for(const [j,[x,y]] of [[w-r,r],[w-r,h-r],[r,h-r],[r,r]].entries()){
        for(let k=0;k<=16;k++){
          const a=(j-1+k/16)*Math.PI*.5
          arc.push([x+r*Math.cos(a),y+r*Math.sin(a),0])
        }
      }
    }
    const lo=z=>arc.map(([x,y])=>[x,y,z])
    sides(lo(-t),lo(-t+.16),0x0e6756)
    sides(lo(-t+.16),lo(-.16),0xbaaa7c)
    sides(lo(-.16),arc,0x0e6756)
    for(const p of [...m.holes,...m.bores]){
      const n=p.d>2.5?40:16
      sides(ring(p.x,p.y,-t,p.d/2,n),ring(p.x,p.y,0,p.d/2,n),p.ref.startsWith('H')?0xab9672:0xc1a365,true)
    }
  })
  function usb(o){
    const [a,b,c,d]=o.box,cy=o.y
    const profile=(x,inset)=>[[b+inset,.42+inset],[d-inset,.42+inset],[d-inset,8.74-inset*.46],
      [d-2.13-inset*.44,10.9-inset],[b+2.13+inset*.44,10.9-inset],[b+inset,8.74-inset*.46]]
      .map(([y,z])=>[x,y,z])
    const shell=profile(c,0),rear=profile(a,0),inner=profile(c,.48),floor=profile(c-10.8,.48)
    sides(rear,shell,steel)
    sides(shell,inner,0xe0e4e5)
    sides(floor,inner,0x697278,true)
    face(0x262d32,...floor)
    face(steel,...rear.reverse())
    block(c-10.76,cy-2.73,c-1.2,cy+2.73,3.45,7.05,0xeae9df,.15)
    for(const y of [cy-1.35,cy+1.35]){
      for(const z of [3.34,7.05])block(c-8.7,y-.34,c-2.15,y+.34,z,z+.105,gold)
    }
    for(const y of [b+.5,d-1.35])block(a+.4,y,c-2.5,y+.85,.04,.42,dark,.13)
    for(const y of [cy-2.9,cy+1.6]){
      block(c-6.9,y,c-3,y+1.3,10.901,10.92,0x586066,.12)
      block(c-6.85,y+.12,c-3.9,y+1.18,10.92,11,0xb4bdbe,.1)
    }
  }
  /* XH */
  function xh(o){
    const [a,b,c,d]=o.box,shell=0xefeada,lip=0xf6f4ea
    block(a,b,c,d,.02,1.65,shell,.14)
    // Solid back wall, guides on both sides, split front face. The
    // opening is asymmetric with respect to the two actual drill centres.
    block(a,d-.7,c,d,1.65,o.top,lip,.1)
    for(const x of [a,c-.7])block(x,b,x+.7,d-.7,1.65,o.top,shell,.08)
    for(const [l,r] of [[a+.7,a+1.8],[o.x-.5,o.x+.5],[c-1.8,c-.7]])
      block(l,b,r,b+.7,1.65,o.top,shell,.08)
    block(o.x-1.22,d-1,o.x+1.22,d-.7,4.6,5.25,lip,.08)
    for(const {x,y} of o.pins){
      block(x-.32,y-.32,x+.32,y+.32,-3.4,6.06,steel,.035)
      const lo=chamfer(x-.32,y-.32,x+.32,y+.32,6.06,0)
      const hi=chamfer(x-.17,y-.17,x+.17,y+.17,6.42,0)
      sides(lo,hi,steel)
      face(steel,...hi)
    }
  }
  function sma(o){
    const [a,b,c,d]=o.bodyBox,[left,,right]=o.box,y=o.y
    block(a,b,c,d,.19,o.top-.025,0x23262d,.23)
    for(const [l,r,x] of [[left,a+.76,left],[c-.76,right,right-.2]]){
      block(l,y-.75,r,y+.75,.02,.19,steel,.04)
      block(x,y-.75,x+.2,y+.75,.19,1.22,steel,.06)
      block(l,y-.75,r,y+.75,1.09,1.25,steel,.04)
    }
    block(c-.98,b+.19,c-.43,d-.19,o.top-.025,o.top,0xe0dcd3,.015)
  }
  function dcu(o){
    const [a,b,c,d]=o.bodyBox
    block(a,b,c,d,.08,o.top-.025,dark,.105)
    for(const p of o.pins){
      const sign=Math.sign(p.y-o.y),start=sign>0?d:b,end=sign>0?o.box[3]:o.box[1]
      const strip=(y,z)=>[[p.x-.1,y,z],[p.x+.1,y,z],[p.x+.1,y,z+.09],[p.x-.1,y,z+.09]]
      const path=[strip(start,.36),strip(start+sign*.09,.36),strip(start+sign*.22,.025),strip(end,.025)]
      for(let k=1;k<path.length;k++)sides(path[k-1],path[k],steel,sign>0)
      face(steel,...(sign>0?path.at(-1).toReversed():path.at(-1)))
    }
    cylinder(c-.31,d-.32,o.top-.025,o.top,.143,0xe9e7d9,20)
  }
  /* END XH */
  function key(o){
    const [a,b,c,d]=o.box
    block(a,b,c,d,.05,3.22,plastic,.3)
    block(a+.08,b+.08,c-.08,d-.08,3.22,3.54,steel,.45)
    for(const x of [a+.86,c-.86])for(const y of [b+.86,d-.86])cylinder(x,y,3.54,3.69,.32,plastic,12)
    cylinder(o.x,o.y,3.54,4.85,1.72,0x252931,32)
    cylinder(o.x,o.y,4.85,5,1.6,0x3d4349,32)
  }
  // Nominal 3.50 mm terminal block. The two sloping faces show the wire
  // entries and access to the clamp screws. STEP uses the wider envelope.
  function terminal(o){
    const green=0x409979,lip=0x55b68b,inside=0x153832
    const width=3.5*o.pins.length+.26,a=o.x-width/2,b=o.x+width/2
    // CCW in the y,z plane. Wire side faces the lower board edge (y=0).
    const profile=[[-5.7,0],[4.3,0],[4.3,5.94],[1.52,9.78],[-2.08,8.64],[-5.7,6.12]]
    const side=x=>profile.map(([y,z])=>[x,o.y+y,z])
    const left=side(a),right=side(b)
    face(green,...left.toReversed())
    face(green,...right)
    for(const i of [0,1,3,5]){
      const j=(i+1)%6
      face(i===3?lip:green,left[i],left[j],right[j],right[i])
    }
    for(const i of [2,4]){
      const [y,z]=profile[i],[v,h]=profile[i+1]
      const span=Math.hypot(v-y,h-z),dy=(v-y)/span,dz=(h-z)/span
      const point=(x,t,d=0)=>[x,o.y+y+t*dy+d*dz,z+t*dz-d*dy]
      const panel=(x0,t0,x1,t1,c,d=0)=>face(c,point(x0,t0,d),point(x0,t1,d),point(x1,t1,d),point(x1,t0,d))
      for(const {x} of o.pins){
        const l=Math.max(a,x-1.75-(x===o.pins[0].x?.13:0))
        const r=Math.min(b,x+1.75+(x===o.pins.at(-1).x?.13:0))
        const u=span/2
        if(i===2){
          // An annulus around a recessed, slotted screw head. Work in
          // the local coordinates of the inclined housing face.
          const circle=(radius,d)=>Array.from({length:32},(_,j)=>{
            const t=j*Math.PI/16+Math.PI/4,dx=Math.cos(t),dt=Math.sin(t)
            const m=radius??1.75/Math.max(Math.abs(dx),Math.abs(dt))
            return point(x+m*dx,u+m*dt,d)
          })
          if(x-l>1.751)panel(l,0,x-1.75,span,green)
          if(r-x>1.751)panel(x+1.75,0,r,span,green)
          panel(x-1.75,0,x+1.75,u-1.75,green)
          panel(x-1.75,u+1.75,x+1.75,span,green)
          sides(circle(null,0),circle(1.45,0),green,true)
          sides(circle(1.45,0),circle(1.32,-.18),lip,true)
          sides(circle(1.32,-.18),circle(1.32,-.73),inside,true)
          face(inside,...circle(1.32,-.73).reverse())
          sides(circle(1.12,-.73),circle(1.12,-.47),steel,true)
          face(steel,...circle(1.12,-.47).reverse())
          panel(x-.17,u-1.09,x+.17,u+1.09,0x39413e,-.45)
          panel(x-.68,u-.09,x+.68,u+.09,0x39413e,-.448)
        }else{
          panel(l,0,r,u-1.45,green)
          panel(l,u+1.45,r,span,green)
          panel(l,u-1.45,x-1.42,u+1.45,green)
          panel(x+1.42,u-1.45,r,u+1.45,green)
          const slot=(k,d)=>[point(x-k,u-k,d),point(x-k,u+k,d),point(x+k,u+k,d),point(x+k,u-k,d)]
          sides(slot(1.43,0),slot(1.05,-.35),0x2d8868)
          sides(slot(1.05,-.35),slot(1.05,-2.2),inside)
          face(dark,...slot(1.05,-2.2))
          panel(x-.88,u+.36,x+.88,u+.93,steel,-1.35)
        }
      }
    }
    for(const {x,y} of o.pins)block(x-.425,y-.25,x+.425,y+.25,-3.5,.06,steel,.04)
  }
  function header(o){
    for(const p of o.pins){
      const x=p.x,y=p.y
      block(x-1.265,y-1.27,x+1.265,y+1.27,0,2.54,plastic,.35)
      block(x-.3175,y-.3175,x+.3175,y+.3175,-2.54,7.98,gold,.025)
      const a=chamfer(x-.3175,y-.3175,x+.3175,y+.3175,7.98,0)
      const b=chamfer(x-.165,y-.165,x+.165,y+.165,8.38,0)
      sides(a,b,gold)
      face(gold,...b)
    }
  }
  function chip(o){
    const {box:[a,b,c,d],pins,kind,x,y}=o
    const height=kind==='cpu'?1.42:kind==='xtal'?.86:Math.min(1.7,c-a<2.2||d-b<2.2?1.08:1.52)
    const sink=.15
    block(a,b,c,d,sink,height,kind==='xtal'?steel:0x242b32,.12)
    if(kind==='xtal')return
    const center=height*.43
    for(const p of pins){
      const hor=p.w>p.h
      const sign=hor?Math.sign(p.x-x):Math.sign(p.y-y)
      const start=hor?(sign<0?a:c):(sign<0?b:d)
      const end=hor?p.x:p.y
      const j=hor?p.y:p.x
      const wire=Math.min(p.w,p.h)*.67
      const ribbon=(u,z)=>[[u,j-wire/2,z],[u,j+wire/2,z],[u,j+wire/2,z+.1],[u,j-wire/2,z+.1]]
        .map(([v,s,t])=>hor?[v,s,t]:[s,v,t])
      const span=Math.max(.07,Math.abs(end-start))
      const route=[ribbon(start-.05*sign,center),ribbon(start+span*.33*sign,center),
        ribbon(start+span*.77*sign,.075),ribbon(end+Math.max(p.w,p.h)*sign*.36,.075)]
      for(let i=1;i<route.length;i++)sides(route[i-1],route[i],steel,(hor?1:-1)*sign<0)
    }
    const point=pins[0],k=kind==='cpu'?.3:.15
    cylinder(Math.min(c-k*2,Math.max(a+k*2,point.x)),Math.min(d-k*2,Math.max(b+k*2,point.y)),height,height+.022,k,0x858a91,14)
  }
  function passive(o){
    const {box:[a,b,c,d],pins,kind}=o
    const hor=c-a>d-b
    const end=Math.min(.42,Math.max(c-a,d-b)*.19)
    const k=kind==='led'?.77:kind==='cap'?(Math.min(c-a,d-b)>.9?1.22:.82):.46
    block(a,b,c,d,.04,k,kind==='led'?0xe6583e:kind==='cap'?0xb59467:dark,.08)
    for(const p of pins){
      const x=p.x<o.x?a:c-end,y=p.y<o.y?b:d-end
      block(hor?x:a-.018,hor?b-.018:y,hor?x+end:c+.018,hor?d+.018:y+end,.03,k+.03,steel,.038)
    }
  }
  batch('parts',()=>{
    for(const [i,p] of m.parts.entries()){
      owner=i+1
      if(p.kind==='usb')usb(p)
      /* XH */
      else if(p.kind==='xh')xh(p)
      else if(p.kind==='sma')sma(p)
      else if(p.kind==='dcu')dcu(p)
      /* END XH */
      else if(p.kind==='key')key(p)
      else if(p.kind==='terminal')terminal(p)
      else if(p.kind==='header')header(p)
      else if(p.pins.length>2)chip(p)
      else passive(p)
      for(const d of p.pins)if(d.d){
        /* XH */
        if(p.kind!=='xh')
        /* END XH */
        if(p.kind!=='header'&&p.kind!=='terminal')cylinder(d.x,d.y,-t-1.2,.12,d.d*.29,steel,10)
        const larger=ring(d.x,d.y,-t-.04,d.w*.43,12)
        const smaller=ring(d.x,d.y,-t-.56,d.d*.43,12)
        sides(smaller,larger,0xb4bdbe)
      }
    }
  })
  batch('envelopes',()=>{
    for(const [i,p] of m.parts.entries()){
      owner=i+1
      block(...p.box,.01,p.top,p.allocated?0x7898a7:p.kind==='header'?0xc89343:0x317f81)
    }
  })
  owner=0
  /* XH */
  batch('harness',()=>{
    const p=m.parts.find(c=>c.kind==='xh'),[a,b,c,d]=p.box
    const {mated,top,wire}=m.xh
    block(a+.77,b+.76,c-.77,d-1.08,4.45,mated,0xd6d4c8,.12)
    for(const pin of p.pins){
      cylinder(pin.x,pin.y,mated-.28,mated+.02,wire/2+.19,0xaba795)
      cylinder(pin.x,pin.y,mated,top,wire/2,pin.n==='1'?0xbc3028:0x282d35)
    }
  })
  /* END XH */
  for(const [index,test] of (m.accessTests??[]).entries()){
    batch('tool'+index,()=>{
      const [x,y,z]=test.point
      const dy=3.84/Math.hypot(3.84,2.78),dz=2.78/Math.hypot(3.84,2.78)
      const disc=(travel,r)=>ring(0,0,0,r,32).map(([u,v])=>[x+u,y+dy*travel+dz*v,z+dz*travel-dy*v])
      // Only the checked shank and a short bit are drawn. No handle.
      solid(disc(-.44,.72),disc(1.55,.72),steel)
      solid(disc(1.55,.72),disc(4.15,test.radius),0xa2b3bd)
      solid(disc(4.15,test.radius),disc(28,test.radius),steel)
      for(const t of [6,25])solid(disc(t,test.radius+.01),disc(t+.85,test.radius+.01),0xea853c)
    })
  }
  return {buffer:new Float32Array(data),attrs,batches}
}

function fitRenderer(canvas,m){
  const gl=canvas.getContext('webgl2',{antialias:true,alpha:true,preserveDrawingBuffer:true})
  if(!gl)return null
  const source=fitGeometry(m),program=gl.createProgram()
  function addShader(type,code){
    const shader=gl.createShader(type)
    gl.shaderSource(shader,code)
    gl.compileShader(shader)
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
    gl.attachShader(program,shader)
  }
  addShader(gl.VERTEX_SHADER,`#version 300 es
precision highp float;
layout(location=0) in vec3 pos;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 rgb;
layout(location=3) in vec3 info;
uniform vec3 uRight,uUp,uEye,uMid;
uniform vec2 uOffset,uScale,uSize;
out vec3 color,N;
out vec2 UV;
flat out vec3 meta;
void main(){
  vec3 q=pos-uMid;
  gl_Position=vec4(uOffset+vec2(dot(q,uRight),dot(q,uUp))*uScale,-dot(q,uEye)/180.0,1.);
  color=rgb;
  N=normal;
  UV=vec2(pos.x/uSize.x,1.0-pos.y/uSize.y);
  meta=info;
}`)
  addShader(gl.FRAGMENT_SHADER,`#version 300 es
precision highp float;
in vec3 color,N;
in vec2 UV;
flat in vec3 meta;
out vec4 pixel;
uniform vec3 uEye,uUp,uRight;
uniform float uOwner;
uniform sampler2D topMap,bottomMap;
void main(){
  vec3 n=gl_FrontFacing?N:-N;
  vec4 mat=vec4(color,1.);
  if(meta.x>0.5){
    mat=meta.x<1.5?texture(topMap,UV):texture(bottomMap,UV);
    if(mat.a<0.48)discard;
  }
  vec3 light=normalize(0.78*uEye+0.9*uUp-0.48*uRight+vec3(0.0,0.0,0.75*sign(uEye.z)));
  vec3 fill=normalize(uEye*0.35+uRight+0.3*uUp);
  float key=max(dot(n,light),0.);
  float diff=max(dot(n,fill),0.);
  float shade=.60+.46*key+.22*diff;
  vec3 halfDir=normalize(uEye+light);
  float spec=pow(max(dot(n,halfDir),0.),24.)*(.05+meta.z*.31);
  vec3 c=mat.rgb*shade+vec3(spec);
  if(uOwner>0.5&&abs(meta.y-uOwner)<.2)c=mix(c,vec3(1.,.66,.12),.62);
  pixel=vec4(c,1.);
}`)
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  const vao=gl.createVertexArray()
  gl.bindVertexArray(vao)
  const buf=gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER,buf)
  gl.bufferData(gl.ARRAY_BUFFER,source.buffer,gl.STATIC_DRAW)
  for(const [i,n]of [3,3,3,3].entries()){
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i,n,gl.FLOAT,false,source.attrs*4,i*12)
  }
  const loc=name=>gl.getUniformLocation(program,name)
  const textures=fitTextures(m).map(c=>{
    const tex=gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D,tex)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
    for(const side of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,side,gl.CLAMP_TO_EDGE)
    gl.generateMipmap(gl.TEXTURE_2D)
    c.width=c.height=1
    return tex
  })
  gl.uniform1i(loc('topMap'),0)
  gl.uniform1i(loc('bottomMap'),1)
  gl.uniform2f(loc('uSize'),m.w,m.h)
  gl.enable(gl.DEPTH_TEST)
  gl.clearColor(0,0,0,0)
  const show=name=>{
    const batch=source.batches[name]
    gl.drawArrays(gl.TRIANGLES,batch.offset,batch.n)
  }
  return (cam,mode,owner,tool=-1)=>{
    const {right,up,eye,center,x,y,scale,w,h}=cam
    gl.viewport(0,0,canvas.width,canvas.height)
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    gl.uniform3fv(loc('uRight'),right)
    gl.uniform3fv(loc('uUp'),up)
    gl.uniform3fv(loc('uEye'),eye)
    gl.uniform3fv(loc('uMid'),center)
    gl.uniform2f(loc('uScale'),2*scale/w,2*scale/h)
    gl.uniform2f(loc('uOffset'),2*x/w,-2*y/h)
    gl.uniform1f(loc('uOwner'),owner)
    for(let i=0;i<2;i++){
      gl.activeTexture(gl.TEXTURE0+i)
      gl.bindTexture(gl.TEXTURE_2D,textures[(mode==='bare'?2:0)+i])
    }
    show('board')
    if(mode!=='bare')show(mode==='space'?'envelopes':'parts')
    if(tool>=0&&mode==='assembly')show('tool'+tool)
    /* XH */
    if(tool===-2&&mode==='assembly')show('harness')
    /* END XH */
  }
}
