import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan} from '../src/planner.mjs'
import {bringup} from '../src/bringup.mjs'
import {checkInstrument,instrumentFacts} from '../src/instrument.mjs'
import {measures} from '../src/metrics.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {boardGraphics,assemblyGraphics} from '../src/eda/artwork.mjs'
import {rsPins} from '../src/rs485.mjs'
import {channelRegion} from '../web/board.js'
import {exampleReply,readCommand,parseReply} from '../web/rtu.js'

const parse=async (text,parent)=>(await parseWish(text,{provider:'local',prior:parent?.spec,isRevision:!!parent})).intent
const generate=async(text,parent)=>plan(await parse(text,parent),parent)
const board=more=>plan({instrument:true,rs485:true,air:true,...more})
const firm=v=>bringup(v.board,v.spec)
const get=(b,ref)=>b.components.find(c=>c.ref===ref)
const port=(b,ref)=>get(b,ref)?.pads.map(p=>p.net)
const config=v=>JSON.parse(JSON.parse(firm(v)['firmware/main.py'].match(/^CONFIG = json\.loads\((.+)\)$/m)[1]))

test('拆开站号、波特率和帧格式，识别中文站号及主站提供的偏置',async()=>{
  for(const phrase of ['RS-485 站号 7 9600 8E1','Modbus RTU 设备地址为七，波特率 9.6 kbps，偶校验',
    '485从站，站号7、9600bps、8数据位1停止位','RS485 从机 ID7 接受主站轮询，主站提供空闲偏置，9600 波特 8E1']){
    const task='采集温湿度，'+phrase
    const reply={instrument:true,rs485:true,air:true,station:7,baud:9600,framing:'8E1'}
    assert.deepEqual(await parse(task),reply)
    assert.deepEqual(validateReply(reply,task),reply)
    assert.match(validateReply({...reply,station:3},task).unsupported.join(),/站号/)
  }
  const v=await generate('用485把温湿度传给电脑，地址二十三，无奇偶校验，双停止位。')
  assert.equal(v.spec.station,23)
  assert.equal(v.spec.framing,'8N2')
  assert.equal(v.spec.baud,19200)
  assert.equal((await parse('温湿度记录仪，单板预算485元')).rs485,undefined)
})

test('低价、空闲保护和指定料号改变 U6，预算不足不能降级',async()=>{
  const normal=board({}),safe=board({idleSafe:true,budgetCny:165})
  assert.equal(normal.spec.rsPart,'MAX3485EBN')
  assert.equal(safe.spec.rsPart,'MAX3072EEPA+')
  assert.equal(Math.round(safe.bom.unit*100)-Math.round(normal.bom.unit*100),9080)
  for(const {board:b,spec:s} of [normal,safe]){
    assert.equal(get(b,'U6').source.mpn,s.rsPart)
    assert.equal(get(b,'U6').footprint,'PDIP-8-P2.54-W7.62')
    assert.deepEqual(port(b,'U6'),rsPins)
    assert.deepEqual(port(b,'J6'),['RS_B','RS_A','GND'])
    assert.deepEqual(port(b,'R8'),['RS_EN','GND'])
    assert.deepEqual(port(b,'R9'),['3V3','RS_RX'])
    assert.deepEqual(port(b,'C7'),['3V3','GND'])
    const f=instrumentFacts(b,s)
    assert.ok(f.legs.filter(d=>d.from.startsWith('U6')).every(d=>d.mm<6))
    assert.ok(f.line.a<=24&&f.line.b<=24&&Math.abs(f.line.a-f.line.b)<=5)
    assert.ok(Math.max(f.line.termA,f.line.termB)<=40)
    assert.equal(f.railMa,82)
  }
  assert.equal((await generate('RS485 采集温湿度，使用 MAX3072EEPA+，预算 180 元')).spec.rsPart,safe.spec.rsPart)
  assert.throws(()=>board({rsPart:normal.spec.rsPart,idleSafe:true}),/空闲/)
  assert.throws(()=>board({idleSafe:true,budgetCny:100}),/预算|最低物料/)
  assert.throws(()=>plan({instrument:true,rsPart:safe.spec.rsPart},normal),/U6/)
  assert.throws(()=>plan({instrument:true,termination:'none'},normal),/端/)
})

