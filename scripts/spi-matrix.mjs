// 无线三、四路自动增配 ADC；其余场景明确要求外置。独立测试布线和价格约束。
import assert from 'node:assert/strict'
import {plan} from '../src/planner.mjs'
import {instrumentFacts} from '../src/instrument.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {bringup} from '../src/bringup.mjs'
import {measures} from '../src/metrics.mjs'

const result={boards:0,channels:0,terminals:0,components:0,nets:0,auto:0,maxClockMm:0,maxSpiMm:0,maxFilterMm:0}
for(const cpu of ['c3','rp2040']){
  for(const inputs of [4,3,2,1])for(const sensor of ['DHT20','DS18B20',null]){
    const wifi=cpu==='c3',auto=wifi&&inputs>2
    for(let flags=0;flags<32;flags++){
      const [logging,clock,display,light,fan]=Array.from({length:5},(_,i)=>!!(flags&(1<<i)))
      if(!sensor&&fan)continue
      const intent={instrument:true,inputs,...(auto?{}:{cpu,externalAdc:true}),wifi,...(sensor?{sensor}:{}),
        rangesV:[5,3.3,1.8,2.5].slice(0,inputs),logging,clock,display,light,fan,budgetCny:150}
      try{
        const v=plan(intent)
        const {board,spec,checks}=v
        assert.ok(checks.every(c=>c.ok))
        assert.equal(spec.cpu,cpu)
        assert.equal(spec.externalAdc,true)
        assert.equal(spec.sensor,sensor)
        const {terminals:{pins,nets,nc}}=projectView(board,buildEda(board))
        const pads=board.components.flatMap(c=>c.pads)
        assert.equal(pins,pads.length)
        assert.equal(nc,pads.filter(p=>!p.net).length)
        assert.equal(nets,new Set(pads.map(p=>p.net).filter(Boolean)).size)
        const files=bringup(board,spec)
        assert.equal(!!files['firmware/receive.py'],wifi)
        const cfg=JSON.parse(JSON.parse(files['firmware/main.py'].match(/^CONFIG = json\.loads\((.+)\)$/m)[1]))
        assert.equal(cfg.adc,'MCP3204')
        const signals=['SPI_CS','SPI_CLK','SPI_MOSI','SPI_MISO']
        assert.deepEqual(signals.map(k=>cfg.pins[k]),wifi?[3,4,21,20]:[27,28,0,1])
        if(sensor==='DS18B20')assert.equal(cfg.pins.DQ,wifi?5:29)
        if(fan)assert.equal(cfg.pins.FAN_EN,wifi?10:3)
        const facts=instrumentFacts(board,spec)
        assert.equal(facts.dividers.length,inputs)
        assert.ok(!logging||measures(v).headroom.value>=0)
        const adc=board.components.find(c=>c.ref==='U5')
        assert.equal(adc.source.mpn,'MCP3204-CI/P')
        for(const d of facts.dividers){
          assert.equal(adc.pads[d.i-1].net,'ADC'+d.i)
          assert.deepEqual(cfg.dividers[d.i-1],[d.top,d.bottom])
          assert.ok(d.high<=3&&d.mm<24)
          result.maxFilterMm=Math.max(result.maxFilterMm,d.mm)
        }
        result.maxClockMm=Math.max(result.maxClockMm,facts.spi.clk)
        result.maxSpiMm=Math.max(result.maxSpiMm,...Object.values(facts.spi))
        result.boards++;result.channels+=inputs;result.components+=board.components.length
        result.terminals+=pins;result.nets+=nets
        if(auto)result.auto++
      }catch(err){console.error('未通过的组合',intent);throw err}
    }
  }
  console.log(cpu+' 通过，累计 '+result.boards+' 份双图。')
}
assert.equal(result.boards,640)
assert.equal(result.channels,1600)
assert.equal(result.auto,160)
for(const k of ['maxClockMm','maxSpiMm','maxFilterMm'])result[k]=+result[k].toFixed(3)
console.log(JSON.stringify(result))
console.log('离线检查 2 种主控、4 档路数和全部有效功能组合。150 元用于单独检查布局，不覆盖实物复测。')
