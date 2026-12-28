import test from 'node:test'
import assert from 'node:assert/strict'
import {cases} from '../scripts/capture-cases.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {estimateCapture} from '../src/capture/plan.mjs'
import {parameters} from '../src/capture/config.mjs'
import {receiverOptions,protocolMap} from '../src/capture/resources.mjs'
import {profileFor} from '../src/capture/firmware.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {inspectionPage} from '../src/eda/review.mjs'
import {understand} from '../src/requirements.mjs'
import {corePanel,candidatePanel} from '../web/core.js'
import {analyzerChips,analyzerEdits} from '../web/capture.js'
import {outlinePreview,previewPanel} from '../web/surface.js'

const parse=async(prompt,prior)=>(await parseWish(prompt,{provider:'local',prior,isRevision:!!prior})).intent
const common={auto:true,capture:true}
const fast={...common,tidy:false,layerCount:4}
const cache=new Map()
function board(key='studio'){
  if(!cache.has(key)){
    const {intent,parent,prompt}=cases[key]
    const data=parent?plan(intent,board(parent)):plan({...intent,...fast})
    cache.set(key,{...data,prompt,id:'v1-012345abcdef',parsed:{intent}})
  }
  return cache.get(key)
}

test('自由需求与增量变更只允许用户明确提出的指标',async()=>{
  for(const [key,{prompt,intent,parent}]of Object.entries(cases)){
    const prior=parent&&board(parent).spec
    const actual=await parse(prompt,prior)
    assert.deepEqual(actual,intent,key)
    validateReply(actual,prompt,!!prior,prior)
    for(const alien of [{mcu:'STM32F103CBT6'},{path:'workspace'},{testHz:1234},{channels:99},{lowChannels:-1}])
      assert.throws(()=>validateReply({...intent,...alien},prompt,!!prior,prior))
  }
  for(const [,prompt]of analyzerChips){
    const t=await parse(prompt)
    assert.ok(t.capture&&!t.unsupported)
    assert.ok(!('mcu' in t))
  }
  const first=board()
  for(const [,prompt]of analyzerEdits(first.spec.capture))assert.ok((await parse(prompt,first.spec)).capture,prompt)
  const edit=await parse('把 UART 波特率改为 9600，锁定全部走线',first.spec)
  assert.deepEqual(parameters(edit,first).protocols,['spi','i2c','uart'])
  assert.equal(edit.uartBaud,9600)
})

test('按连续电平分配端口，支持默认推算、明示分组和模拟输入排除',async()=>{
  const requests=[
    ['逻辑分析仪，USB 5V 供电，1.8 V 4 通道 SPI，500 kS/s',4,4,{spi:[0,1,2,3]}],
    ['两路正交编码器记录仪，5V，采集键',2,0,{ab:[0,1]}],
    ['监听 SPI 时序，1.8 V 逻辑分析仪，采样深度 4K 点',4,4,{spi:[0,1,2,3]}],
    ['逻辑分析仪，4 路 1.8 V SPI，4 路 3.3 V I²C 和串口',8,4,{spi:[0,1,2,3],i2c:[4,5],uart:[6,7]}],
    ['8 路逻辑分析仪，D0-D3 1.8V SPI，D4-D5 3.3V I²C，D6-D7 5V UART',8,4,{spi:[0,1,2,3],i2c:[4,5],uart:[6,7]}],
    ['8 路逻辑分析仪，前两路 1.8 V UART，后 6 路 3.3 V I2C 和 SPI',8,2,{uart:[0,1],i2c:[6,7],spi:[2,3,4,5]}],
    ['做个 2 路脉冲计数板，脉冲捕获测频率',2,0,{pulse:[0,1]}],
    ['5V 4 路逻辑分析仪，解码 SPI',4,0,{spi:[0,1,2,3]}]
  ]
  for(const [prompt,channels,lowChannels,map] of requests){
    const t=parameters(await parse(prompt))
    assert.deepEqual([t.channels,t.lowChannels,protocolMap(t)],[channels,lowChannels,map],prompt)
  }
  assert.throws(()=>parameters({...common,channels:4,protocols:['spi'],bindings:{spi:[0,1,2,2]}}))
  assert.throws(()=>parameters({...common,channels:4,lowChannels:2,protocols:['spi']}))
  assert.throws(()=>parameters({...common,channels:8,lowChannels:7,protocols:['i2c']}))
  assert.throws(()=>parameters({...common,channels:8,bindings:{uart:[2]}}))
})

