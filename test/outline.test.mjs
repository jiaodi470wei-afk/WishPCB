import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {plan,checkDesign,locked} from '../src/planner.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {pcbName,prepareGround} from '../src/eda/ground.mjs'
import {records,auditTerminals} from '../src/eda/terminals.mjs'
import {id} from '../src/eda/records.mjs'
import {inspectOutline} from '../src/eda/manufacture.mjs'
import {buildFab,checkFab} from '../src/fab.mjs'
import {fitCheck} from '../src/fit.mjs'
import {edgeDistance,boxDistance,matchesOutline,outlinePath} from '../src/outline.mjs'
import {pcb,compareBoards,outlineDrawing} from '../web/board.js'

async function wish(text,parent){
  const prior=parent?.spec
  const {intent}=await parseWish(text,{prior,isRevision:!!parent})
  assert.deepEqual(validateReply(intent,text,!!parent,prior),intent)
  return plan(intent,parent)
}

test('五类板型统一使用 R2，源文件、试排、装配图、核对图和备用光绘均有四个圆角',async()=>{
  for(const prompt of [
    '做一块温湿度监测板。','两路 0–10 V 电压采集，外接 OLED。',
    '按键灯板，按下亮红灯，松开就灭。','天黑亮红灯，光敏电阻 15 kΩ 时触发。','5V 红灯每秒闪两次。'
  ]){
    const {board,spec}=await wish(prompt)
    assert.equal(spec.cornerRadiusMm,2,prompt)
    assert.equal(board.cornerRadiusMm,2)
    const files=buildEda(board)
    const outlines=records(files[pcbName]).get(id('pcb')).filter(p=>p.kind==='POLY'&&p.layerId===11)
    assert.ok(matchesOutline(board,outlines))
    assert.deepEqual(outlines[0].path.slice(-2),[0,78.740157])
    assert.match(pcb(board),/rx="2" fill="url\(#green\)"/)
    const mechanical=pcb(board,'outline')
    assert.match(mechanical,/11   \/   BOARD OUTLINE/)
    assert.match(mechanical,/4 × R2 mm/)
    assert.match(mechanical,/4 × Ø2.7 mm/)
    assert.doesNotMatch(mechanical,/data-net|data-ref/)
    const fab=buildFab(board)
    assert.equal(fab['WishPCB.GKO'].match(/^G02X/gm).length,4)
    assert.match(fab['assembly.svg'],/rx="2" fill="#064a47"/)
    const fit=fitCheck(board)
    assert.match(fit['fit-check.svg'],/rx="2"/)
    assert.match(fit['fit-check.pdf'].toString(),/4x R2/)
  }
})

test('旧版保持直角，纯机械改版不改变电路且不复用原轮廓的地铜，后续继续继承半径',async()=>{
  const first=plan({instrument:true,rs485:true,air:true,inputs:2,rangeV:10,logging:true,intervalS:300,historyHours:72,display:true,station:17},null,{schema:3})
  const old=plan({instrument:true,clock:true,channel:2,rangeV:5,lockRoutes:true},first,{schema:3})
  const prior=structuredClone(old)
  assert.equal(old.board.cornerRadiusMm,undefined)
  const oldFiles=buildEda(old.board)
  const round=await wish('板框层记得加圆角',old)
  const newFiles=buildEda(round.board)
  assert.deepEqual(old,prior)
  assert.equal(round.delta,0)
  assert.equal(round.board.cornerRadiusMm,2)
  for(const name of ['holes','components','traces'])assert.deepEqual(round.board[name],old.board[name])
  for(const key of Object.keys(oldFiles))if(key!==pcbName)assert.equal(oldFiles[key],newFiles[key])
  assert.deepEqual({...locked(old.board),cornerRadiusMm:2},locked(round.board))
  const diff=compareBoards(round.board,old.board)
  assert.deepEqual(diff.outline,{from:0,to:2})
  assert.match(pcb(round.board,'all','',diff),/data-outline-diff/)
  const ground=await prepareGround(round.board,newFiles,{previous:{...old,copper:{filled:true}},priorFiles:oldFiles,enabled:false})
  assert.equal(ground.filled,false)
  assert.equal((await wish('修改站号为 25',old)).board.cornerRadiusMm,0)
  const edited=await wish('板框改为圆角 R2.5 mm，锁定全部走线',round)
  const next=await wish('修改站号为 25',edited)
  assert.equal(next.board.cornerRadiusMm,2.5)
  assert.equal(next.spec.station,25)
  assert.deepEqual(next.board.traces,round.board.traces)
  const back=await wish('取消圆角',next)
  assert.equal(back.board.cornerRadiusMm,0)
  assert.match(pcb(back.board,'outline'),/直角/)
  assert.doesNotMatch(pcb(back.board,'outline'),/段圆弧/)
  assert.doesNotMatch(buildFab(back.board)['WishPCB.GKO'],/^G02X/m)
  await assert.rejects(wish('板框直角',back),/无需重复/)
})

