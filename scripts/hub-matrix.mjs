// Exhaustive unordered combinations of the modeled port circuits, not
// permutations of pin positions, speeds, loads, layers or every PCB type.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {parseWish} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {makeSilk} from '../src/stm32/silk.mjs'

const kinds=['RS-485','RS-422','RS-232','3.3 V TTL','1.8 V TTL']
const variants=['485','422','232','direct','shifted']
const signature=e=>e.type==='uart'?e.level===3.3&&!e.targetRef?'direct':'shifted':e.type

export function sweep(){
  const rows=[]
  function add(indices,begin){
    for(const can of [false,true]){
      if(!can&&!indices.length)continue
      const rates=[115200,57600,9600]
      const contracts=indices.map((id,i)=>kinds[id]+' '+rates[i])
      const types=indices.map(id=>variants[id])
      if(can){contracts.unshift('经典 CAN 500 kbit/s');types.unshift('can')}
      const prompt='研发台架做 USB 通信调试板，共地，'+contracts.join('、')+'。独立活动灯，按键许可发送，四层板，R3 圆角，优化布局布线。'
      rows.push({id:rows.length+1,prompt,types})
    }
    if(indices.length<3)for(let k=begin;k<kinds.length;k++)add([...indices,k],k)
  }
  add([],0)
  assert.equal(rows.length,111)
  assert.equal(new Set(rows.map(r=>r.types.join(','))).size,111)
  return rows
}
export async function parsed({prompt,types}){
  const {intent}=await parseWish(prompt,{provider:'local'})
  assert.ok(intent.hub&&!intent.mcu,JSON.stringify(intent))
  assert.deepEqual(intent.links.map(signature),types)
  assert.equal(intent.layerCount,4)
  assert.equal(intent.cornerRadiusMm,3)
  return intent
}
export function inspect(test,p){
  const {board:b,spec:s,checks,bom,selection:{routing:q}}=p
  const {io}=s.hub
  assert.deepEqual(io.map(signature),test.types)
  assert.deepEqual([...checks,...checkDesign(b,s),...checkFab(b)].filter(k=>!k.ok),[])
  assert.ok(b.components.every(c=>/^C\d+$/.test(c.source.lcsc)))
  assert.equal(q.busVias,0)
  assert.ok(q.skew<=.1)
  const silk=makeSilk(b)
  const missing=b.components.filter(c=>!silk.get(c.ref)?.label).map(c=>c.ref)
  const {terminals}=projectView(b,buildEda(b))
  return {...test,mcu:s.mcu,parts:b.components.length,unit:bom.unit,schemes:io.map(e=>e.part),...terminals,
    mm:q.length,bends:q.bends,signalVias:q.changes,pairSkew:q.skew,busVias:q.busVias,missing}
}
export async function measure(test){
  const p=plan(await parsed(test))
  return {row:inspect(test,p),design:p}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const rows=[]
  const sample=Number(process.argv.find(v=>v.startsWith('--one='))?.slice(6))
  for(const test of sweep()){
    if(sample&&test.id!==sample)continue
    try{
      const {row}=await measure(test)
      rows.push(row)
      console.error(row.id,row.types.join('+'),row.mcu,row.parts)
    }catch(e){
      process.exitCode=1
      console.error(test.id,'FAILED',e.message)
    }
  }
  if(process.argv.includes('--compare')){
    assert.deepEqual(rows,JSON.parse(await readFile(new URL('../docs/hub-matrix-20.json',import.meta.url),'utf8')))
    console.log('已从中文输入复算 '+rows.length+' 种端口组合，未调用原生编辑器。')
  }else console.log(JSON.stringify(rows,null,2))
}
