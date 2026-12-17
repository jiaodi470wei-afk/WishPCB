import test from 'node:test'
import assert from 'node:assert/strict'
import { plan } from '../src/planner.mjs'
import { measures, comparison } from '../src/metrics.mjs'

test('依据已选电阻和实际铜线回算指标，区分约束与容差极值',()=>{
  const adc=plan({ambient:true})
  const old=plan({led:true,ledMaxMa:2},adc)
  const current=plan({ledMaxMa:1},old)
  const find=id=>comparison(current,old).rows.find(r=>r.id===id)
  assert.equal(find('adcHigh').to,2.372)
  assert.equal(find('tau').to,595.1)
  assert.equal(find('ohms').to,1800)
  assert.equal(find('length').changed,false)
  assert.equal(find('worstMa').from,1.926)
  assert.equal(find('worstMa').to,.974)
  assert.equal(find('maxMa').to,1)
  current.board.components.find(c=>c.ref==='R1').value='470R'
  assert.ok(find('worstMa').to>1)
})

test('加入屏幕的总线和预算变化可逆，首版没有虚构的基准值',()=>{
  const station=plan({temperature:true,pressure:true})
  const screen=plan({display:true},station)
  const undo=plan({display:false},screen)
  assert.deepEqual(measures(station),measures(undo))
  const impact=comparison(screen,station).rows
  assert.equal(impact.find(x=>x.id==='price').to,34.55)
  assert.equal(impact.find(x=>x.id==='rail').to,45)
  const rise=impact.find(x=>x.id==='rise')
  assert.deepEqual([rise.from,rise.to],[299,398])
  assert.ok(comparison(station).rows.every(r=>r.from===null&&!r.changed))
  const adc=plan({ambient:true})
  const led=plan({led:true},adc)
  assert.equal(comparison(adc,led).rows.find(r=>r.id==='ohms').to,null)
})
