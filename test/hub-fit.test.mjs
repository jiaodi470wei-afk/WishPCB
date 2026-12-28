import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {parseWish,validateReply} from '../src/intent.mjs'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
import {mountingDrills,cornerInset} from '../src/stm32/mechanics.mjs'
import {place} from '../src/stm32/layout.mjs'
import {fitModel} from '../src/hub/mechanical.mjs'
import {supportPlan} from '../src/hub/support.mjs'
import {mountModel,supportRadius} from '../src/hub/mount.mjs'
import {envelopeStep} from '../src/hub/step.mjs'
import {fitFiles,fitPolicy} from '../src/hub/fit-view.mjs'
import {fitQuery} from '../src/hub/tools/channels.mjs'
import {stations,requests} from '../scripts/hub-cases.mjs'

async function parse(text,prior){
  return (await parseWish(text,{provider:'local',prior,isRevision:!!prior})).intent
}
async function fixture(text,layerCount=4){
  const intent=await parse(text)
  assert.ok(!intent.unsupported,JSON.stringify(intent))
  const {cornerRadiusMm=2,...rest}=intent
  const r=parameters(rest)
  const device=families.find(c=>c.model==='STM32F072C8T6')
  const spec=hubSpec(r,device,layerCount,{cornerRadiusMm},poses(r)[0])
  const board=place(spec)
  return {id:'fixture',spec,board}
}
test('通信台 · 装配孔、垫圈与单侧预留分别提取，保留原始接线或拒绝矛盾要求',async()=>{
  const simple='共地 USB 转 3V3 TTL 115200，'
  for(const [tail,d,od,margin] of [
    ['四个3.2mm非金属化安装孔，垫圈外径7毫米，单侧净空0.25毫米',3.2,7,.25],
    ['4×Φ3.2，外径0.7cm的绝缘垫圈，每侧0.02 cm',3.2,7,.2],
    ['垫圈需Φ7mm，单边预留0.25mm',undefined,7,.25],
    ['垫片6mm，径向至少留0.25mm',undefined,6,.25],
    ['安装孔预留7mm尼龙平垫圈',undefined,7,undefined],
    ['孔径3.2 mm，留7mm的绝缘垫片，周围要留0.4mm',3.2,7,.4],
    ['螺丝头7mm，四周留0.1mm',undefined,7,.1],
    ['垫圈外径5.13mm，单边0mm',undefined,5.13,0]
  ]){
    const prompt=simple+tail,i=await parse(prompt)
    assert.ok(!i.unsupported,tail)
    assert.deepEqual([i.drillMm,i.supportMm,i.supportMarginMm],[d,od,margin])
    assert.equal(parameters(i).supportMarginMm,margin??.2)
    assert.deepEqual(validateReply(i,prompt,false),i)
  }
  for(const bad of ['垫圈8.5mm','垫圈3mm','垫片6.111mm','不要垫圈7mm','金属平垫片7mm','垫圈7mm，垫片5mm',
    '垫圈7mm，余量0.35mm','垫圈8mm，单边0.5','垫圈7mm，每侧1.2mm','垫圈外径7，单侧0.2mm',
    '垫圈6mm，径向0.3mm，单边0.5mm','螺丝头直径7mm，用M3的螺钉','单侧预留0.4mm','内径3mm的垫圈7mm']){
    assert.ok((await parse(simple+bad)).unsupported?.length,bad)
  }
  const f=await parse(stations.mount)
  assert.throws(()=>validateReply({...f,supportMm:5},stations.mount,false))
  assert.deepEqual((await parse(stations.line)).links,f.links)
})
test('通信台 · 支承圆受板边、圆角和 USB 外壳与固定焊盘共同约束，孔距向内取整',()=>{
  for(const drillMm of mountingDrills)for(const r of [0,1,2,3,4,4.5,5,6])
    for(const supportMm of [3.5,4.5,6,7,7.35,8])for(const supportMarginMm of [0,.25,.75,1]){
      const data={drillMm,supportMm,supportMarginMm}
      const {mountingInsetMm:i,usbCenterY:y}=supportPlan(data,r,96,68)
      assert.ok(i>=cornerInset(drillMm,r)&&i<=6&&y<=18)
      assert.ok(Number.isInteger(8*i)&&Number.isInteger(8*y))
      const bound=supportMm/2+supportMarginMm
      for(const x of [i,96-i])for(const yy of [i,68-i]){
        const radius=supportRadius({w:96,h:68,r},{x,y:yy})
        assert.ok(radius>=bound-1e-6)
        assert.ok(Math.abs(radius-(r>i?r-Math.sqrt(2)*(r-i):i))<1e-6)
      }
      assert.ok(y-6-i>=bound-1e-6)
    }
  assert.equal(supportRadius({w:100,h:80,r:4},{x:2,y:45}),2)
  assert.ok(supportRadius({w:100,h:80,r:4},{x:0,y:0})<0)
})
test('通信台 · 垫圈触发角孔和 USB 成组避让，原工程锁定就拒绝超出原有空间的需求',async()=>{
  const a=await fixture(stations.line),b=await fixture(stations.mount)
  const m=mountModel(b),prior=mountModel(a)
  assert.equal(prior.holes[0].x,3.25)
  assert.equal(Math.min(...prior.holes.map(h=>h.diameter)),5.87)
  assert.equal(m.holes[1].radius,3.79414)
  assert.equal(m.holes[1].pad.ref,'J1.5')
  assert.equal(m.holes[1].diameter,7.58)
  assert.equal(m.holes[1].y,68.125)
  assert.equal(m.holes[1].x,106.125)
  assert.equal(m.overhang,2.81)
  assert.deepEqual(m.contacts,[])
  assert.deepEqual(m.holes.map(({x,y,d})=>[x,y,d]),fitModel(b).holes.map(({x,y,d})=>[x,y,d]))
  for(const ref of ['J1','D4','U9','U10']){
    const get=d=>d.parts.find(c=>c.ref===ref)
    assert.equal(get(prior).x,get(m).x)
    assert.ok(Math.abs(get(prior).y-get(m).y-1.25)<1e-6,ref)
  }
  const inc='保留所有接口和全部走线，垫圈外径7mm，单侧预留0.25mm。'
  assert.match((await parse(inc,a.spec)).unsupported.join(''),/原孔位/)
  const safe=await parse('保留所有接口位置，垫圈外径改为6.8mm，单侧预留0.3mm。',b.spec)
  assert.ok(!safe.unsupported,JSON.stringify(safe))
  const next=parameters(safe,b)
  assert.deepEqual(supportPlan(next,4,110,72,b),{mountingInsetMm:3.875,usbCenterY:13.75})
  b.board.vias.push({x:7.375,y:3.875,drill:.3,diameter:.65})
  const h=mountModel(b).holes[0]
  assert.equal(h.radius,3.175)
  assert.equal(h.via.ref,'VIA1')
})
test('通信台 · 打包的三维页、独立 STEP 与原布局一一对应，不能串版',async()=>{
  for(const text of [stations.mount,requests.uart]){
    const v=await fixture(text,text===requests.uart?2:4)
    const m=mountModel(v)
    const output=fitFiles(v),step=output['mechanical/board-fit.step'],page=output['fit-3d.html'].toString()
    const model=JSON.parse(page.split('\nconst model=')[1].split('\n')[0])
    assert.ok(step.equals(envelopeStep(v)))
    assert.equal(model.stepSha256,createHash('sha256').update(step).digest('hex'))
    assert.ok(page.includes(fitPolicy(page)))
    assert.equal((step.toString().match(/MANIFOLD_SOLID_BREP\(/g)??[]).length,m.parts.length+1)
    assert.equal(model.bores.length,v.board.components.flatMap(p=>p.pads).filter(p=>p.drill).length)
    assert.equal(model.parts.length,v.board.components.length)
    assert.equal(m.parts.find(c=>c.ref==='J1').top,10.9)
    assert.ok(m.parts.filter(c=>c.kind==='header').every(p=>!p.allocated&&p.top===8.38))
    assert.ok(m.parts.find(c=>c.ref==='U1').allocated)
    assert.equal(model.support?.diameter,v.spec.hub.supportMm)
    assert.throws(()=>envelopeStep({...v,id:'other'},m))
    assert.throws(()=>fitFiles({...v,id:'</script>'}))
  }
})
test('通信台 · 仅按实际孔径与最小间隙查找，不依赖示例中的关键词',()=>{
  const p={drill:3.2,radius:3.79414}
  for(const text of ['绝缘垫圈7mm 单侧0.25mm','7.00 mm 垫片','孔径3.2毫米',
    '垫片外径0.7cm 每侧留0.025厘米','安装孔3.2mm 垫圈7.08mm 径向0.25mm']){
    const q=fitQuery(text)
    assert.equal(q.rest.trim(),'')
    assert.ok(q.accept(p),text)
  }
  for(const text of ['垫圈7mm 单侧0.30mm','垫圈7.09mm 每侧0.25mm','孔径2.7mm','垫圈3mm','垫圈7mm 垫圈6.5mm','每侧0.2mm']){
    assert.ok(!fitQuery(text).accept(p),text)
  }
})