test('板框语义独立于尺寸、R 位号和传感器。不能忽略锁定、损失单位或替换不支持的整机',async()=>{
  const a=await wish('做一个带圆角的温湿度板，板框50×35mm圆角。')
  assert.deepEqual([a.spec.widthMm,a.spec.heightMm,a.spec.cornerRadiusMm],[50,35,2])
  const b=await wish('板框尺寸不变，四个角都做成半径 0.3 cm 的圆角。',a)
  assert.equal(b.board.cornerRadiusMm,3)
  const c=await wish('保持原来的圆角，增加光照。',b)
  assert.equal(c.spec.cornerRadiusMm,3)
  assert.ok(c.spec.light)
  assert.equal((await wish('保留尺寸，把板框改成直角。',c)).spec.cornerRadiusMm,0)
  assert.equal((await wish('做一块温湿度板，板框圆角半径为 1.25 毫米。')).spec.cornerRadiusMm,1.25)
  for(const phrase of ['板框锁定，改为 R3 圆角','板框圆角 R-2 mm','板框圆角 2.1234mm','板框圆角 R2和R3',
    '改为圆角 R2，板框 R3','左上角加圆角','走线圆角','板框圆角 30mil','加圆角并把板宽改成 75 mm']){
    await assert.rejects(wish(phrase,a),undefined,phrase)
  }
  for(const text of ['做个带温湿度的飞控板','做一块带 OLED 的温湿度计，板框改成六边形','温湿度记录仪，板框切角'])
    await assert.rejects(wish(text),/设计规则/)
  assert.ok(validateReply({temperature:true,cornerRadiusMm:1},'温湿度板，板框 R3 圆角').unsupported)
  assert.ok(validateReply({temperature:true,cornerRadiusMm:2},'温湿度板').unsupported)
  assert.ok(validateReply({instrument:true,air:true},'板载温湿度，板框 R3 圆角').unsupported)
  assert.throws(()=>plan({temperature:true,cornerRadiusMm:'2'}),/圆角/)
  assert.throws(()=>plan({temperature:true,cornerRadiusMm:null}),/圆角/)
})

test('圆弧净空以实际边界计算，安装孔附近的过大半径与修改过的板框源均拒绝',()=>{
  const b={widthMm:50,heightMm:35,cornerRadiusMm:3}
  assert.equal(edgeDistance(b,0,3),0)
  assert.equal(edgeDistance(b,4,1),1)
  for(const [x,y] of [[1,1],[49,1],[1,34],[49,34]])assert.ok(Math.abs(edgeDistance(b,x,y)-(3-Math.sqrt(8)))<1e-9)
  assert.equal(boxDistance(b,42,28,49,34),edgeDistance(b,49,34))
  const v=plan({temperature:true})
  const bad={...v.board,cornerRadiusMm:6}
  assert.equal(checkFab(bad).find(c=>c.id==='fab-edge').ok,false)
  assert.throws(()=>buildFab(bad),/孔圈|孔到板边/)
  assert.equal(checkDesign({...v.board,cornerRadiusMm:0},v.spec)[0].ok,false)
  assert.throws(()=>outlinePath({...b,cornerRadiusMm:17.5}),/短边/)
  const files=buildEda(v.board),sch=records(files['WishPCB/sch/Schematic1/P1.esch2'])
  for(const change of [p=>p.path[6]=0,p=>p.path[2]+=1,p=>p.locked=false,p=>p.layerId=3,p=>p.width=0,p=>p.polyType='NORMAL']){
    const layout=records(files[pcbName]),row=layout.get(id('pcb')).find(p=>p.polyType==='BOARD_OUTLINE')
    change(row)
    assert.throws(()=>auditTerminals(v.board,sch,layout),/板框/)
  }
})

