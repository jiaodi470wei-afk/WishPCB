// The published record is made only from immutable, checked versions.
// Offline replay runs the solver again. It cannot create a native result.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {parseWish,validateReply} from '../src/intent.mjs'
import {checkDesign,plan} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {routeQuality} from '../src/auto/quality.mjs'
import {compareLayout,compareFacts} from '../src/auto/layout-compare.mjs'
import {loadDesign,readFiles} from '../src/store.mjs'
import {native} from './recorder-audit.mjs'
import {cases} from './surface-cases.mjs'
import {compile} from './auto-firmware.mjs'
import {testSurface} from './surface-test.mjs'

const reference=new URL('../docs/surface-17.json',import.meta.url)
const digest=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex')
export const order=['studio','recall','rack','bench','pedal','contact','window','quiz','pads','keys','dimmer','signals','radio','pulse']
const bare=rows=>rows.map(({locked,...item})=>item)
const plain=value=>JSON.parse(JSON.stringify(value))
const structure=b=>({components:bare(b.components),vias:bare(b.vias),traces:bare(b.traces),holes:b.holes,stackup:b.stackup})

async function extract(key,base){
  const {prompt,intent}=cases[key]
  const parsed=await parseWish(prompt,{provider:'local',isRevision:!!base,prior:base?.spec})
  assert.deepEqual(parsed.intent,intent,key)
  assert.deepEqual(validateReply(intent,prompt,!!base,base?.spec),intent)
  assert.ok(!intent.mcu&&!intent.model)
  return intent
}
export function describe(key,v,previous){
  const {board:b,spec:s,selection,checks}=v
  assert.deepEqual([...checks,...checkDesign(b,s,previous?.board),...checkFab(b)].filter(c=>!c.ok),[])
  if(previous){
    assert.deepEqual(structure(b),structure(previous.board))
    assert.ok(selection.routing.reused&&b.vias.every(v=>v.locked))
  }
  const files=buildEda(b)
  const kit=coreFiles(b,s)
  const firmware=Object.fromEntries(Object.entries(kit).filter(([f])=>f.startsWith('firmware/')&&!f.endsWith('.md')))
  const t=s.surface
  const devices=['U1','U4','U9','U11','U12','U13','U14','U15','RV1','J11']
  const parts=Object.fromEntries(b.components.filter(c=>devices.includes(c.ref)).map(c=>[c.ref,c.source.mpn]))
  const rt=selection.routing
  return plain({...cases[key],name:key,title:v.title,selected:parts,location:s.placement,layers:s.layerCount,
    dimensions:[b.widthMm,b.heightMm,b.cornerRadiusMm],unit:v.bom.unit,parts:b.components.length,
    terminals:projectView(b,files).terminals,routes:b.traces.length,segments:b.traces.reduce((a,l)=>a+l.points.length-1,0),
    quality:routeQuality(b),adcVias:rt.analogVias,layouts:rt.placements,attempts:rt.attempts,complete:rt.complete,
    signals:t.io.length,externalUsart:t.instrument,checks:checks.map(c=>c.id),
    ...(key==='studio'?{variants:rt.variants,stack:selection.stack.trials,
      comparison:compareFacts(compareLayout({...v,parsed:{intent:cases[key].intent}},files))}:{}),
    copper:digest(structure(b)),channels:digest(kit['channel-map.csv']),firmware:digest(firmware)})
}
function inspect(entry){
  const {computed:d,native:p,build}=entry
  assert.ok(p.nets&&p.geometry&&p.ground&&p.manufacturing.ok)
  assert.deepEqual([p.erc,p.drc],[0,0])
  const m=p.manufacturing
  if(d.layers===4)assert.ok(p.stackMatch&&m.plane.net==='GND'&&m.powerPlane.net==='3V3')
  assert.ok(m.outline.closed&&m.outline.arcs===4)
  assert.equal(m.outline.cornerRadiusMm,d.dimensions[2])
  assert.deepEqual([m.ipcPins,m.ipcVias,m.components,m.segments,m.paste],
    [d.terminals.pins,d.quality.vias,d.parts,d.segments,m.smd])
  assert.ok(entry.test.passed&&entry.source==='host'&&build.imageSha256&&build.mode==='default')
}