test('跳线、固定端接、中间节点各有独立网表，核对 CAD 回读及视图定位',async()=>{
  for(const [msg,key] of [['跳线选择120欧终端','jumper'],['固定120Ω终端','end'],['中间节点不装终端','none']]){
    const v=await generate('做RS485温湿度从站，'+msg)
    const {board:b,spec:s}=v
    assert.equal(s.termination,key)
    const pins=key==='none'?undefined:[key==='end'?'RS_A':'TERM_A','RS_B']
    assert.deepEqual(port(b,'R50'),pins)
    assert.deepEqual(port(b,'R51'),pins)
    assert.deepEqual(port(b,'J7'),key==='jumper'?['RS_A','TERM_A']:undefined)
    if(pins)for(const ref of ['R50','R51'])assert.equal(get(b,ref).source.mpn,'MFR-12FRF52-240R')
    const labels=boardGraphics(b,assemblyGraphics(b)).labels.map(l=>l.value)
    assert.equal(labels.includes('120R'),key==='jumper')
    assert.ok(['A+','B-','RS485'].every(t=>labels.includes(t)))
    v.view=projectView(b,buildEda(b))
    assert.equal(v.view.terminals.nets,9+Number(key==='jumper'))
    for(const net of ['RS_A','RS_B','RS_EN','RS_TX','RS_RX']){
      const a=channelRegion(v,net,true),other=channelRegion(v,net,true,true)
      assert.ok(a&&other&&channelRegion(v,net,false))
      assert.notDeepEqual(a,other)
    }
    assert.equal(channelRegion(v,'RS_X',true),null)
  }
})

test('反向接线、缺少总线铜线和错误端接值会让检查失败',()=>{
  const {board:b,spec:s}=board({})
  for(const [key,edit] of [
    ['rs485',p=>get(p,'J6').pads[0].net='RS_A'],
    ['rs485',p=>get(p,'R8').value='1K'],
    ['termination',p=>get(p,'R50').value='120R'],
    ['termination',p=>p.traces=p.traces.filter(t=>t.net!=='TERM_A')],
    ['rs485',p=>p.traces=p.traces.filter(t=>t.net!=='RS_B')]
  ]){
    const p=structuredClone(b)
    edit(p)
    assert.equal(checkInstrument(p,s).find(c=>c.id===key).ok,false,key)
  }
})

test('先生成仪表再增加通信，只能使用空闲 GPIO，参数改版保留整个板',async()=>{
  const a=await generate('温湿度记录仪，每分钟一次，保留一天，板框 100×75 mm。')
  const b=await generate('增加 RS485，从站地址19，9600波特率，终端跳线。',a)
  const c=await generate('把站号改成 23，波特率改成 19200，无校验。',b)
  assert.deepEqual(b.board.traces.slice(0,a.board.traces.length),a.board.traces)
  for(const old of a.board.components){
    const fresh=get(b.board,old.ref)
    assert.deepEqual([fresh.x,fresh.y],[old.x,old.y])
    for(const pin of old.pads.filter(p=>p.net))assert.deepEqual(fresh.pads.find(p=>p.number===pin.number),pin)
  }
  assert.deepEqual(b.board,c.board)
  assert.deepEqual(b.bom,c.bom)
  assert.deepEqual(buildEda(b.board),buildEda(c.board))
  assert.notEqual(firm(b)['firmware/main.py'],firm(c)['firmware/main.py'])
  assert.notEqual(firm(b)['firmware/poll.py'],firm(c)['firmware/poll.py'])
  assert.deepEqual([config(c).station,config(c).baud,config(c).framing],[23,19200,'8N2'])
  assert.equal(measures(c).station.value,23)
  const locked=await generate('把站号改成 23，波特率改成 19200，无校验，锁定全部走线。',b)
  assert.deepEqual(locked.board,{...c.board,traces:c.board.traces.map(t=>({...t,locked:true}))})
  for(const prior of [plan({instrument:true,cpu:'rp2040',inputs:2,rangeV:10,externalAdc:true}),
    plan({instrument:true,sensor:'DS18B20',inputs:4,rangeV:5})]){
    assert.throws(()=>plan({instrument:true,rs485:true},prior),/D6/)
  }
})

