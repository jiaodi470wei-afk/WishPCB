import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtemp,rm,readdir,writeFile} from 'node:fs/promises'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign,Conflict} from '../src/planner.mjs'
import {panelLogic,panelFiles,panelMetrics} from '../src/panel.mjs'
import {describeChannels,contactGraph} from '../web/keys.js'
import {checkLedMark} from '../src/eda/plot-check.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {assemblyGraphics,boardGraphics} from '../src/eda/artwork.mjs'
import {generate,readFiles,examples} from '../src/store.mjs'
import {guide} from '../src/guide.mjs'
import {comparison} from '../src/metrics.mjs'
import {projectTitle} from '../web/board.js'
import {purchaseList} from '../src/sourcing.mjs'

const initial=examples[15],by=(b,ref)=>b.components.find(c=>c.ref===ref)
const nets=(b,ref)=>by(b,ref).pads.map(p=>p.net)
const first=['red/key','yellow/all2','green/any2']
async function intentOf(text,parent){
  const {intent}=await parseWish(text,{isRevision:!!parent,prior:parent?.spec})
  assert.deepEqual(validateReply(intent,text,!!parent,parent?.spec),intent,text)
  return intent
}
async function wish(text,parent){
  return plan(await intentOf(text,parent),parent)
}

test('从一句话组装不同数量与逻辑的分支，不把“松开灭”当新通道',async()=>{
  for(const [text,channels] of [
    [initial,first],[examples[16],['red/key','yellow/key','green/key']],
    [examples[17],['green/any3']],[examples[18],['red/on','yellow/key','green/key']],
    ['一个按钮按下亮红灯',['red/key']],
    ['简单LED控制板，一个按键控制一个红灯',['red/key']],
    ['做个一按就亮松开就灭的红色LED小板',['red/key']],
    ['按键灯板，按下亮、松开灭',['red/key']],
    ['按键灯板，给两路独立按键和绿灯，每个按键控制一个灯',['green/key','green/key']],
    ['按键灯板，两个按键同时按下亮一颗红色 LED，任意一个松开就熄灭',['red/all2']],
    ['第一路按一下亮红灯，第二路两键同时按下亮黄灯，第三路两键任选亮绿灯',first],
    ['5 V，2 个按钮分别控制 1 颗红灯和 1 颗黄灯，松开就灭',['red/key','yellow/key']],
    ['按键灯板，两个按键同时按下亮绿灯，松开任意一个就灭',['green/all2']],
    ['给我做个5V的按键灯板，三个按键分别控制红黄绿三个指示灯，按下亮松开灭，电流不超过2mA',['red/key','yellow/key','green/key']],
    ['5V 一块带按键的指示灯板，按下红灯亮，松开灭，电流不超过2mA',['red/key']],
    ['用5V的四路独立按键灯板，每个按键点亮一盏红灯',Array(4).fill('red/key')],
    ['做个红、绿、黄三键指示灯板',['red/key','green/key','yellow/key']],
    ['5V 按键灯板，有三个按键，一个按键控红灯，另两个按键串联控制绿灯',['red/key','green/all2']],
    ['按键灯板，五路按键分别控制五颗红灯，PCB 50x85 mm，20套。',Array(5).fill('red/key')]
  ]){
    const v=await wish(text)
    assert.equal(v.spec.controller,'panel')
    assert.deepEqual(v.spec.channels,channels,text)
    assert.equal(projectTitle(v),v.title)
    assert.ok(v.checks.every(c=>c.ok))
    const {sheet,terminals}=projectView(v.board,buildEda(v.board))
    assert.equal(sheet.width,1040)
    assert.equal(terminals.pins,v.board.components.length*2)
    assert.equal(terminals.nc,0)
    assert.equal(terminals.nets,new Set(v.board.components.flatMap(c=>c.pads.map(p=>p.net))).size)
  }
  for(const i of [4,5,6,7,8,9,10,11])assert.notEqual((await intentOf(examples[i])).controller,'panel')
})

