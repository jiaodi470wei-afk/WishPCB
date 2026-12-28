// A millimetre AP214 solid for each body envelope and the board. Circular
// cut-outs and corner fillets use true curves. This is for enclosure review,
// intentionally omitting copper, solder, leads and plated via barrels.
import {mountModel} from './mount.mjs'
const real=v=>{
  if(!Number.isFinite(v))throw Error('STEP 坐标必须是有限数。')
  const s=String(+v.toFixed(9))
  return s.includes('.')?s:s+'.'
}
const quote=s=>"'"+String(s).replace(/[^a-zA-Z0-9_. -]/g,'_')+"'"
const point=(x,y,z)=>[x,y,z]
const delta=(a,b)=>a.map((v,i)=>b[i]-v)
const length=a=>Math.hypot(...a)
const unit=a=>a.map(v=>v/length(a))
const box=([x,y,w,h])=>[[x,y],[w,y],[w,h],[x,h]]
const circle=({x,y,d})=>[[x+d/2,y,x,y],[x-d/2,y,x,y]]
function rounded(w,h,r){
  return r?[[r,0],[w-r,0,w-r,r],[w,r],[w,h-r,w-r,h-r],
    [w-r,h],[r,h,r,h-r],[0,h-r],[0,r,r,r]]:box([0,0,w,h])
}
export function envelopeStep(v,m=mountModel(v)){
  if(v.id!==m.id||!/^[a-zA-Z0-9_-]+$/.test(m.id))throw Error('STEP 版本不匹配。')
  const rows=[],solids=[],styles=[]
  function add(s){rows.push('#'+(rows.length+1)+'='+s+';');return '#'+rows.length}
  const cache=new Map()
  function unique(s){if(!cache.has(s))cache.set(s,add(s));return cache.get(s)}
  const xyz=a=>a.map(real).join(',')
  const loc=a=>unique("CARTESIAN_POINT('',("+xyz(a)+"))")
  const dir=a=>unique("DIRECTION('',("+xyz(a)+"))")
  const z=[0,0,1],x=[1,0,0]
  function axes(a,d=z,e=x){return unique("AXIS2_PLACEMENT_3D('',"+[loc(a),dir(d),dir(e)].join(',')+")")}
  const origin=axes([0,0,0])
  const axesContext=add("APPLICATION_CONTEXT('automotive_design')")
  add("APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,"+axesContext+")")
  const pc=add("PRODUCT_CONTEXT('',"+axesContext+",'mechanical')")
  const ident=quote('WishPCB '+v.id+' fit check')
  const prod=add("PRODUCT("+ident+","+ident+",'',("+pc+"))")
  const form=add("PRODUCT_DEFINITION_FORMATION('','',"+prod+")")
  const prodCtx=add("PRODUCT_DEFINITION_CONTEXT('part definition',"+axesContext+",'design')")
  const def=add("PRODUCT_DEFINITION('design','',"+form+","+prodCtx+")")
  const shape=add("PRODUCT_DEFINITION_SHAPE('','',"+def+")")
  const mm=add("(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))")
  const rad=add("(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))")
  const sr=add("(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())")
  const uncertainty=add("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-6),"+mm+",'distance_accuracy_value','')")
  const ctx=add("(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT(("+uncertainty+"))GLOBAL_UNIT_ASSIGNED_CONTEXT(("+[mm,rad,sr].join(',')+"))REPRESENTATION_CONTEXT('','3D'))")
  const vertex=p=>({p,id:add("VERTEX_POINT('',"+loc(p)+")")})
  const format=(id,forward)=>add("ORIENTED_EDGE('',*,*,"+id+","+(forward?".T.":".F.")+")")
  function edge(a,b,arc){
    let curve
    if(arc)curve=add("CIRCLE('',"+axes(arc.c)+","+real(arc.r)+")")
    else{
      const vector=unique("VECTOR('',"+dir(unit(delta(a.p,b.p)))+",1.)")
      curve=add("LINE('',"+loc(a.p)+","+vector+")")
    }
    const id=add("EDGE_CURVE('',"+[a.id,b.id,curve].join(',')+",.T.)")
    return {forward:format(id,true),back:format(id,false)}
  }
  const bound=(ids,hole=false)=>{
    const loop=add("EDGE_LOOP('',("+ids.join(',')+"))")
    return add((hole?'FACE_BOUND':'FACE_OUTER_BOUND')+"('',"+loop+",.T.)")
  }
  const surface=(bounds,plane,sense=true)=>add("ADVANCED_FACE('',("+bounds.join(',')+"),"+plane+","+(sense?".T.":".F.")+")")
  const plane=(p,d,e=x)=>unique("PLANE('',"+axes(p,d,e)+")")
  function body(name,loops,low,high,kind){
    const lower=[],upper=[],faces=[]
    if(!(high>low))throw Error('STEP 包围高度无效。')
    for(const [k,pts] of loops.entries()){
      const corners=pts.map(([a,b])=>{
        const a0=vertex([a,b,low]),a1=vertex([a,b,high])
        return {a0,a1,up:edge(a0,a1)}
      })
      const bottom=[],top=[]
      for(let i=0;i<pts.length;i++){
        const a=corners[i],b=corners[(i+1)%pts.length],[sx,sy,cx,cy]=pts[i]
        const arc=e=>cx===undefined?null:{c:point(cx,cy,e),r:Math.hypot(sx-cx,sy-cy)}
        const base=edge(a.a0,b.a0,arc(low)),roof=edge(a.a1,b.a1,arc(high))
        const frame=k?[a.up.forward,roof.forward,b.up.back,base.back]:
          [base.forward,b.up.forward,roof.back,a.up.back]
        bottom.push(k?base.forward:base.back)
        top.push(k?roof.back:roof.forward)
        const segment=arc(low)
        let geom
        if(segment)geom=unique("CYLINDRICAL_SURFACE('',"+axes(segment.c)+","+real(segment.r)+")")
        else{
          const tangent=unit(delta(a.a0.p,b.a0.p))
          geom=plane(a.a0.p,[tangent[1],-tangent[0],0],tangent)
        }
        faces.push(surface([bound(frame)],geom,!k))
      }
      lower.push(bound(k?bottom:bottom.reverse(),!!k))
      upper.push(bound(k?top.reverse():top,!!k))
    }
    faces.push(surface(upper,plane([0,0,high],z)),surface(lower,plane([0,0,low],[0,0,-1])))
    const shell=add("CLOSED_SHELL('',("+faces.join(',')+"))")
    const solid=add("MANIFOLD_SOLID_BREP("+quote(name)+","+shell+")")
    solids.push(solid)
    const color=unique("COLOUR_RGB('',"+xyz(kind==='board'?[.03,.32,.24]:kind==='usb'?[.73,.77,.79]:
      kind==='cap'?[.73,.51,.32]:kind==='led'?[.87,.26,.14]:kind==='key'?[.54,.57,.59]:
      kind==='xh'?[.95,.93,.84]:kind==='terminal'?[.12,.52,.37]:kind==='header'?[.34,.28,.15]:[.14,.16,.2])+")")
    const fill=unique("FILL_AREA_STYLE_COLOUR('',"+color+")")
    const area=unique("FILL_AREA_STYLE('',("+fill+"))")
    const fillStyle=unique("SURFACE_STYLE_FILL_AREA("+area+")")
    const side=unique("SURFACE_SIDE_STYLE('',("+fillStyle+"))")
    const usage=unique("SURFACE_STYLE_USAGE(.BOTH.,"+side+")")
    const assignment=unique("PRESENTATION_STYLE_ASSIGNMENT(("+usage+"))")
    styles.push(add("STYLED_ITEM('',("+assignment+"),"+solid+")"))
  }
  body('PCB',[rounded(m.w,m.h,m.r),...[...m.holes,...m.bores].map(circle)],-m.thickness,0,'board')
  for(const part of m.parts){
    const label=({xh:'NOMINAL P1-EAST',sma:'LEAD-SPAN K-EAST',dcu:'LEAD-SPAN P1-NE'})[part.kind]??(part.allocated?'BUDGET':'NOMINAL')
    body(part.ref+' '+part.part+' '+label,[box(part.box)],0,part.top,part.kind)
  }
  const rep=add("ADVANCED_BREP_SHAPE_REPRESENTATION("+ident+",("+[origin,...solids].join(',')+"),"+ctx+")")
  add("SHAPE_DEFINITION_REPRESENTATION("+shape+","+rep+")")
  add("MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',("+styles.join(',')+"),"+ctx+")")
  const stamp=new Date(v.createdAt??v.created??'2000-01-01T00:00:00.000Z').toISOString().slice(0,19)
  return Buffer.from(["ISO-10303-21;","HEADER;","FILE_DESCRIPTION(('WishPCB mechanical review envelopes in mm'),'2;1');",
    "FILE_NAME('"+v.id+"-fit.step','"+stamp+"',('WishPCB'),('WishPCB'),'WishPCB','WishPCB','');",
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));","ENDSEC;","DATA;",...rows,"ENDSEC;","END-ISO-10303-21;",""].join('\n'),'ascii')
}
