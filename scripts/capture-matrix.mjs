// Sweep every contiguous threshold partition. These are generated wishes,
// not input templates for the solver. No EDA, firmware tools or API keys.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {parseWish} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {makeSilk} from '../src/stm32/silk.mjs'
import {decodeFrame,demonstration,asCSV,fromCSV} from '../src/capture/fw/codec.mjs'
import {profileFor} from '../src/capture/firmware.mjs'

export function sweep(){
  const all=[]
  for(let n=1;n<=8;n++)for(let low=0;low<=n;low++){
    const power=!low?'3.3 V 或 5 V':low===n?'2.5 V 快沿推挽':'前 '+low+' 路 1.8 V，后 '+(n-low)+' 路 3.3 V'
    const use=(low+n)%4
    const speed=[100,500,1000,2000][use]*1000
    const pre=[640,1024,4096,16384][(2*n+low)%4]
    const hz=[0,100,1000][(n*3+low)%3]
    const r=2+(n+low)%3
    const role=n===1?'脉宽记录仪':n===2&&low!==1?'正交编码器记录仪':n-low>=2&&low<4&&n<5?'逻辑分析仪，监听 I²C':
      low>=4&&n-low>=2?'逻辑分析仪，解码 SPI 与 I²C':'并行时序记录仪'
    all.push({n,low,speed,pre,hz,r,prompt:'做一个 '+n+' 路'+role+'，'+power+'，每路 '+speed/1e3+' kS/s，触发前后各 '+
      pre+' 点，'+(hz?'板上带 '+hz+' Hz 自检方波，':'')+'板框 R'+r+'，自动选层并优化布线。'})
  }
  return all
}

export async function measure({n,low,speed,pre,hz,r,prompt}){
  const parsed=await parseWish(prompt,{provider:'local'})
  assert.ok(parsed.intent.capture,JSON.stringify(parsed.intent))
  const {board:b,spec:s,selection,checks,bom}=plan(parsed.intent)
  const t=s.capture,q=selection.routing
  assert.deepEqual([t.channels,t.lowChannels,t.sampleHz,t.pre,t.post,t.testHz,b.cornerRadiusMm],[n,low,speed,pre,pre,hz,r])
  assert.deepEqual([...checks,...checkDesign(b,s),...checkFab(b)].filter(x=>!x.ok),[])
  const probes=b.components.filter(c=>c.kind==='line-esd')
  assert.equal(probes.length,n)
  assert.ok(b.components.every(c=>/^C\d+$/.test(c.source.lcsc)))
  const legend=makeSilk(b)
  const missing=b.components.filter(c=>!legend.get(c.ref)?.label).map(c=>c.ref)
  const files=buildEda(b),terminals=projectView(b,files).terminals
  const profile=profileFor(s),fw=coreFiles(b,s)
  assert.ok(fw['firmware/logic.html'].includes(profile.key))
  const raw=demonstration(profile)
  assert.deepEqual(fromCSV(profile,asCSV(profile,raw)),raw)
  const events=decodeFrame(profile,raw)
  assert.ok(events.length>0)
  return {prompt,channels:n,low,sampleHz:speed,points:t.frame,device:s.mcu,receivers:t.banks.map(g=>g.type),
    layers:s.layerCount,board:[b.widthMm,b.heightMm,r],unit:bom.unit,components:b.components.length,...terminals,
    signalVias:q.changes,probeVias:q.probeVias,totalMm:q.length,bends:q.bends,probeMaxMm:q.longest,
    missing,events:events.length,
    trials:selection.stack.trials.map(a=>a.q?[a.count,a.q.length,a.q.bends,a.q.probeVias]:[a.count,a.reason])}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const rows=[]
  for(const wish of sweep()){
    try{
      const row=await measure(wish)
      rows.push(row)
      console.error(wish.n,wish.low,row.device,row.layers,row.probeVias,row.missing.join(',')||'-')
    }catch(e){
      console.error(wish.n,wish.low,'FAILED',e.message)
      process.exitCode=1
    }
  }
  if(process.argv.includes('--compare')){
    const expected=JSON.parse(await readFile(new URL('../docs/matrix-18.json',import.meta.url),'utf8'))
    assert.deepEqual(rows,expected)
    console.log('已重新生成并核对 '+rows.length+' 组采样布局。')
  }else console.log(JSON.stringify(rows,null,2))
}
