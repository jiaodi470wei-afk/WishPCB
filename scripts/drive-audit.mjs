// Reproduce the five functional inputs without EDA. --record additionally
// re-reads the actual per-project exports and builds both firmware modes.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {native} from './recorder-audit.mjs'
import {request,revision,variants} from './drive-cases.mjs'
import {compile} from './auto-firmware.mjs'
import {testDrive} from './drive-test.mjs'
import {inspectFabrication,unpackPlots} from '../src/eda/manufacture.mjs'
import {archive} from '../src/zip.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {routeQuality} from '../src/auto/quality.mjs'
import {compareLayout,compareFacts} from '../src/auto/layout-compare.mjs'
import {readReplay,validSamples} from '../src/drive/replay.mjs'
import {loadDesign,readFiles} from '../src/store.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'

const inputs=[request,revision,...variants]
const digest=data=>createHash('sha256').update(typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data)).digest('hex')
const reference=new URL('../docs/motion-16.json',import.meta.url)
const dir='workspace'

function corruptMotor(board,raw){
  const data=Object.fromEntries(unpackPlots(raw['gerber.zip'],true))
  const key=Object.keys(data).find(k=>k.endsWith('.GTL'))
  const original=data[key].toString('latin1')
  const changed=original.replace(/(%ADD\d+C,)0\.8\*%/,(_,start)=>start+'0.2*%')
  assert.notEqual(original,changed)
  const wrong=archive({...data,[key]:Buffer.from(changed,'latin1')})
  assert.throws(()=>inspectFabrication(board,{...raw,'gerber.zip':wrong}),/铜线不符/)
  const ipc=raw['test.ipc'].toString().replace('327DRIVE_GO','327ARM_CLK ')
  assert.throws(()=>inspectFabrication(board,{...raw,'test.ipc':Buffer.from(ipc)}),/测试网表不符/)
  return ['thin-output-plot','wrong-gate-ipc']
}

async function solve(i,base){
  const prompt=inputs[i]
  const {intent}=await parseWish(prompt,{provider:'local',prior:base?.spec,isRevision:!!base})
  assert.ok(intent.drive&&intent.auto&&!intent.mcu&&!intent.driver)
  assert.deepEqual(validateReply(intent,prompt,!!base,base?.spec),intent)
  const d=plan(intent,base)
  const {spec,board,selection,checks}=d
  assert.deepEqual([...checks,...checkDesign(board,spec,base?.board),...checkFab(board)].filter(c=>!c.ok),[])
  if(base){
    assert.ok(selection.routing.reused)
    for(const k of ['components','stackup'])assert.deepEqual(board[k],base.board[k])
    for(const k of ['traces','vias'])assert.deepEqual(board[k],base.board[k].map(t=>({...t,locked:true})))
  }
  const files=buildEda(board),kit=coreFiles(board,spec)
  const fw=Object.entries(kit).filter(([k])=>k.startsWith('firmware/')&&!k.endsWith('.md'))
  const ports=Object.fromEntries(board.components.filter(c=>/^J1[1-6]$/.test(c.ref)).map(c=>[c.ref,c.pads.map(p=>p.net)]))
  const computed={prompt,intent,mcu:spec.mcu,drive:spec.drive,estimatedCny:d.bom.unit,layers:spec.layerCount,
    boardMm:[board.widthMm,board.heightMm,board.cornerRadiusMm],parts:board.components.length,
    terminals:projectView(board,files).terminals,ports,checks:checks.map(c=>c.id),traces:board.traces.length,
    quality:routeQuality(board),variants:selection.routing.variants,
    ...(i===0?{trials:selection.stack.trials,comparison:compareFacts(compareLayout({...d,parsed:{intent}},files))}:{}),
    netlistAndLayout:digest(board),pinout:digest(kit['pinout.csv']),firmware:digest(fw)}
  return {computed,d}
}

