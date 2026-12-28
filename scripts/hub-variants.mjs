// Enumerate distinct selected port parts. No order codes enter the requests.
// 56 low-rate multisets plus 2*21 with one fast part, and three CAN choices.
// 3*(56+42)-1 = 293 distinct multisets excluding the empty board.
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {sweep,measure,inspect,parsed} from './hub-matrix.mjs'
import {estimateHub} from '../src/hub/plan.mjs'
import {parameters} from '../src/hub/config.mjs'
import {validateReply} from '../src/intent.mjs'

const ordinary={can:'TCAN330DR',485:'THVD1410DR',422:'THVD1452DR',232:'TRS3221EIPWR',direct:'3V3',shifted:'TXU0202DCUR'}
export function expectations(row){return row.expected??row.types.map(t=>ordinary[t])}
export function expanded(){
  const core=sweep(),extra=[]
  function add(origin,fast,soft){
    const expected=expectations(origin)
    let prompt=origin.prompt
    if(soft){
      expected[0]='TCAN332DR'
      prompt=prompt.replace('经典 CAN 500 kbit/s','经典 CAN 250 kbit/s').replace('。独立活动灯','。CAN 只用控制器监听，不要硬件静默。独立活动灯')
    }
    if(fast){
      const idx=origin.types.indexOf(fast)
      prompt=prompt.replace(new RegExp('RS-'+fast+' [0-9]+'),'RS-'+fast+(fast==='485'?' 921600 8N1':' 460800 8E1'))
      expected[idx]=fast==='485'?'THVD1450DR':'TRSF3221EIPWR'
    }
    assert.notEqual(prompt,origin.prompt)
    extra.push({id:core.length+extra.length+1,prompt,types:origin.types,expected})
  }
  for(const row of core){
    const can=row.types[0]==='can'
    if(can)add(row,null,true)
    for(const fast of ['485','232']){
      if(!row.types.includes(fast))continue
      add(row,fast,false)
      if(can)add(row,fast,true)
    }
  }
  const all=[...core,...extra]
  assert.equal(all.length,293)
  assert.equal(new Set(all.map(t=>expectations(t).toSorted().join('+'))).size,293)
  assert.equal(new Set(all.map(t=>t.prompt)).size,293)
  return all
}
// One policy per board. A fixed 3.3 V port needs one TX gate. A port
// with an external logic supply needs two translators in opposite directions.
// Their order code is the same, so distinguish the actual receive circuit.
export const circuitKey=(row,parts=expectations(row))=>parts.map((part,i)=>
  part==='TXU0101DBVR'?part+(row.types[i]==='direct'?'×1':'×2'):part).toSorted().join('+')
export function guarded(core=expanded()){
  const hasLogic=t=>['direct','shifted'].includes(t)
  const rows=core.filter(e=>e.types.some(hasLogic)).map((row,i)=>({
    id:294+i,prompt:row.prompt+'全部逻辑发送端撤销许可时自动高阻，接收常开。',
    types:row.types,expected:expectations(row).map((tag,j)=>hasLogic(row.types[j])?'TXU0101DBVR':tag)
  }))
  assert.equal(rows.length,174)
  return rows
}
export function complete(){
  const core=expanded(),all=[...core,...guarded(core)]
  assert.equal(new Set(all.map(r=>circuitKey(r))).size,467)
  assert.equal(new Set(all.map(r=>r.prompt)).size,467)
  return all
}
export async function preflight(tasks=expanded()){
  const parts=new Set(),words=new Set(),models={}
  for(const task of tasks){
    const intent=await parsed(task)
    assert.deepEqual(validateReply(intent,task.prompt),intent)
    const result=estimateHub(intent)
    const tags=result.hub.io.map(e=>e.part)
    assert.deepEqual(tags,expectations(task),task.prompt)
    for(const p of tags)parts.add(p)
    words.add(circuitKey(task,tags))
    models[result.model]=1+(models[result.model]||0)
    assert.ok(result.price<=result.budget)
  }
  assert.equal(words.size,tasks.length)
  return {count:words.size,models,parts:[...parts].sort()}
}
export async function reviewPlan(test,result){
  const intent=await parsed(test)
  const {cornerRadiusMm,...rest}=intent
  const {design:p,row}=result
  assert.deepEqual(p.spec.requirements,parameters(rest))
  assert.equal(p.spec.cornerRadiusMm,cornerRadiusMm)
  assert.deepEqual(row,inspect(test,p))
  assert.deepEqual(row.schemes,expectations(test))
  assert.equal(row.missing.length,0)
  return result
}
async function readOptional(file){
  try{return JSON.parse(await readFile(file,'utf8'))}
  catch(e){if(e.code!=='ENOENT')throw e}
}
export async function solveTask(task,cache){
  const file=cache&&join(cache,task.id+'.json')
  const found=file&&await readOptional(file)
  if(found)return reviewPlan(task,found)
  const result=await reviewPlan(task,await measure(task))
  if(file)await writeFile(file,JSON.stringify(result),{flag:'wx'})
  return result
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const hi=process.argv.includes('--highz')
  if(!process.argv.includes('--solve')){
    console.log(JSON.stringify(await preflight(process.argv.includes('--complete')?complete():hi?guarded():expanded())))
  }else{
    const arg=key=>process.argv.find(a=>a.startsWith('--'+key+'='))?.slice(key.length+3)
    const dataset=hi?guarded():expanded().slice(111)
    const cache=arg('cache')&&resolve(arg('cache'))
    if(cache)await mkdir(cache,{recursive:true})
    const rows=[]
    for(const task of dataset){
      if(arg('one')&&+arg('one')!==task.id)continue
      const {row}=await solveTask(task,cache)
      rows.push(row)
      console.error(task.id,row.mcu,row.schemes.join(' '),row.mm,row.signalVias)
    }
    assert.ok(rows.length)
    if(process.argv.includes('--compare')){
      assert.deepEqual(rows,JSON.parse(await readFile(new URL(hi?'../docs/hub-highz-20.json':'../docs/hub-variants-20.json',import.meta.url),'utf8')))
      console.log('已核对 '+rows.length+(hi?' 组独立关断发送的组合。':' 组高速或无独立静默脚的组合。'))
    }else console.log(JSON.stringify(rows,null,2))
  }
}
