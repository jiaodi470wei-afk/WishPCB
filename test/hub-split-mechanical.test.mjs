import test from 'node:test'
import assert from 'node:assert/strict'
import {Script} from 'node:vm'
import {families} from '../src/hub/catalog.mjs'
import {parameters,hubSpec} from '../src/hub/config.mjs'
import {place} from '../src/stm32/layout.mjs'
import {fitModel,mechanicalFiles} from '../src/hub/mechanical.mjs'
import {mountModel} from '../src/hub/mount.mjs'
import {fitFiles,fitPolicy} from '../src/hub/fit-view.mjs'

function fixture(split=true){
  const links=[{type:'485',cmV:20,rate:38400,terminationOhm:0},{type:'422',terminationOhm:100,slowEdge:true},
    {type:'422',rate:230400},{type:'can'}].map(p=>({...p,connector:'screw'}))
  const r=parameters({auto:true,hub:true,links,layerCount:4,ordered:true,compact:true,
    drillMm:3.2,supportMm:6,supportMarginMm:.5,...(split?{external5V:true}:{})})
  const d=families.find(c=>c.model==='STM32F072C8T6')
  const spec=hubSpec(r,d,4,{cornerRadiusMm:4},{offset:7,assign:0,sort:1,fan:8,depth:1})
  return {id:'fixture',spec,board:place(spec)}
}
const rounded=x=>+x.toFixed(6)
const part=(m,ref)=>m.parts.find(p=>p.ref===ref)
const element=(v,ref)=>v.board.components.find(p=>p.ref===ref)
test('分供电机械图 · 以 J4 实际两孔核对旋转后的 XH 塑壳偏移、孔径及右侧正极',()=>{
  const v=fixture(),m=mountModel(v),j=part(m,'J4')
  const {x,y}=j,body=[x-3.7,y-2.35,x+3.7,y+3.4].map(rounded)
  assert.deepEqual(j.box,body)
  assert.deepEqual(fitModel(v).devices.find(p=>p.ref==='J4').box,body)
  assert.deepEqual([j.kind,j.part,j.top],['xh','B2B-XH-A(LF)(SN)',7])
  assert.deepEqual(j.pins.map(p=>[p.n,p.net,p.x,p.y,p.d]),[['1','EXT5V',x+1.25,y,1],['2','GND',x-1.25,y,1]])
  assert.deepEqual(m.xh.center,[x,rounded(y+.525)])
  assert.deepEqual(m.bores.filter(p=>p.ref.startsWith('J4.')).map(p=>p.d),[1,1])
  const files=mechanicalFiles(v),csv=files['mechanical/access.csv'].toString()
  assert.equal(csv.split('\r\n').filter(line=>line.startsWith('"J4",')).length,2)
  assert.match(csv,/主板 5 V 输入 · XH 正插","1","EXT5V"/)
  assert.match(files['mechanical/README.txt'].toString(),/0\.525 mm/)
})
test('分供电机械图 · J4 四周净空与 SWD 插头同步扣减，向上出线单独估算',()=>{
  const v=fixture(),m=mountModel(v),q=m.xh,j=part(m,'J4'),swd=part(m,'J2')
  assert.deepEqual(m.contacts,[])
  assert.deepEqual([q.margin,q.mated,q.straight,q.top,q.wire],[1,9.8,10,19.8,1.9])
  assert.deepEqual(q.box,j.box.map((v,i)=>rounded(v+(i<2?-1:1))))
  const [a,b,c,d]=q.box
  const gaps=m.parts.filter(p=>p!==j).map(p=>{
    const [l,u,r,v]=p.box
    return {ref:p.ref,gap:rounded(Math.max(a-r,b-v,l-c,u-d))}
  }).sort((a,b)=>a.gap-b.gap)
  assert.deepEqual([q.nearest,q.spare],[gaps[0].ref,gaps[0].gap])
  assert.ok(q.clear&&q.spare>=0&&q.edge>=0)
  const sw=m.headers.find(p=>p.ref==='J2')
  assert.ok(sw.limit>=.8&&sw.limit<=rounded(q.box[0]-swd.box[2]))
  // Move only the access obstacle into the keepout. Bodies remain apart.
  const obstacle=element(v,'J2')
  obstacle.body.x=j.box[0]-.25-obstacle.body.width
  const blocked=mountModel(v)
  assert.equal(blocked.xh.clear,false)
  assert.equal(blocked.xh.nearest,'J2')
  assert.equal(blocked.xh.spare,-.75)
  assert.equal(blocked.headers.find(p=>p.ref==='J2').limit,0)
})
test('分供电机械图 · 导出的 STEP 含端头跨度，3D 实际顶点标记 D5 阴极、U8 一脚和接线高度',()=>{
  const v=fixture(),m=mountModel(v)
  for(const [ref,w,h,z] of [['D5',5.59,2.92,2.3],['U8',2.1,3.2,.9]]){
    const p=part(m,ref),[a,b,c,d]=p.box
    assert.deepEqual([rounded(c-a),rounded(d-b),p.top,p.allocated],[w,h,z,false])
  }
  const files=fitFiles(v),step=files['mechanical/board-fit.step'].toString(),page=files['fit-3d.html'].toString()
  assert.match(step,/D5 B240A-13-F LEAD-SPAN K-EAST/)
  assert.match(step,/U8 TXU0202DCUR LEAD-SPAN P1-NE/)
  assert.equal((step.match(/MANIFOLD_SOLID_BREP\(/g)??[]).length,m.parts.length+1)
  assert.ok(page.includes(fitPolicy(page)))
  const source=page.split('<script>')[1].split('</script>')[0]
  new Script(source)
  const mesh=new Script(source.slice(0,source.indexOf('function fitRenderer'))+';fitGeometry(model)').runInNewContext({})
  const vertices=(key,ref)=>{
    const {offset,n}=mesh.batches[key],pts=[]
    const owner=m.parts.indexOf(part(m,ref))+1
    for(let i=offset;i<offset+n;i++){
      const k=i*mesh.attrs,t=mesh.buffer
      if(t[k+10]===owner)pts.push([t[k],t[k+1],t[k+2]])
    }
    return pts
  }
  for(const ref of ['D5','U8']){
    const p=part(m,ref),pts=vertices('parts',ref).filter(v=>Math.abs(v[2]-p.top)<1e-5)
    assert.ok(pts.length&&pts.every(([x,y])=>x>p.x&&(ref!=='U8'||y>p.y)),ref)
  }
  const tips=vertices('harness').filter(v=>Math.abs(v[2]-m.xh.top)<1e-5)
  assert.ok(tips.length)
  for(const p of part(m,'J4').pins)assert.ok(tips.some(([x,y])=>Math.abs(x-p.x-m.xh.wire/2)<1e-5&&Math.abs(y-p.y)<1e-5))
})
test('分供电机械图 · 拒绝偏移、极性与孔位错误，USB 单供电导出不带 J4',()=>{
  const base=fixture()
  for(const [ref,edit] of [['J4',p=>p.body.y+=.525],['J4',p=>p.pads[1].drill=.9],
    ['J4',p=>p.pads[0].x+=.04],['J4',p=>p.pads.reverse()],['J4',p=>p.source.mpn='B2B-XH-AM'],
    ['D5',p=>p.pads[0].x-=4],['D5',p=>p.pads[0].net='EXT5V'],['U8',p=>p.pads[0].y+=3.1],
    ['U8',p=>p.pads[0].x-=1.5],['U8',p=>p.footprint='LINK_DCU']]){
    const v=structuredClone(base)
    edit(element(v,ref))
    assert.throws(()=>mountModel(v),/J4|D5|U8|一脚/)
  }
  const old=fixture(false)
  assert.ok(!Object.hasOwn(mountModel(old),'xh'))
  const page=fitFiles(old)['fit-3d.html'].toString()
  assert.doesNotMatch(page,/\/\* XH \*\/|harness|主板 5 V 输入|B2B-XH-A/)
  assert.ok(page.includes(fitPolicy(page)))
  new Script(page.split('<script>')[1].split('</script>')[0])
})
