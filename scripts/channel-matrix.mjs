// 从分压器到程序逐路核对，运行时不依赖已安装的嘉立创 EDA。
import assert from 'node:assert/strict'
import {plan} from '../src/planner.mjs'
import {instrumentFacts} from '../src/instrument.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {assemblyGraphics,boardGraphics} from '../src/eda/artwork.mjs'
import {bringup} from '../src/bringup.mjs'
import {frameSize} from '../src/input-channels.mjs'

const stats={boards:0,components:0,terminals:0,nets:0,channels:0,maxFilterMm:0}
const maxDistance=[]
for(const [cpu,gpios] of [['c3',[3,4]],['rp2040',[27,28]],['rp2040',[27,28,26]],['rp2040',[27,28,26,29]]]){
  const inputs=gpios.length,rangesV=[5,3.3,1.8,2.5].slice(0,inputs)
  for(const sensor of ['DHT20','DS18B20',null])for(let flags=0;flags<32;flags++){
    const [logging,clock,display,light,fan]=Array.from({length:5},(_,i)=>!!(flags&(1<<i)))
    if(!sensor&&fan)continue
    const intent={instrument:true,cpu,...(sensor?{sensor}:{}),inputs,rangesV,logging,clock,display,light,fan}
    try{
      const {board,spec,checks}=plan(intent)
      assert.ok(checks.every(c=>c.ok))
      const {pins,nc,nets}=projectView(board,buildEda(board)).terminals
      const pads=board.components.flatMap(c=>c.pads)
      assert.equal(pins,pads.length)
      assert.equal(nc,pads.filter(p=>!p.net).length)
      assert.equal(nets,new Set(pads.map(p=>p.net).filter(Boolean)).size)
      const script=bringup(board,spec)['firmware/main.py']
      const cfg=JSON.parse(JSON.parse(script.match(/^CONFIG = json\.loads\((.+)\)$/m)[1]))
      const facts=instrumentFacts(board,spec)
      assert.equal(facts.dividers.length,inputs)
      assert.deepEqual(cfg.range_mv,rangesV.map(v=>v*1000))
      if(logging){
        assert.equal(facts.capacity,cfg.memory[0]/frameSize(spec))
        assert.ok(facts.count<=facts.capacity)
      }
      if(sensor==='DS18B20')assert.equal(cfg.pins.DQ,inputs===4?0:cpu==='c3'?5:29)
      const silk=boardGraphics(board,assemblyGraphics(board))
      assert.deepEqual(silk.labels.filter(l=>l.value.endsWith('MAX')).map(l=>l.value),
        ['5VMAX','3V3MAX','1V8MAX','2V5MAX'].slice(0,inputs))
      const get=ref=>board.components.find(c=>c.ref===ref)
      for(const d of facts.dividers){
        const n=d.i,net='ADC'+n
        assert.equal(get('U1').pads.find(p=>p.net===net).name,'GPIO'+gpios[n-1])
        assert.equal(cfg.pins[net],gpios[n-1])
        assert.deepEqual(cfg.dividers[n-1],[d.top,d.bottom])
        assert.deepEqual(get('J1'+n).pads.map(p=>p.net),['IN'+n,'GND'])
        assert.deepEqual(get('C1'+n).pads.map(p=>p.net),[net,'GND'])
        assert.ok(d.high<=(cpu==='c3'?2.25:3)&&d.tauUs<=1200&&d.mm<=24)
        maxDistance.push(d.mm)
      }
      stats.boards++
      stats.terminals+=pins
      stats.nets+=nets
      stats.components+=board.components.length
      stats.channels+=inputs
    }catch(err){console.error('未通过的输入',intent);throw err}
  }
}
assert.equal(stats.boards,320)
assert.equal(stats.channels,880)
stats.maxFilterMm=+Math.max(...maxDistance).toFixed(3)
console.log(JSON.stringify(stats))
console.log('已离线回读原理图、PCB、丝印与固件配置。原生 ERC、DRC 和装配上电需另行检查。')