test('拒绝隔离、主站、可写、错误的串口格式、终端、地址和不支持的器件',async()=>{
  for(const phrase of ['隔离型','防雷','RS485主站','可写寄存器','Modbus TCP','读写','轮询外部从站','读取电表',
    '4线全双工','Wi-Fi','ESP32C3','24V','100米','波特率115200','8N1','奇校验','8E1 无校验','站号0',
    '站号7和站号8','站号248','从站地址-2','站号1.2','终端100欧','终端1120Ω','MAX485','中间节点固定120欧终端'])
    await assert.rejects(generate('RS485 采集温湿度，'+phrase),undefined,phrase)
  for(const bad of [{station:'1'},{rsPart:'MAX485'},{rs485:'yes'},{idleSafe:1},{baud:2400},
      {framing:'7E1'},{termination:'always'},{rs485:false,station:9}])assert.throws(()=>board(bad))
})

test('离线解码先核对 CRC、站号、状态和每路单位，再显示读数',()=>{
  const s={rs485:true,station:1,sensor:'DHT20',fan:true,clock:true,light:true,inputs:4,signals:['4-20mA',10,'0-20mA',3.3]}
  const raw=exampleReply(s)
  assert.equal(readCommand(s).split(' ').length,8)
  const r=Object.fromEntries(parseReply(s,raw))
  assert.deepEqual([r['温度'],r['J11 · 第 1 路'],r['J12 · 第 2 路'],r['J13 · 第 3 路'],r['J14 · 第 4 路']],
    ['22.7 ℃','12.000 mA','5.000 V','10.000 mA','1.650 V'])
  assert.throws(()=>parseReply({...s,station:2},raw),/站号/)
  assert.throws(()=>parseReply({...s,signals:[5,10,'0-20mA',3.3]},raw),/第 1 路/)
  assert.throws(()=>parseReply(s,'FF'+raw.slice(2)),/CRC/)
  assert.throws(()=>parseReply(s,readCommand(s)),/39 字节/)
  assert.throws(()=>parseReply({...s,clock:false},raw),/时钟/)
})

test('连续编号、不连续名单和自动分配的数量一致，程序按每台站号分发',async()=>{
  for(const [phrase,ids] of [
    ['三台，站号 11 到 13',[11,12,13]],['三台，站号从 11 开始连续编号',[11,12,13]],
    ['站号分别为 11、5、247',[11,5,247]],['3台，站号1,2,3，8E1',[1,2,3]],
    ['站号为一、二、三',[1,2,3]],['三台',[1,2,3]]
  ]){
    const v=await generate('RS485 采集温湿度，'+phrase)
    assert.equal(v.spec.quantity,ids.length)
    assert.deepEqual(v.spec.stations,ids)
    assert.equal(v.spec.station,ids[0])
    assert.equal(v.bom.batch,138.81)
    assert.equal(measures(v).stationCount.value,3)
    const files=firm(v),csv=files['firmware/stations.csv'].trim().split('\r\n')
    assert.equal(csv.length,ids.length+1)
    assert.ok(csv.at(-1).includes('末站短接'))
    assert.deepEqual(config(v).stations,ids)
    assert.equal(config(v).station,null)
    for(const id of ids)assert.ok(files['firmware/stations/'+String(id).padStart(3,'0')+'/station.py'].includes('STATION = '+id+'\n'))
    assert.ok(files['firmware/poll.py'].includes('args.stations or ['+ids.join(', ')+']'))
    const next=await generate('改为4台，站号分别为 4、12、18、20。',v)
    assert.deepEqual(v.board,next.board)
    assert.equal(next.bom.batch,185.08)
    assert.equal(next.spec.station,4)
    await assert.rejects(generate('改成第 3 号站。',next))
  }
})

