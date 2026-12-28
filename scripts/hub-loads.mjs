// One four-layer board per unordered multiset of port circuits and loads.
// Each base supplies one port order and rate assignment. These cases overlap
// the 13,564 connector mappings in hub-connectors. Never add the two counts.
// No editor, native pours, native DRC or fabrication results are involved.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {allCircuits} from './hub-options.mjs'
import {expectations,circuitKey} from './hub-variants.mjs'
import {parsed,inspect} from './hub-matrix.mjs'
import {validateReply} from '../src/intent.mjs'
import {plan} from '../src/planner.mjs'
import {parameters} from '../src/hub/config.mjs'
import {makeSilk} from '../src/stm32/silk.mjs'

const digest=obj=>createHash('sha256').update(JSON.stringify(obj)).digest('hex')
const values={485:[0,120],422:[0,100,120],can:[0,120]}
const contacts={485:['A','B'],422:['Y','Z','B','A'],can:['L','H'],232:['TX','RX'],
  direct:['TX','RX'],shifted:['TX','RX','REF']}
const total=7479
function* settings(types,loads=[]){
  if(loads.length===types.length){yield loads;return}
  for(const n of values[types[loads.length]]??[null])yield* settings(types,[...loads,n])
}
// Keep OHMs attached to their own driver through sorting. circuitKey also
// distinguishes the one-buffer and two-buffer uses of the same TXU part.
export function loadKey(row){
  return circuitKey(row,expectations(row).map((part,i)=>part+(row.loads[i]===null?'':'@'+row.loads[i])))
}
export function* assignments(){
  const seen=new Set()
  for(const base of allCircuits()){
    const expected=expectations(base)
    for(const loads of settings(base.types)){
      const row={key:base.id,types:base.types,expected,loads}
      const key=loadKey(row)
      if(seen.has(key))continue
      seen.add(key)
      const terms=loads.map((n,i)=>n===null?'':'P'+(i+1)+' '+(n===0?'不装端接':
        base.types[i]==='422'?'接收端在 '+n+' Ω 双绞线末端':'可选 120 Ω 终端')+'。').join('')
      yield {...row,id:seen.size,prompt:base.prompt+'按输入顺序从左到右排列。'+terms}
    }
  }
  assert.equal(seen.size,total)
}
const promptFor=(row,optimized)=>optimized?row.prompt:row.prompt.replace('优化布局布线','常规布局')
const loadList=links=>links.map(e=>e.terminationOhm??null)

async function solve(row,optimized){
  const prompt=promptFor(row,optimized)
  const intent=await parsed({...row,prompt})
  assert.deepEqual(validateReply(intent,prompt,false),intent)
  assert.equal(intent.ordered,true)
  assert.equal(intent.tidy,optimized)
  assert.equal(intent.termination,undefined)
  assert.deepEqual(loadList(intent.links),row.loads)
  const result=plan(intent)
  const {cornerRadiusMm,...rest}=intent
  assert.deepEqual(result.spec.requirements,parameters(rest))
  assert.equal(result.spec.layerCount,4)
  assert.equal(result.spec.cornerRadiusMm,cornerRadiusMm)
  return result
}

