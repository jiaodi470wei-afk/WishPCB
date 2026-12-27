import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {validateReply} from '../src/intent.mjs'
import {plan} from '../src/planner.mjs'
import {cases} from '../scripts/stm32-benchmark.mjs'

test('十一份公开需求在本地重建相同的原理图与铺铜前 PCB，公开复验数字和物理对象一致',async()=>{
  const evidence=JSON.parse(await readFile(new URL('../docs/stm32-12.json',import.meta.url),'utf8'))
  const fresh=await cases()
  assert.equal(fresh.length,11)
  assert.deepEqual(fresh,evidence.examples.map(({native,...item})=>item))
  for(const item of evidence.examples){
    const {native:r}=item
    const m=r.manufacturing
    assert.ok(r.ok&&r.netsMatch&&r.geometryMatch&&r.outlineMatch&&r.groundMatch&&m.ok)
    assert.equal(r.ercCount,0)
    assert.equal(r.drcCount,0)
    assert.equal(m.ipcPins,item.pins)
    assert.equal(m.paste,item.smd)
    assert.equal(m.smd,item.smd)
    assert.equal(m.plated,item.pins-item.smd+item.vias)
    assert.equal(m.ipcVias,item.vias)
    assert.equal(m.outline.cornerRadiusMm,item.dimensions[2])
    assert.equal(m.plane.regions,1)
    assert.match(m.gerberSha256,/^[a-f0-9]{64}$/)
  }
})

test('文档中的 STM32 宿主请求按原文校验，两周留存沿用全部锁线',async()=>{
  const text=await readFile(new URL('../docs/agent.md',import.meta.url),'utf8')
  const requests=text.split('\n').filter(l=>l.startsWith('{')&&l.includes('"stm32":true')).map(l=>JSON.parse(l))
  assert.equal(requests.length,3)
  let prev
  for(const {prompt,parent,intent} of requests){
    const base=parent?prev:null
    const accepted=validateReply(intent,prompt,!!base,base?.spec)
    assert.deepEqual(accepted,intent)
    prev=plan(accepted,base)
  }
  assert.equal(prev.spec.accessories.capacityKB,64)
  assert.equal(prev.board.traces.filter(t=>t.locked).length,113)
})
