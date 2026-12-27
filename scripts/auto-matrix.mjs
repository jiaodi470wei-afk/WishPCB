// A Cartesian product of hardware constraints and interface requests.
// All prompts omit manufacturers and MCU part numbers. Cases run offline.
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan} from '../src/planner.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {checkFab} from '../src/fab.mjs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

const targets=[
  ['低成本，3.3V 供电',s=>s.inputV===3.3],
  ['原生 5 V，断电保存 300 字节校准参数',s=>s.logicV===5&&s.parameters.internal&&s.parameters.bytes===300],
  ['原生 5 V，断电保存 900 字节校准参数',s=>s.logicV===5&&s.parameters.internal&&s.parameters.bytes===900],
  ['主频至少 48 MHz，至少 8 KB SRAM',s=>s.clock.sysMHz>=48],
  ['主频 72 MHz，贴片温湿度传感器',s=>s.clock.sysMHz===72&&s.humidityPart==='SHT40'],
  ['预留 128 KB Flash，光照低于 80 lx 蜂鸣，120 lx 停止',s=>s.alarm?.trip===80&&s.alarm?.release===120]
]
const features=[
  ['串口输出和用户按键',s=>s.uart1&&s.userKey],
  ['2 路 ADC，I²C 和串口',s=>s.adc===2&&s.uart1&&s.i2c],
  ['3 个 GPIO，另要 SPI 接口',s=>s.gpio===3&&s.spi],
  ['串口，另引出 2 路 PWM',s=>s.pwm===2&&s.uart1],
  ['6 路 ADC，串口输出',s=>s.adc===6&&s.uart1],
  ['1 路 ADC，1 路 PWM 和 1 个 GPIO',s=>s.adc===1&&s.pwm===1&&s.gpio===1],
  ['I²C，2 个 GPIO，用户按键',s=>s.i2c&&s.gpio===2&&s.userKey],
  ['2 路 ADC，1 路 PWM，SPI 和串口',s=>s.adc===2&&s.pwm===1&&s.spi&&s.uart1],
  ['串口调节 8 路 PWM 占空比',s=>s.pwm===8&&s.expander&&s.uart1],
  ['16 路 PWM，频率约 500 Hz，1 路 ADC',s=>s.pwm===16&&s.expander?.requestedHz===500&&s.adc===1],
  ['4 个 GPIO 和串口，状态灯',s=>s.uart1&&s.gpio===4&&s.statusLed],
  ['4 路 ADC，串口，2 路 PWM',s=>s.adc===4&&s.uart1&&s.pwm===2]
]
export async function matrix(progress){
  const result={count:0,passed:0,byModel:{},errors:[]}
  for(const [i,[goal,test]] of targets.entries())for(const [j,[io,check]] of features.entries()){
    const radius=[1.5,2,2.5,3][(i+j)%4]
    const prompt=goal+'，'+io+'，板框 R'+radius+'。'
    const n=result.count++
    try{
      const {intent}=await parseWish(prompt)
      assert.deepEqual(validateReply(intent,prompt,false),intent)
      assert.ok(intent.auto&&!intent.mcu&&!intent.architecture)
      const v=plan(intent)
      assert.ok(test(v.spec)&&check(v.spec))
      const b=v.board,dev=(b.core??b.stm32).device
      assert.ok((i!==3||dev.ramKB>=8)&&(i!==5||dev.flashKB>=128))
      assert.equal(b.cornerRadiusMm,radius)
      assert.ok(v.checks.every(c=>c.ok)&&checkFab(b).every(c=>c.ok))
      const view=projectView(b,buildEda(b))
      assert.equal(view.terminals.pins,b.components.flatMap(c=>c.pads).length)
      const kit=coreFiles(b,v.spec)
      assert.ok(kit['firmware/board.h'].includes(v.spec.mcu))
      assert.equal(kit['mcu-pins.csv'].trim().split('\n').length,b.components[0].pads.length+1)
      result.passed++
      result.byModel[v.spec.mcu]=(result.byModel[v.spec.mcu]??0)+1
      progress?.(n,v.spec.mcu)
    }catch(e){result.errors.push({index:n,prompt,reason:e.message});progress?.(n,'failed '+e.message)}
  }
  return result
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const report=await matrix(process.argv.includes('--verbose')?console.error:null)
  console.log(JSON.stringify(report,null,2))
  if(report.errors.length)process.exitCode=1
}