test('时基、深度、器件容量与过采样必须对应实际约束',async()=>{
  const samples=[
    ['2 MS/s，触发前 0.5 ms 后 1 ms',{sampleHz:2000000,pre:1000,post:2000}],
    ['触发前后各留 2048 点',{pre:2048,post:2048}],
    ['采样深度 8192 点，预触发 25%',{pre:2048,post:6143}],
    ['存储深度 4K 点，触发前 0 点',{pre:0,post:4095}],
    ['采样率 500 kHz，触发前 100 微秒，触发后 300 微秒',{sampleHz:500000,pre:50,post:150}],
    ['1.5 MSa/s，SPI 100 kHz，SPI 模式 3，低位先',{sampleHz:1500000,spiMode:3,lsbFirst:true,spiHz:100000}],
    ['UART 8N1 230400 bps',{uartBaud:230400,sampleHz:2000000}],
    ['板框 R3，128 KB Flash，SRAM 至少 20 KB',{cornerRadiusMm:3,flashKB:128,ramKB:20}]
  ]
  for(const [raw,expected]of samples){
    const v=await parse('逻辑分析仪，'+raw)
    for(const [k,n] of Object.entries(expected))assert.equal(v[k],n,raw+' '+JSON.stringify(v))
  }
  for(const [raw,model] of [['单路逻辑分析仪','STM32F030C8T6'],['逻辑分析仪，每路 2 MS/s','STM32F103C8T6'],
    ['逻辑分析仪，128 KB Flash','STM32F103CBT6'],['逻辑分析仪，触发前后各留 16K 点','STM32F303CCT6']]){
    assert.equal(estimateCapture(await parse(raw)).model,model)
  }
  for(const [vh,expected] of [[62,'pair'],[66,'octal']]){
    const proposal=estimateCapture({...common,channels:8,widthMm:82,heightMm:vh})
    assert.equal(proposal.capture.banks[0].type,expected)
  }
})


test('欠采样、超压、接口或触发能力不符均须说明，不降格为排针板',async()=>{
  const blocked=[
    '16 路','0 路','2 路 1.8 V I²C','后 2 路低压 1.8 V','1.8/3.3/5V 全兼容','1.2 V','12VTTL','±5 V','24 V',
    '触发前后各 0 点','触发前后各 1M 点','触发前后各 10 秒','采样深度 1024 点，触发前 1024 点',
    '采样率 8 MHz','1 MS/s，200 kHz SPI','合计 2 MS/s','采样率 1 MHz，触发前 0.25 微秒',
    '外部时钟','边沿延迟触发','外部触发','连续采集','协议触发','高速 USB-C','隔离输入','差分输入',
    'CAN 解码','三线 SPI','UART 8E1','SPI 模式 4','SPI 16 位','串口 9位串口','RS485','JTAG','有源模拟量',
    '10 MHz 正弦波','10 kS/s，10 kHz 校验方波','指定 STM32F103','内存 48 KB','8K 点，时长 10 ms','四路 I²C 加 SPI'
  ]
  for(const raw of blocked){
    const f=await parse('做一个逻辑分析仪，'+raw)
    assert.ok(f.unsupported?.length,raw+' '+JSON.stringify(f))
  }
  for(const raw of ['逻辑分析仪，物料不超过 5 元','逻辑分析仪，1.9 MS/s','逻辑分析仪，板宽 75mm']){
    const t=await understand(raw)
    assert.ok(t.issue&&!t.layout,raw)
  }
})

test('1 至 8 路所有连续电平分区，差异化器件与管脚一一对应',()=>{
  const types=new Set()
  for(let n=1;n<=8;n++)for(let low=0;low<=n;low++){
    const t=parameters({...fast,channels:n,lowChannels:low})
    const options=receiverOptions(t)
    assert.ok(options.length)
    for(const option of options){
      const indices=[]
      for(const g of option.parts){
        types.add(g.type)
        assert.equal(g.ref,'U'+(g.start+20))
        for(let i=g.start;i<g.start+g.count;i++){
          assert.equal(['wide','shift'].includes(g.type),i<low)
          indices.push(i)
        }
      }
      assert.deepEqual(indices,Array.from({length:n},(_,i)=>i))
    }
  }
  assert.deepEqual([...types].sort(),['clean','octal','pair','shift','wide'])
})

