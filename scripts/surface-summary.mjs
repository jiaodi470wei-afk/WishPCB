// Verify complete, non-overlapping logs from scripts/surface-route.mjs.
// Normalize by case index. Do not depend on scheduling order, filenames,
// machine paths or diagnostics printed by the test fixture.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {combinations} from './surface-matrix.mjs'

const hash=obj=>createHash('sha256').update(JSON.stringify(obj)).digest('hex')
const range=values=>[Math.min(...values),Math.max(...values)]
export function summary(texts){
  const input=[...combinations()]
  const seen=new Map()
  for(const text of texts)for(const raw of text.trim().split(/\r?\n/)){
    const line=raw.trim()
    if(!line||line==='日志 test.csv')continue
    const row=JSON.parse(line)
    const {i,model,parts,terminals,checks,retry,build,failed}=row
    assert.ok(Number.isInteger(i)&&i>=0&&i<input.length,'越界 '+i)
    assert.ok(!seen.has(i),'重复 '+i)
    assert.ok(!failed,'失败 '+i+' '+failed)
    assert.ok(build===true&&typeof retry==='boolean'&&typeof model==='string'&&model.length>0,'缺少编译或实布记录 '+i)
    const {pins,nc,nets}=terminals
    for(const n of [parts,nets,pins,checks])assert.ok(Number.isInteger(n)&&n>0)
    assert.ok(Number.isInteger(nc)&&nc>=0&&nc<pins)
    seen.set(i,{i,model,parts,pins,nc,nets,checks,retry})
  }
  const rows=input.map((_,i)=>{assert.ok(seen.has(i),'缺少 '+i);return seen.get(i)})
  const unique=new Set(input.map(o=>JSON.stringify(o,Object.keys(o).sort()))).size
  assert.equal(unique,input.length,'生成器包含重复向量')
  const count=values=>Object.fromEntries([...new Set(values)].sort().map(k=>[k,values.filter(v=>v===k).length]))
  return {vectors:unique,layerCount:4,compiled:rows.length,host:count(input.map(r=>r.host)),
    mcu:count(rows.map(r=>r.model)),parts:range(rows.map(r=>r.parts)),nets:range(rows.map(r=>r.nets)),
    pins:range(rows.map(r=>r.pins)),checks:range(rows.map(r=>r.checks)),
    retryWithOptimization:rows.filter(r=>r.retry).map(r=>r.i),
    vectorsSha256:hash(input),resultsSha256:hash(rows)}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const names=process.argv.slice(2)
  if(!names.length)throw Error('需要传入一份完整日志或覆盖全部分组的日志。')
  const result=summary(await Promise.all(names.map(name=>readFile(name,'utf8'))))
  console.log(JSON.stringify(result,null,2))
}
