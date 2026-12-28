import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish} from '../src/intent.mjs'
import {estimateHub} from '../src/hub/plan.mjs'
import {panelClearance,frameFor} from '../src/hub/frame.mjs'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
import {allocate} from '../src/hub/resources.mjs'
import {understand} from '../src/requirements.mjs'
import {place} from '../src/stm32/layout.mjs'
import {mechanicalFiles,outlineVertices,fitModel} from '../src/hub/mechanical.mjs'
import {fitCheck} from '../src/fit.mjs'
import {primary,enclosures} from '../scripts/hub-cases.mjs'

const parse=async text=>(await parseWish(text,{provider:'local'})).intent
async function boardFor(text,index=0){
  const full=await parse(text)
  assert.ok(!full.unsupported,JSON.stringify(full))
  const {cornerRadiusMm=2,...rest}=full
  const r=parameters(rest)
  const device=families.find(c=>c.model==='STM32F072C8T6')
  const placement=poses(r)[index]
  const spec=hubSpec(r,device,4,{cornerRadiusMm},placement)
  return {id:'unit',spec,board:place(spec)}
}
test('通信台 · 区分板框定值与尺寸上限，机壳无法容纳时明确停止',async()=>{
  for(const [prompt,width,height,compact] of [
    [primary,116,72,false],[enclosures.compact,96,68,true],[enclosures.exact,100,70,false],
    [enclosures.duplex,98,68,true],[enclosures.mini,86,68,true],
    [primary+'板框不超过10×7厘米。',100,70,false],[primary+'长边最多10cm，短边最多7cm，尽量小。',96,68,true],
    [primary+'宽度10厘米，高度7厘米，尽可能小。',100,70,true]
  ]){
    const plan=await parse(prompt)
    assert.ok(!plan.unsupported,prompt)
    assert.equal(!!plan.compact,compact,prompt)
    const q=estimateHub(plan)
    assert.deepEqual([q.width,q.height],[width,height],prompt)
  }
  const q=await understand(enclosures.compact)
  for(const value of ['优先缩小板框','板宽 ≤ 100 mm','板高 ≤ 70 mm'])assert.ok(q.labels.includes(value))
  for(const p of [primary+'板框不超过95×70 mm',primary+'板高只有60mm',
    primary+'宽90，高度70 mm',enclosures.duplex+'精确尺寸100×72 mm',primary+'要求高度为67mm',
    primary+'宽98.7mm，四角R3',primary+'板宽最多96 mm，高度小于7 cm'])
    assert.ok((await parse(p)).unsupported?.length,p)
  assert.throws(()=>frameFor({links:[{type:'can'}],maxWidthMm:100},{spec:{widthMm:116,heightMm:72}}),/上限/)
})

test('通信台 · 四口紧凑排布时计算六种引脚排列，不能占用电脑串口',async()=>{
  const {spec,board}=await boardFor(enclosures.compact)
  const r=spec.requirements
  const family=families.find(c=>c.model===spec.mcu)
  const perms=new Set()
  for(const pose of poses(r)){
    const serial=allocate(r,family,pose).io.filter(e=>e.type!=='can').map(e=>e.controller)
    assert.deepEqual(serial.toSorted(),[2,3,4])
    perms.add(serial.join())
  }
  assert.equal(perms.size,6)
  assert.ok(panelClearance(board).ok)
  const jack=board.components.find(c=>c.ref==='J12')
  const cap=board.components.find(c=>c.ref==='C41')
  cap.body.x=jack.body.x;cap.body.y=jack.body.y
  assert.ok(panelClearance(board).problems.some(t=>/J12.*C41/.test(t)))
})

test('通信台 · DXF 的闭合圆角、实际安装孔与一比一打印中心距一致',async()=>{
  const v=await boardFor(enclosures.exact)
  const {holes,outline,devices,w,h}=fitModel(v)
  const files=mechanicalFiles(v)
  assert.equal(outline.length,8)
  const arcs=outline.filter(p=>p.length===3)
  assert.equal(arcs.length,4)
  for(const a of arcs)assert.ok(Math.abs(a[2]-Math.tan(Math.PI/8))<1e-10)
  assert.deepEqual(outlineVertices({...v.board,cornerRadiusMm:0}),[[0,0],[w,0],[w,h],[0,h]])
  assert.deepEqual([w,h],[100,70])
  assert.ok(holes.every(p=>p.d===3.2))
  const dx=holes[1].x-holes[0].x,dy=holes[0].y-holes[2].y
  assert.ok(dx<94&&dy<64)
  const fit=fitCheck(v.board)
  assert.ok(fit['fit-check.svg'].toString().includes(dx+' × '+dy+' mm'))
  assert.ok(fit['fit-check.pdf'].toString().includes(dx+' x '+dy+' mm'))
  const panel=files['mechanical/outline-mount.dxf'].toString('ascii')
  assert.equal((panel.match(/LWPOLYLINE/g)||[]).length,1)
  assert.equal((panel.match(/CIRCLE/g)||[]).length,4)
  assert.ok(!panel.includes('PIN1_REF')&&!panel.includes('HEADER_BODY'))
  assert.ok(files['mechanical/access-map.dxf'].toString().includes('PIN1_REF'))
  const J1=devices.find(p=>p.ref==='J1')
  assert.deepEqual([J1.box[2],J1.y,J1.pins[0].net],[102.81,57.5,'VBUS'])
  assert.equal(devices.filter(p=>p.layer==='LAMP_BODY').length,5)
  v.board.components.find(p=>p.ref==='J1').body.x++
  assert.throws(()=>mechanicalFiles(v),/USB/)
})
