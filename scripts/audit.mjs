import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { validateReply } from '../src/intent.mjs'
import { plan, Conflict } from '../src/planner.mjs'
import { measures } from '../src/metrics.mjs'
import { buildEda } from '../src/eda/index.mjs'
import { buildFab } from '../src/fab.mjs'
import { segments } from '../src/eda/records.mjs'

const digest=value=>createHash('sha256').update(value).digest('hex')
const fingerprint=data=>digest(JSON.stringify(data,null,2)+'\n')
const names=['expander','controls','station','screen','lock','undo','ambient','night','limit','freeze','conflict','key']

// Only consume the recorded fields. A replay does not query a model or run EDA.
export async function audit(report, packages) {
  assert.equal(report.pass,true)
  assert.deepEqual(report.tasks.map(r=>r.task.id),names)
  assert.equal(report.tasksSha256,fingerprint(report.tasks.map(r=>r.task)),'验收任务列表已变化')
  assert.equal(report.responsesSha256,fingerprint(report.tasks.map(r=>r.request.intent)),'模型回答已变化')
  const designs=new Map()
  const options={schema:report.designSchema??2}
  for(const row of report.tasks){
    const {task,request}=row
    const parent=designs.get(task.parent)
    if(task.parent)assert.ok(parent)
    assert.equal(request.prompt,task.prompt)
    assert.equal(request.parent,parent?.id)
    const intent=validateReply(request.intent,request.prompt,!!parent)
    if(task.reject){
      assert.equal(row.ok,false)
      assert.equal(row.parentUnchanged,true)
      assert.throws(()=>plan(intent,parent,options),e=>e instanceof Conflict&&e.message===row.reason&&e.message.includes(task.reject))
      continue
    }
    const v=plan(intent,parent,options)
    assert.equal(row.ok,true)
    assert.equal(fingerprint(v.board),row.boardSha256,task.id+' 的板图哈希不同')
    assert.deepEqual(v.board.components.map(c=>c.value),task.models)
    assert.deepEqual(v.selection.choices.map(c=>c.model),row.parts)
    assert.equal(v.bom.unit,task.cost)
    assert.equal(v.bom.unit,row.unit)
    assert.equal(row.checks,v.checks.length)
    assert.ok(v.checks.every(c=>c.ok))
    assert.match(row.id,/^v\d+-[a-f0-9]{12}$/)
    const native=row.native
    if(report.nativeRequested){
      assert.ok(row.format&&native?.netsMatch&&native.geometryMatch&&native.manufacturing?.ok)
      assert.deepEqual([native.ercCount,native.drcCount],[0,0])
      const pins=v.board.components.reduce((n,c)=>n+c.pads.length,0)
      const lines=Array.from(segments(v.board.traces)).length
      assert.deepEqual([native.pinCount,native.traceSegments],[pins,lines])
      const m=native.manufacturing
      if(options.schema>=3){
        assert.equal(m.plane.net,'GND')
        assert.equal(m.plane.layer,2)
        assert.equal(m.plane.groundPads,v.board.components.flatMap(c=>c.pads).filter(p=>p.net==='GND').length)
        assert.ok(m.plane.thermalSpokes>=m.plane.groundPads&&m.plane.regions>=1&&m.plane.areaMm2>0)
        assert.ok(m.legend.minMaskGapMm>=.07&&m.legend.shapes>0&&m.legend.textSegments>0)
        assert.match(m.hashes['pcb.png'],/^[0-9a-f]{64}$/)
        if(native.groundFills!==undefined){
          assert.equal(native.groundMatch,true)
          assert.equal(native.groundFills,m.plane.regions+m.plane.thermalSpokes)
        }
      }
      assert.deepEqual([m.plated,m.nonPlated,m.ipcPins,m.segments,m.components],[pins,4,pins,lines,v.board.components.length])
      for(const name of ['gerber.zip','test.ipc','pick.tsv','bom.tsv','schematic.png','schematic.pdf'])
        assert.match(m.hashes[name],/^[0-9a-f]{64}$/)
    }
    if(packages){
      assert.equal(row.zip,task.id+'.zip')
      assert.equal(digest(await readFile(resolve(packages,row.zip))),row.zipSha256,row.zip+' 与验收记录不符')
    }
    if(task.id==='limit')assert.deepEqual([measures(parent).worstMa.value,measures(v).worstMa.value],row.worstMa)
    if(task.id==='undo'){
      const station=designs.get('station')
      assert.deepEqual(v.board,station.board)
      assert.deepEqual(v.bom,station.bom)
      assert.deepEqual(buildEda(v.board),buildEda(station.board))
      assert.deepEqual(buildFab(v.board),buildFab(station.board))
    }
    designs.set(task.id,{...v,id:row.id})
  }
  assert.equal(designs.size,10)
  return designs
}

export const reference=async()=>JSON.parse(await readFile(new URL('../docs/host-run.json',import.meta.url),'utf8'))

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const dir=process.argv[2]
  const report=dir?JSON.parse(await readFile(resolve(dir,'report.json'),'utf8')):await reference()
  const designs=await audit(report,dir)
  for(const r of report.tasks)console.log(r.task.id,r.ok?r.boardSha256.slice(0,14)+'  ¥'+r.unit.toFixed(2):'按预期拒绝')
  console.log('离线复算通过。'+designs.size+' 份板图匹配，2 项冲突被拦截。'+(dir?'压缩包摘要全部匹配。':'')+'未调用新模型或原生编辑器。')
}