export async function record(key,id,base,first){
  const v=await loadDesign(id)
  const files=await readFiles(v)
  const intent=await extract(key,base)
  assert.equal(v.prompt,cases[key].prompt)
  assert.equal(v.parent,base?.id??null)
  assert.deepEqual(v.parsed.intent,intent)
  const computed=describe(key,v,base)
  assert.equal(digest(files['channel-map.csv']),computed.channels)
  const {compiler,builds,sourceSha256}=await compile(v,files)
  assert.equal(builds.length,1)
  const test=await testSurface(v,files)
  const {checked,raw}=await native(v,'workspace',first,key==='studio')
  const entry={id,parent:v.parent,source:v.parsed.source,computed,native:checked,build:builds[0],sourceSha256,compiler,test}
  inspect(entry)
  return {entry,raw,v}
}
function verify(list){
  assert.deepEqual(list.map(e=>e.computed.name),order)
  for(const entry of list)inspect(entry)
  const [a,b,rack]=list
  assert.equal(b.parent,a.id)
  assert.equal(a.computed.copper,b.computed.copper)
  assert.equal(a.computed.channels,b.computed.channels)
  assert.notEqual(a.computed.firmware,b.computed.firmware)
  assert.notEqual(a.build.imageSha256,b.build.imageSha256)
  assert.deepEqual(b.native.comparison,{files:16,match:true,changed:[]})
  assert.equal(a.native.rejected.length,4)
  assert.equal(a.computed.adcVias,0)
  assert.equal(a.computed.externalUsart,3)
  assert.equal(rack.computed.intent.independent,true)
  for(const key of ['length','bottom','bends','short','changes'])
    assert.ok(a.computed.quality[key]<a.computed.comparison.layout[key])
  assert.equal(new Set(list.map(q=>q.computed.copper)).size,order.length-1)
  assert.equal(new Set(list.map(q=>q.computed.selected.U1)).size,2)
  assert.equal(new Set(list.map(q=>q.computed.layers)).size,2)
}
export async function audit(names=[],ids){
  const collecting=!!ids
  const list=collecting?[]:JSON.parse(await readFile(reference,'utf8'))
  if(collecting)assert.equal(ids.length,order.length,'顺序见脚本导出的 order。')
  else verify(list)
  const take=new Set(names.length?names:order)
  for(const name of take)assert.ok(order.includes(name),'没有此项 '+name)
  if(take.has('recall'))take.add('studio')
  let first,base
  for(const [i,key]of order.entries()){
    if(!take.has(key))continue
    const parent=cases[key].parent?base:undefined
    if(collecting){
      const {entry,v,raw}=await record(key,ids[i],parent,parent?first:undefined)
      if(i===0){base=v;first=raw}
      list.push(entry)
    }else{
      const intent=await extract(key,parent)
      const v=plan(intent,parent)
      if(i===0)base=v
      const computed=describe(key,v,parent)
      assert.deepEqual(computed,list[i].computed,'复算结果不符 '+key)
      console.log(key,v.spec.mcu,computed.layers+'L',computed.parts+' parts',computed.terminals.nets+' nets')
    }
  }
  if(collecting)verify(list)
  return list
}
// This extra job was given to scripts/wish.mjs as a plain UTF-8 sentence.
// Read only its sentence as input. The stored intent and PCB serve as
// assertions, never as generation data.
export async function fixture(){
  const row=JSON.parse(await readFile(new URL('../docs/fixture-17.json',import.meta.url),'utf8'))
  const {computed:d}=row
  const {intent,source}=await parseWish(d.prompt,{provider:'local'})
  assert.equal(row.source,source)
  assert.deepEqual(intent,d.intent)
  const result=plan(intent)
  const {board:b,spec:s}=result
  assert.deepEqual([...result.checks,...checkDesign(b,s),...checkFab(b)].filter(c=>!c.ok),[])
  const {terminals}=projectView(b,buildEda(b))
  assert.deepEqual(terminals,d.terminals)
  assert.equal(digest(coreFiles(b,s)['channel-map.csv']),d.channels)
  assert.equal(d.selected,s.mcu)
  assert.equal(d.parts,b.components.length)
  assert.equal(d.layers,s.layerCount)
  assert.equal(d.unit,result.bom.unit)
  assert.deepEqual(routeQuality(b),d.quality)
  assert.deepEqual([b.widthMm,b.heightMm,b.cornerRadiusMm],d.dimensions)
  assert.equal(row.native.manufacturing.outline.cornerRadiusMm,b.cornerRadiusMm)
  assert.ok(row.native.nets&&row.native.geometry&&row.native.manufacturing.ok&&row.native.ground)
  assert.deepEqual([row.native.erc,row.native.drc],[0,0])
  assert.equal(row.native.manufacturing.ipcPins,terminals.pins)
  assert.ok(row.test.passed&&row.build.imageSha256)
  console.log('fixture',s.mcu,s.layerCount+'L',d.parts+' parts',d.terminals.nets+' nets')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2)
  if(args[0]==='--record')console.log(JSON.stringify(await audit([],args.slice(1)),null,2))
  else if(args.length===1&&args[0]==='fixture')await fixture()
  else{await audit(args);if(!args.length)await fixture()}
}
