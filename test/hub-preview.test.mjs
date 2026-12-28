import test from 'node:test'
import assert from 'node:assert/strict'
import {trialPlanner} from '../src/hub/preview.mjs'
import {parseWish} from '../src/intent.mjs'
import {primary} from '../scripts/hub-cases.mjs'

test('试排 · 只复用相同通信需求与相同父版的计算结果，不接受浏览器回传板图',async()=>{
  let time=0,calls=0
  const solver=trialPlanner(async()=>({board:{x:++calls}}),()=>time)
  const {intent}=await parseWish(primary,{provider:'local'})
  const see=await solver.preview(intent,null)
  see.board.x=99
  const repeat=await solver.preview(structuredClone(intent))
  assert.equal(repeat.board.x,1)
  repeat.board.x=88
  assert.equal((await solver.commit(intent)).board.x,1)
  assert.equal((await solver.commit(intent)).board.x,2)
  const parent={id:'test',board:{x:2},files:{a:'abc'}}
  await solver.preview(intent,parent)
  assert.equal((await solver.commit({...intent,idleMs:800},parent)).board.x,4)
  parent.board.x=3
  assert.equal((await solver.commit(intent,parent)).board.x,5)
  parent.board.x=2
  assert.equal((await solver.commit(intent,{...parent,files:{a:'def'}})).board.x,6)
  assert.equal((await solver.commit(intent,structuredClone(parent))).board.x,3)
  await solver.preview(intent)
  time=900001
  assert.equal((await solver.commit(intent)).board.x,8)
  await solver.preview({drive:true})
  assert.equal((await solver.commit({drive:true})).board.x,10)
  await solver.preview(intent)
  time=0
  assert.equal((await solver.commit(intent)).board.x,12)
})