test('多站拒绝重复、溢出、站号与板数冲突，禁止从站抢占总线',async()=>{
  for(const msg of ['站号7、7','站号0、1','站号2到99999999','站号247和248','站号3至1','站号7至8，数量3台',
    '3 台，起始站号246','站号 7 到 9，固定 120 Ω 终端','站号 3 到 5，另设站号 10'])
    await assert.rejects(generate('RS485 温湿度采集站，'+msg),undefined,msg)
  for(const stations of [[1],[0,6],[1,'2'],[1,1],[1,2.5],{},'3,4',null])assert.throws(()=>board({stations}))
  const v=board({stations:[1,5],termination:'end'})
  assert.equal(v.spec.quantity,2)
  assert.equal(v.spec.termination,'end')
  assert.ok(firm(v)['firmware/stations.csv'].includes('固定端接'))
  const prior=structuredClone(v)
  assert.throws(()=>plan({instrument:true,station:11},v),/完整站号列表/)
  assert.deepEqual(v,prior)
})

test('相邻的数据位、量程、波特率和端接阻值不会被当作新站号',async()=>{
  const v=await generate('RS485 温湿度采集板，站号 7，4–20 mA 和 0–10 V 各一路，8 数据位，偶校验，1 个停止位。')
  assert.equal(v.spec.station,7)
  assert.equal(v.spec.stations,undefined)
  assert.deepEqual(v.spec.signals,['4-20mA',10])
  for(const text of ['做三个 485 从站，地址 11~13','三台 RS485 站号 11、12、13','RS485 从站，11-13 号']){
    const s=(await generate(text+'，8 数据位，2 停止位，无校验，120 欧跳线端接，测温湿度。')).spec
    assert.deepEqual(s.stations,[11,12,13])
    assert.equal(s.termination,'jumper')
    assert.equal(s.framing,'8N2')
    assert.equal(s.logging,false)
  }
  assert.equal((await generate('做4个RS485节点，测温湿度，9600。')).spec.quantity,4)
  assert.equal((await generate('温湿度 RS485 从站 9600，8E1。')).spec.baud,9600)
})

test('多站清单支持按原来的接线顺序新增和撤下，自动调整末端指引和采购数',async()=>{
  const original=board({stations:[11,12,13]})
  const saved=structuredClone(original)
  const more=await generate('再加一台，站号19，改为19200，锁定所有走线。',original)
  assert.deepEqual(more.board,original.board)
  assert.deepEqual(more.spec.stations,[11,12,13,19])
  assert.match(firm(more)['firmware/stations.csv'],/019\/station\.py,末站短接 J7/)
  assert.equal(more.bom.batch,Math.round(more.bom.unit*400)/100)
  const less=await generate('移除 19 号站。',more)
  assert.deepEqual(less.spec.stations,[11,12,13])
  assert.match(firm(less)['firmware/stations.csv'],/013\/station\.py,末站短接 J7/)
  assert.equal(firm(less)['firmware/stations/019/station.py'],undefined)
  const five=await generate('新增两台，站号21、25。',less)
  assert.deepEqual(five.spec.stations,[11,12,13,21,25])
  const one=await generate('改为一台，站号13。',five)
  assert.equal(one.spec.station,13)
  assert.equal(one.spec.stations,undefined)
  assert.equal(one.spec.quantity,1)
  for(const msg of ['再加一台，站号11。','再加一台，站号19、21。','移除25号站。','增加1台站号19到21。','再加一台。'])
    await assert.rejects(generate(msg,original),undefined,msg)
  await assert.rejects(generate('移除13号站。',one))
  assert.deepEqual(original,saved)
})
