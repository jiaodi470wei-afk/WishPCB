import {electricalReview} from '../src/hub/tools/limits.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {observations,measurements,screen} from '../src/hub/tools/power-rules.mjs'
import {powerModel} from '../src/hub/power-check.mjs'

// Synthetic values are only for exercising the rejection thresholds.
const samples={vbus:5,rail:4.98,logic:3.3,before:100,declared:90,running:180,suspend:2.5,cut:0}
const checks=Object.fromEntries(observations.map(([key])=>[key,'ok']))
const examine=(input={},other={})=>screen({...samples,...input},{...checks,...other})

test('无记录时 13 项均为待测，完整输入也没有自动合规结论',()=>{
  const blank=screen()
  assert.equal(blank.state,'等待实测')
  assert.deepEqual(blank.readings,{})
  assert.deepEqual(blank.missing,[...measurements,...observations].map(e=>e[1]))
  assert.equal(blank.limit,null)
  assert.deepEqual(blank.issues,[])
  assert.deepEqual(blank.review,[])
  for(const [k,label] of measurements){
    const r=examine({[k]:'  '})
    assert.deepEqual(r.missing,[label])
    assert.equal(k in r.readings,false)
  }
  for(const [k,label] of observations){
    assert.deepEqual(examine({},{[k]:'other'}).missing,[label])
    assert.equal(examine({},{[k]:'fail'}).state,'异常，停止联调')
  }
  const full=examine()
  assert.equal(full.state,'已记录，仍需工程复核')
  assert.deepEqual(full.readings,samples)
  assert.equal(full.limit,180)
})
test('配置前、描述符、实际挂起及电压边界分别生效',()=>{
  for(const [key,value] of Object.entries({before:100.01,declared:89,running:180.01,suspend:2.501,
    vbus:5.26,rail:4.349,logic:3.46})){
    const r=examine({[key]:value})
    assert.equal(r.state,'异常，停止联调',key)
    assert.equal(r.issues.length,1)
  }
  assert.equal(examine({declared:250,running:500,rail:4.35,vbus:5.25,logic:3.15}).issues.length,0)
  assert.equal(examine({running:501,declared:''}).issues.length,1)
  assert.equal(examine({suspend:20},{asleep:''}).state,'需要复核')
  for(const o of [{rail:5.08},{cut:'-.01'},{before:0},{running:0},{suspend:0}])
    assert.equal(examine(o).state,'需要复核')
})
test('无效输入不得出现在可导出的数值中',()=>{
  for(const [key]of measurements){
    const bad=['1e1','0x04','1,2','∞',NaN,Infinity,'=1+1','+2','5mA','\n-1+1','2.1234567',999999]
    if(key!=='cut')bad.push(-1)
    if(key==='declared')bad.push(1.01,0,251)
    for(const value of bad){
      const r=examine({[key]:value})
      assert.equal(r.state,'异常，停止联调',key)
      assert.equal(key in r.readings,false)
    }
  }
})
test('供电检查拒绝串版、原生文件漂移和过期固件头文件',()=>{
  const id='v1-unit',v={id,spec:{hub:{}},files:{}}
  const hashes={'test.ipc':'2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881'}
  const proof={ok:true,id,manufacturing:{ok:true,hashes}}
  const raw={'native/test.ipc':Buffer.from('x'),'native/bom.tsv':Buffer.from('y')}
  for(const other of [null,{...proof,ok:false},{...proof,id:'v2-else'},{...proof,manufacturing:null}])
    assert.throws(()=>powerModel(v,raw,other),/本版原生/)
  assert.throws(()=>powerModel(v,{},proof),/test\.ipc/)
  assert.throws(()=>powerModel(v,raw,proof),/bom\.tsv/)
  raw['native/bom.tsv']=raw['native/test.ipc']
  hashes['bom.tsv']=hashes['test.ipc']
  assert.throws(()=>powerModel(v,raw,proof),/本版固件/)
  v.files['firmware/board.h']=hashes['test.ipc']
  assert.throws(()=>powerModel(v,{...raw,'firmware/board.h':Buffer.from('not a match')},proof),/本版固件/)
})

const slow={tag:'P2',part:'SN65HVD1470DR',i:1,driver:{chip:'U12',min:3.2},load:{ref:'R42',ohm:100,watts:.5}}
const fast={tag:'P3',part:'THVD1452DR',i:2,driver:{chip:'U13',min:3.15},load:{ref:'R43',ohm:120,watts:.25}}
test('RS-422 发送端 100 Ω 试验的供电条件和接收侧端接耗散分别计算',()=>{
  const ports=[slow,fast]
  const actions={...checks,outputP2:'ok',outputP3:'ok',heat:'ok'}
  const data={...samples,vccP2:3.2,vccP3:3.15,vodP2:2,vodP3:2,rmsP2:5,rmsP3:'断开'}
  const testCase=modify=>screen({...data,...modify},actions,ports)
  const base=testCase({})
  assert.equal(base.thermal.length,1)
  assert.equal(base.thermal[0].power,25/99)
  assert.equal(base.state,'已记录，仍需工程复核')
  assert.equal(testCase({vccP2:3.199}).issues.length,1)
  assert.equal(testCase({logic:3.15}).issues.length,1)
  assert.equal(testCase({rmsP3:'5.5'}).issues.length,1)
  assert.equal(testCase({rmsP3:'4.6'}).review.length,1)
  assert.equal(testCase({rmsP3:''}).missing.length,1)
  assert.equal(testCase({rmsP2:'7.04'}).issues.length,1)
  assert.equal(testCase({rmsP2:'断开'}).thermal.length,0)
  for(const k of ['vccP2','vccP3','vodP2','vodP3']){
    assert.equal(testCase({[k]:'断开'}).issues.length,1)
    assert.equal(testCase({[k]:1.999}).issues.length,1)
  }
  assert.equal(electricalReview({vout:3.19},{ports:[fast]}).issues.length,0)
  assert.match(electricalReview({vout:3.19},{ports}).issues[0],/P2 .*3.2 V/)
  assert.equal(electricalReview({vout:3.2},{ports}).issues.length,0)
})
