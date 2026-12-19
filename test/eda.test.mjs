import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBoard } from '../src/board.mjs'
import { plan as currentPlan } from '../src/planner.mjs'
import { buildEda } from '../src/eda/index.mjs'
import { evaluateNative, inspectEditor } from '../src/eda/native.mjs'
import { id } from '../src/eda/records.mjs'

function parse(source) {
  const docs = []
  for (const line of source.trim().split('\n')) {
    assert.equal(line.at(-1), '|')
    const [key, body] = line.slice(0, -1).split('||').map(s => JSON.parse(s))
    if (key.type === 'DOCHEAD') {
      docs.push({ ...body, records: new Map() })
    } else {
      const records = docs.at(-1).records
      assert.equal(records.has(key.id), false, '文档内图元标识必须唯一')
      assert.equal(key.ticket, records.size + 1)
      records.set(key.id, { type: key.type, ...body })
    }
  }
  return docs
}

function decode(board) {
  const files = buildEda(board)
  const { profile } = JSON.parse(files['WishPCB/WishPCB.eprj3'])
  const [config] = parse(files['WishPCB/sch/Schematic1/Schematic1.ecfg'])
  const sch = parse(files['WishPCB/sch/Schematic1/P1.esch2'])
  const pcb = parse(files['WishPCB/pcb/PCB1.epcb2'])
  assert.equal(profile.sheets[sch.at(-1).uuid].schematic_uuid, config.uuid)
  assert.equal(profile.schematics[config.uuid].board, profile.pcbs[pcb.at(-1).uuid].board)
  assert.deepEqual(sch.slice(0, -1), pcb.slice(0, -1))
  const lib = new Map(pcb.slice(0, -1).map(d => [d.uuid, d]))
  return { lib, sch: sch.at(-1).records, pcb: pcb.at(-1).records }
}

test('分区原理图逐针检查 50 mil 栅格、NET 标签、NC、丝印与板上焊盘',()=>{
  for(const intent of [
    {blinkHz:2,button:true},
    {controller:'passive',clock:true,light:true,motion:true,widthMm:45,heightMm:32},
    {thermometer:true,display:true,button:true,led:true,widthMm:60,heightMm:40},
    {controller:'xiao',ambient:true,thermometer:true,led:true,button:true,widthMm:65,heightMm:45},
    {ambient:true,thermometer:true,led:true,button:true,clock:true,pressure:true,display:true,widthMm:76,heightMm:48}
  ]){
    const {board}=currentPlan(intent)
    const {lib,sch,pcb}=decode(board)
    const gather=type=>[...pcb.values()].filter(o=>o.type===type)
    assert.deepEqual(gather('POUR').map(r=>[r.netName,r.layerId,r.keepIsland]),[['GND',2,false]])
    assert.equal(gather('REGION').length,board.ground.keepouts.length)
    assert.ok(gather('STRING').length>0)
    const endpoints=new Map()
    for(const line of [...sch.values()].filter(r=>r.type==='LINE')){
      const net=sch.get(id(line.lineGroup,'NET')).value
      assert.ok(net)
      assert.ok(line.startX===line.endX||line.startY===line.endY)
      for(const [x,y] of [[line.startX,line.startY],[line.endX,line.endY]]){
        assert.ok(x%5===0&&y%5===0)
        const k=x+','+y
        assert.ok(!endpoints.has(k)||endpoints.get(k)===net)
        endpoints.set(k,net)
      }
    }
    for(const c of board.components){
      const sym=lib.get(id('symbol',c.ref)),foot=lib.get(id('footprint',c.ref))
      const at=sch.get(id('schematic',c.ref))
      const key=id('component',c.ref)
      assert.equal(pcb.get(key).attrs['Unique ID'],sch.get(id(id('schematic',c.ref),'Unique ID')).value)
      assert.ok([...foot.records.values()].some(r=>r.type==='POLY'&&r.layerId===3))
      for(const r of sym.records.values())if(r.type==='POLY'&&r.closed)assert.deepEqual(r.points[0],r.points.at(-1))
      for(const p of c.pads){
        const pad=id(foot.uuid,p.number),pin=id(sym.uuid,p.number),loc=sym.records.get(pin)
        assert.equal(foot.records.get(pad).num,p.number)
        const net=pcb.get(JSON.stringify(['PAD_NET',key,p.number,pad])).padNet
        assert.equal(net,p.net??'')
        const k=(at.x+loc.x)+','+(at.y+loc.y)
        assert.equal(endpoints.get(k)??'',net,c.ref+'.'+p.number+' 电气端点')
        assert.equal(sym.records.has(id(pin,'NO_CONNECT')),!net)
      }
    }
  }
})

