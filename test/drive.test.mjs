import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {checkDesign,plan} from '../src/planner.mjs'
import {bridgeOptions,parameters,deviceFit} from '../src/drive/config.mjs'
import {terminalClearance} from '../src/drive/silk.mjs'
import {makeSilk} from '../src/stm32/silk.mjs'
import {families} from '../src/auto/catalog.mjs'
import {checkFab} from '../src/fab.mjs'
import {bringup} from '../src/bringup.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {driveEdits,driverPanel} from '../web/drive.js'
import {corePanel} from '../web/core.js'
import {request,revision,variants} from '../scripts/drive-cases.mjs'

async function derive(prompt,base){
  const parsed=await parseWish(prompt,{prior:base?.spec,isRevision:!!base})
  return {prompt,parsed,...plan(parsed.intent,base)}
}
const cache=new Map()
function get(prompt=request){
  if(!cache.has(prompt))cache.set(prompt,derive(prompt))
  return cache.get(prompt)
}
const bad=(b,v)=>checkDesign(b,v.spec).filter(c=>!c.ok)

test('调速需求从自然语言读取每轴规格和时间单位，模型不能替换堵转电流',async()=>{
  const {intent:i}=await parseWish(request)
  assert.deepEqual([i.axes,i.ppr,i.motorV,i.ratedMa,i.stallMa,i.maxRpm,i.pwmHz,i.reportMs,i.timeoutMs,i.layerCount,i.cornerRadiusMm],
    [2,60,6,300,650,120,20000,100,300,'auto',3])
  assert.equal(i.mcu,undefined)
  assert.equal(i.driver,undefined)
  assert.deepEqual(validateReply(i,request),i)
  assert.throws(()=>validateReply({...i,stallMa:400},request))
  const {intent:q}=await parseWish('展示平台，两台5伏小型有刷电机，正常0.15A，堵转0.35A，48线编码器，120rpm，调速20千赫兹，断联0.25秒停机，无反馈0.5秒停机。')
  assert.deepEqual([q.axes,q.ppr,q.motorV,q.ratedMa,q.stallMa,q.pwmHz,q.timeoutMs,q.feedbackMs],[2,48,5,150,350,20000,250,500])
})

test('危险假设和不支持的接口不能回退成普通调速板',async()=>{
  for(const text of ['做个双轴有刷电机调速板',...['使用 5V 推挽反馈','无刷三相','上电自动启动','取消常闭停机','用 CAN 总线','位置闭环','指定主控 STM32F030','电机由 USB 供电','无编码器','12 V 供电','常开回路'].map(s=>request+s)]){
    const {intent}=await parseWish(text)
    assert.ok(intent.unsupported?.length,text)
    assert.throws(()=>plan(intent))
  }
  const {intent}=await parseWish(variants[0])
  for(const edit of [{maxRpm:0},{axes:3},{motorV:7},{ratedMa:201,stallMa:200},{ppr:900,maxRpm:600},
    {stallMa:900},{reportMs:55},{feedbackMs:56},{driver:'TB6612FNG'},{budgetCny:1},{pwmHz:19999}])
    assert.throws(()=>plan({...intent,...edit}),JSON.stringify(edit))
  const light=parameters(intent)
  assert.equal(bridgeOptions({...light,ratedMa:200,stallMa:400}).filter(c=>c.eligible).length,2)
  assert.deepEqual(bridgeOptions({...light,stallMa:401}).filter(c=>c.eligible).map(c=>c.model),['TB6612FNG'])
  assert.deepEqual(families.filter(c=>!deviceFit(c,{...light,pwmHz:15000})).map(c=>c.model),['STM32F030C8T6'])
})

