// Public evidence is restricted to the named functional briefs and
// their design metrics. No workstation paths or editor account metadata.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {isDeepStrictEqual as same} from 'node:util'
import {cases} from './rail-cases.mjs'
import {exercise} from './rail-test.mjs'
import {native} from './recorder-audit.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {loadDesign,readFiles} from '../src/store.mjs'
import {checkFab} from '../src/fab.mjs'
import {meterProfile} from '../src/rail/firmware.mjs'
import {pathQuality} from '../src/rail/check.mjs'
import {makeSilk} from '../src/stm32/silk.mjs'
import {projectView} from '../src/eda/view.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {comparePlots} from '../src/eda/manufacture.mjs'
import {routeQuality} from '../src/auto/quality.mjs'
import {compareLayout,compareFacts} from '../src/auto/layout-compare.mjs'

const hash=data=>createHash('sha256').update(data).digest('hex')
const digest=data=>hash(JSON.stringify(data))
const free=({locked,...other})=>other
const order=Object.keys(cases)
const indexed=b=>Object.fromEntries(b.components.map(c=>[c.ref,c]))
const file=new URL('../docs/rail-19.json',import.meta.url)
function changes(v,old,locked){
  assert.deepEqual(v.board.holes,old.board.holes)
  const a=indexed(old.board),b=indexed(v.board)
  const ids=Object.keys(a).sort()
  const changes=ids.filter(k=>a[k].source.mpn!==b[k]?.source.mpn)
  const moved=ids.filter(k=>a[k].x!==b[k]?.x||a[k].y!==b[k]?.y)
  const retained=key=>{
    const now=v.board[key]
    const kept=old.board[key].filter(t=>now.some(c=>same(free(c),free(t))))
    if(locked){
      assert.deepEqual(now.map(free),old.board[key].map(free))
      assert.ok(now.every(c=>c.locked))
    }
    return kept.length
  }
  return {changes,moved,traces:retained('traces'),vias:retained('vias')}
}
export function describe(key,v,prior){
  const {board:b,spec:s,selection:sel,checks}=v
  const {meter:t}=s,quality=routeQuality(b),paths=pathQuality(b)
  assert.deepEqual([...checks,...checkDesign(b,s,prior?.board),...checkFab(b)].filter(k=>!k.ok),[])
  const files=buildEda(b),kit=coreFiles(b,s),silk=makeSilk(b)
  const terminals=projectView(b,files).terminals
  assert.ok(b.components.every(c=>/^C\d+$/.test(c.source.lcsc)))
  assert.equal(paths.forceTracks,t.channels*2)
  assert.equal(paths.kelvinVias,0)
  const intent=cases[key].intent,parts=indexed(b)
  for(const k of intent.lockRefs??[])assert.ok(parts[k].locked)
  const result={key,...cases[key],title:v.title,unit:v.bom.unit,dimensions:[s.widthMm,s.heightMm,s.cornerRadiusMm],
    layers:s.layerCount,components:b.components.length,terminals,checks:checks.map(c=>c.id),
    signals:b.traces.length,segments:b.traces.reduce((n,l)=>n+l.points.length-1,0),quality,paths,
    placement:s.placement,assembly:Object.fromEntries(b.components.filter(c=>/^(?:U\d+|R3[1-8]|C5)$/.test(c.ref))
      .map(c=>[c.ref,[c.source.mpn,c.source.lcsc]])),
    labels:b.components.filter(c=>!silk.get(c.ref)?.label).map(c=>c.ref),
    profile:meterProfile(s),memory:{bytes:t.bytes,payload:t.payload,slot:t.slotBytes},budgetUs:t.budgetUs,
    candidates:sel.candidates.map(c=>[c.model,c.state,c.unit]),perChannel:sel.fronts.map(opt=>[opt.length,opt.filter(x=>!x.reasons.length).length]),
    geometry:digest([b.holes,b.components.map(c=>[c.ref,c.footprint,c.x,c.y,c.pads.map(({name,...q})=>q)]),b.traces.map(free),b.vias.map(free)]),
    tables:Object.fromEntries(['pinout.csv','channel-map.csv','measurement-options.csv','firmware/rail.html'].map(k=>[k,hash(kit[k])])),
    ...(prior?{kept:changes(v,prior,intent.lockRoutes)}:{stack:sel.stack.trials.map(({count,q,reason})=>({count,
      ...(q?{length:q.length,bends:q.bends,changes:q.changes}:{reason})}))}),
    ...(key==='main'?{poses:sel.routing.variants,attempts:sel.routing.attempts,complete:sel.routing.complete,
      alternatives:compareFacts(compareLayout({...v,parsed:{intent}},files))}:{})}
  return JSON.parse(JSON.stringify(result))
}
function checkRow({computed:d,native:n,host,arm,build}){
  const p=d.profile,m=n.manufacturing
  assert.deepEqual([n.erc,n.drc],[0,0])
  assert.ok(n.nets&&n.geometry&&n.ground&&m.ok&&m.outline.closed)
  assert.deepEqual([m.outline.arcs,m.outline.cornerRadiusMm],[4,d.dimensions[2]])
  assert.deepEqual([m.ipcPins,m.ipcVias,m.components,m.segments,m.paste],
    [d.terminals.pins,d.quality.vias,d.components,d.segments,m.smd])
  assert.equal(m.plane.net,'GND')
  if(d.layers===4)assert.ok(n.stackMatch&&m.powerPlane.net==='3V3')
  else assert.ok(d.layers===2&&!m.powerPlane)
  assert.ok(build.staticRamBytes>=d.memory.payload&&build.staticRamBytes<d.memory.bytes)
  assert.deepEqual([arm.key,arm.image,arm.mcu],[p.key,build.imageSha256,p.mcu])
  assert.ok(arm.tests.includes('nack')&&arm.tests.includes('gpio'))
  assert.equal(arm.tests.includes('restart'),p.record)
  assert.equal(arm.tests.includes('replay'),p.record)
  if(p.record){
    assert.equal(arm.frames,p.frames)
    assert.equal(host.cuts,d.memory.payload+49)
    assert.equal(host.trigger,p.pre)
  }else assert.ok(!host.cuts&&arm.tests.includes('stop'))
  if(d.intent.lockRoutes){
    assert.equal(d.kept.moved.length,0)
    assert.deepEqual(n.delta.changed,d.key==='cool'?[]:['Gerber_TopSilkscreenLayer.GTO'])
  }
}
export async function audit(ids=[]){
  if(ids.length)assert.equal(ids.length,order.length)
  const evidence=ids.length?[]:JSON.parse(await readFile(file,'utf8'))
  const done=new Map(),result=[]
  for(const [i,key] of order.entries()){
    const c=cases[key],base=done.get(c.parent)
    const parsed=await parseWish(c.prompt,{provider:'local',isRevision:!!base,prior:base?.v.spec})
    assert.deepEqual(parsed.intent,c.intent)
    assert.ok(!c.intent.mcu&&!c.intent.model&&!c.intent.shunt&&!c.intent.part)
    assert.deepEqual(validateReply(c.intent,c.prompt,!!base,base?.v.spec),parsed.intent)
    const v=ids.length?await loadDesign(ids[i]):plan(parsed.intent,base?.v)
    const computed=describe(key,v,base?.v)
    let row=evidence[i],raw
    if(ids.length){
      assert.deepEqual([v.prompt,v.parsed.intent,v.parent],[c.prompt,c.intent,base?.v.id??null])
      const files=await readFiles(v)
      for(const [k,h] of Object.entries(computed.tables))assert.equal(hash(files[k]),h,k)
      const n=await native(v,'workspace',null,key==='main')
      raw=n.raw
      if(base)n.checked.delta=comparePlots(base.raw['gerber.zip'],raw['gerber.zip'])
      row={id:v.id,parent:v.parent,source:v.parsed.source,computed,native:n.checked,...await exercise(v)}
    }else{
      assert.deepEqual(row.computed,computed)
      assert.equal(row.parent,base?.row.id??null)
    }
    checkRow(row)
    done.set(key,{v,row,raw})
    result.push(row)
    console.error(key,v.spec.mcu,v.board.components.length+' components',computed.quality.length+' mm')
  }
  for(const [k,changes] of [['deep',['C5','U1']],['adjust',['R34']],['cool',['R35']]]){
    const d=done.get(k).row.computed
    assert.deepEqual(d.kept.changes,changes)
    assert.notEqual(d.profile.key,done.get(d.parent).row.computed.profile.key)
    assert.equal(d.geometry,done.get(d.parent).row.computed.geometry)
  }
  assert.deepEqual(done.get('five').v.spec.meter.io.map(e=>e.mOhm),[10,30,50,50,100])
  assert.deepEqual(done.get('cool').v.spec.meter.io.map(e=>e.mOhm),[10,30,50,50,50])
  assert.equal(done.get('budget').v.spec.meter.io[1].stepUa,25)
  assert.equal(done.get('single').v.spec.layerCount,2)
  assert.deepEqual(done.get('rack').v.spec.meter.buses.map(b=>b.bus),[0,1,2])
  return result
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2),collect=args[0]==='--record'
  if(args.length&&(!collect||args.length!==order.length+1))throw Error('用法 --record '+order.join(' '))
  const data=await audit(args.slice(1))
  if(collect)console.log(JSON.stringify(data,null,2))
  else console.log('已从八条需求复算设计并与保存的验证摘要核对。未重新调用 EDA 或硬件。')
}
