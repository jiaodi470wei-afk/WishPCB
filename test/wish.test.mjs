import test from 'node:test'
import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {instruction,deliver} from '../scripts/wish.mjs'
import {summary} from '../scripts/surface-summary.mjs'
import {combinations} from '../scripts/surface-matrix.mjs'

const id='v1-aabbccddeeff'
const opts={host:false,parent:null,text:'一块板',open:true,firmware:true}
const stream=s=>Readable.from([Buffer.from(s)])
const fixture=changes=>{
  const calls=[]
  const control={
    probe:async()=>({local:true}),
    create:async()=>({id,spec:{auto:true,layerCount:4},parsed:{source:'local',intent:{}},board:{components:[{}]},bom:{unit:3}}),
    pack:async()=>({ok:true,id,native:true,ercCount:0,drcCount:0,netsMatch:true,geometryMatch:true}),
    image:async id=>({id,file:'program.zip'}),
    read:async()=>({}),
    show:async()=>({tabsReady:true}),
    ...changes
  }
  const actions=Object.fromEntries(Object.keys(control).map(k=>[k,async(...args)=>{
    calls.push([k,...args])
    return control[k](...args)
  }]))
  return {run:()=>deliver(opts,actions),calls,sequence:()=>calls.map(c=>c[0])}
}
test('一句话入口将需求当成文本，选项必须在需求之前，父版单独校验',async()=>{
  const cmd=await instruction(['--parent',id,'--firmware','--open','一块板'])
  assert.deepEqual(cmd,{...opts,parent:id})
  assert.deepEqual(await instruction(['--firmware','--open'],stream('一块板\r\n')),opts)
  for(const r of [await instruction(['需求','--open']),await instruction([],stream('--open')),
    await instruction(['--','--open']),await instruction(['--host'],stream('{"prompt":"--open"}'))])
    assert.equal(r.open,false)
  for(const a of [['--host','x'],['--parent',id,'--host'],['--open','--open'],['--online'],['--parent','../'],['--parent'],['']])
    await assert.rejects(instruction(a,stream('x')))
  await assert.rejects(instruction([],stream('字'.repeat(11000))),/32 KiB/)
  await assert.rejects(instruction([],Readable.from([Buffer.from([0xff])])),/UTF-8/)
})
test('同一条指令从本机检查到复验包、程序和独立图页，拒绝混用结果',async()=>{
  const success=fixture()
  const v=await success.run()
  assert.ok(v.ok&&v.firmware.id===v.id&&v.editor.tabsReady)
  assert.equal(v.project,'workspace/'+id+'/WishPCB/WishPCB.eprj3')
  assert.deepEqual(success.sequence(),['probe','create','pack','image','read','show'])
  assert.deepEqual(success.calls[2],['pack',id,'--native'])
  for(const bad of [{native:false},{ercCount:1},{drcCount:1},{id:'other'},{netsMatch:false},{geometryMatch:false},{ok:false}]){
    const f=fixture({pack:async()=>({ok:true,id,native:true,ercCount:0,drcCount:0,netsMatch:true,geometryMatch:true,...bad})})
    const result=await f.run()
    assert.ok(!result.ok&&result.id===id&&!result.bundle)
    assert.deepEqual(f.sequence(),['probe','create','pack'])
  }
})
test('断开时不生成，编译失败不丢复验包，未确认图页不重复创建',async()=>{
  const disconnected=fixture({probe:async()=>({local:false,detail:'未连接'})})
  assert.equal((await disconnected.run()).error,'未连接')
  assert.deepEqual(disconnected.sequence(),['probe'])
  const f=fixture({image:async()=>{throw Error('internal information')}})
  const result=await f.run()
  assert.ok(!result.ok&&result.bundle.native&&!result.editor&&!result.error.includes('internal'))
  const partial=fixture({show:async()=>({folder:'saved',tabsReady:false})})
  const incomplete=await partial.run()
  assert.ok(!incomplete.ok&&incomplete.bundle.native&&incomplete.editor.folder==='saved')
  assert.equal(partial.sequence().filter(x=>x==='show').length,1)
})
test('覆盖汇总以组合编号核对全量并排除重复、遗漏、失败和仅试排的结果',()=>{
  const rows=[...combinations()].map((r,i)=>JSON.stringify({i,model:'fixture',parts:23,terminals:{pins:53,nc:2,nets:13},checks:14,retry:i===12,build:true}))
  const logs=rows.join('\n')
  const result=summary([logs])
  assert.equal(result.vectors,rows.length)
  assert.deepEqual(result.retryWithOptimization,[12])
  assert.deepEqual(summary([[...rows].reverse().join('\r\n')]),result)
  assert.throws(()=>summary([logs,rows[0]]),/重复/)
  assert.throws(()=>summary([rows.slice(1).join('\n')]),/缺少/)
  assert.throws(()=>summary([logs.replace('"build":true','"build":false')]),/编译/)
  assert.throws(()=>summary(['{"i":0,"failed":"x"}']),/失败/)
})
