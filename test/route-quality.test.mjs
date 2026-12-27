import test from 'node:test'
import assert from 'node:assert/strict'
import {plan,checkDesign} from '../src/planner.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {checkFab} from '../src/fab.mjs'
import {routeQuality,routeScore} from '../src/auto/quality.mjs'
import {compareLayout,compareFacts} from '../src/auto/layout-compare.mjs'
import {routingPanel} from '../web/core.js'

async function read(prompt,base){
  const {intent}=await parseWish(prompt,{provider:'local',isRevision:!!base,prior:base?.spec})
  assert.deepEqual(validateReply(intent,prompt,!!base,base?.spec),intent)
  return intent
}
const prompt='要一个四路ADC采集板，12位精度，串口发给电脑，优化布局和布线'
test('ADC 位数不因标点和语序丢失，不借用 PWM 位数',async()=>{
  const expected={auto:true,tidy:true,uart1:true,adcBits:12,adc:4}
  for(const s of [prompt,'自动选型，4路ADC，12位，串口，优化走线','四路采集板，十二位分辨率，通过电脑查看，优化布线'])
    assert.deepEqual(await read(s),expected)
  const pwm=await read('2路ADC，PWM分辨率12位，串口')
  assert.equal(pwm.adcBits,undefined)
  assert.equal(pwm.pwmBits,12)
  const both=await read('2路ADC，ADC精度10位，PWM分辨率12位，串口')
  assert.equal(both.adcBits,10)
  assert.equal(both.pwmBits,12)
  assert.ok((await read('2路ADC，12位，2路PWM，串口')).unsupported?.length)
  assert.throws(()=>plan({...expected,adcBits:16}),/ADC/)
})
test('指定 STM32 与跨架构选出的 STM32 均比较实布铜线，保留老版默认值',async()=>{
  for(const [request,part] of [[prompt,'STM32F030C8T6'],['STM32最小系统，三路ADC和串口，优化布局和布线','STM32F103C8T6']]){
    const intent=await read(request)
    const d=plan(intent)
    assert.equal(d.spec.mcu,part)
    assert.equal(d.board.stm32.tidy,true)
    assert.ok(d.selection.routing.complete>1)
    assert.ok(d.checks.every(c=>c.ok)&&checkDesign(d.board,d.spec).every(c=>c.ok)&&checkFab(d.board).every(c=>c.ok))
    const original=structuredClone(d.board)
    const {actual,routing}=compareFacts(compareLayout({...d,parsed:{intent}}))
    assert.deepEqual(d.board,original)
    assert.ok(actual.bends<routing.bends&&actual.changes<routing.changes&&routeScore(actual)<routeScore(routing))
    assert.equal(actual.length,routeQuality(d.board).length)
    assert.equal(d.selection.routing.length,actual.length)
    assert.doesNotMatch(routingPanel(d),/layout-link|undefined/)
    assert.match(routingPanel({...d,id:'v1-123456789abc'}),/layout-link/)
  }
  const basic=plan(await read('STM32 最小系统，三路 ADC 和串口'))
  assert.ok(!('tidy' in basic.spec)&&!('tidy' in basic.board.stm32))
  assert.equal(routingPanel(basic),'')
})
test('STM32 增量优化尊重原走线锁，不给改版挂出对照链接',async()=>{
  const base=plan(await read('STM32F103C8T6 最小系统，串口'))
  const req=await read('锁定全部走线，优化布局和布线。',base)
  assert.ok(req.refine&&req.tidy&&req.lockRoutes)
  const d=plan(req,base)
  for(const k of ['traces','vias'])assert.deepEqual(d.board[k],base.board[k].map(t=>({...t,locked:true})))
  const child={...d,id:'v2-123456789abc',parent:'v1-123456789abc'}
  assert.doesNotMatch(routingPanel(child),/layout-link/)
  assert.throws(()=>compareLayout(child),/父子版本/)
})
