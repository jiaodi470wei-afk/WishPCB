// Replan a functional request without reading the gallery, stored projects
// or any model credentials. Native records are only produced by --record.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {isDeepStrictEqual as same} from 'node:util'
import {loadDesign,readFiles} from '../src/store.mjs'
import {nativeReport} from '../src/bundle.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {checkDesign,plan} from '../src/planner.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {comparePlots} from '../src/eda/manufacture.mjs'
import {compareFacts,compareLayout} from '../src/auto/layout-compare.mjs'
import {routeQuality} from '../src/auto/quality.mjs'

const digest=s=>createHash('sha256').update(s).digest('hex')
const stamp=item=>digest(JSON.stringify(item))
const recordFile=fileURLToPath(new URL('../docs/tilt-14.json',import.meta.url))

async function solve(prompt,base){
  const {intent}=await parseWish(prompt,{provider:'local',isRevision:!!base,prior:base?.spec})
  assert.deepEqual(validateReply(intent,prompt,!!base,base?.spec),intent)
  if(!base)assert.ok(intent.auto&&intent.tilt&&!intent.accelerometer&&!intent.mcu)
  const d=plan(intent,base)
  assert.ok(d.checks.every(c=>c.ok)&&checkDesign(d.board,d.spec).every(c=>c.ok))
  const {board,spec}=d,files=buildEda(board),view=projectView(board,files)
  const fw=coreFiles(board,spec)
  const holds=key=>base?.board[key].filter(a=>board[key].some(b=>same(b,{...a,locked:true}))).length
  if(base)for(const k of ['traces','vias'])assert.equal(holds(k),base.board[k].length)
  const metrics=base?{...routeQuality(board),lockedTraces:holds('traces'),lockedVias:holds('vias')}:
    compareFacts(compareLayout({...d,parsed:{intent}},files))
  const codes=[...new Set(board.components.map(c=>c.source.lcsc).filter(Boolean))].sort()
  const computed={prompt,intent,mcu:spec.mcu,sensor:spec.tiltPart,components:board.components.length,
    estimatedCny:d.bom.unit,lcsc:codes,terminals:view.terminals,metrics,netlistAndLayout:stamp(board),
    pinout:digest(fw['pinout.csv']),firmware:stamp(Object.entries(fw).filter(([k])=>k.startsWith('firmware/')&&!k.endsWith('.md')))}
  return {d,computed}
}

export async function record(ids,dir='workspace'){
  assert.ok(ids.length>0)
  let base,gerber
  const rows=[]
  for(const id of ids){
    const v=await loadDesign(id,dir)
    assert.equal(v.parent,base?ids[0]:null)
    const x=await solve(v.prompt,base)
    assert.deepEqual(x.computed.intent,v.parsed.intent)
    assert.deepEqual(x.d.board,v.board)
    const proof=await nativeReport(v,dir)
    assert.ok(proof?.ok&&proof.manufacturing?.ok)
    const m=proof.manufacturing
    const before=await readFiles(v,dir)
    for(const [path,src] of Object.entries(coreFiles(v.board,v.spec)))if(path.startsWith('firmware/')&&!path.endsWith('.md'))
      assert.ok(before[path].equals(Buffer.from(src)))
    const raw=await readFile(join(dir,'..','artifacts','native-'+id,'gerber.zip'))
    assert.equal(digest(raw),m.hashes['gerber.zip'])
    const diff=base?comparePlots(gerber,raw):null
    const native={version:proof.version,checkedAt:proof.checkedAt,erc:proof.ercCount,drc:proof.drcCount,
      nets:proof.netsMatch,geometry:proof.geometryMatch,outline:m.outline,ground:proof.groundMatch,
      plane:m.plane,legend:m.legend,copperSegments:proof.traceSegments,pads:m.ipcPins,smd:m.smd,paste:m.paste,
      plated:m.plated,mechanical:m.nonPlated,gerberSha256:digest(raw),comparison:diff}
    rows.push({id,parent:v.parent,source:v.parsed.source,computed:x.computed,native})
    if(!base){base=x.d;gerber=raw}
  }
  return rows
}

export async function replay(data){
  data??=JSON.parse(await readFile(recordFile,'utf8'))
  let first
  assert.equal(data.length,3)
  for(const {id,parent,computed,native} of data){
    assert.equal(parent,first?data[0].id:null)
    const x=await solve(computed.prompt,first)
    assert.deepEqual(x.computed,computed,id+' 复算结果有变化')
    assert.ok(native.nets&&native.geometry&&native.ground&&native.outline.closed&&native.erc===0&&native.drc===0)
    assert.equal(x.d.board.traces.reduce((n,t)=>n+t.points.length-1,0),native.copperSegments)
    assert.equal(computed.terminals.pins,native.pads)
    assert.equal(native.plane.regions,1)
    if(!first)first=x.d
  }
  assert.deepEqual(data[1].native.comparison,{files:14,match:true,changed:[]})
  assert.ok(!data[2].native.comparison.match&&data[2].native.comparison.changed.includes('Gerber_TopLayer.GTL'))
  return data.length
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  if(process.argv[2]==='--record')console.log(JSON.stringify(await record(process.argv.slice(3)),null,2))
  else console.log('本地复算通过，共 '+await replay()+' 版。原生记录来自历史验证，本次未启动 EDA。')
}
