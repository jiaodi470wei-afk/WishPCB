// 本地组合回归。仅构造内存中的工程，不打开客户端、不向模型服务发送请求。
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan} from '../src/planner.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'

const onboard=[['thermometer','板载测温'],['ambient','明暗感应'],['button','按键'],['led','红灯']]
const buses=[['temperature','温湿度'],['light','光照'],['pressure','气压'],['motion','姿态'],['display','OLED'],['clock','实时时钟']]
const pullups=[['pullups','I²C 板载上拉']]
const subset=(items,mask)=>items.filter((_,idx)=>mask&(1<<idx))
const all=[...onboard,...buses,...pullups]
const tests=[]
for(const controller of ['ESP32-C3','XIAO RP2040']){
  for(let i=0;i<16;i++)for(const rest of [[],[buses[4]],[buses[2],buses[4],...pullups],buses]){
    const list=[...subset(onboard,i),...rest]
    if(list.length)tests.push({controller,list,size:'76 × 48 mm'})
  }
}
for(let i=1;i<64;i++)for(const more of [[],pullups]){
  tests.push({controller:'无主控',list:[...subset(buses,i),...more],size:'62 × 40 mm'})
}

const counts={esp32c3:0,xiao:0,passive:0}
const inputs=new Set(),uniques=new Set()
let terminals=0
assert.equal(tests.length,252)
for(const {controller,list,size} of tests){
  const prompt='用'+controller+'做一块板，带'+list.map(t=>t[1]).join('、')+'，'+size+'，单板预算 125 元。'
  try{
    const raw=(await parseWish(prompt,{provider:'local'})).intent
    const intent=validateReply(raw,prompt)
    assert.ok(!intent.unsupported,JSON.stringify(intent.unsupported))
    assert.equal(intent.controller,{'ESP32-C3':'esp32c3','XIAO RP2040':'xiao','无主控':'passive'}[controller])
    const v=plan(intent)
    for(const [key] of all){
      assert.equal(!!intent[key],list.some(t=>t[0]===key),key)
      assert.equal(v.spec[key],!!intent[key],key)
    }
    assert.ok(v.checks.every(c=>c.ok)&&v.bom.unit<=125)
    const view=projectView(v.board,buildEda(v.board))
    const pads=v.board.components.flatMap(c=>c.pads)
    assert.equal(view.terminals.pins,pads.length)
    assert.equal(view.terminals.nc,pads.filter(p=>!p.net).length)
    assert.deepEqual(new Set(view.sheet.groups.map(g=>g.ref).filter(Boolean)),new Set(v.board.components.map(c=>c.ref)))
    assert.deepEqual(new Set(view.sheet.groups.map(g=>g.net).filter(Boolean)),new Set(pads.map(p=>p.net).filter(Boolean)))
    assert.equal(view.plane.length,0)
    inputs.add(prompt)
    counts[intent.controller]++
    terminals+=view.terminals.pins
    uniques.add(createHash('sha256').update(JSON.stringify(v.board)).digest('hex'))
  }catch(e){
    console.error('失败需求',prompt)
    throw e
  }
}
assert.equal(inputs.size,tests.length)
assert.equal(uniques.size,tests.length)
console.log(JSON.stringify({counts,inputs:inputs.size,boards:uniques.size,terminals}))
console.log('完成离线组合、选型、板图和逐针核对。原生 ERC、DRC、覆铜和实物装配需要另行复验。')