// Check the physical port against the independently enumerated load, even
// when the next transceiver has exactly the same order code and footprint.
export function verifyAssembly(row,{spec,board:b,bom}){
  const parts=new Map(b.components.map(c=>[c.ref,c]))
  const pins=ref=>parts.get(ref)?.pads.map(p=>p.net)
  const silk=makeSilk(b)
  const labels=ref=>silk.get(ref).labels.map(l=>l.value)
  const io=spec.hub.io
  assert.deepEqual(io.map(e=>e.part),row.expected)
  assert.deepEqual(loadList(io),row.loads)
  assert.deepEqual(loadList(spec.hub.links),row.loads)
  assert.equal(parts.size,b.components.length)
  assert.equal(parts.get('U1').value,spec.mcu)
  assert.equal(bom.items.length,parts.size)
  assert.equal(new Set(bom.items.map(r=>r.ref)).size,parts.size)
  assert.ok(bom.unit<=spec.budgetCny)
  for(const r of bom.items){
    const c=parts.get(r.ref)
    assert.deepEqual([r.name,r.count,r.price,r.total],[c.value+' / '+c.source.mpn,1,c.price,c.price])
  }
  const terminals=new Map()
  for(const c of b.components)for(const p of c.pads){
    if(!p.net?.endsWith('_TERM'))continue
    if(!terminals.has(p.net))terminals.set(p.net,[])
    terminals.get(p.net).push(c.ref+'.'+p.number)
  }
  let x=-Infinity
  for(const [i,type] of row.types.entries()){
    const n=row.loads[i],prefix='P'+(i+1)+'_',j='J'+(11+i),link='J'+(21+i),r='R'+(41+i)
    const u='U'+(11+i),rx='U'+(21+i),expected=row.expected[i]
    const signals=contacts[type]
    assert.equal(io[i].i,i)
    assert.equal(io[i].slot,i)
    assert.ok(parts.get(j).x>x)
    x=parts.get(j).x
    assert.deepEqual(pins(j),[...signals.map(v=>prefix+v),'GND'])
    assert.deepEqual(labels(j),[...signals,'G'])
    assert.equal(parts.get(u)?.source.mpn,expected==='3V3'?undefined:expected)
    assert.equal(parts.get(rx)?.source.mpn,expected==='TXU0101DBVR'&&type==='shifted'?expected:undefined)
    assert.equal(io[i].term,n>0)
    if(!n){
      assert.ok(!parts.has(r))
      if(type==='direct'||type==='shifted'){
        assert.deepEqual(pins(link),[prefix+'JTX',prefix+'TX'])
        assert.deepEqual(labels(link),['TX ON'])
      }else assert.ok(!parts.has(link))
      assert.ok(!b.traces.some(t=>t.net===prefix+'TERM'))
      continue
    }
    const [a,z]=type==='422'?['B','A']:signals,net=prefix+'TERM'
    const load=parts.get(r),jumper=parts.get(link)
    assert.deepEqual(pins(link),[prefix+a,net])
    assert.deepEqual(pins(r),[net,prefix+z])
    assert.deepEqual(terminals.get(net)?.sort(),[link+'.2',r+'.1'])
    terminals.delete(net)
    assert.ok(b.traces.some(t=>t.net===net))
    assert.deepEqual([load.value,jumper.value,load.footprint],[n+'R',n+'R','R_1206_H'])
    assert.deepEqual([load.source.mpn,load.source.lcsc],n===100?
      ['PS06W2F1000T5E','C2785576']:['RC1206FR-07120RL','C114928'])
    assert.deepEqual(labels(link),[n+'R'])
  }
  assert.equal(terminals.size,0)
}

export async function verifyAssignment(row){
  let result,optimized=false
  try{result=await solve(row,false)}
  catch(e){
    if(e.name!=='Conflict'&&e.constructor.name!=='Conflict')throw e
    optimized=true
    result=await solve(row,true)
  }
  verifyAssembly(row,result)
  // inspect runs checkDesign + checkFab, verifies footprints, and audits
  // every schematic pin and PCB pad via projectView(board,buildEda(board)).
  const r=inspect(row,result)
  const {spec,board,bom}=result
  assert.deepEqual(r.schemes,row.expected)
  assert.deepEqual(r.missing,[])
  const pads=board.components.flatMap(c=>c.pads)
  assert.deepEqual([r.pins,r.nc,r.nets],[pads.length,pads.filter(p=>!p.net).length,new Set(pads.map(p=>p.net).filter(Boolean)).size])
  return {id:row.id,key:row.key,loads:row.loads,optimized,mcu:r.mcu,unit:r.unit,parts:r.parts,pins:r.pins,nc:r.nc,nets:r.nets,
    mm:r.mm,bends:r.bends,traces:board.traces.length,vias:board.vias.length,signalVias:r.signalVias,skew:r.pairSkew,
    busVias:r.busVias,request:digest(promptFor(row,optimized)),sha256:digest([spec,board,bom])}
}

