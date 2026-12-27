import test from 'node:test'
import {createHash}from 'node:crypto'
import {inspectionPage}from '../src/eda/review.mjs'
import assert from 'node:assert/strict'
import {cases} from '../scripts/surface-cases.mjs'
import {combinations} from '../scripts/surface-matrix.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {understand} from '../src/requirements.mjs'
import {families} from '../src/auto/catalog.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {allocate} from '../src/console/resources.mjs'
import {parameters,options,surfaceSpec} from '../src/console/config.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {channelMap} from '../src/console/kit.mjs'
import {corePanel} from '../web/core.js'
import {cardData} from '../web/examples.js'
import {surfaceEdits,outlinePreview} from '../web/surface.js'

const parse=async(prompt,prior)=>(await parseWish(prompt,{provider:'local',prior,isRevision:!!prior})).intent
const quick={auto:true,surface:true,layerCount:4,tidy:false}
const st=families.filter(d=>d.family==='st')
const built=new Map()
function board(name){
  if(!built.has(name))built.set(name,plan({...cases[name].intent,...quick}))
  return built.get(name)
}
test('独立提取验收需求，禁止模型替换参数或加入执行字段',async()=>{
  for(const [k,{prompt,intent,parent}] of Object.entries(cases)){
    const previous=parent?{surface:cases[parent].intent}:undefined
    assert.deepEqual(await parse(prompt,previous),intent,k)
    assert.deepEqual(validateReply(intent,prompt,!!parent,previous),intent)
    for(const bad of [{mcu:'STM32F103C8T6'},{logicOutputs:45},{shell:'false'},{auto:false},{path:'demo'}])
      assert.throws(()=>validateReply({...intent,...bad},prompt,!!parent,previous))
  }
})
test('未编入示例的表达能区分每路、总数、额外旋钮、按键和不同端点',async()=>{
  for(const [prompt,expected] of [
    ['我要一个六键带灯的电脑控制面板，USB 串口，每个按键都带一盏灯。',{keys:6,indicators:6,host:'serial'}],
    ['做一台音乐控制器，10个旋钮，其中8路音量，另两个是总音量和交叉淡化，USB MIDI。',{knobs:10,master:true,crossfade:true,host:'midi'}],
    ['四路混音控制台，每条音轨能调音量和切换静音，看灯就知道状态。另要总音量。',{knobs:5,keys:4,master:true,indicators:4}],
    ['想要12个带灯按键，能发音符，连编曲软件，首个音符是48，每键对应一个音符。',{keys:12,indicators:12,noteBase:48}],
    ['给我测试8根线是否通，灯亮表示接通，USB连接电脑自动记录。',{contacts:8,indicators:8}],
    ['3路干接点联动控制板，每个干接点对应一路逻辑输出和一个指示灯，独立供电。',{contacts:3,logicOutputs:3,indicators:3,host:'none'}],
    ['做8路0-3.3V模拟量输入，4路模拟量输出，12位，USB接口，100ms读一次数据。',{analogInputs:8,analogOutputs:4,reportMs:100}],
    ['给音乐工作站做4个旋钮和4键，板框 15 cm × 11 cm，预算90元。',{knobs:4,keys:4,widthMm:150,heightMm:110,budgetCny:90}]
  ]){
    const v=await parse(prompt)
    assert.equal(v.surface,true,prompt)
    for(const [k,n]of Object.entries(expected))assert.equal(v[k],n,prompt+' '+k)
    parameters(v)
  }
})
test('超量程、额外外设、不匹配的用途和互斥条件不会只执行部分需求',async()=>{
  const head='做四路旋钮板，连电脑。'
  for(const req of ['同时带耳机输出','做音频处理','霍尔传感器','需要继电器','直接接24伏','USB HID','锂电池供电',
    '正弦波输出','要求16位ADC','0至5V输出','驱动喇叭','要接DMX512','带SPI接口','每路12V输入','3.3V和5V逻辑电平转换']){
    const v=await parse(head+req)
    assert.ok(v.unsupported?.length,req)
    assert.throws(()=>plan(v))
  }
  const v=await parse('四路模拟输入，0-24V，电压窗口在2.8到3.1V亮灯，USB供电')
  assert.ok(v.unsupported?.length)
  for(const bad of [{knobs:11},{keys:13},{host:'none',analogOutputs:1},{knobs:8,analogInputs:3},
    {keys:1,keyMode:'radio'},{keys:2,keyMode:'pulse'},{keys:8,host:'midi',noteBase:123,keyMode:'momentary'},
    {contacts:8,logicOutputs:8,idleMs:300},{contacts:2,independent:true},{logicOutputs:3,idleMs:100},
    {analogInputs:3,indicators:3,windowLowMv:100,windowHighMv:40},{knobs:4,pitchMm:15},
    {keys:4,uart:2},{keys:2,layerCount:6},{keys:3,widthMm:61},{keys:2,budgetCny:.1}]){
    assert.throws(()=>plan({...quick,...bad}),JSON.stringify(bad))
  }
})
test('改版区分增量、目标总数、场景和通道键，拒绝含糊的总路数',async()=>{
  const old={surface:{...cases.studio.intent,knobs:6,keys:4,indicators:4,scenes:2}}
  for(const [p,expected] of [
    ['增加2个按键',{keys:6}],['按键改为2个',{keys:2}],['减少一个旋钮',{knobs:5}],
    ['再加两路',{knobs:8,keys:6,indicators:6}],['增加一个场景键',{scenes:3}],
    ['场景键改为一个',{scenes:1}],['把通道数改成三路，锁定J11',{knobs:5,keys:3,indicators:3,lockRefs:['J11']}],
    ['不要交叉淡化',{crossfade:false,knobs:5}]
  ])assert.deepEqual(await parse(p,old),{auto:true,surface:true,...expected},p)
  assert.ok((await parse('再加两路',{surface:cases.rack.intent})).unsupported)
  assert.ok((await parse('去掉9个按钮',old)).unsupported)
})