for (const light of [false, true]) {
  test('EDA 文件夹工程的图页、库与逐引脚网络一致 · ' + (light ? '光照版' : '首版'), () => {
    const board = createBoard({ light })
    const { lib, sch, pcb } = decode(board)
    for (const [i, c] of board.components.entries()) {
      const key = id('component', c.ref)
      const schematic = id('schematic', c.ref)
      const comp = pcb.get(key)
      assert.equal(comp.attrs['Channel ID'], '$1I' + (i + 1))
      assert.equal(comp.attrs['Unique ID'], sch.get(id(schematic, 'Unique ID')).value)
      assert.equal(comp.locked, c.ref !== 'J2')
      const footprint = lib.get(sch.get(id(schematic, 'Footprint')).value)
      const symbol = lib.get(sch.get(id(schematic, 'Symbol')).value)
      const device = lib.get(sch.get(id(schematic, 'Device')).value)
      assert.equal(device.records.get('META').attributes.Footprint, footprint.uuid)
      assert.equal(device.records.get('META').attributes.Symbol, symbol.uuid)
      for (const p of c.pads) {
        const pad = id(footprint.uuid, p.number)
        const pin = id(symbol.uuid, p.number)
        assert.equal(footprint.records.get(pad).num, p.number)
        assert.equal(symbol.records.get(id(pin, 'Pin Number')).value, p.number)
        assert.equal(pcb.get(JSON.stringify(['PAD_NET', key, p.number, pad])).padNet, p.net ?? '')
        if (!p.net) {
          assert.equal(symbol.records.get(id(pin, 'NO_CONNECT')).value, 'yes')
          continue
        }
        const wire = id('wire', pin)
        const line = sch.get(id(wire, 'line'))
        assert.equal(sch.get(id(wire, 'NET')).value, p.net)
        assert.equal(line.startX, sch.get(schematic).x + symbol.records.get(pin).x)
        assert.equal(line.startY, sch.get(schematic).y + symbol.records.get(pin).y)
      }
    }
  })
}

test('光照改版保留首版所有原理图和 PCB 图元及其锁定状态', () => {
  const first = decode(createBoard())
  const second = decode(createBoard({ light: true }))
  for (const name of ['sch', 'pcb', 'lib']) {
    for (const [key, value] of first[name]) assert.deepEqual(second[name].get(key), value)
  }
  const lines = [...first.pcb.values()].filter(record => record.type === 'LINE')
  assert.equal(lines.length, 12)
  assert.ok(lines.every(l => l.locked))
})

