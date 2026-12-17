import test from 'node:test'
import assert from 'node:assert/strict'
import { plan } from '../src/planner.mjs'
import { pcb, schematic, compareBoards, kindOf, netsOf } from '../web/board.js'

test('原理图按真实器件和网络绘制，PCB 支持分层和无主控扩展板', () => {
  for (const request of [
    {controller:'passive', light:true, motion:true, widthMm:45, heightMm:32},
    {controller:'xiao', button:true, led:true, widthMm:50, heightMm:35},
    {wifi:true, temperature:true, pressure:true, display:true, widthMm:60, heightMm:40}
  ]) {
    const {board}=plan(request)
    const sch=schematic(board)
    const topView=pcb(board)
    assert.equal(topView.includes('USB-C'),request.controller!=='passive')
    for (const svg of [topView,sch]) {
      assert.doesNotMatch(svg,/NaN|undefined|Infinity/)
      assert.equal(svg.match(/data-ref=/g).length,board.components.length)
      for(const c of board.components)assert.ok(svg.includes('data-ref="'+c.ref+'"'))
    }
    const nets=new Set(board.components.flatMap(c=>c.pads.map(p=>p.net)).filter(Boolean))
    assert.deepEqual(new Set(netsOf(board)),nets)
    assert.deepEqual(new Set(Array.from(sch.matchAll(/data-net="([^"]+)"/g),m=>m[1])),nets)
    for(const layer of ['top','bottom']) {
      const rendered=pcb(board,layer).match(/<polyline /g)??[]
      assert.equal(rendered.length,board.traces.filter(t=>t.layer===layer).length)
    }
  }
})

test('父版本对比可标记新增、接线变化、撤回与不改板的预算更新', () => {
  const first=plan({temperature:true,widthMm:60,heightMm:40})
  const second=plan({button:true,led:true},first)
  const diff=compareBoards(second.board,first.board)
  assert.deepEqual(diff.added,new Set(['SW1','R1','D1']))
  assert.equal(diff.changed.size,0)
  assert.deepEqual(new Set(Array.from(diff.rewired.keys(),p=>p.net)),new Set(['KEY','LED_OUT']))
  assert.ok(Array.from(diff.rewired.values()).every(p=>p.ref==='U1' && !p.from))
  assert.equal(diff.newLines.size,second.board.traces.length-first.board.traces.length)
  const third=plan({button:false,led:false},second)
  const undo=compareBoards(third.board,second.board)
  assert.deepEqual(new Set(undo.removed.map(c=>c.ref)),diff.added)
  assert.equal(undo.oldLines.length,diff.newLines.size)
  assert.match(pcb(third.board,'all','',undo),/− SW1/)
  const budget=plan({budgetCny:42},third)
  const stable=compareBoards(budget.board,third.board)
  assert.equal(stable.newLines.size+stable.oldLines.length+stable.added.size+stable.removed.length+stable.changed.size+stable.rewired.size,0)
  assert.equal(compareBoards(first.board,null),null)
})

test('旧版工程无类型或锁定元数据时仍可预览，器件和网络文本会转义', () => {
  const {board}=plan({temperature:true})
  const legacy=structuredClone(board)
  for(const c of legacy.components){
    delete c.kind
    delete c.locked
  }
  assert.deepEqual(legacy.components.map(kindOf),['controller','header'])
  assert.equal(compareBoards(legacy,board).changed.size,0)
  legacy.components[1].value='<script>bad()</script>'
  legacy.components[1].pads[0].net='A" <img>'
  for(const svg of [pcb(legacy),schematic(legacy)]){
    assert.doesNotMatch(svg,/<script>|<img>/)
    assert.match(svg,/&#60;script&#62;/)
  }
})
