import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile, readFile, readdir, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { generate, examples, readFiles, listDesigns } from '../src/store.mjs'
import { openEditable } from '../src/eda/client.mjs'
import { start } from '../src/server.mjs'

async function work(t) {
  const dir = await mkdtemp(join(tmpdir(),'wishpcb-'))
  t.after(() => rm(dir, {force:true,recursive:true}))
  return {dir,verify: async () => ({available:false,ok:false,detail:'测试环境'})}
}

test('从中文需求生成独立快照、保护手改文件、清理未发布版本', async t => {
  const options = await work(t)
  const v1 = await generate({prompt:examples[0]},options)
  const v2 = await generate({prompt:examples[1],parent:v1.id},options)
  assert.equal(v2.spec.light,true)
  assert.deepEqual((await readFiles(v1,options.dir))['WishPCB/WishPCB.eprj3'],
    (await readFiles(v2,options.dir))['WishPCB/WishPCB.eprj3'])
  await assert.rejects(generate({prompt:examples[2],parent:v2.id},options), /固定/)
  await assert.rejects(generate({prompt:examples[0]},{...options,verify:async () => ({available:true,ok:false,detail:'测试失败'})}), /测试失败/)
  assert.equal((await readdir(options.dir)).length,2)
  await writeFile(join(options.dir,v2.id,'WishPCB/pcb/PCB1.epcb2'),'手动修改')
  await assert.rejects(generate({prompt:'移除光照',parent:v2.id},options), /外部修改/)
  assert.equal((await listDesigns(options.dir)).versions.length,2)
})

test('工作台可读回工程与下载 ZIP，忽略额外文件，拒绝跨源请求', async t => {
  const options = await work(t)
  const v = await generate({prompt:examples[0]}, options)
  await writeFile(join(options.dir,v.id,'scratch.txt'),'sensitive scratch content')
  const app = start(0,options.dir)
  t.after(() => app.close())
  await once(app, 'listening')
  const url = 'http://127.0.0.1:' + app.address().port
  const res = await fetch(url + '/api/zip/' + v.id)
  const zip = Buffer.from(await res.arrayBuffer())
  assert.equal(zip.readUInt32LE(0),0x04034b50)
  assert.ok(zip.includes(Buffer.from('BOM.csv')))
  assert.ok(!zip.includes(Buffer.from('sensitive scratch content')))
  assert.equal((await fetch(url+'/api/list',{headers:{Origin:'https://example.com'}})).status,403)
  assert.equal((await fetch(url+'/api/design',{method:'POST'})).status,403)
  assert.equal((await fetch(url+'/api/design/'+v.id).then(r=>r.json())).id,v.id)
})

test('原生检查记录必须对应本版设计与文件，失效的结果不显示也不随包导出', async t => {
  const options = await work(t)
  const dir = join(options.dir, 'workspace')
  const proofDir = join(options.dir, 'artifacts')
  await mkdir(proofDir)
  const v = await generate({prompt:examples[0]}, {...options,dir})
  const app = start(0,dir)
  t.after(() => app.close())
  await once(app, 'listening')
  const url = 'http://127.0.0.1:' + app.address().port
  const get = async () => (await fetch(url+'/api/design/'+v.id).then(r=>r.json())).native
  const bundle = async () => Buffer.from(await fetch(url+'/api/zip/'+v.id).then(r=>r.arrayBuffer()))
  const record = {id:v.id,hash:'old',ok:true,netsMatch:true,geometryMatch:true,ercCount:0,drcCount:0}
  const path = join(proofDir,'native-'+v.id+'.json')
  await writeFile(path,JSON.stringify(record))
  assert.equal(await get(),null)
  assert.equal((await bundle()).includes('native-check.json'),false)
  record.hash = (await readFile(join(dir,v.id,'sha256.txt'),'utf8')).trim()
  await writeFile(path,JSON.stringify(record))
  assert.equal((await get()).ok,true)
  assert.equal((await bundle()).includes('native-check.json'),true)
  await writeFile(join(dir,v.id,'WishPCB/pcb/PCB1.epcb2'),'编辑过的文件')
  assert.equal(await get(),null)
})

test('打开 EDA 时只复制四份工程文件，编辑副本不改变基线或报告',async t=>{
  const options=await work(t)
  const v=await generate({prompt:examples[3]},options)
  const files=await readFiles(v,options.dir)
  const calls=[]
  const open=()=>openEditable(v,files,{
    directory:async()=>({base:options.dir}),
    cli:async(...args)=>{calls.push(args);return {sessionId:'demo',path:args[2],headless:false}}
  })
  const first=await open(),second=await open()
  assert.notEqual(first.folder,second.folder)
  const folder=join(options.dir,first.folder)
  assert.deepEqual(await readdir(folder),['WishPCB'])
  assert.deepEqual(calls[0],['open','--path',join(folder,first.name).replaceAll('\\','/'),'--headless','false'])
  for(const name of Object.keys(files).filter(n=>n.startsWith('WishPCB/'))){
    assert.deepEqual(await readFile(join(folder,name)),files[name])
  }
  await writeFile(join(folder,'WishPCB/pcb/PCB1.epcb2'),'编辑器保存')
  assert.deepEqual(await readFiles(v,options.dir),files)
})
