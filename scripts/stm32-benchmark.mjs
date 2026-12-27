// Reproducible offline harness. No account, model, manufacturing service or
// EDA session is used. --matrix adds 300 seeded composition and routing checks.
import {readFile} from 'node:fs/promises'
import {plan} from '../src/planner.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {devices} from '../src/stm32/catalog.mjs'
import {mountingDrills} from '../src/stm32/mechanics.mjs'
import {checkFab} from '../src/fab.mjs'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

const ui=await readFile(new URL('../web/app.js',import.meta.url),'utf8')
const presets=Array.from(ui.matchAll(/\['(STM32 核心板|低成本 STM32|多接口 STM32|STM32 温度记录|极简 STM32)','(.*?)'\]/g),m=>m[2])
assert.equal(presets.length,5)
export const examples=[
  {name:'core',prompt:presets[0]},
  {name:'economy',prompt:presets[1]},
  {name:'expansion',prompt:presets[2]},
  {name:'locked',parent:'core',prompt:'锁定 U1 和 J2，锁定所有走线，增加一路 PWM 输出，板框四角改成 R3 mm。'},
  {name:'dense',prompt:'做一块紧凑的 STM32F103C8T6 最小系统板，3.3 V 直供，内部时钟，保留 SWD，不要串口，I2C、SPI2，4 路 ADC、4 路 PWM、12 个 GPIO，用户按键和 LED。'},
  {name:'logger',prompt:presets[3]},
  {name:'longer',parent:'logger',prompt:'锁定 U1、J2 和所有走线，将保存时间改为 14 天。'},
  {name:'spi1',prompt:'STM32，72 MHz，两路串口和 SPI1，4 路 ADC，4 路 PWM，8 个 GPIO，5 V。'},
  {name:'full',prompt:'STM32 温度记录板，128 KB Flash，5 V 输入，72 MHz，两个串口，SPI、I2C、4 路 PWM、4 路 ADC、用户按键、LED 和电源灯，每 10 分钟记录一次，保存一天，65 × 50 mm。'},
  {name:'bare',prompt:presets[4]},
  {name:'north',prompt:'做一块 STM32F103C8T6 开发板，3.3 V 直供，内部时钟，双串口，SPI2，ADC 输入三路，PWM 输出四路，额外 12 个 GPIO、用户按键和状态灯，四个 Φ3.2 mm 安装孔。'}
]

export function summary(d){
  const {board,spec}=d
  const files=buildEda(board)
  const view=projectView(board,files)
  assert.ok(d.checks.every(c=>c.ok)&&checkFab(board).every(c=>c.ok))
  const pads=board.components.flatMap(c=>c.pads)
  assert.equal(view.terminals.pins,pads.length)
  const hash=key=>createHash('sha256').update(files[key]).digest('hex')
  return {mcu:spec.mcu,supply:spec.inputV,clock:spec.clock.source,mhz:spec.clock.sysMHz,
    dimensions:[board.widthMm,board.heightMm,board.cornerRadiusMm],drillMm:board.holes[0].drill,parts:board.components.length,
    pins:pads.length,smd:pads.filter(p=>p.smd).length,nets:view.terminals.nets,vias:board.vias.length,
    traces:board.traces.length,locked:board.traces.filter(t=>t.locked).length,unit:d.bom.unit,
    ...(spec.pinStrategy?{pinStrategy:spec.pinStrategy}:{}),
    ...(spec.accessories?{accessories:spec.accessories}:{}),
    schematic:hash('WishPCB/sch/Schematic1/P1.esch2'),pcbBeforePour:hash('WishPCB/pcb/PCB1.epcb2')}
}

export async function cases(){
  const cache=new Map(),results=[]
  for(const entry of examples){
    const base=cache.get(entry.parent)
    const {intent}=await parseWish(entry.prompt,{prior:base?.spec,isRevision:!!base})
    assert.deepEqual(validateReply(intent,entry.prompt,!!base,base?.spec),intent)
    const d=plan(intent,base)
    if(base)assert.equal(d.board.traces.filter(t=>t.locked).length,base.board.traces.length)
    cache.set(entry.name,d)
    results.push({...entry,...summary(d)})
  }
  return results
}

export function matrixIntent(i,rand){
  return {stm32:true,mcu:devices[i%3].model,drillMm:mountingDrills[i%mountingDrills.length],inputV:i%2===1?5:3.3,uart1:!!rand(2),uart2:!!rand(2),
    i2c:!!rand(2),spi:rand(3),gpio:[0,4,6,8,10,12][rand(6)],adc:rand(5),pwm:rand(5),userKey:!!rand(2),
    statusLed:!!rand(2),powerLed:!!rand(2),compact:!!rand(2),oscillator:rand(2)?'hse':'hsi'}
}
export function matrix(count=300){
  let seed=45
  const rand=n=>{seed=(1664525*seed+1013904223)>>>0;return Math.floor(seed/(2**32)*n)}
  const result={seed,count,passed:0,byModel:{},byDrillMm:{},failures:[]}
  for(let i=0;i<count;i++){
    const intent=matrixIntent(i,rand)
    try{
      const d=plan(intent)
      const files=buildEda(d.board)
      const {terminals}=projectView(d.board,files)
      assert.equal(d.spec.mcu,intent.mcu)
      assert.ok(d.board.holes.length===4&&d.board.holes.every(h=>h.drill===intent.drillMm))
      for(const k of ['inputV','i2c','uart1','uart2','adc','pwm','gpio','spi','userKey','statusLed','powerLed'])
        assert.equal(d.spec[k],intent[k],k)
      assert.equal(terminals.pins,d.board.components.flatMap(c=>c.pads).length)
      assert.ok(d.checks.every(c=>c.ok))
      result.byModel[d.spec.mcu]=(result.byModel[d.spec.mcu]??0)+1
      result.byDrillMm[intent.drillMm]=(result.byDrillMm[intent.drillMm]??0)+1
      result.passed++
    }catch(e){result.failures.push({i,intent,error:e.message})}
    if((i+1)%25===0)console.error('已核对',i+1,'/',count)
  }
  return result
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const result={examples:await cases()}
  if(process.argv.includes('--matrix')){
    result.matrix=matrix()
    if(result.matrix.failures.length)process.exitCode=1
  }
  console.log(JSON.stringify(result,null,2))
}
