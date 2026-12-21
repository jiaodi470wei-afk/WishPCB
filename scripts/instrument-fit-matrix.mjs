// 将固定型号和自动选型放到同一组板框中，核对有解时的双图、无解时的拦截。
// 只做离线回归，嘉立创原生复验用 board-lab.mjs --fit。
import assert from 'node:assert/strict'
import {plan,Conflict} from '../src/planner.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'

const cases=[{logging:true,display:true},{fan:true,display:true},{logging:true},{fan:true},{display:true},
  {inputs:1,rangeV:5,logging:true},{inputs:2,rangeV:3.3,logging:true,fan:true,display:true}]
function fit(input){
  try{return plan(input)}
  catch(e){assert.ok(e instanceof Conflict);assert.match(e.message,/试排/);return null}
}
let total=0,preferred=0,recovered=0,rejected=0
for(const spec of cases){
  const widths=spec.fan?[65,70,75,80,85,90,95]:spec.inputs?[65,70,75,80,85]:[45,48,50,52,55,56,60]
  for(const widthMm of widths)for(const heightMm of [35,38,40,42,44,46,48,50,52,54,56,58,60,62]){
    const input={instrument:true,temperatureOnly:!spec.fan,...spec,widthMm,heightMm}
    total++
    const first=fit({...input,sensor:'DS18B20'})
    const other=first?null:fit({...input,sensor:'DHT20'})
    const chosen=fit(input)
    if(!first&&!other){
      assert.equal(chosen,null)
      rejected++
      continue
    }
    if(first)preferred++
    else{
      recovered++
      assert.ok(chosen.selection.sizing.attempts.some(a=>a.models.includes('DS18B20')&&!a.trials.at(-1).ok))
    }
    const expected=first??other
    assert.deepEqual(chosen.board,expected.board)
    assert.deepEqual(chosen.bom,expected.bom)
    assert.equal(chosen.spec.sensor,expected.spec.sensor)
    assert.ok(chosen.checks.every(c=>c.ok))
    const view=projectView(chosen.board,buildEda(chosen.board))
    assert.equal(view.terminals.pins,chosen.board.components.reduce((n,c)=>n+c.pads.length,0))
  }
}
assert.equal(total,658)
assert.equal(preferred+recovered+rejected,total)
// 0.6.1 在这些固定输入中已经可以布通 494 份。原首选改进时允许转为首选通过。
assert.ok(preferred+recovered>=494)
console.log(JSON.stringify({total,preferred,recovered,rejected}))
