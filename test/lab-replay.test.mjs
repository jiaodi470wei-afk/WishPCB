import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { parseWish, validateReply } from '../src/intent.mjs'
import { plan } from '../src/planner.mjs'

// 仅重算公开输入和板图。ERC、DRC、实际地铜和成品包哈希来自历史记录，重新检查需要专业版。
const read = async name => JSON.parse(await readFile(new URL('../docs/'+name+'-03.json',import.meta.url),'utf8'))
const suite = fileURLToPath(new URL('../scripts/board-lab.mjs',import.meta.url))
const hashes = await read('board-hashes')

for (const [suiteName,description,args,count] of [
  ['host','宿主四次输入',['--bus'],4],
  ['local','本地十四次输入',[],14],
  ['sizing','板框五次试排',['--sizing'],5]
]) {
  test(description+'可离线重现各版物料、所有焊盘与走线',async()=>{
    const report = await read(suiteName)
    const source = suiteName==='host'?'host':'local'
    assert.equal(report.source,source)
    const tasks = JSON.parse(execFileSync(process.execPath,[suite,...args,'--tasks'],{encoding:'utf8'}))
    assert.equal(report.cases.length,count)
    assert.equal(tasks.length,report.cases.length)
    if(source==='host')assert.deepEqual(Object.keys(report.responses).sort(),tasks.map(t=>t.label).sort())
    const versions = new Map()
    for (const [i,row] of report.cases.entries()) {
      const {label,prompt,from}=tasks[i]
      const prev=versions.get(from)
      assert.deepEqual([row.label,row.prompt,row.parent],[label,prompt,prev?.id??null])
      if(from)assert.ok(prev)
      const raw=source==='host'?report.responses[label]:(await parseWish(prompt,{provider:'local',isRevision:!!prev})).intent
      const intent=validateReply(raw,prompt,!!prev)
      if(label==='conflict'){
        assert.ok(row.rejected&&row.unchanged)
        const copy=structuredClone(prev)
        assert.throws(()=>plan(intent,prev),/锁定的定时元件/)
        assert.deepEqual(prev,copy)
        continue
      }
      const v=plan(intent,prev)
      const {board,bom}=v
      const pads=board.components.flatMap(c=>c.pads)
      assert.ok(v.checks.length>0&&v.checks.every(c=>c.ok),label)
      assert.equal(createHash('sha256').update(JSON.stringify([board,bom])).digest('hex'),hashes[row.id],label)
      assert.deepEqual([v.title,bom.unit,board.components.length,pads.length],[row.title,row.unit,row.parts,row.pins])
      assert.ok(bom.unit<=v.spec.budgetCny)
      assert.deepEqual([...new Set(pads.map(p=>p.net).filter(Boolean))],row.nets)
      assert.equal(board.traces.reduce((n,t)=>n+t.points.length-1,0),row.segments)
      assert.equal(pads.filter(p=>p.net==='GND').length,row.plane.groundPads)
      if(suiteName==='sizing'){
        assert.deepEqual([board.widthMm,board.heightMm,v.selection.sizing.trials.length],[row.widthMm,row.heightMm,row.trials])
      }
      if(label==='pullups'){
        assert.equal(v.delta,.19)
        assert.deepEqual(board.traces.slice(0,prev.board.traces.length),prev.board.traces)
        assert.equal(board.traces.length,prev.board.traces.length+6)
      }
      if(label==='restore'){
        assert.deepEqual(board,versions.get('base').board)
        assert.deepEqual(bom,versions.get('base').bom)
      }
      if(label==='monitor')assert.deepEqual([v.spec.alarmC,v.spec.alarmStrict,v.spec.pullups],[30,true,true])
      if(label==='retune'){
        assert.deepEqual(board,prev.board)
        assert.equal(v.spec.alarmC,32)
      }
      versions.set(label,{...v,id:row.id})
    }
    assert.equal(versions.size,count-(suiteName==='local'?1:0))
  })
}