test('主板按两组计数器和堵转条件选型，自动比较两个真实叠层，EDA 与制造数据来自同一组焊盘',async()=>{
  const v=await get(),{board:b,spec:s,selection,checks}=v
  assert.deepEqual([s.mcu,s.drive.driver,s.layerCount,b.cornerRadiusMm],['STM32F103C8T6','TB6612FNG',4,3])
  assert.deepEqual(s.drive.encoderTimers,[2,4])
  assert.deepEqual([s.drive.maxEdgesPerS,s.drive.top,s.drive.cpr],[480,3199,240])
  assert.equal(terminalClearance(b),undefined)
  assert.ok([...checks,...checkFab(b)].every(c=>c.ok))
  assert.equal(selection.candidates.filter(c=>c.state==='selected').length,1)
  assert.equal(selection.drivers.filter(c=>c.selected).length,1)
  assert.match(selection.drivers.find(c=>!c.selected).reason,/堵转/)
  assert.ok(selection.stack.trials.length===2&&selection.stack.trials.every(o=>o.q?.length>0))
  assert.ok(selection.routing.placements>=6&&selection.routing.routed>=2)
  for(const trial of selection.stack.trials){
    const rows=trial.variants
    assert.deepEqual(rows.map(v=>v.controls).sort(),[0,1,2,3,4,5])
    assert.equal(rows.find(v=>v.selected).score,Math.min(...rows.filter(v=>!v.failed).map(v=>v.score)))
  }
  assert.ok(b.components.every(c=>c.source.lcsc&&c.source.mpn))
  assert.equal(b.vias.some(p=>/^(VM(_IN)?|M[AB][12])$/.test(p.net)),false)
  const view=projectView(b,buildEda(b))
  assert.deepEqual(view.terminals,{pins:250,nc:22,nets:46})
  const silk=makeSilk(b)
  assert.ok(b.components.every(c=>silk.get(c.ref).paths.length&&silk.get(c.ref).label))
  for(const net of ['MA1','MA2','MB1','MB2']){
    const power=b.traces.filter(t=>t.net===net)
    assert.ok(power.some(t=>t.width>=.8)&&power.every(t=>t.layer==='top'&&t.width>=.4))
  }
  const left=b.components.find(c=>c.ref==='U11').x
  for(const k of [1,2]){
    const points=id=>b.traces.find(t=>t.net===id+k&&t.width===.8).points
    assert.deepEqual(points('MA').map(([x,y])=>[left*2-x,y]),points('MB'))
  }
})

test('同一功能族可组合两种驱动和两档主控，控制脚、供电和 PWM 代码同步派生',async()=>{
  for(const [i,prompt]of variants.entries()){
    const v=await get(prompt),b=v.board,s=v.spec
    const files=bringup(b,s)
    assert.equal(s.mcu,i===1?'STM32F103C8T6':'STM32F030C8T6')
    assert.equal(s.drive.driver,i===2?'TB6612FNG':'DRV8833PWR')
    assert.equal(s.layerCount,i===2?2:4)
    assert.equal(!!b.components.find(c=>c.ref==='J16'),s.drive.axes===2)
    assert.ok([...checkDesign(b,s),...checkFab(b)].every(c=>c.ok))
    assert.equal(projectView(b,buildEda(b)).terminals.pins,b.components.reduce((sum,c)=>sum+c.pads.length,0))
    assert.match(files['firmware/board.h'],new RegExp('#define AXES '+s.drive.axes+'u'))
    assert.match(files['firmware/board.h'],new RegExp('#define SEPARATE_PWM '+Number(i===2)+'u'))
    for(const [pin,f] of Object.entries(b.stm32.pinout)){
      if(['DRIVE_GO','ARM_CLK','PERMIT'].includes(f.net))
        assert.ok(files['firmware/board.h'].includes('#define PIN_'+f.net+' '+pin.slice(2)+'u /* '+pin+' */'))
    }
    assert.match(files['assembly-check.csv'],/C45.+负极带/)
    assert.match(files['pinout.csv'],/浮动负载/)
    assert.match(files['firmware/BUILD.md'],/默认映像禁用驱动/)
    assert.match(files['firmware/drive.py'],/CONFIG_ID = /)
  }
})

