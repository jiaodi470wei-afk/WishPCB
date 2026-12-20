import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { panelPreview } from '../src/panel-preview.mjs'
import { generate, examples } from '../src/store.mjs'
import { start } from '../src/server.mjs'

async function workspace(t){
  const dir=await mkdtemp(join(tmpdir(),'wishpcb-preview-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const design=(prompt,parent)=>generate({prompt,parent},{dir,verify:async()=>({ok:false,available:false,detail:'离线'})})
  return {dir,design}
}

function contents(html){
  return JSON.parse(html.match(/<script type="application\/json" id="entries">([\s\S]+?)<\/script>/)[1])
}

test('离线试按使用板图与原状态表，导出不包含原文和本机路径，缺少原生数据时不标通过',async t=>{
  const {dir,design}=await workspace(t)
  const a=await design('内部项目甲。'+examples[15])
  const b=await design('再加一路独立按键控制绿灯',a.id)
  const c=await design('把 D4 改成红色，上限 1mA',b.id)
  const d=await design('锁定 D4 和 R4，锁定所有现有走线',c.id)
  const ids=[a.id,b.id,c.id,d.id]
  const html=await panelPreview(ids,{dir})
  assert.equal(html,await panelPreview(ids,{dir}))
  assert.ok(!html.includes('内部项目甲')&&!html.includes(dir))
  assert.doesNotMatch(html,/(?:href|src)\s*=\s*["'](?:http|file)|@@[A-Z]+@@|<iframe|<foreignObject/i)
  const code=html.match(/<script>([\s\S]*?)<\/script>/)[1]
  assert.ok(html.includes("script-src 'sha256-"+createHash('sha256').update(code).digest('base64')+"'"))
  const rows=contents(html)
  assert.deepEqual(rows.map(v=>v.id),ids)
  assert.ok(rows.every(v=>v.plane===null))
  assert.equal(rows[0].delta,'')
  assert.match(rows[1].delta,/新增 SW6、R4、R14、D4，保留父版 23 \/ 23/)
  assert.match(rows[2].delta,/R4 从 1K8 改为 5K6，D4 从 GREEN 改为 RED，保留父版 29 \/ 29/)
  assert.match(rows[3].delta,/新锁定 5 条走线/)
  for(const v of rows){
    assert.equal(v.truth,(await readFile(join(dir,v.id,'truth-table.csv'),'utf8')).trim())
    assert.equal(v.truth.split('\r\n').length,2**v.keys.length+1)
    assert.equal(Object.values(v.networks).flat().length,v.pins)
    assert.deepEqual(v.networks.KEY2,['SW3.1','R2.1','R12.1'])
    for(const drawing of [v.front,v.sheet])assert.match(drawing,/data-ref="SW3"/)
  }
  await assert.rejects(panelPreview([],{dir}),/版本号/)
  await assert.rejects(panelPreview([a.id,a.id],{dir}),/版本号/)
  await assert.rejects(panelPreview(['../x'],{dir}),/无效/)
})

test('工作台可一键下载当前按键灯板，其他板型不提供，手改后的状态表不能打包',async t=>{
  const {dir,design}=await workspace(t)
  const panel=await design(examples[17]),other=await design(examples[11])
  const server=start(0,dir)
  t.after(()=>server.close())
  await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port+'/api/panel-preview/'
  const res=await fetch(base+panel.id)
  assert.equal(res.status,200)
  assert.match(res.headers.get('content-type'),/^text\/html/)
  assert.equal(res.headers.get('content-disposition'),'attachment; filename="'+panel.id+'-keys.html"')
  assert.equal(await res.text(),await panelPreview([panel.id],{dir}))
  assert.equal((await fetch(base+other.id)).status,404)
  assert.equal((await fetch(base+panel.id,{headers:{origin:'https://example.org'}})).status,403)
  await writeFile(join(dir,panel.id,'truth-table.csv'),'modified')
  const bad=await fetch(base+panel.id)
  assert.equal(bad.status,422)
  assert.match((await bad.json()).error,/truth-table/)
})
