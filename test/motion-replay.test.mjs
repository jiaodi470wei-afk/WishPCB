import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {interactivePlan} from '../src/drive/job.mjs'
import {Conflict} from '../src/planner.mjs'
import {makeReplay,replayName,readReplay,replayPage,validSamples} from '../src/drive/replay.mjs'

const d={axes:2,timeoutMs:300,feedbackMs:400,cpr:240,maxRpm:120,driver:'bridge'}
const v={id:'v1-abababababab',spec:{mcu:'<chip>',drive:d}}
const files={'design.json':Buffer.from('test-snapshot')}

// Hand-written fixtures check data validation, independent of the compiler
// and actual C playback. No test fixture is used by the exported workbench.
function scenario(kind){
  const rows=[]
  const stop=[4260,1800,2198][kind]
  for(let t=0;t<=stop+200;t++){
    if(t%10!==0&&t!==339&&t!==stop)continue
    const st=t<339?1:t===339?2:t<stop?3:0
    const a=st!==3||t<520?0:kind===0&&t>=1880?t>=2500?-1:0:1,b=st===3&&t>=520?1:0
    rows.push([t,a,b,a*10,b*10,a*10,b*10,st,t<stop?0:[2,5,8][kind],Number(st>=2),
      Number(kind!==1||t<1800||t>=1880),Number(st===2)])
  }
  return rows
}
const samples=[0,1,2].map(scenario)

test('回放仅匹配相同的工程快照，页面转义文本且没有联网依赖',async t=>{
  assert.ok(validSamples(d,samples))
  const html=replayPage(v,samples)
  assert.ok(html.includes('&#60;chip&#62;'))
  assert.doesNotMatch(html,/<chip>|<script[^>]+src=|fetch\(/)
  const root=await mkdtemp(join(tmpdir(),'wish-motion-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  await mkdir(join(root,'artifacts'))
  const dir=join(root,'workspace')
  const record=makeReplay(v,files,samples)
  const put=row=>writeFile(join(root,'artifacts',replayName(v.id)),JSON.stringify(row))
  assert.equal(await readReplay(v,files,dir),undefined)
  await put(record)
  assert.deepEqual(await readReplay(v,files,dir),samples)
  assert.equal(await readReplay(v,{'design.json':Buffer.from('changed')},dir),undefined)
  await put({...record,id:'v2-bcbcbcbcbcbc'})
  assert.equal(await readReplay(v,files,dir),undefined)
})

test('回放拒绝故障后仍有输出、断联时刻错误、伪造数据、计时倒退及异常帧',()=>{
  assert.ok(!validSamples({...d,timeoutMs:200},samples))
  assert.ok(!validSamples({...d,axes:1},samples))
  for(const alter of [
    s=>s[1].at(-1)[9]=1,s=>s[0].at(-1)[5]=180,s=>s[2][25][1]='</script>',
    s=>s[0][3][0]=0,s=>s[0][3][5]=NaN,s=>s[1].at(-1).pop(),
    s=>s[2].splice(8,2),s=>s[0][20][2]=500,s=>s[1].find(r=>r[0]===1800)[10]=1
  ]){
    const broken=structuredClone(samples)
    alter(broken)
    assert.throws(()=>makeReplay(v,files,broken))
    assert.throws(()=>replayPage(v,broken))
  }
})

test('后台布线能够把冲突传回工作台',async()=>{
  await assert.rejects(interactivePlan({auto:true,drive:true,axes:3}),e=>e instanceof Conflict&&e.message.includes('轴数'))
})