test('调速改版继承全部铜线和过孔，时序、程序及图纸随需求更新',async()=>{
  const v=await get(),before=structuredClone(v)
  const next=await derive(revision,v)
  const d=next.spec.drive
  assert.deepEqual([d.maxRpm,d.timeoutMs,d.reportMs],[90,200,50])
  assert.ok(next.selection.routing.reused)
  for(const k of ['traces','vias'])assert.deepEqual(next.board[k],v.board[k].map(t=>({...t,locked:true})))
  assert.deepEqual(next.board.components,v.board.components)
  assert.deepEqual(v,before)
  const files=bringup(next.board,next.spec)
  assert.match(files['firmware/board.h'],/#define MAX_RPM 90u/)
  assert.match(files['firmware/board.h'],/#define TIMEOUT_MS 200u/)
  assert.notEqual(files['firmware/drive.py'],bringup(v.board,v.spec)['firmware/drive.py'])
  const page='WishPCB/sch/Schematic1/P1.esch2'
  assert.match(buildEda(next.board)[page],/90 rpm/)
  assert.ok(checkDesign(next.board,next.spec,v.board).every(c=>c.ok))
  const retry=await derive('板框四角改为 R2，保留全部走线。',next)
  assert.equal(retry.board.cornerRadiusMm,2)
  assert.deepEqual(retry.board.traces,next.board.traces)
})

test('原单轴板改双轴或加重负载时真正重选，原板不可就地改写，锁线冲突需明确报告',async()=>{
  const v=await get(variants[0]),before=structuredClone(v)
  const dual=await derive('改为两轴有刷直流独立闭环，保留板框。',v)
  assert.equal(dual.spec.drive.axes,2)
  assert.notEqual(dual.spec.mcu,v.spec.mcu)
  assert.equal(dual.spec.widthMm,v.spec.widthMm)
  assert.deepEqual(dual.board.holes,v.board.holes)
  assert.ok(dual.board.components.some(c=>c.ref==='J16'))
  const update='每轴额定 300 mA、堵转 650 mA，保留板框。'
  const heavier=await derive(update,v)
  assert.equal(heavier.spec.mcu,v.spec.mcu)
  assert.equal(heavier.spec.drive.driver,'TB6612FNG')
  assert.ok(heavier.board.traces.some(n=>v.board.traces.some(p=>p.id===n.id)))
  await assert.rejects(derive(update+'锁定全部走线。',v),/锁线|锁定/)
  await assert.rejects(derive(update+'锁定 U11。',v),/锁线|锁定/)
  assert.deepEqual(v,before)
})

test('独立检查能检出未接功率地、回路短接、输出变细、驱动换错与端子注记压焊盘',async()=>{
  const v=await get()
  for(const edit of [
    b=>{b.vias=b.vias.filter(p=>p.edge!=='GND|U11.3')},
    b=>{b.components.find(c=>c.ref==='U12').pads[5].net='3V3'},
    b=>{b.traces.find(t=>t.net==='MA1'&&t.width===.8).width=.18},
    b=>{b.components.find(c=>c.ref==='U11').source.mpn='wrong'}
  ]){const b=structuredClone(v.board);edit(b);assert.ok(bad(b,v).length)}
  const b=structuredClone(v.board),stop=b.components.find(c=>c.ref==='J13')
  const p=b.components.find(c=>c.ref==='R44').pads[1]
  p.x=stop.x;p.y=stop.y-5.38
  assert.match(terminalClearance(b),/R44/)
})

test('运动工程显示实际驱动、控制网络和独立动力，快捷改版均可识别',async()=>{
  for(const v of [await get(),await get(variants[0])]){
    const card=corePanel(v,'DRIVE_GO')
    assert.match(card,/data-net="DRIVE_GO"/)
    assert.match(card,/115200 8N1/)
    assert.match(card,/J14 动力/)
    assert.doesNotMatch(card,/唯一供电|9600 8N1|温湿度/)
    assert.match(driverPanel(v.selection),/每轴负载/)
    for(const [,text] of driveEdits(v.spec)){
      const {intent}=await parseWish(text,{prior:v.spec,isRevision:true})
      assert.ok(!intent.unsupported,text)
    }
  }
})

test('外部模型收到运动需求字段和本轮原文，改版不传父版，改错堵转电流会被拒绝',async()=>{
  const prior={drive:{},privateNote:'DO_NOT_SEND'}
  const calls=[]
  let reply
  const env={OPENAI_API_KEY:'dummy-for-test',OPENAI_MODEL:'mock'}
  const fetchImpl=async(url,opts)=>{
    calls.push(JSON.parse(opts.body))
    return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(reply)}}]})}
  }
  const external={provider:'openai',env,fetchImpl}
  reply=(await parseWish(request)).intent
  const first=await parseWish(request,external)
  assert.deepEqual(first.intent,reply)
  assert.equal(calls[0].messages[1].content,request)
  for(const field of ['axes','stallMa','ppr','feedbackMs','pwmHz','drive=true'])assert.ok(calls[0].messages[0].content.includes(field))
  reply={...reply,stallMa:350}
  await assert.rejects(parseWish(request,external),/字段规范/)
  reply=(await parseWish(revision,{prior,isRevision:true})).intent
  assert.deepEqual((await parseWish(revision,{...external,prior,isRevision:true})).intent,reply)
  assert.match(calls.at(-1).messages[0].content,/lockRoutes=true/)
  assert.ok(!JSON.stringify(calls).includes('DO_NOT_SEND'))
  await assert.rejects(parseWish('做个双轴有刷闭环调速板',external),/调速板还需要/)
  assert.equal(calls.length,3)
})
