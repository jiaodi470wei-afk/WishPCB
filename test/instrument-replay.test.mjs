import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {validateReply,parseWish} from '../src/intent.mjs'
import {plan as planVersion} from '../src/planner.mjs'
// 公开样本的几何指纹来自 v3 的直角板框，按采集时的格式回放。
const plan=(intent,parent)=>planVersion(intent,parent,{schema:3})
import {bringup} from '../src/bringup.mjs'
import {blockedThermals} from '../src/layout.mjs'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')

// 0.8 起仅在整帧有效时才更新风扇。仅在历史指纹对比中还原旧顺序，不执行旧程序。
function recordedFirmware(v,legacy){
  const program=bringup(v.board,v.spec)['firmware/main.py']
  if(!legacy)return sha(program)
  const update='        fan.value(int(running))\n'
  const commit='    # Never pulse a stopped fan on a partial or rejected measurement.\n    if fan is not None:\n'+update
  assert.equal(program.split(commit).length,2)
  return sha(program.replace(commit,'').replace('    stamp = rtc_seconds(bus) if cfg["rtc"] else uptime',line=>update+line))
}

// 复算已公开的模型答复。此测试不请求模型、不启动 EDA，原生检查值来自当次运行。
for(const [name,conflict,count=12] of [
  ['instrument-06.json',/U3 已锁定/],
  ['channels-07.json',/第 3 路量程已锁定/],
  ['converter-08.json',/第 3 路量程已锁定/,8],
  ['signals-09.json',/第 3 路量程已锁定/,11],
  ['wired-10.json',/第 3 路量程已锁定/,12]
])test(name+' 宿主记录与本地解析复算出相同的板、物料与固件，并拒绝锁定冲突',async()=>{
  const record=JSON.parse(await readFile(new URL('../docs/'+name,import.meta.url),'utf8'))
  assert.equal(record.source,'host')
  assert.ok(record.hostModelDeclared)
  assert.deepEqual(Object.keys(record.responses).sort(),record.cases.map(r=>r.label).sort())
  const parents=new Map()
  for(const row of record.cases){
    const base=parents.get(row.parent)
    if(row.parent)assert.ok(base,row.label)
    const original=base&&JSON.stringify(base)
    const answer=validateReply(record.responses[row.label],row.prompt,!!base,base?.spec)
    const local=await parseWish(row.prompt,{provider:'local',isRevision:!!base,prior:base?.spec})
    for(const intent of [answer,local.intent]){
      if(row.rejected){
        assert.equal(row.unchanged,true)
        assert.throws(()=>plan(intent,base),conflict)
      }else{
        const v=plan(intent,base)
        assert.equal(sha(JSON.stringify([v.board,v.bom])),row.designSha256,row.label)
        assert.equal(recordedFirmware(v,['instrument-06.json','channels-07.json'].includes(name)),row.firmware,row.label)
        if(row.poller)assert.equal(sha(bringup(v.board,v.spec)['firmware/poll.py']),row.poller,row.label)
        assert.equal(v.board.traces.length,row.routes)
        assert.equal(row.erc,0)
        assert.equal(row.drc,0)
        if(intent===answer)parents.set(row.id,v)
      }
      if(base)assert.equal(JSON.stringify(base),original,row.label)
    }
  }
  assert.equal(parents.size,count)
  assert.equal(record.cases.filter(r=>r.rejected).length,1)
})

for(const [fixture,count] of [['instrument-fit-061.json',7],['bench-08.json',2],['expansion-09.json',2],['bench-10.json',2],['stations-10.json',2],['lab-101.json',2]])test(fixture+' 复算离线选型的物料、固件与板图',async()=>{
  const record=JSON.parse(await readFile(new URL('../docs/'+fixture,import.meta.url),'utf8'))
  assert.equal(record.source,'local')
  const parents=new Map()
  for(const row of record.cases){
    const base=parents.get(row.parent)
    if(row.parent)assert.ok(base)
    const local=await parseWish(row.prompt,{provider:'local',isRevision:!!base,prior:base?.spec})
    assert.deepEqual(local.intent,row.intent)
    const v=plan(local.intent,base)
    assert.equal(sha(JSON.stringify([v.board,v.bom])),row.designSha256,row.label)
    assert.equal(recordedFirmware(v,['instrument-fit-061.json','bench-08.json'].includes(fixture)),row.firmware,row.label)
    assert.equal(v.board.traces.length,row.routes)
    assert.equal(v.board.components.length,row.parts)
    if(row.c1Spokes!==undefined){
      assert.equal(record.before.manufacturing.ok,false)
      assert.deepEqual(record.before.detected,['C1.2'])
      assert.equal(record.before.c1Spokes,0)
      assert.equal(row.c1Spokes,4)
      assert.deepEqual(blockedThermals(v.board),[])
      if(base){
        assert.deepEqual(v.board.holes,base.board.holes)
        assert.deepEqual(v.board.traces.slice(0,base.board.traces.length),base.board.traces)
        for(const old of base.board.components){
          const c=structuredClone(old)
          if(c.ref==='U5'){
            const p=c.pads.find(p=>p.number==='4')
            assert.equal(p.net,null)
            p.net='ADC4'
          }
          if(['R11','R12'].includes(c.ref))c.locked=true
          assert.deepEqual(v.board.components.find(n=>n.ref===c.ref),c)
        }
        const conflict=await parseWish('第一路改成 0–20 mA。',{provider:'local',isRevision:true,prior:v.spec})
        assert.throws(()=>plan(conflict.intent,v),/第 1 路量程已锁定/)
      }
    }
    assert.equal(v.spec.sensor,row.sensor)
    assert.equal(v.bom.unit,row.unit)
    if(row.stations){
      const files=bringup(v.board,v.spec)
      assert.deepEqual(v.spec.stations,row.stations)
      assert.equal(v.spec.baud,row.baud)
      assert.equal(v.bom.batch,row.batch)
      assert.equal(sha(files['firmware/poll.py']),row.poller)
      assert.equal(sha(files['firmware/stations.csv']),row.stationMap)
    }
    assert.equal(row.erc,0)
    assert.equal(row.drc,0)
    if(row.origin?.startsWith('workbench-'))assert.equal(row.browserDownloadSha256,row.sha256)
    if(row.layouts)assert.deepEqual(v.selection.sizing.attempts.map(a=>({models:a.models,selected:a.selected,
      candidates:a.trials.length,last:a.trials.at(-1)})),row.layouts)
    parents.set(row.id,v)
  }
  assert.equal(parents.size,count)
})