function verify(rows){
  assert.equal(rows.length,inputs.length)
  assert.equal(new Set(rows.map(r=>r.id)).size,inputs.length)
  assert.equal(new Set(rows.filter(r=>!r.parent).map(r=>r.computed.mcu+'/'+r.computed.drive.driver)).size,4)
  const [a,b]=rows
  assert.equal(b.parent,a.id)
  assert.ok(b.native.comparison.match&&b.native.comparison.files===16)
  assert.equal(a.native.ipcDataSha256,b.native.ipcDataSha256)
  assert.notEqual(a.computed.firmware,b.computed.firmware)
  assert.equal(a.computed.pinout,b.computed.pinout)
  assert.deepEqual(a.computed.quality,b.computed.quality)
  assert.deepEqual(a.computed.comparison.actual.nets,a.computed.terminals.nets)
  for(const k of ['length','bends','short','changes'])assert.ok(a.computed.quality[k]<a.computed.comparison.layout[k])
  assert.ok(a.computed.quality.length<a.computed.comparison.stack.length)
  assert.equal(a.native.rejected.length,6)
  for(const [i,row]of rows.entries()){
    const {computed:c,native:p,builds,test}=row,m=p.manufacturing
    assert.equal(row.parent,i===1?a.id:null)
    assert.equal(c.prompt,inputs[i])
    assert.equal(row.source,'host')
    assert.equal(p.erc,0)
    assert.equal(p.drc,0)
    assert.ok(p.nets&&p.geometry&&p.ground&&m.ok&&m.outline.closed&&m.outline.arcs===4)
    if(c.layers===4)assert.ok(p.stackMatch&&m.plane.net==='GND'&&m.powerPlane.net==='3V3')
    assert.equal(c.parts,m.components)
    assert.equal(c.terminals.pins,m.ipcPins)
    assert.equal(c.quality.vias,m.ipcVias)
    assert.equal(m.paste,m.smd)
    assert.equal(m.outline.cornerRadiusMm,c.boardMm[2])
    assert.deepEqual(builds.map(b=>b.mode),['default','bench'])
    assert.notEqual(builds[0].imageSha256,builds[1].imageSha256)
    assert.deepEqual(test.passed,['monitor','bench'])
    assert.deepEqual(test.reasons,[2,5,6+c.drive.axes])
    assert.equal(test.tripMs[0],3960+c.drive.timeoutMs)
    assert.equal(test.tripMs[1],1800)
    assert.ok(test.tripMs[2]>=1800&&test.tripMs[2]<1800+c.drive.feedbackMs)
  }
}
export async function audit(ids){
  const live=!!ids
  const rows=live?[]:JSON.parse(await readFile(reference,'utf8'))
  if(live)assert.equal(ids.length,inputs.length,'按顺序传入主版、改版和三个变体的 ID。')
  else verify(rows)
  let first,base
  for(const i of inputs.keys()){
    const {computed,d}=await solve(i,i===1?base:null)
    if(i===0)base=d
    if(!live){
      assert.deepEqual(computed,rows[i].computed,'复算结果有变化 '+rows[i].id)
      assert.equal(d.board.traces.reduce((n,t)=>n+t.points.length-1,0),rows[i].native.manufacturing.segments)
      continue
    }
    const v=await loadDesign(ids[i]),files=await readFiles(v)
    assert.equal(v.prompt,inputs[i])
    assert.deepEqual(v.spec,d.spec)
    assert.deepEqual(v.parsed.intent,computed.intent)
    assert.equal(digest(v.board),computed.netlistAndLayout)
    assert.equal(digest(files['pinout.csv']),computed.pinout)
    const {raw,checked}=await native(v,dir,i===1?first:null,i===0)
    if(!i){
      first=raw
      checked.rejected.push(...corruptMotor(v.board,raw))
    }
    const {compiler,sourceSha256,builds}=await compile(v,files)
    const {samples,passed}=await testDrive(v,files,{trace:true})
    assert.ok(validSamples(v.spec.drive,samples))
    const published=await readReplay(v,files,dir)
    if(published)assert.deepEqual(samples,published)
    const cut=samples.map(r=>r.find(t=>t[8]))
    const test={passed,reasons:cut.map(t=>t[8]),tripMs:cut.map(t=>t[0]),samplesSha256:digest(samples)}
    rows.push({id:v.id,parent:v.parent,source:v.parsed.source,computed,native:checked,compiler,sourceSha256,builds,test})
  }
  verify(rows)
  return rows
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const live=process.argv[2]==='--record'
  const result=await audit(live?process.argv.slice(3):null)
  console.log(live?JSON.stringify(result,null,2):'离线复算 '+result.length+' 份设计一致。原生检查、编译和联调回放为已保存记录。')
}