test('原理图、真实焊盘、配套源码和交互预览使用同一份通道表',async()=>{
  for(const key of ['studio','deep','parallel','low','pulse','encoder','serial','version']){
    const v=board(key),{spec:s,board:b}=v,t=s.capture
    assert.ok([...checkDesign(b,s),...checkFab(b)].every(x=>x.ok),key)
    assert.ok(b.components.every(c=>/^C\d+$/.test(c.source?.lcsc)),key)
    const f=buildEda(b),view=projectView(b,f)
    const kit=coreFiles(b,s)
    const p=profileFor(s)
    assert.equal(view.terminals.pins,b.components.reduce((n,c)=>n+c.pads.length,0))
    assert.ok(kit['firmware/logic.html'].includes(p.key))
    assert.ok(kit['firmware/board.h'].includes(p.key))
    assert.ok(kit['firmware/board.h'].includes('#define FRAME '+t.frame+'u'))
    assert.ok(kit['channel-map.csv'].includes('PA'+(t.channels-1)))
    for(const html of [corePanel(v),candidatePanel(v.selection),inspectionPage(v,f)]){
      assert.doesNotMatch(html,/undefined|NaN|\[object Object\]/)
    }
    assert.ok(corePanel(v).includes('/api/logic/'+v.id))
    if(s.mcu==='STM32F303CCT6'){
      assert.equal(b.components.find(x=>x.ref==='C5').value,'10nF')
      assert.ok(kit['firmware/stm32.ld'].includes('LENGTH = 40K'))
      assert.ok(kit['firmware/BUILD.md'].includes('cortex-m4'))
      assert.ok(kit['firmware/board.h'].includes('UART_AF 7u'))
    }
  }
  const {layout}=await understand(cases.studio.prompt)
  for(const str of [outlinePreview(layout),previewPanel(layout)])assert.doesNotMatch(str,/undefined|NaN/)
})

test('逐项篡改主控、电平转换、分组、VCC、走线、TVS 和探头时拒绝放行',()=>{
  const source=board()
  for(const f of [
    (b,s)=>s.capture.sampleHz++,
    (b,s)=>s.capture.lowChannels++,
    (b,s)=>s.capture.banks[0].type='clean',
    (b,s)=>s.capture.ticks++,
    (b,s)=>s.capture.decode.i2c[0]=0,
    b=>b.components[0].pads[9].net='D2',
    b=>b.components.find(c=>c.ref==='D17').source.lcsc='C0',
    b=>b.components.find(c=>c.ref==='U24').pads[4].net='GND',
    b=>b.components.find(c=>c.ref==='C40').value='1uF',
    b=>b.components.find(c=>c.ref==='R24').value='0R',
    b=>b.components.find(c=>c.ref==='J20').pads.reverse(),
    b=>b.components.splice(b.components.findIndex(c=>c.ref==='D10'),1),
    b=>b.traces.splice(b.traces.findIndex(x=>x.net==='IN1'),1),
    b=>b.vias.pop()
  ]){
    const {board:b,spec:s}=structuredClone(source)
    f(b,s)
    assert.ok(checkDesign(b,s).some(x=>!x.ok),String(f))
  }
})

test('增加四倍窗口换主控和 VDDA 旁路，接口、铜和层数逐项保持，冲突锁定不覆盖父版',()=>{
  const first=board(),copy=structuredClone(first),next=board('deep')
  assert.equal(first.spec.mcu,'STM32F103C8T6')
  assert.equal(next.spec.mcu,'STM32F303CCT6')
  const copper=v=>[v.board.traces,v.board.vias].map(rows=>rows.map(({locked,...a})=>a))
  assert.deepEqual(copper(next),copper(first))
  assert.ok([...next.board.traces,...next.board.vias].every(x=>x.locked))
  for(const key of ['holes','stackup','widthMm','heightMm','cornerRadiusMm'])assert.deepEqual(next.board[key],first.board[key])
  const parts=v=>v.board.components.map(c=>[c.ref,c.x,c.y,c.footprint,c.pads.map(p=>[p.number,p.x,p.y,p.net])])
  assert.deepEqual(parts(next),parts(first))
  assert.deepEqual(next.board.components.filter(c=>first.board.components.find(d=>d.ref===c.ref).value!==c.value).map(c=>c.ref),['U1','C5'])
  assert.ok(next.changes.includes('C5 100nF → 10nF'))
  assert.notEqual(profileFor(next.spec).key,profileFor(first.spec).key)
  const timed=board('timeout')
  assert.deepEqual(copper(first),copper(timed))
  assert.equal(timed.spec.capture.timeoutMs,2000)
  assert.equal(timed.spec.capture.testHz,500)
  assert.equal(timed.selection.routing.reused,true)
  for(const o of [{...cases.deep.intent,lockRefs:['U1']},{...cases.deep.intent,lockRefs:['C5']},
    {...common,layerCount:2},{...common,widthMm:100},{...common,lockRoutes:true,testHz:0}]){
    assert.throws(()=>plan(o,first))
  }
  assert.deepEqual(first,copy)
})

