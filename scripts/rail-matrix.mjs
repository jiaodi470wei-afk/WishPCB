// Local design sweeps complement the editor-checked samples in rail-19.json.
// Every row starts with a sentence. Do not silently skip an unsuccessful row.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {parseWish} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {makeSilk} from '../src/stm32/silk.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {meterProfile} from '../src/rail/firmware.mjs'
import {simulated,unpackLog,packLog} from '../src/rail/fw/codec.mjs'
import {pathDrop} from '../src/rail/resources.mjs'

export function sweep(){
  const rows=[]
  const rails=['0.8V/20mA','1V8/70mA','3V3/360mA','5V/1A','12V/2A','1.1V/450mA','4.2V/1.4A','15V/900mA']
  for(let n=1;n<=8;n++){
    const text=Array.from({length:n},(_,i)=>rails[(i+n+1)%8]).join('、')
    const r=2+n%4
    // A nearly full independent record in each of two alternating slots.
    const pre=Math.floor(14800/(8+4*n))-1-25
    const list=[
      '维修台用'+n+'路直流电流表，每路 3.3V / '+(n*45)+'mA。优先考虑低成本，每100毫秒更新一次，只做实时监控，不要启动键、状态灯和故障灯，双层板。',
      '看'+n+'路电源轨的电流和电压，'+text+'。每秒更新20次，分流和铜线合计压降不超过45mV，低损耗优先，保存触发前后各500ms，自动选层。',
      '样机功耗测量 '+n+' 路，全部 5V / 800mA。电压步进1.5mV，电流步进50µA，分辨率优先。每秒整组更新20次，触发前3秒和后2秒，欠压阈值85%，过流阈值95%，四层。',
      '直流功率记录仪，'+text+'。25Hz，触发前'+(pre*40)+'毫秒，触发后1秒。每路有故障灯，不要启动键。四层。'
    ]
    for(const [group,brief] of list.entries())rows.push({n,group,r,prompt:brief+'共地，板框 R'+r+' 圆角，优化布局布线。'})
  }
  return rows
}
export async function measure({n,group,r,prompt}){
  const {intent}=await parseWish(prompt,{provider:'local'})
  assert.ok(intent.meter&&!intent.mcu,JSON.stringify(intent))
  const {board:b,spec:s,selection,checks,bom}=plan(intent)
  const t=s.meter,q=selection.routing
  assert.deepEqual([t.channels,b.cornerRadiusMm,t.rate,t.record],[n,r,[10,20,20,25][group],group!==0])
  assert.deepEqual([...checks,...checkDesign(b,s),...checkFab(b)].filter(k=>!k.ok),[])
  assert.ok(b.components.every(c=>/^C\d+$/.test(c.source.lcsc)))
  assert.equal(q.kelvinVias,0)
  assert.equal(q.forceTracks,n*2)
  if(group===1)assert.ok(t.io.every(c=>pathDrop(c)<=45))
  if(group===2)assert.ok(t.io.every(c=>c.stepUa<=50&&c.busUv<=1500))
  if(group===3)assert.ok(t.bytes>20*1024)
  const silk=makeSilk(b),docs=buildEda(b),p=meterProfile(s)
  const {frames,trigger}=simulated(p)
  const file=packLog(frames,p,true,trigger)
  assert.equal(unpackLog(file,p).trigger,trigger)
  assert.ok(coreFiles(b,s)['firmware/rail.html'].includes(p.key))
  return {prompt,n,group,chip:s.mcu,store:t.memory,rate:t.rate,frames:t.frames,
    choices:t.io.map(e=>[e.type,e.mOhm]),size:[s.widthMm,s.heightMm,r],layers:s.layerCount,unit:bom.unit,
    parts:b.components.length,...projectView(b,docs).terminals,totalMm:q.length,changes:q.changes,bends:q.bends,sharp:q.sharp,
    senseVias:q.kelvinVias,senseMaxMm:q.longest,missing:b.components.filter(c=>!silk.get(c.ref)?.label).map(c=>c.ref)}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const rows=[]
  for(const choice of sweep()){
    try{
      const row=await measure(choice)
      rows.push(row)
      console.error(row.n,row.group,row.chip,row.layers,row.changes,row.missing.join(',')||'-')
    }catch(e){
      process.exitCode=1
      console.error(choice.n,choice.group,'FAILED',e.message)
    }
  }
  if(process.argv.includes('--compare')){
    assert.deepEqual(rows,JSON.parse(await readFile(new URL('../docs/rail-matrix-19.json',import.meta.url),'utf8')))
    console.log('已从需求复算 '+rows.length+' 种功耗测量设计。未调用原生编辑器。')
  }else console.log(JSON.stringify(rows,null,2))
}
