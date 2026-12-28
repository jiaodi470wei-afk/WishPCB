import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import {parsed} from '../scripts/hub-matrix.mjs'
import {allCircuits,upgrades} from '../scripts/hub-options.mjs'
import {circuitKey,expectations} from '../scripts/hub-variants.mjs'
import {parameters} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
import {allocate} from '../src/hub/resources.mjs'
import {validateReply} from '../src/intent.mjs'

// Build the expected order-code multisets without calling the enumerator,
// assuming at most one high-rate serial channel. Count the direction of
// each translator, not just its order code.
function inventory(){
  const slow=['THVD1410DR','THVD2410DR','THVD1452DR','SN65HVD1470DR','TRS3221EIPWR','3V3',
    'TXU0202DCUR','TXU0101DBVR×1','TXU0101DBVR×2']
  const fast=['THVD1450DR','THVD2450DR','TRSF3221EIPWR']
  const all=new Set()
  const collect=serial=>{
    for(const extra of [[],['TCAN330DR'],['TCAN332DR']]){
      if(serial.length+extra.length)all.add(serial.concat(extra).sort().join('+'))
    }
    if(serial.length<3)for(const kind of [...slow,...(!serial.some(n=>fast.includes(n))?fast:[])])
      collect(serial.concat(kind))
  }
  collect([])
  return all
}

test('通信台 · 逐个核对常规、宽共模、缓边沿和门控方案，覆盖独立推导的全部 1154 种器件组合',async()=>{
  const tasks=allCircuits(),expected=inventory()
  const load=async name=>JSON.parse(await readFile(new URL('../docs/hub-'+name+'-20.json',import.meta.url),'utf8'))
  const saved=await load('locked')
  const bases=(await Promise.all(['matrix','variants','highz','mixed'].map(load))).flat()
  assert.equal(bases.length,575)
  assert.equal(saved.length,579)
  for(const key of ['request','design','unfilledProject'])
    assert.equal(new Set(saved.map(t=>t[key])).size,saved.length)
  assert.equal(expected.size,1154)
  assert.deepEqual(new Set(tasks.map(r=>circuitKey(r))),expected)
  const family=families.find(c=>c.series==='F072')
  assert.equal(upgrades().length,579)
  for(const [i,t]of tasks.entries()){
    assert.equal(t.id,i+1)
    if(t.id<=575)continue
    const args=await parsed(t)
    assert.deepEqual(validateReply(args,t.prompt),args)
    const {cornerRadiusMm,...rest}=args
    assert.ok(!/STM32|TCAN|SN65|THVD|TRSF?|TXU/.test(t.prompt+t.change))
    const q=allocate(parameters(rest),family,{})
    const selected=q.io.map(e=>e.part)
    assert.deepEqual(selected,t.expected)
    assert.ok(q.io.some(e=>e.cmV===20||e.slowEdge))
    const source=tasks[t.basis-1]
    assert.equal(t.prompt,source.prompt+t.change.replace('锁定所有接口和全部走线。',''))
    assert.ok(1<=t.basis&&t.basis<=575)
    const before=expectations(source)
    const v=saved[i-575],base=bases[t.basis-1]
    assert.equal(v.id,t.id)
    assert.equal(v.basis,t.basis)
    assert.equal(v.request,createHash('sha256').update(JSON.stringify([t.prompt,t.change])).digest('hex'))
    for(const k of ['mcu','parts','nets','pins','mm'])assert.equal(v[k],base[k])
    for(const k of ['design','unfilledProject'])assert.match(v[k],/^[0-9a-f]{64}$/)
    assert.ok(v.traces>0&&v.vias>0&&v.unit>base.unit&&v.jacks>=t.types.length+3)
    const edits=before.flatMap((part,j)=>part===selected[j]?[]:[['U'+(11+j),part,selected[j]]])
    assert.deepEqual(v.edited.toSorted(),edits.toSorted())
    for(const e of q.io){
      const differs=before[e.i]!==selected[e.i]
      assert.equal(differs,!!(e.cmV||e.slowEdge))
      if(e.cmV)assert.ok(e.type==='485'&&['THVD2410DR','THVD2450DR'].includes(e.part))
      if(e.slowEdge)assert.ok(e.type==='422'&&e.part==='SN65HVD1470DR')
    }
    assert.ok(q.io.filter(e=>e.type!=='can'&&e.rate>230400).length<=1)
  }
})