test('日常表达的探头次序、输入电平、捕获时长、串口和占空比不能被忽略',async()=>{
  const words='7 路逻辑分析仪 D0 D1 是1.8V编码器AB相 D2-D3 3.3V I²C D4/D5 串口波形 D6看PWM并测占空比，采样率1.5M'
  const a=await parse(words)
  assert.equal(a.dutyCycle,true)
  assert.deepEqual(protocolMap(parameters(a)),{ab:[0,1],i2c:[2,3],uart:[4,5],pulse:[6]})
  const b=await parse('监测上电时序，四路数字信号，3V3 和 5V，记录 12 ms，采样率1MHz')
  assert.deepEqual([b.channels,b.sampleHz,b.pre,b.post],[4,1000000,6000,6000])
  const c=await parse('逻辑分析仪，三点三伏，100 kHz 的 I²C，115200 的串口，D0、D1 看串口收发，D2 和 D3 看 I²C')
  assert.deepEqual([c.channels,c.uartBaud,c.i2cHz],[4,115200,100000])
  assert.deepEqual(protocolMap(parameters(c)),{i2c:[2,3],uart:[0,1]})
  const e=await parse('想听 SPI 的收发数据，时钟不超过100 kHz，在电脑看波形')
  assert.equal(e.spiHz,100000)
  for(const bad of ['十二伏输入','二十四伏','D0、D2 看 I²C','3.3V 电平输出','板载显示器',
    '总深度 1000 点，采样率1MHz，单次记录 1ms','改为1.8V输出','D8 看 PWM','十毫秒延迟触发']){
    assert.ok((await parse('逻辑分析仪，'+bad)).unsupported?.length,bad)
  }
  const parent=board()
  const edit=await parse('增加占空比测量，保持全部走线不动。',parent.spec)
  const child=plan(edit,parent)
  assert.ok(child.spec.capture.dutyCycle)
  assert.ok(coreFiles(child.board,child.spec)['firmware/logic.html'].includes('id="duty"'))
  assert.deepEqual(child.board.traces.map(a=>a.points),parent.board.traces.map(a=>a.points))
})

import {channelRegion,pcb,schematic} from '../web/board.js'
import {pathLegend} from '../web/capture.js'
import {inspectImage} from '../scripts/auto-firmware.mjs'

test('整路视图同时追踪四个电气网络，图纸保留独立节点，不与 D1 位号混用',()=>{
  for(const key of ['studio','parallel','low']){
    const v=board(key),b=v.board,view=projectView(b,buildEda(b))
    const before=structuredClone(b)
    for(const i of [1,v.spec.capture.channels-1]){
      const path='通道 D'+i
      assert.ok(pathLegend(v.spec.capture,path).includes('PA'+i))
      for(const sheet of [true,false]){
        const svg=sheet?schematic(b,'',path,view):pcb(b,'all','',null,path,view)
        for(const prefix of ['IN','A','Y','D'])
          assert.ok(svg.includes('data-net="'+prefix+i+'" opacity="1"'))
        assert.ok(!svg.includes('data-net="通道 D'))
        assert.ok(channelRegion({...v,view},path,sheet).every(Number.isFinite))
      }
    }
    assert.deepEqual(before,b)
  }
})

test('F303 镜像必须验证完整的向量表，地址不能指回表内',()=>{
  const d={family:'st',series:'F303',ramKB:40,flashKB:256}
  const elf=Buffer.alloc(1024),bin=Buffer.alloc(500),base=0x08000000
  Buffer.from('7f454c460101','hex').copy(elf)
  for(const [n,k]of [[16,2],[18,40],[42,32],[44,1]])elf.writeUInt16LE(k,n)
  for(const [n,k]of [[24,base+449],[28,52],[52,1],[56,128],[60,base],[64,base],[68,500],[72,500]])
    elf.writeUInt32LE(k,n)
  bin.writeUInt32LE(0x20000000+40960)
  for(let i=1;i<112;i++)bin.writeUInt32LE(base+449,4*i)
  assert.equal(inspectImage(elf,bin,d).flashBytes,500)
  for(const addr of [base+411,base+450,base+501,0]){
    bin.writeUInt32LE(addr,111*4)
    assert.throws(()=>inspectImage(elf,bin,d),/中断向量 111/)
  }
})


