// Complement the 111 routed circuits with all orders of their user-facing
// connectors. Default pass tests assignment and budget. --route tests each
// order with ordinary routing first, then uses the full optimizer as needed.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {sweep,parsed,inspect} from './hub-matrix.mjs'
import {plan} from '../src/planner.mjs'
import {readFile} from 'node:fs/promises'
import {estimateHub} from '../src/hub/plan.mjs'
import {linkDefaults} from '../src/hub/catalog.mjs'
import {validateReply} from '../src/intent.mjs'

function permutations(kinds){
  if(!kinds.length)return [[]]
  return [...new Set(kinds)].flatMap(k=>{
    const rest=[...kinds]
    rest.splice(rest.indexOf(k),1)
    return permutations(rest).map(a=>[k,...a])
  })
}

const map={can:'经典 CAN',485:'RS-485',422:'RS-422',232:'RS-232',direct:'3.3 V TTL',shifted:'外部参考 TTL'}
export function orderedRequests(){
  const rows=sweep().flatMap(t=>permutations(t.types).map(types=>{
    const prompt='USB 通信调试板，端口从左到右是 '+types.map(k=>map[k]).join('、')+'。共地，四层板，R3 圆角。'
    return {types,prompt}
  }))
  assert.equal(rows.length,741)
  assert.equal(new Set(rows.map(v=>v.prompt)).size,rows.length)
  return rows
}

export async function preflight(){
  const stats={},parts=new Set()
  for(const test of orderedRequests()){
    const intent=await parsed(test)
    const {prompt,types}=test
    assert.ok(intent.ordered&&intent.links.every(e=>!('rate' in e)))
    assert.deepEqual(validateReply(intent,prompt),intent)
    const est=estimateHub(intent)
    const {io}=est.hub
    for(let i=0;i<types.length;i++){
      const current=linkDefaults(intent.links[i])
      assert.equal(io[i].slot,i)
      assert.equal(io[i].rate,current.rate)
      assert.equal(io[i].level,current.level)
      parts.add(io[i].part)
    }
    assert.equal(new Set(io.map(e=>e.controller)).size,io.length)
    assert.ok(est.price<=est.budget)
    stats[est.model]=(stats[est.model]||0)+1
  }
  return {ordered:Object.values(stats).reduce((a,b)=>a+b,0),models:stats,frontEnds:[...parts].sort()}
}
export async function routedOrder(test){
  let p,optimized=false
  const text=test.prompt+'常规布局。'
  const intent=await parsed({...test,prompt:text})
  assert.ok(intent.ordered&&intent.tidy===false)
  try{
    p=plan(intent)
  }catch(e){
    if(e.name!=='Conflict'&&e.constructor.name!=='Conflict')throw e
    optimized=true
    p=plan(await parsed(test))
  }
  const row=inspect(test,p)
  const ports=p.spec.hub.io
  assert.deepEqual(ports.map(e=>e.slot),ports.map((_,i)=>i))
  const xs=ports.map((e,i)=>p.board.components.find(c=>c.ref==='J'+(11+i)).x)
  assert.ok(xs.every((x,i)=>!i||x>xs[i-1]))
  assert.equal(row.missing.length,0)
  return {order:test.types.join('+'),mcu:row.mcu,optimized,parts:row.parts,pins:row.pins,nets:row.nets,
    mm:row.mm,bends:row.bends,signalVias:row.signalVias,busVias:row.busVias,pairSkew:row.pairSkew}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.includes('--route')){
    const results=[]
    const one=Number(process.argv.find(v=>v.startsWith('--one='))?.slice(6))
    for(const [i,q]of orderedRequests().entries()){
      if(one&&i+1!==one)continue
      const result=await routedOrder(q)
      results.push(result)
      console.error(i+1,result.order,result.mcu,result.signalVias)
    }
    if(process.argv.includes('--compare')){
      assert.deepEqual(results,JSON.parse(await readFile(new URL('../docs/hub-orders-20.json',import.meta.url),'utf8')))
      console.log('已复算 '+results.length+' 种端口顺序，包含布线与本地检查。')
    }else console.log(JSON.stringify(results,null,2))
  }else console.log(JSON.stringify(await preflight()))
}