test('混合逻辑的真值表用 32 个独立预期逐行核对焊盘网络、开关状态与导出',async()=>{
  const v=await wish(initial),b=v.board
  assert.deepEqual([b.widthMm,b.heightMm,b.components.length,b.traces.length],[60,70,16,23])
  assert.deepEqual([v.spec.budgetCny,v.spec.quantity,v.bom.unit,v.bom.batch],[12,20,7.93,158.6])
  assert.deepEqual(nets(b,'J1'),['5V','GND'])
  assert.deepEqual(nets(b,'SW1'),['KEY1','5V'])
  assert.deepEqual(nets(b,'SW2'),['S2_1','5V'])
  assert.deepEqual(nets(b,'SW3'),['KEY2','S2_1'])
  for(const ref of ['SW4','SW5'])assert.deepEqual(nets(b,ref),['KEY3','5V'])
  for(let i=1;i<=3;i++){
    assert.deepEqual(nets(b,'R'+i),['KEY'+i,'A'+i])
    assert.deepEqual(nets(b,'R'+(10+i)),['KEY'+i,'GND'])
    assert.deepEqual(nets(b,'D'+i),['GND','A'+i])
  }
  const actual=contactGraph(b)
  const csv=panelFiles(v)['truth-table.csv'].trim().split('\r\n')
  assert.equal(csv.shift(),'SW1,SW2,SW3,SW4,SW5,D1,D2,D3')
  assert.equal(csv.length,32)
  for(let i=0;i<32;i++){
    const keys=[1,2,4,8,16].map(bit=>Number(!!(i&bit)))
    const expected=[keys[0],keys[1]&&keys[2],keys[3]||keys[4]]
    assert.equal(csv[i],[...keys,...expected].join(','))
    const pressed=new Set(keys.flatMap((v,i)=>v?['SW'+(i+1)]:[]))
    const got=actual(pressed)
    assert.deepEqual(got.lit,expected.flatMap((v,i)=>v?['D'+(i+1)]:[]))
    assert.ok(!got.short)
  }
  const m=panelMetrics(b,v.spec)
  assert.ok(m.rows.every(r=>r.valid&&r.upper<=3&&r.peakMa>r.upper))
  assert.equal(m.peakMa.toFixed(3),'12.538')
  assert.equal(purchaseList(v).find(p=>p.mpn==='B3F-6020').total,100)
})

test('并联、串联支路接反、限流旁路与短路都不能通过',()=>{
  const {board,spec}=plan({channels:first})
  for(const [ref,index,net] of [['SW2',0,'KEY2'],['SW4',1,'KEY1'],['SW5',1,'GND'],['D1',1,'5V'],['R2',1,'A3']]){
    const b=structuredClone(board)
    by(b,ref).pads[index].net=net
    assert.equal(panelLogic(b,spec).ok,false,ref)
    assert.throws(()=>panelFiles({board:b,spec}))
    assert.equal(checkDesign(b,spec).find(c=>c.id==='pins').ok,false)
  }
  for(const [ref,value] of [['R11','47K'],['R2','1K'],['R3','0K']]){
    const b=structuredClone(board)
    by(b,ref).value=value
    assert.equal(checkDesign(b,spec).find(c=>c.id==='led').ok,false)
  }
})

test('按实际阴极方向画平边与正号，按光绘独立拦截镜像和漏印',()=>{
  for(const v of [plan({channels:first}),plan({trigger:'hot'})]){
    const b=v.board,g=assemblyGraphics(b)
    for(const c of b.components.filter(c=>c.kind==='led')){
      const {paths,labels}=g.get(c.ref)
      const point=([x,y])=>[x,b.heightMm-y]
      const polygon=paths.filter(p=>p.points?.length===2).map(p=>({a:point(p.points[0]),b:point(p.points[1])}))
      const letters=labels.filter(p=>p.value==='K').map(p=>({a:point([p.x,p.y])}))
      assert.equal(letters.length,1)
      assert.equal(Math.sign(letters[0].a[0]-c.x),Math.sign(c.pads[0].x-c.x))
      checkLedMark(b,c,polygon,letters)
      const reverse=([x,y])=>[2*c.x-x,y]
      assert.throws(()=>checkLedMark(b,c,polygon.map(s=>({a:reverse(s.a),b:reverse(s.b)})),letters),/平边/)
      if(c.feature==='panel'){
        assert.throws(()=>checkLedMark(b,c,polygon.slice(0,1),letters),/正号/)
        assert.throws(()=>checkLedMark(b,c,polygon,[]),/阴极/)
      }
    }
    if(v.spec.controller==='panel'){
      const labels=boardGraphics(b,g).labels.map(t=>t.value)
      assert.ok(['ALL','ANY','SW2 + SW3','SW4 / SW5'].every(mark=>labels.includes(mark)))
    }
  }
})

