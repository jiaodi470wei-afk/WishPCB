// Default replay derives the projects from sentences, on a clean checkout.
// --record inspects existing native exports and runs the matching ARM binaries.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {readFile} from 'node:fs/promises'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {loadDesign,readFiles} from '../src/store.mjs'
import {comparePlots} from '../src/eda/manufacture.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {compareLayout,compareFacts} from '../src/auto/layout-compare.mjs'
import {routeQuality} from '../src/auto/quality.mjs'
import {profileFor} from '../src/capture/firmware.mjs'
import {cases} from './capture-cases.mjs'
import {native} from './recorder-audit.mjs'
import {exercise,windows} from './capture-test.mjs'

const file=new URL('../docs/capture-18.json',import.meta.url)
export const order=Object.keys(cases)
const hash=data=>createHash('sha256').update(data).digest('hex')
const digest=o=>hash(JSON.stringify(o))
const bare=list=>list.map(({locked,...r})=>r)
const geometry=b=>({size:[b.widthMm,b.heightMm,b.cornerRadiusMm],stackup:b.stackup,holes:b.holes,
  components:b.components.map(({ref,footprint,x,y,pads})=>[ref,footprint,x,y,pads.map(({name,...p})=>p)]),
  traces:bare(b.traces),vias:bare(b.vias)})

async function extract(key,base){
  const {prompt,intent}=cases[key]
  const parsed=await parseWish(prompt,{provider:'local',isRevision:!!base,prior:base?.spec})
  assert.deepEqual(parsed.intent,intent,key)
  assert.deepEqual(validateReply(intent,prompt,!!base,base?.spec),intent)
  assert.ok(!intent.mcu&&!intent.model&&!intent.banks&&intent.auto&&intent.capture)
  return parsed.intent
}

