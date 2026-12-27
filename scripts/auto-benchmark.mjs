// Local replay, including revisions. No EDA, network or language model required.
import {plan} from '../src/planner.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {examples} from '../web/examples.js'
export {examples}
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {checkFab} from '../src/fab.mjs'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

export function summary(d){
  const {board,spec:s}=d
  const files=buildEda(board)
  const view=projectView(board,files)
  assert.ok(s.auto&&d.checks.every(c=>c.ok)&&checkFab(board).every(c=>c.ok))
  const pads=board.components.flatMap(c=>c.pads)
  assert.equal(view.terminals.pins,pads.length)
  const hash=key=>createHash('sha256').update(files[key]).digest('hex')
  return {mcu:s.mcu,supply:s.inputV,logic:s.logicV,mhz:s.clock.sysMHz,
    dimensions:[board.widthMm,board.heightMm,board.cornerRadiusMm],drillMm:board.holes[0].drill,parts:board.components.length,
    pins:pads.length,smd:pads.filter(p=>p.smd).length,nets:view.terminals.nets,vias:board.vias.length,
    traces:board.traces.length,locked:board.traces.filter(t=>t.locked).length,unit:d.bom.unit,
    chips:board.components.filter(c=>/^U\d+$/.test(c.ref)).map(c=>c.source.mpn),
    candidates:d.selection.candidates.map(c=>[c.model,c.state,c.unit]),
    schematic:hash('WishPCB/sch/Schematic1/P1.esch2'),pcbBeforePour:hash('WishPCB/pcb/PCB1.epcb2')}
}

export async function cases(onDesign){
  const cache=new Map(),results=[]
  for(const entry of examples){
    const base=cache.get(entry.parent)
    const {intent}=await parseWish(entry.prompt,{prior:base?.spec,isRevision:!!base})
    assert.deepEqual(validateReply(intent,entry.prompt,!!base,base?.spec),intent)
    const d=plan(intent,base)
    if(base){
      assert.deepEqual(d.board.holes,base.board.holes)
      if(entry.prompt.includes('走线'))assert.equal(d.board.traces.filter(t=>t.locked).length,base.board.traces.length)
    }
    cache.set(entry.name,d)
    results.push({...entry,...summary(d)})
    await onDesign?.(entry,d,base)
  }
  return results
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await cases(),null,2))