test('追加、位号和颜色定向改版、加锁和从未锁定分支恢复',async()=>{
  const base=await wish(initial)
  const before=structuredClone(base)
  const added=await wish('再加一路独立按键点亮绿灯，保留板框、安装孔和已有走线。',base)
  assert.deepEqual(added.spec.channels,[...first,'green/key'])
  assert.deepEqual(added.spec.channelMa,[3,3,3,3])
  assert.deepEqual(added.board.traces.slice(0,23),base.board.traces)
  assert.deepEqual(added.board.components.slice(0,16),base.board.components)
  assert.deepEqual(added.board.holes,base.board.holes)
  assert.equal(added.bom.unit,9.76)
  for(const q of ['只改 D2 的电流上限到1mA。','把第二盏灯的电流改成1mA','只把黄灯电流上限改为1mA','第二路黄灯不超过 1 mA']){
    const v=await wish(q,added)
    assert.deepEqual(v.spec.channelMa,[3,1,3,3],q)
    assert.equal(by(v.board,'R2').value,'5K6')
    assert.deepEqual(v.board.traces,added.board.traces)
    assert.deepEqual(v.board.components.filter(c=>c.ref!=='R2'),added.board.components.filter(c=>c.ref!=='R2'))
  }
  assert.deepEqual((await wish('所有灯电流上限 2mA',added)).spec.channelMa,[2,2,2,2])
  const trim=await wish('把 D4 的绿灯换成红色，电流上限改为1mA。',added)
  assert.deepEqual(trim.spec.channelMa,[3,3,3,1])
  assert.deepEqual(trim.spec.channels,[...first,'red/key'])
  assert.equal(trim.bom.unit,9.68)
  assert.deepEqual(trim.board.traces,added.board.traces)
  assert.deepEqual(trim.board.components.flatMap(c=>c.pads),added.board.components.flatMap(c=>c.pads))
  assert.deepEqual(trim.board.components.filter(c=>c.value!==by(added.board,c.ref).value).map(c=>c.ref),['R4','D4'])
  const row=comparison(trim,added).rows.find(c=>c.id==='ohms4')
  assert.deepEqual([row.from,row.to,row.changed],[1800,5600,true])
  assert.deepEqual((await wish('第四路改成绿灯，上限 3mA',trim)).board,added.board)
  const held=await wish('锁定 D4、R4 和所有现有走线。',trim)
  assert.equal(held.board.traces.length,29)
  assert.deepEqual(held.board.traces,trim.board.traces.map(t=>({...t,locked:true})))
  assert.deepEqual(held.board.components,trim.board.components.map(c=>['D4','R4'].includes(c.ref)?{...c,locked:true}:c))
  await assert.rejects(wish('第四路改为黄灯',held),/D4.*锁定/)
  await assert.rejects(wish('把第四路电流上限调到2mA',held),/R4.*锁定/)
  await assert.rejects(wish('板宽改为 68 mm',held),/板框已锁定/)
  await assert.rejects(wish('再加一路按住亮黄灯',held),/原板框已锁定/)
  const fork=await wish('把第四路改成黄灯',trim)
  assert.equal(by(fork.board,'D4').value,'YELLOW')
  assert.equal(by(held.board,'D4').value,'RED')
  assert.deepEqual(base,before)
})

test('涉及多个目标、超限或型号冲突时不产生猜测的电路',async()=>{
  const prior=await wish(initial)
  for(const q of [
    '5V 按键灯板，按一下亮红灯，再按一次就灭','按键灯板，按住三秒点亮绿灯',
    '5V 两个按键控制一个红灯','电池供电的按键灯板，按下亮绿灯','按键灯板，按住亮蓝灯',
    '5V 按键灯板，按住点亮红灯，带蜂鸣器','按键灯板，独立按键控制绿灯，总电流 2mA',
    '12V的按键灯板，一个按键点亮红灯','按键灯板，三个按键分别控制红黄两颗灯',
    '5V按键灯板，四个按键同时按下亮红灯','按键灯板，两个按键同时或任选亮红灯',
    '按键灯板，按下点亮绿灯，单板预算 1元','按键灯板，按下点亮绿灯，电流上限5mA',
    '按键灯板，按下点亮绿灯，电流上限0.4mA','按键灯板，第一路按下亮红灯，第三路按下亮绿灯',
    '按键灯板，按下亮黄灯，板框 30×25mm','按键灯板，按下亮黄灯，板宽 121 mm',
    '按键灯板，按下亮黄灯，改成贴片封装','按键灯板，按键按下红灯灭，松开亮'
  ]){
    const {intent}=await parseWish(q)
    assert.throws(()=>plan(intent),Conflict,q)
  }
  const dual=await wish('再加一路按键点亮绿灯',prior)
  for(const q of [
    'D2和D3的电流改为1mA','把第八路改为红灯','第二路红灯改为绿色，限流1mA',
    '只把绿灯电流上限改成1mA','第二路的 D3 改成黄灯','只把第二路改成常亮，限流1mA',
    '不要再加一路独立按键点亮绿灯','再加一路按住亮黄灯，D1改成绿灯',
    '改成黄灯，50套','只把 R2 的电流上限改为1mA','改成两键串联，20 套',
    '第二路改成红灯，每路电流上限 1mA','把第二路换成红灯，第三路换成黄灯'
  ]){
    const {intent}=await parseWish(q,{isRevision:true,prior:dual.spec})
    assert.throws(()=>plan(intent,dual),Conflict,q)
  }
  for(const channels of [[],['red/on'],['blue/key'],['red/all4'],Array(7).fill('red/key'),Array(4).fill('green/all3')]){
    assert.throws(()=>plan({channels}),Conflict)
  }
  for(const channels of [['red/key'],[...first].reverse(),['red/key','yellow/any2','green/any2']]){
    const reply=validateReply({...await intentOf(initial),channels},initial)
    assert.throws(()=>plan(reply),/不一致/)
  }
  const prompt='只把D2的电流上限改成1mA'
  for(const bad of [{ledMaxMa:1},{ledMaxMa:1,channelIndex:3},{ledMaxMa:1,channelIndex:2,panelColor:'red'}])
    assert.throws(()=>plan(validateReply(bad,prompt,true,prior.spec),prior),/不一致/)
  for(const bad of [{channelIndex:0},{channelIndex:1.2},{panelColor:'blue'},{channels:['red/invalid']},{channels:Array(7).fill('red/key')}]){
    assert.throws(()=>validateReply(bad,prompt,true,prior.spec),/字段规范/)
  }
})