export function describe(key,v,parent){
  const {board:b,spec:s,selection,checks}=v
  const t=s.capture,r=selection.routing
  assert.deepEqual([...checks,...checkDesign(b,s,parent?.board),...checkFab(b)].filter(c=>!c.ok),[])
  assert.ok(b.components.every(c=>/^C\d+$/.test(c.source.lcsc)))
  if(parent){
    assert.deepEqual(geometry(b),geometry(parent.board))
    assert.ok(b.traces.every(g=>g.locked)&&b.vias.every(g=>g.locked))
    for(const ref of cases[key].intent.lockRefs??[])assert.ok(b.components.find(c=>c.ref===ref)?.locked)
  }
  const files=buildEda(b),kit=coreFiles(b,s)
  const parts=Object.fromEntries(b.components.filter(c=>/^U\d+$|^D10$|^C5$/.test(c.ref)).map(c=>[c.ref,c.source.mpn]))
  const result={name:key,...cases[key],title:v.title,parts,unit:v.bom.unit,components:b.components.length,
    layers:s.layerCount,dimensions:geometry(b).size,profile:profileFor(s),ring:t.ring,bytes:t.bytes,
    receivers:selection.receivers.length,processors:selection.candidates.map(p=>[p.model,p.state]),
    terminals:projectView(b,files).terminals,routes:b.traces.length,segments:b.traces.reduce((n,l)=>n+l.points.length-1,0),
    quality:routeQuality(b,{separatePower:true}),paths:r.paths,probeVias:r.probeVias,crystal:r.crystal,
    placement:s.placement,layouts:r.placements,routed:r.routed,attempts:r.attempts,complete:r.complete,
    ...(key==='studio'?{variants:r.variants,stack:selection.stack.trials,
      comparison:compareFacts(compareLayout({...v,parsed:{intent:cases[key].intent}},files))}:{}),
    checks:checks.map(c=>c.id),geometry:digest(geometry(b)),channels:hash(kit['channel-map.csv']),
    viewer:hash(kit['firmware/logic.html']),pinout:hash(kit['pinout.csv'])}
  return JSON.parse(JSON.stringify(result))
}
function inspect(row){
  const {native:n,computed:d,build,test}=row
  assert.ok(n.nets&&n.geometry&&n.ground&&n.manufacturing.ok)
  assert.deepEqual([n.erc,n.drc],[0,0])
  const m=n.manufacturing
  if(d.layers===4)assert.ok(n.stackMatch&&m.plane.net==='GND'&&m.powerPlane.net==='3V3')
  else assert.ok(d.layers===2&&!m.powerPlane)
  assert.ok(m.outline.closed&&m.outline.arcs===4)
  assert.equal(m.outline.cornerRadiusMm,d.dimensions[2])
  assert.deepEqual([m.ipcPins,m.ipcVias,m.components,m.segments,m.paste],
    [d.terminals.pins,d.quality.vias,d.components,d.segments,m.smd])
  assert.ok(build.staticRamBytes>=d.ring&&build.staticRamBytes<d.bytes&&build.flashBytes>0)
  assert.ok(build.imageSha256&&build.mode==='default'&&build.zip)
  assert.deepEqual(test.tests,['now','rise','fall','level','cancel','overrun','fault','stall','replay'])
  assert.equal(test.points,d.profile.frame)
}
function delta(first,raw){
  const diff=comparePlots(first['gerber.zip'],raw['gerber.zip'])
  // Match by reference. The EDA export orders rows by type and part.
  const read=data=>data.toString('utf16le').trim().split(/\r?\n/).slice(1)
    .map(s=>s.replaceAll('"','').split('\t')).sort(([a],[b])=>a.localeCompare(b))
  const [a,b]=[first,raw].map(q=>read(q['pick.tsv']))
  const locations=rows=>rows.map(([ref,part,...cols])=>[ref,...cols.slice(0,11)])
  assert.deepEqual(locations(a),locations(b))
  const changedParts=b.filter((r,i)=>r[1]!==a[i][1]).map(r=>r[0])
  const changedBOM=!first['bom.tsv'].equals(raw['bom.tsv'])
  return {...diff,placementCount:a.length,changedParts,changedBOM}
}
async function record(key,id,base){
  const v=await loadDesign(id),files=await readFiles(v)
  assert.equal(v.prompt,cases[key].prompt)
  assert.equal(v.parent,base?.v.id??null)
  assert.deepEqual(v.parsed.intent,await extract(key,base?.v))
  const computed=describe(key,v,base?.v)
  assert.equal(hash(files['firmware/logic.html']),computed.viewer)
  assert.equal(hash(files['channel-map.csv']),computed.channels)
  const {checked,raw}=await native(v,'workspace',null,key==='studio')
  if(base)checked.comparison=delta(base.raw,raw)
  const row={id,parent:v.parent,source:v.parsed.source,computed,native:checked,...await exercise(v)}
  inspect(row)
  return {v,raw,row}
}
function verify(rows){
  assert.deepEqual(rows.map(e=>e.computed.name),order)
  for(const row of rows)inspect(row)
  const a=rows[0],d=a.computed
  for(const row of rows.filter(q=>q.computed.parent)){
    assert.equal(row.parent,a.id)
    assert.equal(d.geometry,row.computed.geometry)
    assert.notEqual(a.build.imageSha256,row.build.imageSha256)
    assert.equal(a.native.ipcDataSha256,row.native.ipcDataSha256)
    const deep=row.computed.name==='deep'
    assert.deepEqual(row.native.comparison,{files:16,match:false,changed:['Gerber_TopSilkscreenLayer.GTO'],
      placementCount:d.components,changedParts:deep?['C5','U1']:[],changedBOM:deep})
  }
  assert.equal(a.native.rejected.length,4)
  assert.equal(d.quality.changes,0)
  for(const key of ['length','bottom','bends','short','changes'])
    assert.ok(d.quality[key]<d.comparison.layout[key])
  assert.equal(new Set(rows.map(r=>r.computed.parts.U1)).size,4)
  assert.equal(new Set(rows.map(r=>r.computed.geometry)).size,7)
  assert.equal(new Set(rows.map(r=>r.computed.layers)).size,2)
}
export async function audit(names=[],ids){
  const collecting=!!ids
  const proof=collecting?{window:await windows(),rows:[]}:JSON.parse(await readFile(file,'utf8'))
  if(collecting)assert.equal(ids.length,order.length,'请按 capture-cases.mjs 中的次序指定各个工程。')
  else verify(proof.rows)
  const take=new Set(names.length?names:order)
  for(const key of take){
    assert.ok(order.includes(key),'没有该用例 '+key)
    if(cases[key].parent)take.add(cases[key].parent)
  }
  let root
  for(const [i,key] of order.entries()){
    if(!take.has(key))continue
    const parent=cases[key].parent?root:undefined
    if(collecting){
      const result=await record(key,ids[i],parent)
      if(!i)root=result
      proof.rows.push(result.row)
      console.error('record',key,ids[i])
    }else{
      const intent=await extract(key,parent?.v),v=plan(intent,parent?.v)
      if(!i)root={v}
      const d=describe(key,v,parent?.v)
      assert.deepEqual(d,proof.rows[i].computed,key+' 复算不符')
      console.log(key,d.parts.U1,d.profile.channels+' 路',d.layers+' 层',d.components+' 颗',d.terminals.nets+' 个网络')
    }
  }
  if(collecting)verify(proof.rows)
  return proof
}
// Independent acceptance cases arrive through the plain-text CLI after
// the sweep. Only the sentence is fed to the planner on replay.
export async function fixture(id,name='fixture'){
  assert.ok(name==='fixture'||name==='scope')
  const path=new URL('../docs/'+name+'-18.json',import.meta.url)
  const saved=id?null:JSON.parse(await readFile(path,'utf8'))
  const v=id?await loadDesign(id):null
  const prompt=v?.prompt??saved.prompt
  const parsed=await parseWish(prompt,{provider:'local'})
  const intent=parsed.intent
  assert.equal(parsed.source,'local')
  assert.ok(!intent.mcu&&!intent.model&&!intent.banks&&!intent.unsupported)
  assert.deepEqual(validateReply(intent,prompt),intent)
  const result=v??plan(intent)
  const computed=describe(name,result)
  let row=saved
  if(id){
    assert.equal(v.parent,null)
    assert.equal(v.parsed.source,parsed.source)
    assert.deepEqual(v.parsed.intent,intent)
    const {checked}=await native(v,'workspace')
    row={id,source:v.parsed.source,prompt,intent,computed,native:checked,...await exercise(v)}
  }else{
    assert.deepEqual(saved.intent,intent)
    assert.deepEqual(computed,saved.computed)
  }
  inspect(row)
  const p=computed.profile
  if(name==='fixture'){
    assert.equal(p.dutyCycle,true)
    assert.deepEqual(p.decode,{ab:[0,1],i2c:[2,3],uart:[4,5],pulse:[6]})
    assert.deepEqual([p.sampleHz,p.pre,p.post],[1500000,9830,14745])
    assert.deepEqual(computed.dimensions,[90,68,4])
    assert.ok(computed.unit<=85)
  }else{
    assert.ok(!('channels'in intent)&&!('bindings'in intent))
    assert.deepEqual(p.decode,{spi:[0,1,2,3],i2c:[4,5]})
    assert.deepEqual([p.channels,p.lowChannels,p.indicator,p.armKey],[6,4,false,false])
    assert.deepEqual([p.spiHz,p.i2cHz,p.sampleHz,p.pre,p.post],[200000,100000,1600000,16000,16000])
    assert.equal(1000*(p.frame-1)/p.sampleHz,20)
    assert.ok(computed.unit<=75)
  }
  assert.equal(computed.probeVias,0)
  if(!id)console.log(name,computed.parts.U1,computed.layers+' 层',computed.components+' 颗',computed.terminals.nets+' 个网络')
  return row
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const args=process.argv.slice(2)
  if(args[0]==='--record')console.log(JSON.stringify(await audit([],args.slice(1)),null,2))
  else if(['--fixture','--scope'].includes(args[0])&&args[1])console.log(JSON.stringify(await fixture(args[1],args[0].slice(2)),null,2))
  else {
    const names=['fixture','scope']
    if(args.length!==1||!names.includes(args[0]))await audit(args)
    for(const name of names)if(!args.length||args[0]===name)await fixture(null,name)
    console.log('本地复算通过。原生复验与固件测试数据来自已保存的记录。')
  }
}
