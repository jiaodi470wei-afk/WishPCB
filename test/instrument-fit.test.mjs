import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,Conflict} from '../src/planner.mjs'
import {projectView} from '../src/eda/view.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {bringup} from '../src/bringup.mjs'

const intent=async(prompt,parent)=>(await parseWish(prompt,{provider:'local',isRevision:!!parent,prior:parent?.spec})).intent
const wish=async(prompt,parent)=>plan(await intent(prompt,parent),parent)
const spec='带 OLED 的温度记录仪，每 5 分钟记录一次，留存一周，单板预算 80 元'
const fitted=spec+'，板框 45 × 50 mm'
const cheaper=spec+'，成本优先'

test('指定外形时首选传感器布不通，回到同一约束集继续选型',async()=>{
  const a=await wish(spec),b=await wish(fitted)
  assert.equal(a.spec.sensor,'DS18B20')
  assert.equal(b.spec.sensor,'DHT20')
  assert.deepEqual([b.spec.widthMm,b.spec.heightMm],[45,50])
  assert.equal(b.spec.memory,'24LC256')
  assert.equal(b.spec.historyHours,168)
  assert.equal(b.spec.intervalS,300)
  const s=b.selection.sizing
  assert.ok(s.fixedWidth&&s.fixedHeight)
  assert.equal(s.attempts.length,2)
  assert.equal(s.attempts.filter(v=>v.selected).length,1)
  assert.ok(!s.attempts[0].trials[0].ok&&s.attempts[0].trials[0].reason)
  assert.ok(b.selection.alternatives.find(v=>v.models.includes('DS18B20')).reason.includes('试排'))
  assert.equal(b.board.components.find(c=>c.ref==='U2').value,'DHT20')
  assert.ok(!b.board.components.some(c=>c.ref==='R3'))
  assert.ok(!b.board.traces.some(t=>t.net==='DQ'))
  const view=projectView(b.board,buildEda(b.board))
  assert.equal(view.terminals.pins,b.board.components.reduce((n,c)=>n+c.pads.length,0))
  const py=bringup(b.board,b.spec)['firmware/main.py']
  const cfg=JSON.parse(JSON.parse(py.match(/^CONFIG = json\.loads\((.+)\)$/m)[1]))
  assert.equal(cfg.sensor,'DHT20')
  assert.equal(cfg.expected.DHT20,0x38)
  assert.ok(!Object.hasOwn(cfg.pins,'DQ'))
  await assert.rejects(wish(fitted+'，必须用 DS18B20'),/未能布通/)
  await assert.rejects(wish(fitted+'，必须用 DS18B20，预算 40 元'),Conflict)
  await assert.rejects(wish(fitted.replace('80 元','40 元')),/预算/)
  assert.deepEqual((await wish(fitted)).board,b.board)
})

test('紧凑模式比较不同分区的可行面积，保留固定轴和硬约束',async()=>{
  const a=await wish('紧凑型'+spec)
  const {attempts}=a.selection.sizing
  assert.ok(attempts.some(t=>t.models.includes('DS18B20')&&t.trials.at(-1).ok))
  assert.ok(attempts.some(t=>t.models.includes('DHT20')&&t.trials.at(-1).ok))
  const areas=attempts.map(a=>a.trials.at(-1)).filter(t=>t.ok).map(t=>t.widthMm*t.heightMm)
  assert.equal(a.spec.widthMm*a.spec.heightMm,Math.min(...areas))
  assert.ok(Math.min(...areas)<=2250)
  for(const {trials} of attempts){
    const sizes=trials.map(t=>t.widthMm*t.heightMm)
    assert.deepEqual(sizes,[...sizes].sort((a,b)=>a-b))
  }
  const w=await wish('紧凑型'+spec+'，板宽 45 mm，不带无线')
  assert.equal(w.spec.widthMm,45)
  assert.equal(w.spec.cpu,'rp2040')
  assert.ok(w.selection.sizing.attempts.every(a=>a.trials.every(t=>t.widthMm===45)))
  await assert.rejects(wish('换成 DS18B20',a),/锁定|不能/)
  await assert.rejects(wish('重新紧凑排版',a),Conflict)
})

test('成本优先考虑整套物料，指定芯片和无无线限制仍优先满足',async()=>{
  const plain=await wish(spec)
  const low=await wish(cheaper)
  assert.deepEqual([low.spec.cpu,low.spec.sensor,low.spec.memory,low.spec.wifi],['c3','DHT20','24LC256',false])
  assert.equal(low.selection.sizing.costFirst,true)
  assert.ok(low.bom.unit<plain.bom.unit)
  const radioFree=await wish(cheaper+'，不带无线')
  assert.equal(radioFree.spec.cpu,'rp2040')
  assert.equal(radioFree.spec.sensor,'DHT20')
  const named=await wish(cheaper+'，用 RP2040 与 DS18B20')
  assert.equal(named.bom.unit,plain.bom.unit)
  const text=await intent(cheaper)
  assert.deepEqual(validateReply(text,cheaper),text)
  assert.throws(()=>plan(validateReply(text,spec)),/成本优先/)
  await assert.rejects(wish(spec+'，不要选最便宜的'),Conflict)
})

test('容量建议尊重锁定物料和预算，改版失败不更改父版',async()=>{
  const v=await wish('板载温湿度记录仪，每分钟存一条，保留一天')
  const prior=JSON.stringify(v)
  await assert.rejects(wish('锁定 U3，改为保留两天',v),/至少需要 85 秒/)
  await assert.rejects(wish('改为保留一周',v),/至少需要 148 秒/)
  assert.equal(JSON.stringify(v),prior)
  const next=await wish('锁定 U3，改为每85秒一条，保留两天',v)
  assert.equal(next.spec.memory,'24LC256')
  assert.deepEqual(v.board.traces,next.board.traces)
  await assert.rejects(wish('温度记录仪，板载 DS18B20，预算 8 元'),/最低物料估算/)
  await assert.rejects(wish('温度记录仪，使用24LC64，保存2年'),/一天一条/)
})
