// 运行全组合的双图检查。与需要嘉立创客户端的 board-lab.mjs --instrument 分开计数。
import assert from 'node:assert/strict'
import {plan} from '../src/planner.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {bringup} from '../src/bringup.mjs'
import {measures} from '../src/metrics.mjs'

let boards=0,terminals=0,components=0,netCount=0
const counts={}
for(const cpu of ['rp2040','c3']){
  for(const sensor of ['DHT20','DS18B20',null]){
    for(const inputs of [0,1,2])for(let bits=0;bits<32;bits++){
      const [logging,clock,display,light,fan]=Array.from({length:5},(_,i)=>!!(bits&(1<<i)))
      if(!sensor&&(fan||!inputs&&!light))continue
      const intent={instrument:true,cpu,...(sensor?{sensor}:{}),inputs,...(inputs?{rangeV:5}:{}),logging,clock,display,light,fan}
      try{
        const v=plan(intent)
        const {board,spec}=v,m=measures(v)
        const {pins,nc,nets}=projectView(board,buildEda(board)).terminals
        const pads=board.components.flatMap(c=>c.pads)
        assert.equal(pins,pads.length)
        assert.equal(nc,pads.filter(p=>!p.net).length)
        assert.equal(nets,new Set(pads.map(p=>p.net).filter(Boolean)).size)
        assert.equal(sensor,spec.sensor)
        assert.equal(cpu,spec.cpu)
        assert.ok(v.checks.every(c=>c.ok))
        assert.ok(!logging||m.headroom.value>=0)
        assert.ok(bringup(board,spec)['firmware/main.py'])
        counts[cpu]=(counts[cpu]??0)+1
        boards++;terminals+=pins;components+=board.components.length;netCount+=nets
      }catch(e){console.error('未通过的输入',intent);throw e}
    }
  }
}
assert.equal(boards,464)
console.log(JSON.stringify({boards,counts,terminals,components,netCount}))
console.log('离线生成并回读了两种主控、三种测温配置、三档输入路数和五项独立功能的有效组合。未运行原生 ERC、DRC 或实物测试。')