// Shards can arrive in any order. A missing ID, duplicate, altered load,
// incompatible prompt or mismatched project invalidates the comparison.
export function summarize(records,tasks=[...assignments()]){
  assert.equal(records.length,tasks.length)
  const byId=new Map(records.map(x=>[x.id,x]))
  assert.equal(byId.size,tasks.length,'有重复的方案编号。')
  assert.equal(new Set(records.map(x=>x.sha256)).size,tasks.length,'存在重复电路。')
  const groups=[]
  for(const [key,rows] of Map.groupBy(tasks,r=>r.key)){
    const list=rows.map(row=>{
      const r=byId.get(row.id)
      assert.ok(r&&r.key===key,'方案 '+row.id+' 缺失或基础电路不符。')
      assert.deepEqual(r.loads,row.loads)
      assert.equal(typeof r.optimized,'boolean')
      assert.equal(r.request,digest(promptFor(row,r.optimized)))
      assert.match(r.sha256,/^[a-f0-9]{64}$/)
      assert.match(r.mcu,/^STM32F(?:030|072|103)C[8B]T6$/)
      assert.ok(r.busVias===0&&r.skew>=0&&r.skew<=.1&&r.mm>0&&r.unit>0)
      for(const k of ['parts','pins','nc','nets','bends','traces','vias','signalVias'])
        assert.ok(Number.isInteger(r[k])&&r[k]>=0)
      assert.ok(r.pins>r.parts&&r.traces>0&&r.nets>0&&r.signalVias<=r.vias)
      return r
    })
    const sum=k=>list.reduce((n,v)=>n+v[k],0)
    const count=n=>list.reduce((m,v)=>m+v.loads.filter(x=>x===n).length,0)
    const max=k=>Math.max(...list.map(r=>r[k]))
    groups.push({key,count:list.length,optimized:sum('optimized'),models:[...new Set(list.map(r=>r.mcu))],
      omitted:count(0),r100:count(100),r120:count(120),parts:sum('parts'),pins:sum('pins'),nets:sum('nets'),
      maxSkew:max('skew'),maxSignalVias:max('signalVias'),sha256:digest(list)})
  }
  return groups
}

// Windows PowerShell can add a BOM and use UTF-16LE for redirected output.
async function readText(path){
  const raw=await readFile(path)
  return raw.toString(raw[0]===255&&raw[1]===254?'utf16le':'utf8').trim()
}
async function main(args){
  const arg=(key,d)=>args.find(a=>a.startsWith('--'+key+'='))?.slice(key.length+3)??d
  const source=arg('summary'),compare=args.includes('--compare')
  // --project is accepted explicitly. Project readback is always enabled.
  for(const a of args)assert.ok(/^(?:--(?:from|through)=\d+|--summary=.+|--compare|--project)$/.test(a),'无法识别的选项。')
  const expected=compare?JSON.parse(await readText(new URL('../docs/hub-loads-20.json',import.meta.url))):null
  const records=[]
  if(source){
    assert.ok(!arg('from')&&!arg('through'),'汇总需读取所有分片。')
    const text=await readText(source)
    for(const line of text.split(/\r?\n/))if(line.trim())records.push(JSON.parse(line.trim()))
  }else{
    const from=Number(arg('from',1)),through=Number(arg('through',total))
    assert.ok(1<=from&&from<=through&&through<=total,'方案序号范围 1–7479。')
    assert.ok(!compare||from===1&&through===total,'请合并分片后再对照完整摘要。')
    for(const task of assignments()){
      if(task.id<from)continue
      if(task.id>through)break
      try{
        const r=await verifyAssignment(task)
        if(compare)records.push(r)
        else console.log(JSON.stringify(r))
      }catch(e){console.error('方案',task.id,'基础电路',task.key,'端接',task.loads);throw e}
    }
    if(!compare)return
  }
  const groups=summarize(records)
  if(!compare)return console.log(JSON.stringify(groups,null,2))
  assert.deepEqual(groups,expected)
  console.log('已核对 1154 组、7479 种四层端接电路及未铺铜工程。与 13564 种接头映射有重叠，不相加。')
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{await main(process.argv.slice(2))}
  catch(e){
    process.exitCode=1
    console.error(e.path?'读取汇总或对照文件失败。'+e.code:e.message)
  }
}