test('由总线电平推导路数，由最低采样要求和时长联合选分频，明示的指标不能放宽',async()=>{
  const text='需要抓 1.8 V 的 SPI 和 3.3 V IIC 波形，SPI 时钟每秒 20 万次，IIC 100kHz，记录 20ms，不装采集键和指示灯。'
  const t=await parse(text)
  assert.deepEqual(validateReply(t,text),t)
  assert.ok(!('channels'in t)&&!('bindings'in t)&&!('mcu'in t))
  const g=estimateCapture(t)
  const q=g.capture
  assert.deepEqual([q.channels,q.lowChannels,q.sampleHz,q.frame,q.ticks,q.spiHz,q.i2cHz],
    [6,4,1600000,32001,45,200000,100000])
  assert.equal(g.model,'STM32F303CCT6')
  assert.deepEqual([q.indicator,q.armKey,q.decode],[false,false,{spi:[0,1,2,3],i2c:[4,5]}])
  assert.ok(g.parts.every(c=>!['SW2','D1','R6','R8'].includes(c.ref)))
  const preview=await understand(text)
  assert.ok(preview.labels.includes('推算 6 路同步'))
  for(const v of ['SCK × 8','SCL × 16','72 MHz ÷ 45','0.625 µs','32001 点','20 ms'])assert.ok(previewPanel(preview.layout).includes(v),v)
  const short=estimateCapture(await parse(text.replace('20ms','4ms')))
  assert.equal(short.model,'STM32F103C8T6')
  assert.deepEqual([short.capture.sampleHz,short.capture.frame],[2000000,8001])
  for(const request of [text+'必须按 2 MS/s 采集',text+'采样率1M',text.replace('20ms','30ms'),
    text.replace('SPI 时钟','SPI'),text.replace('每秒 20 万次','每秒 20 万个包'),text.replace('1.8 V 的 SPI','1.8 V 的 IIC'),
    '需要抓 1.8V SPI、3.3V IIC、串口的时序','做逻辑分析仪，记录 4 秒，预触发占比一半',
    '逻辑分析仪，必须真实 2MS/s，触发前 15ms 后 15ms']){
    assert.ok((await parse(request)).unsupported?.length,request)
  }
  const base=board('encoder')
  assert.ok((await parse('增加 UART 115200 bps',base.spec)).unsupported?.length)
})

test('自然表达的分组、时序和存储，不靠指定板名或器件',async()=>{
  for(const [text,n,l,map] of [
    ['我想同时看 SPI 1.8V、I2C 3.3V 和 5V UART 收发的波形',8,4,{spi:[0,1,2,3],i2c:[4,5],uart:[6,7]}],
    ['想看串口 1.8V 收发和 3.3V IIC 的波形',4,2,{uart:[0,1],i2c:[2,3]}],
    ['监控四路 PWM 的频率和占空比，用电脑看波形，每路1MS/s，3.3V',4,0,{pulse:[0,1,2,3]}],
    ['看时序，抓4路5伏电平和4路1.8伏电平',8,4,{}],
    ['四路逻辑分析仪，2 路1.8V，另外两路3.3V',4,2,{}],
    ['调试 I2C 和串口波形，D0/1看3.3V的IIC，D2/3看串口，D4看PWM占空比',5,0,{i2c:[0,1],uart:[2,3],pulse:[4]}],
    ['逻辑分析仪，1.8V的UART收发、3.3V的SPI、5V IIC',8,2,{uart:[0,1],spi:[2,3,4,5],i2c:[6,7]}],
    ['我想检查芯片上电过程中几根控制线的先后顺序，3.3伏四根数字线，在电脑上量脉宽',4,0,{}]
  ]){
    const r=parameters(await parse(text))
    assert.deepEqual([r.channels,r.lowChannels,protocolMap(r)],[n,l,map],text)
  }
  for(const [text,hz,pre,post] of [
    ['四路 3.3V 上电时序，电脑看波形，保留500毫秒',64000,16000,16000],
    ['八通道逻辑分析仪，32K 存储深度，每路二兆采样',2000000,16384,16383],
    ['逻辑分析仪，2兆采样，深度4K，预触发25%',2000000,1024,3071],
    ['想抓四路数字信号，电平5V，触发前5ms，触发后100ms',160000,800,16000]
  ]){
    const r=parameters(await parse(text))
    assert.deepEqual([r.sampleHz,r.pre,r.post],[hz,pre,post],text)
  }
})