test('自动排布覆盖两种支路并排的次序与电流边界，最大版逐行检查 1024 种按法',()=>{
  const modes=['key','all2','any2','all3','any3','on']
  let checked=0
  for(const a of modes)for(const b of modes){
    if(a==='on'&&b==='on')continue
    const compact=!!(checked%2),ledMaxMa=[.5,1,1.5,2,3,4][checked%6]
    const v=plan({channels:['red/'+a,'green/'+b],ledMaxMa,...compact?{compact:true}:{}})
    const m=panelMetrics(v.board,v.spec)
    const view=projectView(v.board,buildEda(v.board))
    assert.equal(view.terminals.pins,v.board.components.length*2)
    assert.ok(v.checks.every(c=>c.ok))
    assert.ok(m.rows.every(r=>r.valid&&r.upper<=ledMaxMa))
    assert.equal(m.switches.length,describeChannels(v.spec.channels).reduce((n,r)=>n+r.count,0))
    for(const {id,mode} of m.rows){
      assert.equal(!!by(v.board,'R'+(id+10)),mode!=='on')
      if(mode==='on')assert.deepEqual(nets(v.board,'R'+id),['5V','A'+id])
    }
    checked++
  }
  assert.equal(checked,35)
  const ten=plan({channels:['green/any3','red/all3','yellow/key','red/key','yellow/key','green/key'],ledMaxMa:4})
  const {ok,records,keys}=panelLogic(ten.board,ten.spec,{table:true})
  assert.ok(ok)
  assert.equal(keys.length,10)
  assert.equal(records.length,1024)
  for(const [i,row] of records.entries()){
    const k=Array.from({length:10},(_,j)=>(i>>j)&1)
    assert.deepEqual(row,[...k,k[0]|k[1]|k[2],k[3]&k[4]&k[5],...k.slice(6)])
  }
})

test('离线工程含真实接线、装配图与状态表，篡改状态表后停止读取和改版',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wishpcb-panel-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const options={dir,verify:async()=>({available:false,ok:false,detail:'离线'})}
  const v=await generate({prompt:initial},options)
  const files=await readFiles(v,dir)
  assert.equal(files['truth-table.csv'].toString().trim().split('\r\n').length,33)
  assert.match(files['procurement.csv'].toString(),/B3F-6020/)
  assert.ok(!files['firmware/main.py'])
  const page=guide(v,files)
  assert.match(page,/按键状态表 CSV/)
  assert.match(page,/所有键按下才亮/)
  assert.match(page,/按住任意一键就亮/)
  assert.ok(page.includes('/api/truth-table/'+v.id))
  assert.ok(guide(v,files,{archive:'sample.zip'}).includes('../workspace/'+v.id+'/truth-table.csv'))
  await assert.rejects(generate({prompt:'把板宽改为 70mm',parent:v.id},options),/板框已锁定/)
  assert.deepEqual(await readFiles(v,dir),files)
  await writeFile(join(dir,v.id,'truth-table.csv'),'tampered')
  await assert.rejects(readFiles(v,dir),/truth-table.csv/)
  await assert.rejects(generate({prompt:'把第一路改为黄灯',parent:v.id},options),/truth-table.csv/)
  assert.deepEqual(await readdir(dir),[v.id])
})
