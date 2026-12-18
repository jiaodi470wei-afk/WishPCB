import { test } from 'node:test'
import assert from 'node:assert/strict'
import { audit, reference } from '../scripts/audit.mjs'

test('按记录中的宿主回答复算全部 10 份板图并重现 2 项拒绝',async()=>{
  const r=await reference()
  const designs=await audit(r)
  assert.equal(designs.size,10)
  assert.equal(designs.has('lock'),false)
  assert.equal(designs.has('conflict'),false)
  assert.deepEqual(designs.get('station').board,designs.get('undo').board)
  assert.equal(designs.get('key').board.components.length,8)
})

test('不接受篡改的意图、板图、原生复验或打包路径',async()=>{
  const ref=await reference()
  for(const change of [
    r=>r.tasks[0].request.intent.budgetCny++,
    r=>r.tasks[0].boardSha256='ff',
    r=>r.tasks[0].native.ercCount=1,
    r=>r.tasks[0].native.manufacturing.plated--,
    r=>r.tasks[0].native.manufacturing.hashes['gerber.zip']='',
    r=>r.tasks[4].parentUnchanged=false,
    r=>r.tasks[4].request.parent='other',
    r=>r.tasks[4].reason='别的冲突'
  ]){
    const r=structuredClone(ref)
    change(r)
    await assert.rejects(audit(r))
  }
  const changed=structuredClone(ref)
  changed.tasks[0].zip='../expander.zip'
  await assert.rejects(audit(changed,'.'),/expander/)
})
