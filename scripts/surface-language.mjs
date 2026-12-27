// Render demand combinations in more than one writing style. The parser
// is only given the sentence. The expected requests come from independent
// parameter vectors and are never selected by matching the generated text.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {combinations} from './surface-matrix.mjs'
import {parseWish} from '../src/intent.mjs'
import {parameters} from '../src/console/config.mjs'

const digits=['零','一','两','三','四','五','六','七','八','九','十','十一','十二']
export function sentence(r,variant=0){
  const cn=variant%2
  const n=x=>cn?digits[x]:x
  const name=r.host==='midi'?'音乐软件操作面板':r.host==='none'?'独立运行的控制面板':'接电脑的工位操作面板'
  const knobs=(r.knobs??0)-Number(!!r.master)-Number(!!r.crossfade)
  const items=[]
  if(knobs)items.push(n(knobs)+(cn?'个旋钮':'只电位器'))
  if(r.keys)items.push(n(r.keys)+(cn?'个按键':'个按钮'))
  if(r.contacts)items.push(n(r.contacts)+(cn?'路干接点':'路常开触点'))
  if(r.indicators)items.push(n(r.indicators)+(cn?'盏状态灯':'个指示灯'))
  if(r.analogInputs)items.push(n(r.analogInputs)+(cn?'路模拟量输入':'路模拟电压输入'))
  if(r.analogOutputs)items.push(n(r.analogOutputs)+(cn?'路电压输出':'路模拟输出'))
  if(r.logicOutputs)items.push(n(r.logicOutputs)+(cn?'路逻辑输出':'路数字输出'))
  if(r.master)items.push('另有总音量')
  if(r.crossfade)items.push('加交叉淡化')
  if(r.scenes)items.push(n(r.scenes)+(cn?'组预设':'个场景键'))
  if(r.pickup)items.push('回写后等到旋钮到位才接管')
  if(r.din)items.push('独立外接合成器')
  if(r.keyMode)items.push(({momentary:'松开时停止',first:'抢答先按锁定',radio:'互斥选择',pulse:'脉冲宽度'+r.pulseMs+'ms'})[r.keyMode])
  if(r.noteBase!==undefined)items.push('触发音符，从'+r.noteBase+'号起')
  if(r.windowLowMv!==undefined)items.push('电压窗口'+r.windowLowMv+'至'+r.windowHighMv+'毫伏')
  if(r.independent)items.push('逻辑输出由电脑独立控制')
  if(r.idleMs)items.push('通信断联'+r.idleMs+'毫秒清零输出')
  if(r.reportMs)items.push('每'+r.reportMs+'毫秒上报')
  if(r.flashKB)items.push('程序空间至少'+r.flashKB+'KB')
  return '做一个'+name+'，'+(cn?items.reverse():items).join(cn?'，':'、')+'。'
}
export async function checkWords(r,style){
  const text=sentence(r,style)
  const {intent}=await parseWish(text,{provider:'local'})
  const actual=parameters(intent)
  const expected=parameters({auto:true,surface:true,...r})
  for(const k of new Set([...Object.keys(expected),...Object.keys(actual)]))
    assert.equal(actual[k],expected[k],k+' 得到 '+actual[k]+'，期望 '+expected[k])
  return text
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let pass=0,fail=0
  for(const [i,r]of [...combinations()].entries())for(const style of [0,1]){
    try{await checkWords(r,style);pass++}
    catch(e){fail++;console.log(i,style,sentence(r,style),e.message.split('\n')[0])}
  }
  console.log(JSON.stringify({pass,fail,synthetic:true}))
  if(fail)process.exitCode=1
}
