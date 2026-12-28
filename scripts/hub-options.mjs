// Equivalent package, different electrical limits. First ask for a board
// using only functional criteria, and then for the same requirements as a
// change to a solved design with all jacks and routing locked.
import assert from 'node:assert/strict'
import {mkdir,readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {plan,checkDesign} from '../src/planner.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {parameters} from '../src/hub/config.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {parsed,inspect} from './hub-matrix.mjs'
import {complete,expectations,circuitKey,preflight,solveTask} from './hub-variants.mjs'

const choices={
  THVD1410DR:['THVD2410DR','收发器共模输入范围至少 ±20 V'],
  THVD1450DR:['THVD2450DR','收发器共模输入范围至少 ±20 V'],
  THVD1452DR:['SN65HVD1470DR','采用缓边沿']
}
// 9 low-rate circuits, 3 additional choices with one fast part and
// 3 CAN choices give 3*(220+3*55)-1=1154 distinct combinations.
export function upgrades(base=complete()){
  const found=new Map()
  for(const row of base){
    const ordinary=expectations(row)
    const eligible=ordinary.flatMap((part,index)=>Object.hasOwn(choices,part)?[index]:[])
    for(let mask=1;mask<2**eligible.length;mask++){
      const expected=ordinary.slice(),clauses=[]
      for(const [k,i] of eligible.entries()){
        if(!(mask&1<<k))continue
        const [part,criterion]=choices[ordinary[i]]
        expected[i]=part
        clauses.push('P'+(i+1)+' '+criterion)
      }
      const key=circuitKey(row,expected)
      if(found.has(key))continue
      const suffix=clauses.join('，')+'。'
      const change='锁定所有接口和全部走线。'+suffix
      found.set(key,{id:base.length+1+found.size,basis:row.id,prompt:row.prompt+suffix,change,types:row.types,expected})
    }
  }
  assert.equal(found.size,579)
  return [...found.values()]
}
export function allCircuits(){
  const core=complete(),all=[...core,...upgrades(core)]
  assert.equal(all.length,1154)
  assert.equal(new Set(all.map(row=>circuitKey(row))).size,1154)
  assert.equal(new Set(all.map(row=>row.prompt)).size,1154)
  return all
}

const withoutLocks=a=>a.map(({locked,...item})=>item)
const physical=({value,price,source,locked,...geometry})=>geometry
const hash=obj=>createHash('sha256').update(JSON.stringify(obj)).digest('hex')
export async function lockedUpgrade(test,source,base){
  assert.equal(test.basis,source.id)
  const {cornerRadiusMm,...intent}=await parsed(test)
  const {intent:rev}=await parseWish(test.change,{provider:'local',isRevision:true,prior:base.spec})
  assert.deepEqual(validateReply(rev,test.change,true,base.spec),rev)
  assert.equal(rev.lockRoutes,true)
  assert.deepEqual(rev.lockRefs,base.board.components.filter(c=>c.ref.startsWith('J')).map(c=>c.ref).sort())
  const design=plan(rev,base)
  const {spec:s,board:b,bom}=design,prev=base.board
  assert.deepEqual(s.requirements,parameters(intent))
  assert.equal(s.cornerRadiusMm,cornerRadiusMm)
  assert.equal(s.mcu,base.spec.mcu)
  assert.ok(bom.unit>base.bom.unit&&bom.unit<=s.requirements.budgetCny)
  assert.deepEqual(checkDesign(b,s,prev).filter(c=>!c.ok),[])
  for(const k of ['traces','vias']){
    assert.ok(b[k].length&&b[k].every(t=>t.locked))
    assert.deepEqual(withoutLocks(b[k]),withoutLocks(prev[k]))
  }
  assert.deepEqual(b.holes,prev.holes)
  assert.deepEqual(b.components.map(physical),prev.components.map(physical))
  const edited=[]
  for(const [i,c] of b.components.entries()){
    const old=prev.components[i]
    if(c.ref.startsWith('J'))assert.ok(c.locked)
    if(c.source.mpn===old.source.mpn)assert.deepEqual(withoutLocks([c]),withoutLocks([old]))
    else edited.push([c.ref,old.source.mpn,c.source.mpn])
  }
  const wanted=expectations(source).flatMap((part,i)=>part===test.expected[i]?[]:[['U'+(11+i),part,test.expected[i]]])
  assert.ok(wanted.length)
  assert.deepEqual(edited.toSorted(),wanted.toSorted())
  const row=inspect(test,design)
  assert.deepEqual(row.schemes,test.expected)
  assert.deepEqual(row.missing,[])
  assert.equal(row.mm,base.selection.routing.length)
  const files=buildEda(b)
  assert.equal(Object.keys(files).length,4)
  const view=projectView(b,files)
  assert.deepEqual(view.terminals.pins,row.pins)
  const bytes=Object.entries(files).map(([k,v])=>[k,createHash('sha256').update(v).digest('hex')])
  return {id:test.id,basis:test.basis,edited,mcu:s.mcu,unit:bom.unit,parts:row.parts,nets:row.nets,pins:row.pins,
    jacks:rev.lockRefs.length,traces:b.traces.length,vias:b.vias.length,mm:row.mm,request:hash([test.prompt,test.change]),
    design:hash([s,b,bom]),unfilledProject:hash(bytes)}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const core=complete(),more=upgrades(core)
  if(!process.argv.includes('--solve')){
    console.log(JSON.stringify(await preflight(more)))
  }else{
    const arg=(key,def)=>process.argv.find(a=>a.startsWith('--'+key+'='))?.slice(key.length+3)??def
    const from=Number(arg('from',576)),through=Number(arg('through',1154))
    assert.ok(Number.isInteger(from)&&Number.isInteger(through)&&576<=from&&from<=through&&through<=1154)
    const cache=arg('cache')&&resolve(arg('cache'))
    if(cache)await mkdir(cache,{recursive:true})
    const expected=process.argv.includes('--compare')?
      JSON.parse(await readFile(new URL('../docs/hub-locked-20.json',import.meta.url),'utf8')):null
    if(expected)assert.equal(expected.length,more.length)
    let basis,source,base
    for(const task of more.slice(from-576,through-575)){
      if(basis!==task.basis){
        basis=task.basis
        source=core[basis-1]
        base=(await solveTask(source,cache)).design
      }
      const record=await lockedUpgrade(task,source,base)
      if(expected)assert.deepEqual(record,expected[task.id-576])
      console.log(JSON.stringify(record))
    }
  }
}