test('资源分配用有效引脚，受限 GPIO 只做输入，候选按冲突与存储需求变化',()=>{
  const {cornerRadiusMm,...ask}=cases.studio.intent
  const r=parameters(ask)
  assert.throws(()=>allocate(st[0],r),/PA2/)
  assert.equal(allocate(st[0],{...r,din:false}).adc,10)
  assert.equal(allocate(st[1],r).instrument,3)
  assert.throws(()=>allocate(st[1],{...r,flashKB:96}))
  assert.equal(surfaceSpec({...r,flashKB:96},st[2],4,{cornerRadiusMm},options(r)[0]).mcu,'STM32F103CBT6')
  const all=[...combinations()]
  assert.equal(all.length,new Set(all.map(x=>JSON.stringify(x))).size)
  assert.ok(all.length>=438)
  for(const c of all){
    const t=parameters({...quick,...c,tidy:true})
    for(const pose of options(t)){
      const {pins,banks,io,devices}=allocate(st[2],t,pose)
      assert.equal(new Set(pins.map(p=>p.pin)).size,pins.length)
      assert.equal(new Set(devices.map(p=>p.address)).size,devices.length)
      assert.equal(new Set(io.map(p=>p.net)).size,io.length)
      for(const e of io){
        if(e.pin?.startsWith('PC'))assert.ok(e.input&&e.type==='recall')
        if(e.bank)assert.equal(banks.find(b=>b.ref===e.bank).signals[e.bit],e.net)
        if(e.type==='logic')assert.ok(e.pin)
      }
    }
  }
})
test('实时预览给出暂选主控、配额和板框，预算冲突不留旧方案',async()=>{
  const result=await understand(cases.studio.prompt)
  assert.equal(result.layout.model,'STM32F103C8T6')
  assert.equal(result.layout.radius,3)
  assert.equal(result.layout.parts.filter(c=>c.kind==='pot').length,10)
  assert.equal(result.layout.banks,2)
  assert.match(outlinePreview(result.layout),/<svg/)
  const invalid=await understand(cases.studio.prompt.replace('220 元','6 元'))
  assert.match(invalid.issue,/预算/)
  assert.equal(invalid.layout,undefined)
})