test('兼容第二版工程的主控、扩展端口、单引脚网络标签及旧封装线段', () => {
  const plan=(intent,parent)=>currentPlan(intent,parent,{schema:2})
  const passive = plan({ controller: 'passive', light: true, motion: true, clock: true })
  const xiao = plan({ controller: 'xiao', temperature: true, light: true, led: true, button: true })
  const first = plan({ controller: 'esp32c3', temperature: true })
  const added = plan({ light: true, clock: true, led: true, button: true }, first)
  const removed = plan({ light: false }, added)
  for (const { board } of [passive, xiao, added, removed]) {
    const { lib, sch, pcb } = decode(board)
    const locations = new Set()
    for (const [i, c] of board.components.entries()) {
      const symbol = lib.get(id('symbol', c.ref)).records
      const device = sch.get(id('schematic', c.ref))
      const placement = pcb.get(id('component', c.ref))
      locations.add([device.x, device.y].join(','))
      assert.equal(placement.attrs['Channel ID'], '$1I' + (i + 1))
      assert.equal(device.locked, c.locked)
      assert.equal(placement.locked, c.locked)
      assert.ok([...lib.get(id('footprint', c.ref)).records.values()].some(r => r.type === 'LINE' && r.layerId === 3))
      for (const pad of c.pads) {
        const pin = id(id('symbol', c.ref), pad.number)
        const wire = id('wire', pin)
        if (!pad.net) {
          assert.equal(symbol.get(id(pin, 'NO_CONNECT')).value, 'yes')
          continue
        }
        const line = sch.get(id(wire, 'line'))
        assert.equal(line.startX, device.x + symbol.get(pin).x)
        assert.equal(line.startY, device.y + symbol.get(pin).y)
        assert.equal(sch.get(id(wire, 'NET')).value, pad.net)
      }
    }
    assert.equal(locations.size, board.components.length)
    for (const t of board.traces) {
      for (let i = 1; i < t.points.length; i++) {
        const line = pcb.get(id('line', t.net, t.layer, ...t.points[i-1], ...t.points[i]))
        assert.equal(line.netName, t.net)
        assert.equal(line.locked, t.locked)
      }
    }
  }
  const before = decode(added.board), after = decode(removed.board)
  assert.ok(!after.sch.has(id('schematic', 'J2')))
  assert.deepEqual(after.sch.get(id('schematic', 'J3')), before.sch.get(id('schematic', 'J3')))
  assert.equal(after.pcb.get(id('component', 'J3')).attrs['Channel ID'], '$1I3')
  const led = after.lib.get(id('symbol', 'D1')).records
  assert.equal(led.get(id(id('symbol', 'D1'), '1')).x, 40)
  assert.equal(led.get(id(id('symbol', 'D1'), '2')).x, -40)
  assert.ok(led.get(id(id('part', 'D1'), 'anode')).closed)
  assert.equal(after.lib.get(id('symbol', 'SW1')).records.get(id(id('part', 'SW1'), 'bar')).type, 'POLY')
})

test('校验器拒绝缺失网络、位置偏差、错误告警与未完整执行的规则', () => {
  // 用最小模拟回读测试校验器。实机验证另由 scripts/verify-native.mjs 运行。
  const board = {
    heightMm: 25.4, holes: [], traces: [],
    components: [{ ref: 'J1', x: 2.54, y: 5.08, pads: [{ number: '1', net: 'GND', x: 2.54, y: 5.08, drill: 1.016 }] }],
  }
  const uid = id('unique', 'J1')
  const netlist = {
    [uid]: {
      props: {
        Designator: 'J1', 'Unique ID': uid, 'Channel ID': '$1I1',
        Device: id('device', 'J1'), Footprint: id('footprint', 'J1'),
      },
      pinInfoMap: { 1: { number: '1', net: 'GND' } },
    },
  }
  const capture = {
    components: [['J1', uid, 100, 800, 0, true]],
    lines: [], pads: [[id('component', 'J1') + id(id('footprint', 'J1'), '1'), 'GND', '1', 100, 800, true, ['ROUND', 40], true]],
    sch: netlist, pcb: structuredClone(netlist),
    erc: [], drc: { totalCount: 0, state: 'passed', failedItems: 0, violations: [] },
  }
  assert.ok(evaluateNative(board, capture).ok)
  for (const mutate of [
    r => { r.pcb[uid].pinInfoMap[1].net = '' },
    r => { r.pcb[uid].props['Channel ID'] = '' },
    r => { r.pads[0][3] += 1 },
    r => { r.components[0][5] = false },
    r => { r.pads[0][7] = false },
    r => { r.drc.failedItems++ },
    r => { r.drc.state = 'incomplete' },
    r => { r.erc.push({ type: 'warn' }) },
  ]) {
    const modified = structuredClone(capture)
    mutate(modified)
    assert.equal(evaluateNative(board, modified).ok, false)
  }
})

