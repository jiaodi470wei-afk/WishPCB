import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { generate, examples, readFiles, listDesigns } from '../src/store.mjs'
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