test('嘉立创 GKO 回读要求单一闭合板框，逐弧检查方向、相对圆心、切点、精度和光圈',()=>{
  const board={widthMm:95,heightMm:65,cornerRadiusMm:2}
  const gko=['G04 Layer: OUTLINE*','%FSLAX45Y45*%','%MOMM*%','%ADD10C,0.1*%','G75*','G54D10*',
    'G01X0Y200000D02*','G01X0Y6300000D01*','G02X200000Y6500000I200000J0D01*',
    'G01X9300000Y6500000D01*','G02X9500000Y6300000I0J-200000D01*','G01X9500000Y200000D01*',
    'G02X9300000Y0I-200000J0D01*','G01X200000Y0D01*','G02X0Y200000I0J200000D01*','M02*'].join('\n')
  assert.deepEqual(inspectOutline(board,gko),{closed:true,lines:4,arcs:4,cornerRadiusMm:2})
  for(const [from,to] of [['G02','G03'],['I200000J0','I200001J0'],['I0J-200000','I0J200000'],['G75*',''],
    ['X9300000Y0','X9300010Y0'],['G02X0Y200000I0J200000D01*',''],['0.1*%','0.2*%'],
    ['G01X200000Y0D01*','G01X200000Y0D02*'],['M02*','G01X0Y0D01*\nM02*'],['M02*','M02*\nG01X0Y0D01*']])
    assert.throws(()=>inspectOutline(board,gko.replace(from,to)),/板框/)
  assert.throws(()=>inspectOutline({...board,cornerRadiusMm:0},gko),/板框/)
  assert.throws(()=>inspectOutline({...board,cornerRadiusMm:3},gko),/板框/)
})

test('离线重放五份板框记录。比较板图与 BOM 指纹，不把回放计作新的嘉立创复验',async()=>{
  const {cases}=JSON.parse(await readFile(new URL('../docs/outline-11.json',import.meta.url),'utf8'))
  assert.deepEqual(cases.map(c=>c.label),['RS485','I2C','panel','analog','timer'])
  for(const sample of cases){
    let v
    for(const {schema,prompt,intent} of sample.steps){
      const prior=v?.spec
      assert.deepEqual((await parseWish(prompt,{isRevision:!!v,prior})).intent,intent)
      assert.deepEqual(validateReply(intent,prompt,!!v,prior),intent)
      v=plan(intent,v,{schema})
    }
    const {board,bom}=v
    assert.equal(createHash('sha256').update(JSON.stringify([board,bom])).digest('hex'),sample.designSha256,sample.label)
    assert.equal(board.cornerRadiusMm,sample.manufacturing.outline.cornerRadiusMm)
    assert.deepEqual([board.widthMm,board.heightMm,board.components.length,board.traces.length,board.holes.length],
      [sample.widthMm,sample.heightMm,sample.components,sample.traces,sample.nonPlated])
    assert.equal(board.components.flatMap(c=>c.pads).length,sample.manufacturing.pins)
    assert.equal(board.traces.reduce((n,t)=>n+t.points.length-1,0),sample.manufacturing.segments)
    assert.equal(board.components.flatMap(c=>c.pads).filter(p=>p.net==='GND').length,sample.manufacturing.groundPads)
    assert.equal(sample.manufacturing.outline.arcs,board.cornerRadiusMm?4:0)
    assert.ok(sample.ercCount===0&&sample.drcCount===0&&sample.geometryMatch&&sample.netsMatch&&
      sample.groundMatch&&sample.outlineMatch&&sample.manufacturing.ok&&sample.manufacturing.outline.closed)
    if(sample.label==='RS485'){
      const drawing=await readFile(new URL('../docs/outline-11.svg',import.meta.url),'utf8')
      assert.equal(drawing.trim().replace('width="1060" height="750" ',''),outlineDrawing(board))
    }
  }
})
