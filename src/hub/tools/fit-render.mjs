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
  function key(o){
    const [a,b,c,d]=o.box
    block(a,b,c,d,.05,3.22,plastic,.3)
    block(a+.08,b+.08,c-.08,d-.08,3.22,3.54,steel,.45)
    for(const x of [a+.86,c-.86])for(const y of [b+.86,d-.86])cylinder(x,y,3.54,3.69,.32,plastic,12)
    cylinder(o.x,o.y,3.54,4.85,1.72,0x252931,32)
    cylinder(o.x,o.y,4.85,5,1.6,0x3d4349,32)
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
      else if(p.kind==='key')key(p)
      else if(p.kind==='header')header(p)
      else if(p.pins.length>2)chip(p)
      else passive(p)
      for(const d of p.pins)if(d.d){
        if(p.kind!=='header')cylinder(d.x,d.y,-t-1.2,.12,d.d*.29,steel,10)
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
  return (cam,mode,owner)=>{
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
  }
}