test('工程 UUID 与路径分离时，必须确认会话、目标路径和图纸归属才能读取画布',async t=>{
  const path='C:/demo/WishPCB/WishPCB.eprj3',uuid='abc1'.repeat(16)
  const args={path,sessionPathVerified:true,sheet:'page',pcb:'layout'}
  const data=[{schematic:{page:[{uuid:'page'}]},pcb:{uuid:'layout'}}]
  let now=0,ready=true
  t.mock.method(Date,'now',()=>now+=6000)
  const eda={
    sys_Environment:{isHalfOfflineMode:()=>true},
    dmt_Project:{
      getReadyState:async target=>!target||target===path?'ready':'notLoaded',
      getCurrentProjectInfo:async()=>({uuid,data}),
      getProjectInfo:async target=>({uuid:target}),
      waitForReady:async target=>target===path&&ready
    },
    dmt_EditorControl:{openDocument:async()=>{throw new Error('已进入指定画布')}}
  }
  await assert.rejects(inspectEditor(eda,args),/已进入指定画布/)
  await assert.rejects(inspectEditor(eda,{...args,pcb:'other'}),/工程树未就绪/)
  await assert.rejects(inspectEditor(eda,{...args,sessionPathVerified:false}),/不是验证副本/)
  ready=false
  await assert.rejects(inspectEditor(eda,args),/不是验证副本/)
})

test('可编辑视图等待两张图就绪，仅在原工程显示画布，不触发复验',async()=>{
  const path='C:/demo/WishPCB/WishPCB.eprj3'
  const args={path,sessionPathVerified:true,viewOnly:true,sheet:'sheet',pcb:'pcb'}
  const data=[{schematic:{page:[{uuid:'sheet'}]},pcb:{uuid:'pcb'}}]
  const calls=[]
  let current=path,change=false
  const eda={
    sys_Environment:{isHalfOfflineMode:()=>true},
    dmt_Project:{
      getReadyState:async()=>'ready',getCurrentProjectInfo:async()=>({uuid:current,data}),
      getProjectInfo:async uuid=>({uuid})
    },
    dmt_EditorControl:{
      openDocument:async uuid=>{calls.push('open '+uuid);return 'tab-'+uuid},
      waitForDocumentReady:async tab=>{calls.push('ready '+tab);return true},
      activateDocument:async tab=>{calls.push('activate '+tab);return true},
      zoomToAllPrimitives:async tab=>{calls.push('fit '+tab);if(change)current='another-project'}
    }
  }
  assert.deepEqual(await inspectEditor(eda,args),{sheet:'sheet',pcb:'pcb'})
  const sequence=['open sheet','ready tab-sheet','activate tab-sheet','fit tab-sheet']
  assert.deepEqual(calls,[...sequence,...sequence.map(s=>s.replace('sheet','pcb'))])
  calls.length=0
  await assert.rejects(inspectEditor(eda,{...args,sessionPathVerified:false}),/副本路径/)
  await assert.rejects(inspectEditor(eda,{...args,pcb:'other'}),/工程树未就绪/)
  assert.deepEqual(calls,[])
  change=true
  await assert.rejects(inspectEditor(eda,args),/副本已切换/)
  assert.deepEqual(calls,sequence)
  calls.length=0
  await assert.rejects(inspectEditor(eda,args),/切换工程/)
  assert.deepEqual(calls,[])
  current=path
  eda.dmt_EditorControl.waitForDocumentReady=async()=>false
  await assert.rejects(inspectEditor(eda,args),/画布未就绪/)
  assert.deepEqual(calls,['open sheet'])
})
