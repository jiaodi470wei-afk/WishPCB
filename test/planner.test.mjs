import { test } from 'node:test'
import assert from 'node:assert/strict'
import { plan, locked, checkDesign } from '../src/planner.mjs'

test('增量改版只添加接口与四条支线，反向改版能恢复原图', () => {
  const first = plan({ temperature: true })
  const next = plan({ light: true }, first)
  assert.deepEqual(locked(first.board), locked(next.board))
  assert.equal(first.board.traces.length, 4)
  assert.equal(next.board.traces.length, 8)
  assert.equal(next.delta, 5.1)
  assert.equal(next.bom.batch, 2570)
  assert.deepEqual(plan({ light: false }, next).board, first.board)
  assert.deepEqual(plan({ budgetCny: 55 }, next).board, next.board)
})

test('拒绝冲突、价差、未知字段和替换主控的增量请求，保留基线', () => {
  const first = plan({ temperature: true, widthMm: 42 })
  const copy = structuredClone(first)
  for (const patch of [{moveUsb:true}, {moveHoles:true}, {budgetCny:10}, {controller:'xiao'},
    {widthMm:50}, {temperature:false}, {widthMm:'50'}, {other:true}, {quantity:-2}, {}]) {
    assert.throws(() => plan(patch, first))
    assert.deepEqual(first, copy)
  }
})

test('检查器发现接口换线、地址重复和锁定孔位被修改', () => {
  const {board, spec} = plan({temperature:true, light:true})
  const modified = structuredClone(board)
  modified.components[2].address = '0x44'
  modified.components[1].pads[0].net = '3V3'
  modified.holes[0].x++
  const failed = checkDesign(modified, spec, board).filter(c => !c.ok).map(c => c.id)
  for (const id of ['pins','address','locks','fab-space']) assert.ok(failed.includes(id))
})

test('首版校验覆盖机械孔、板框和排针物理编号', () => {
  const {board,spec}=plan({temperature:true, light:true})
  for (const mutate of [
    b=>b.holes.pop(), b=>b.widthMm++,
    b=>{ b.components[2].pads[0].number='2'; b.components[2].pads[1].number='1' }
  ]) {
    const copy=structuredClone(board)
    mutate(copy)
    assert.ok(checkDesign(copy,spec).some(c=>!c.ok))
  }
})