test('实布音乐控制板回读全部焊盘，旋钮、场景、两路收发口和映射分别可追溯',()=>{
  const v=board('studio')
  const {board:b,spec:s,checks,selection}=v
  const t=s.surface
  assert.equal(s.mcu,'STM32F103C8T6')
  assert.equal(t.io.length,34)
  assert.equal(t.instrument,3)
  assert.equal(t.banks.length,2)
  assert.ok(checks.every(c=>c.ok))
  assert.equal(selection.candidates.length,families.length)
  const {terminals}=projectView(b,buildEda(b))
  assert.equal(terminals.pins,b.components.reduce((n,c)=>n+c.pads.length,0))
  assert.ok(terminals.nets>90&&terminals.nc>0)
  const parts=new Map(b.components.map(c=>[c.ref,c]))
  assert.equal(parts.get('U9').source.mpn,'CH345T')
  assert.equal(parts.get('J11').pads[3].net,'MIDI_4')
  assert.equal(parts.get('J11').pads[4].net,'MIDI_5')
  assert.equal(parts.get('U13').pads[3].net,'RX1')
  assert.equal(parts.get('RV10').x-parts.get('RV1').x,9*20)
  assert.equal(t.pins.find(p=>p.net==='EXT_TX').pin,'PB10')
  const rows=channelMap(b,t)
  for(const r of rows.filter(r=>/^U1[12]\./.test(r[4])))
    assert.equal(r[6],/键|触点/.test(r[0])?'开关输入':'低电平点亮')
  assert.deepEqual(rows.find(r=>r[0]==='总音量').slice(-2),['CC7','CC7'])
  assert.deepEqual(rows.find(r=>r[0]==='交叉淡化').slice(-2),['CC8','—'])
  const files=coreFiles(b,s)
  assert.match(files['firmware/board.h'],/#define INSTRUMENT_USART 3u/)
  assert.match(files['firmware/board.h'],/\.hold=1500u/)
  assert.equal(files['firmware/console.py'],undefined)
  assert.match(files['pinout.csv'],/MIDI_5/)
  assert.match(files['assembly-check.csv'],/PTV09A/)
  assert.match(corePanel(v,''),/CC8/)
  for(const pattern of [/USB MIDI/,/接管/,/旋钮/])assert.match(cardData(v).features.join(' / '),pattern)
})
test('改保存时间和 MIDI 通道后复用原走线及过孔，父版和锁定均不漂移',async()=>{
  const base=board('studio')
  const before=structuredClone(base.board)
  const edit=await parse(cases.recall.prompt,base.spec)
  const updated=plan(edit,base)
  const t=updated.spec.surface
  assert.equal(t.midiChannel,3)
  assert.equal(t.holdMs,2000)
  assert.equal(updated.selection.routing.reused,true)
  assert.deepEqual(updated.board.traces.map(t=>({...t,locked:true})),base.board.traces.map(t=>({...t,locked:true})))
  assert.deepEqual(updated.board.vias,base.board.vias.map(t=>({...t,locked:true})))
  assert.deepEqual(base.board,before)
  assert.ok(updated.board.components.find(c=>c.ref==='RV1').locked)
  assert.ok(updated.checks.every(c=>c.ok))
  const cfg=coreFiles(updated.board,updated.spec)['firmware/board.h']
  assert.match(cfg,/\.channel=3u/)
  assert.match(cfg,/\.hold=2000u/)
  assert.throws(()=>plan({...quick,widthMm:250},updated),/保留板框/)
  assert.throws(()=>plan({...quick,lockRefs:['RV99']},updated),/RV99/)
})
test('混合信号卡的输出由电脑设置，触点、模拟采集、输出和接线逐个复核',()=>{
  const {board:b,spec:s,checks}=board('rack')
  const t=s.surface
  assert.ok(checks.every(c=>c.ok))
  assert.equal(t.adc,4)
  assert.deepEqual([t.contacts,t.logicOutputs,t.analogOutputs,t.independent,t.idleMs],[8,8,4,true,500])
  assert.equal(b.components.find(c=>c.ref==='U15').source.mpn,'MCP4728-E/UN')
  assert.ok(t.io.filter(e=>e.type==='logic').every(e=>e.pin))
  const files=coreFiles(b,s)
  for(const net of ['SENSE8','BIT8','DAC4','AIN3'])assert.match(files['channel-map.csv'],new RegExp(net))
  assert.match(files['firmware/console.py'],/INDEPENDENT, LOGIC, IDLE = True, 8, 500/)
  assert.match(files['firmware/board.h'],/\.independent=1u/)
  assert.match(files['firmware/board.h'],/\.idle_ms=500u/)
  assert.match(files['channel-map.csv'],/电脑 D 8/)
  assert.match(corePanel(board('rack'),''),/断联清零/)
  const names=new Set(cardData(board('rack')).parts.map(([ref])=>ref))
  assert.ok(names.has('U15')&&names.has('U11'))
  assert.equal(projectView(b,buildEda(b)).terminals.pins,b.components.reduce((n,c)=>n+c.pads.length,0))
})
test('交换接头、篡改分配、掉铜或移动焊盘都会在本地检查报错',()=>{
  const {board:b,spec:s}=board('rack')
  for(const change of [
    b=>b.components.find(c=>c.ref==='J20').pads.reverse(),
    b=>b.components.find(c=>c.ref==='U15').pads[0].net='GND',
    b=>b.components.find(c=>c.ref==='J50').pads[0].x+=1.1,
    b=>{b.traces=b.traces.filter(t=>t.net!=='BIT8')}
  ]){
    const copy=structuredClone(b)
    change(copy)
    assert.ok(checkDesign(copy,s).some(c=>!c.ok))
  }
  const spec=structuredClone(s)
  spec.surface.io[0].bank='U19'
  assert.equal(checkDesign(b,spec)[0].ok,false)
})
test('场景、电压窗口、独立输出和音符位置不会串到其它工程',async()=>{
  const ped=board('pedal'),mask=board('window')
  assert.equal(ped.spec.surface.keys,0)
  const rows=channelMap(ped.board,ped.spec.surface)
  assert.deepEqual(rows.find(r=>r[2]==='J35').slice(-2),['Note 53','Note 53'])
  const files=coreFiles(mask.board,mask.spec)
  assert.match(files['firmware/board.h'],/\.low_mv=2800u/)
  assert.match(files['firmware/board.h'],/\.high_mv=3100u/)
  assert.match(files['firmware/console.py'],/WINDOW = True/)
  assert.ok(!mask.board.components.some(c=>c.ref==='U15'||c.ref==='U4'))
  for(const v of [ped,mask,board('studio'),board('rack')]){
    for(const [,prompt]of surfaceEdits(v.spec.surface)){
      const edit=await parse(prompt,v.spec)
      assert.equal(edit.unsupported,undefined,prompt)
      assert.equal(edit.surface,true,prompt)
    }
  }
})

test('工程缩写按端口类别拆分，未知带电输入不能降级为开关触点',async()=>{
  const t=await parse('USB I/O 测试卡，4AI + 4AO + 8DI + 8DO，DI 为常开干接点，DO 由电脑独立控制，8个输入状态灯，50ms 上传。信号 0~3.3V。')
  assert.deepEqual([t.analogInputs,t.analogOutputs,t.contacts,t.logicOutputs,t.indicators,t.independent,t.reportMs],[4,4,8,8,8,true,50])
  const short=await parse('USB IO板8DI8DO，DI接开关，DO是3.3V逻辑，电脑控制。')
  assert.deepEqual([short.contacts,short.logicOutputs,short.independent],[8,8,true])
  for(const d of ['8DI 8DO USB测试板','8DI 4DO 24V继电器板','电脑控制 4AI 4AO，输出±10V']){
    assert.ok((await parse(d)).unsupported?.length)
  }
})
test('成组输入改变数量、顺序和数字写法后，完整功能约束仍一致',async()=>{
  const {checkWords}=await import('../scripts/surface-language.mjs')
  for(const req of combinations())for(const style of [0,1])await checkWords(req,style)
})

test('离线联查从工程构建两张图，保留网络和引脚映射，需求始终是文本',()=>{
  const v={...board('bench'),id:'v1-112233445566',prompt:'电压工装 </details><script>不执行</script>\n中文 & Ω'}
  const files=buildEda(v.board)
  const html=inspectionPage(v,files)
  const scripts=[...html.matchAll(/<script>([\s\S]+?)<\/script>/g)]
  assert.equal(scripts.length,1)
  const hash=createHash('sha256').update(scripts[0][1]).digest('base64')
  assert.ok(html.includes("script-src 'sha256-"+hash+"'"))
  assert.match(html,/&#60;script&#62;不执行&#60;\/script&#62;/)
  assert.ok(!html.includes('src="http'))
  assert.equal([...html.matchAll(/<svg /g)].length,2)
  const [page,layout]=html.split('<section id="layout">')
  for(const view of [page,layout]){
    for(const c of v.board.components)assert.ok(view.includes('data-ref="'+c.ref+'"'))
    for(const net of new Set(v.board.components.flatMap(c=>c.pads.map(p=>p.net)).filter(Boolean)))
      assert.ok(view.includes('data-net="'+net+'"'),net)
  }
})

test('按钻径和圆角内移四个安装孔，点到圆角的净空保留，改版锁定原孔位',async()=>{
  const {mountingDrills,cornerInset}=await import('../src/stm32/mechanics.mjs')
  const {edgeDistance}=await import('../src/outline.mjs')
  for(const drill of mountingDrills){
    let last=0
    for(let i=0;i<=600;i++){
      const radius=i/100
      const q=cornerInset(drill,radius)
      assert.ok(Number.isInteger(q*8)&&q>=last)
      last=q
      const board={cornerRadiusMm:radius,widthMm:154,heightMm:74}
      for(const x of [q,154-q])for(const y of [q,74-q])
        assert.ok(edgeDistance(board,x,y)-drill/2-.93>=.32-1e-7)
    }
  }
  const pose={host:'serial',analogInputs:3,analogOutputs:2,contacts:5,logicOutputs:6,indicators:5,
    independent:true,idleMs:750,reportMs:80}
  const argument={...quick,...pose,cornerRadiusMm:4}
  const draft=plan(argument)
  assert.deepEqual(draft.board.holes.map(h=>h.x),[3.125,150.875,3.125,150.875])
  assert.ok(draft.checks.every(c=>c.ok))
  const relaxed=plan({auto:true,surface:true,cornerRadiusMm:2,lockRoutes:true},draft)
  assert.deepEqual(relaxed.board.holes,draft.board.holes)
  assert.deepEqual(relaxed.spec.requirements,draft.spec.requirements)
  assert.throws(()=>plan({auto:true,surface:true,cornerRadiusMm:6},draft),/安装孔|孔位/)
  const plain=board('dimmer')
  assert.equal(plain.board.holes[0].x,3)
  assert.throws(()=>plan({auto:true,surface:true,cornerRadiusMm:4},plain),/安装孔|孔位/)
})
