// Keep electrical, stack and price constraints fixed. Only the layout
// objective changes between the two requests.
import {pathToFileURL} from 'node:url'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {parsed,inspect,sweep} from './hub-matrix.mjs'
import {plan} from '../src/planner.mjs'

export async function baseline(row){
  const test=sweep().find(t=>t.id===row.id)
  assert.equal(test.prompt,row.prompt)
  const text=test.prompt.replace('优化布局布线','常规布局')
  const intent=await parsed({...test,prompt:text})
  assert.equal(intent.tidy,false)
  let p
  try{p=plan(intent)}
  catch(e){
    if(e.constructor.name!=='Conflict')throw e
    return {id:row.id,routed:false,detail:e.message}
  }
  const r=inspect(test,p)
  for(const k of ['parts','mcu','unit','schemes','nets','pins','types'])assert.deepEqual(r[k],row[k])
  return {id:r.id,routed:true,mm:r.mm,bends:r.bends,signalVias:r.signalVias}
}
export function stats(rows,data){
  const same=data.filter(k=>k.routed)
  const result={}
  assert.equal(data.length,rows.length)
  for(const k of ['mm','bends','signalVias']){
    let normal=0,optimized=0,better=0,equal=0
    for(const d of same){
      const row=rows.find(r=>r.id===d.id)
      normal+=d[k];optimized+=row[k]
      if(d[k]===row[k])equal++
      if(d[k]>row[k])better++
    }
    result[k]={normal:+normal.toFixed(2),optimized:+optimized.toFixed(2),savingPct:+((1-optimized/normal)*100).toFixed(2),
      better,equal,worse:same.length-better-equal}
  }
  return {count:rows.length,matched:same.length,metrics:result}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const rows=JSON.parse(await readFile(new URL('../docs/hub-matrix-20.json',import.meta.url),'utf8')),data=[]
  for(const row of rows){
    data.push(await baseline(row))
    console.error(row.id, data.at(-1).routed?'OK':'unrouted')
  }
  const report={...stats(rows,data),data}
  if(process.argv.includes('--compare')){
    assert.deepEqual(report,JSON.parse(await readFile(new URL('../docs/hub-comparison-20.json',import.meta.url),'utf8')))
    console.log(JSON.stringify(report.metrics))
  }else console.log(JSON.stringify(report,null,2))
}
