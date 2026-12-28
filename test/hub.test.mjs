import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {understand} from '../src/requirements.mjs'
import {parameters} from '../src/hub/config.mjs'
import {families,alternatives,linkDefaults,balanced,ids,lines,pinNets} from '../src/hub/catalog.mjs'
import {canTime,uartTime,allocate} from '../src/hub/resources.mjs'
import {estimateHub,scoreHub} from '../src/hub/plan.mjs'
import {pathQuality} from '../src/hub/check.mjs'
import {hubProfile} from '../src/hub/firmware.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {hubReview} from '../src/hub/review.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {projectView} from '../src/eda/view.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {records,auditTerminals} from '../src/eda/terminals.mjs'
import {id} from '../src/eda/records.mjs'
import {verifyLand} from '../src/hub/lands.mjs'
import {placementData} from '../src/hub/assembly.mjs'
import {primary,requests} from '../scripts/hub-cases.mjs'
import {sweep,parsed} from '../scripts/hub-matrix.mjs'
import {orderedRequests} from '../scripts/hub-permutations.mjs'
import {hubChips,hubEdits,hubLegend,hubPanel} from '../web/hub.js'

const read=async(text,prior)=>(await parseWish(text,{prior,isRevision:!!prior})).intent
const query=async(text,prior)=>{
  const a=await read(text,prior)
  assert.ok(!a.unsupported&&a.hub&&a.auto,JSON.stringify([text,a]))
  assert.deepEqual(validateReply(a,text,!!prior,prior),a)
  return a
}
const reject=async(text,prior)=>assert.ok((await read(text,prior)).unsupported?.length,text)
const device=model=>families.find(d=>d.model===model)
const baseText=primary.replace('自动选层，优化布局布线','四层板，常规布局')
let normal
const solve=async()=>normal??=plan(await query(baseText))
const clean=o=>o.map(({locked,...v})=>v)
const tag=(board,ref)=>board.components.find(c=>c.ref===ref)
const nets=(board,ref)=>tag(board,ref)?.pads.map(p=>p.net)

test('通信台 · 不指定零件、外部模型不能丢条件或自行补参数',async()=>{
  const a=await query(primary)
  assert.equal(a.mcu,undefined)
  assert.equal(a.cornerRadiusMm,3)
  assert.equal(a.idleMs,2000)
  assert.deepEqual(a.links,[{type:'can',rate:500000},{type:'485',rate:115200},{type:'232',rate:57600},{type:'uart',level:'ref',rate:115200}])
  for(const patch of [{links:a.links.slice(1)},{links:[...a.links].reverse()},{armKey:false},{mcu:'STM32F030C8T6'},{layerCount:2},{budgetCny:999}]){
    assert.throws(()=>validateReply({...a,...patch},primary))
  }
  const b=await query(requests.implicit)
  assert.deepEqual(b.links,[{type:'can'},{type:'485'},{type:'485'},{type:'uart'}])
  assert.throws(()=>validateReply({...b,links:b.links.map(linkDefaults)},requests.implicit))
  assert.notEqual(b.links[3].level,'ref')
  const profile=estimateHub(b)
  assert.deepEqual(profile.hub.io.map(e=>e.rate),[500000,115200,115200,115200])
  assert.equal(profile.hub.io[3].level,'ref')
  assert.equal((await understand(requests.implicit)).labels.filter(l=>l.includes('含自动配置')).length,4)
  for(const [,p]of hubChips)await query(p)
})

test('通信台 · 中英文、口数、每口或共用参数及机械约束',async()=>{
  const list=async text=>(await query(text)).links
  const p=await list('电脑接 USB，能看 485、232、422 的调试板')
  assert.deepEqual(p.map(e=>e.type),['485','232','422'])
  assert.deepEqual(p.map(linkDefaults).map(e=>e.rate),[115200,9600,115200])
  assert.deepEqual(await list('USB 转 CAN 2.0B 1M，3V3 串口 9600'),[{type:'can',rate:1000000},{type:'uart',rate:9600,level:3.3}])
  assert.deepEqual(await list('USB 到 232 和 TTL，分别为 115200 和 9600'),[{type:'232',rate:115200},{type:'uart',rate:9600}])
  assert.deepEqual(await list('USB 转 RS485 和 RS-422，共用 115200，偶校验'),['485','422'].map(type=>({type,rate:115200,format:'8E1'})))
  assert.deepEqual(await list('USB 转三路 RS-485，分别是 115200、57600、9600，偶校验'),[115200,57600,9600].map(rate=>({type:'485',rate,format:'8E1'})))
  assert.deepEqual(await list('USB 转两路 TTL，电平分别为 1.8V 和 3.3V，均为 9600'),[1.8,3.3].map(level=>({type:'uart',rate:9600,level})))
  assert.deepEqual((await list('USB 调试板，CAN 500 k，RS-485 9.6k，RS-422 115.2k')).map(e=>e.rate),[500000,9600,115200])
  assert.deepEqual(await list('USB 转 RS-485 × 2，共地'),[{type:'485'},{type:'485'}])
  const z=await query('USB 调试板，TTL 5 V 串口 115200，板框 100 × 80 mm，R3，四层板，预算 128 元，掉线 1.5 秒')
  assert.deepEqual(z.links,[{type:'uart',level:5,rate:115200}])
  assert.deepEqual([z.widthMm,z.heightMm,z.layerCount,z.budgetCny,z.idleMs],[100,80,4,128,1500])
})

test('通信台 · 不把隔离、高压、满载、错误时序、未实现的总线或指名器件简化成其他电路',async()=>{
  for(const s of ['两路 CAN','CAN FD','CAN，500','CAN 750k','CAN 与 LIN','CAN 125K，500K','RS485 1200','RS485 12000',
    '全双工 RS-485','半双工 RS422','RS485，24V电源','RS485，电源24 V','CAN，12V供电','RS422和SPI','3.6V TTL 9600',
    'RS485，100 Ω端接','四路RS232','RS-422 460800、RS485 921600','RS485，外接电源','RS485 8E2','TTL 5V 7E1',
    'RS-485，调试车载设备','RS-485 和 CAN 互转','CAN Modbus 网关','RS232，必须隔离','CAN 满速无损','RS485 断开 0.1 秒撤销许可',
    'CAN 500K，主控用 STM32','RS-485，三层板','RS-485，终端电阻，不要终端电阻','RS-485，硬件流控','RS-485，硬件时间戳',
    'CAN，车规','CAN，微秒精度','RS-232，电池供电','UART，Type-C','UART，屏幕显示'])await reject('USB 通信调试板，'+s)
  assert.ok(!(await read('测 UART 的逻辑波形和占空比')).hub)
  assert.ok(!(await read('做温湿度采集板，RS485 串口')).hub)
  assert.ok(!(await read('做电机控制，带 CAN 接口')).hub)
  for(const o of [{armKey:1},{mcu:'fixed'},{links:[{type:'485',level:3.3}]},{links:[{type:'uart',level:0}]},
    {links:[{type:'can',rate:null}]},{links:[{type:'uart',format:'8E2'}]},{links:[{type:'422',pin:'PA3'}]},{links:[{type:'toString'}]},
    {idleMs:100},{bufferBytes:8192},{links:[]},{layerCount:6},{quantity:0},{widthMm:83.5},{quantity:Infinity}]){
    assert.throws(()=>parameters({auto:true,hub:true,links:[{type:'485'}],...o}))
  }
})

test('通信台 · 所有电路组合及排列都能解析，当作新输入而非查样例',async()=>{
  const rows=sweep(),ordered=orderedRequests()
  assert.equal(rows.length,111)
  assert.equal(ordered.length,741)
  for(const r of [...rows,...ordered]){
    const intent=await parsed(r)
    assert.deepEqual(validateReply(intent,r.prompt),intent)
    if(intent.ordered)assert.ok(intent.links.every(e=>!('rate' in e)))
  }
})

test('通信台 · 重算 F1 和 F0 的 APB 位时序、波特率及寄存器字段',()=>{
  for(const c of [36e6,48e6]){
    for(const k of [10,20,50,100,125,250,500,800,1000]){
      const a=canTime(c,k*1000)
      assert.equal(a.tq*a.brp*k*1000,c)
      assert.equal(1+(a.btr&1023),a.brp)
      assert.equal(1+(a.btr>>16&15),a.bs1)
      assert.equal(1+(a.btr>>20&7),a.bs2)
      assert.equal(1+(a.btr>>24&3),a.sjw)
      assert.ok(a.samplePct>=75&&a.samplePct<=90&&a.bs2>=a.sjw)
    }
    for(const rate of [2400,4800,9600,14400,19200,38400,57600,115200,230400,460800,576000,921600]){
      const t=uartTime(c,rate)
      assert.ok(t.div>=16&&Math.abs(t.ppm)<=15000)
      assert.equal(t.div,Math.round(c/rate))
    }
  }
  assert.throws(()=>canTime(48e6,500123))
  assert.throws(()=>uartTime(8e6,921600))
})

test('通信台 · 预留上位机、缓存、预算、顺序和可选前端约束产生不同方案',async()=>{
  const models=new Set()
  for(const [key,name] of Object.entries({uart:'STM32F030C8T6',mix:'STM32F103C8T6',wide:'STM32F103CBT6',three:'STM32F072C8T6'})){
    const est=estimateHub(await query(requests[key]))
    assert.equal(est.model,name)
    models.add(name)
    assert.equal(new Set(est.hub.io.map(e=>e.controller)).size,est.hub.io.length)
    if(est.hub.ordered)assert.deepEqual(est.hub.io.map(e=>e.slot),est.hub.io.map((_,i)=>i))
    if(key==='uart')assert.equal(est.hub.io[0].part,'3V3')
    if(key==='three')assert.deepEqual(est.hub.io.map(e=>e.part),['TXU0202DCUR','3V3','TXU0202DCUR'])
    if(key==='mix')assert.deepEqual(est.hub.io.map(e=>e.format),[undefined,'8N2','8E1'])
  }
  const i=await query(primary)
  const b=estimateHub({...i,flashKB:128,bufferBytes:2000})
  models.add(b.model)
  assert.equal(models.size,5)
  assert.equal(b.hub.rxSize,2048)
  assert.equal(b.model,'STM32F072CBT6')
  for(const patch of [{budgetCny:10},{widthMm:90},{heightMm:70},{bufferBytes:4096},{ramKB:20}])assert.throws(()=>estimateHub({...i,...patch}))
  const {cornerRadiusMm,...rest}=i,r=parameters(rest)
  for(const d of ['STM32F030C8T6','STM32F103CBT6'])assert.throws(()=>allocate(r,device(d),{}),/串口/)
  for(const [type,rate,mpn]of [['485',115200,'THVD1410DR'],['485',921600,'THVD1450DR'],['422',115200,'THVD1452DR'],
    ['232',230400,'TRS3221EIPWR'],['232',460800,'TRSF3221EIPWR'],['can',500000,'TCAN330DR']])
    assert.equal(alternatives({type,rate},true)[0].part,mpn)
  assert.equal(alternatives({type:'can',rate:500000},false)[0].part,'TCAN332DR')
})

test('通信台 · 初始实布与原理图、丝印、孔、差分对和装配清单一致',async()=>{
  const a=await solve(),{spec:s,board:b,selection:{routing:q}}=a
  assert.deepEqual([...a.checks,...checkDesign(b,s),...checkFab(b)].filter(t=>!t.ok),[])
  assert.equal(a.selection.candidates.filter(d=>d.state==='selected').length,1)
  assert.equal(s.mcu,'STM32F072C8T6')
  assert.deepEqual([s.widthMm,s.heightMm,s.cornerRadiusMm,s.layerCount],[116,72,3,4])
  assert.equal(a.bom.unit,61.78)
  assert.equal(b.components.length,75)
  assert.ok(b.components.every(c=>/^C\d+$/.test(c.source.lcsc)))
  assert.equal(b.holes.length,4)
  assert.deepEqual(projectView(b,buildEda(b)).terminals,{pins:260,nc:17,nets:58})
  assert.deepEqual(s.hub.io.map(e=>e.part),['TCAN330DR','THVD1410DR','TRS3221EIPWR','TXU0202DCUR'])
  for(const e of s.hub.io){
    const r=ids(e.i)
    assert.deepEqual(nets(b,r.u),pinNets(e))
    assert.deepEqual(nets(b,r.j),lines(e))
    assert.equal(tag(b,r.u).value,e.part)
    assert.equal(b.stm32.pinout[e.tx].net,'P'+(e.i+1)+'_DIN')
    assert.equal(b.stm32.pinout[e.rx].net,'P'+(e.i+1)+'_DOUT')
    if(balanced(e))assert.equal(tag(b,r.term).value,'120R')
  }
  assert.deepEqual(nets(b,'U11'),['P1_DIN','GND','3V3','P1_DOUT','GND','P1_L','P1_H','P1_S'])
  assert.deepEqual(nets(b,'U12'),['P2_DOUT','P2_EN','P2_EN','P2_DIN','GND','P2_A','P2_B','3V3'])
  assert.equal(nets(b,'U13')[15],'P3_EN')
  assert.deepEqual(nets(b,'U14'),['P4_BIN','GND','3V3','P4_DOUT','P4_DIN','3V3','P4_REF','P4_BOUT'])
  assert.deepEqual(nets(b,'J14'),['P4_TX','P4_RX','P4_REF','GND'])
  assert.deepEqual(nets(b,'J24'),['P4_JTX','P4_TX'])
  assert.deepEqual(nets(b,'R32'),['P2_EN','GND'])
  const quality=pathQuality(b)
  assert.equal(quality.busVias,0)
  assert.equal(quality.skew,0)
  assert.equal(quality.pairs.length,2)
  assert.ok(quality.pump>0&&quality.pump<=5.5)
  assert.ok(scoreHub({...q,changes:q.changes+1})>scoreHub(q))
  assert.ok(scoreHub({...q,sharp:q.sharp+1})>scoreHub(q))
})

test('通信台 · 改错任一关键引脚、参考电压、端接、串阻、保护、铜线或时序即失败',async()=>{
  const {board,spec}=await solve()
  for(const [ref,edit]of [
    ['J11',c=>c.pads.reverse()],['J22',c=>c.pads.reverse()],['R41',c=>c.value='100R'],['R32',c=>c.value='1K'],
    ['R71',c=>c.pads[1].net='GND'],['R74',c=>c.value='10K'],['U11',c=>c.pads[7].net='GND'],
    ['U12',c=>c.pads[1].net='GND'],['U13',c=>c.pads[15].net='3V3'],['D21',c=>c.pads[2].net='P1_H'],
    ['U14',c=>c.pads[6].net='3V3'],['J24',c=>c.pads[1].net='P4_RX'],['R54',c=>c.value='0R'],
    ['C54',c=>c.value='10nF'],['SW2',c=>c.pads[1].net='3V3']
  ]){
    const b=structuredClone(board)
    edit(tag(b,ref))
    assert.ok(checkDesign(b,spec).some(c=>!c.ok),ref)
  }
  for(const change of [
    b=>b.traces.find(q=>q.net==='P1_H').width=.25,
    b=>b.traces.find(q=>q.net==='P2_B').layer='bottom',
    b=>b.traces.find(q=>q.net==='P3_VP').layer='bottom',
    b=>b.traces.pop(),
    b=>b.cornerRadiusMm=0,
    (b,s)=>s.hub.io[0].timing.btr++,
    (b,s)=>s.hub.io[1].controller=1,
    (b,s)=>s.hub.io[3].level=3.3,
    (b,s)=>s.hub.ram=100,
    (b,s)=>s.placement.fan=20
  ]){
    const b=structuredClone(board),s=structuredClone(spec)
    change(b,s)
    assert.ok(checkDesign(b,s).some(c=>!c.ok),String(change))
  }
})

test('通信台 · 固件、联查和装配文件使用同一组引脚与版本',async()=>{
  const a=await solve(),{board:b,spec:s}=a
  const f=coreFiles(b,s),h=hubProfile(s)
  assert.match(h.key,/^[A-F0-9]{12}$/)
  for(const name of ['channel-map.csv','transceiver-options.csv','assembly-check.csv','pinout.csv','mcu-pins.csv','firmware/link.html'])assert.ok(f[name])
  assert.ok(f['firmware/board.h'].includes(h.key)&&f['firmware/link.html'].includes(h.key))
  assert.match(f['firmware/board.h'],/HOST_DIV 52u/)
  assert.match(f['firmware/vectors.h'],/irq29\(void\).*serial_irq.*serial_irq/)
  assert.match(f['firmware/vectors.h'],/irq30\(void\).*can_irq/)
  assert.ok(!f['firmware/link.html'].includes('/*PROFILE*/'))
  assert.doesNotMatch(f['firmware/link.html'],/<script[^>]*\bsrc=/i)
  const view=hubReview(b,String),panel=hubPanel(a,s=>s,(k,v)=>k+' '+v)
  for(const e of h.ports){
    const code='P'+(e.i+1)
    assert.ok(f['channel-map.csv'].includes(e.part)&&view.includes(e.part)&&panel.includes(e.part))
    assert.ok(view.includes('data-target="'+code+'"')&&view.includes(code+'_DIN')&&view.includes(code+'_DOUT'))
    assert.ok(hubLegend(s.hub,'通道 '+code).includes(e.tx))
  }
  for(const [,p]of hubEdits(s.hub))await query(p,s)
})

test('通信台 · 提速和扩容自动换件，锁定全部走线和端口，拒绝改变锁定的电路',async()=>{
  const base=await solve(),{board:b,spec:s}=base
  for(const [k,ref,value]of [['fast','U12','THVD1450DR'],['alt','U13','TRSF3221EIPWR'],['deep','U1','STM32F072CBT6']]){
    const input=await query(requests[k],s)
    assert.equal(input.lockRoutes,true)
    assert.equal(input.lockRefs.length,10)
    const v=plan(input,base)
    assert.equal(tag(v.board,ref).value,value)
    assert.ok(v.board.traces.every(t=>t.locked))
    assert.deepEqual(clean(v.board.traces),clean(b.traces))
    assert.deepEqual(clean(v.board.vias),clean(b.vias))
    for(const part of input.lockRefs){
      const [x,y]=[tag(v.board,part),tag(b,part)]
      assert.deepEqual([x.x,x.y,x.value,x.footprint,x.locked],[y.x,y.y,y.value,y.footprint,true])
    }
    assert.notEqual(hubProfile(v.spec).key,hubProfile(s).key)
    if(k==='alt')assert.equal(v.spec.hub.io[2].format,'8E1')
    if(k==='deep')assert.equal(v.spec.hub.rxSize,2048)
    if(k==='fast')assert.equal(v.spec.hub.idleMs,1000)
  }
  const reset=await query('去掉所有终端电阻，关闭所有灯',s)
  assert.equal(reset.termination,false)
  assert.equal(reset.indicator,false)
  assert.equal(reset.activity,false)
  assert.equal((await query('P2 改成 RS-422，保持速率',s)).links[1].rate,s.hub.io[1].rate)
  for(const t of ['P5 改 115200','P1 改成 500，取消活动灯','P2 改成 300 波特','P3 速率 300，改成 8E1','P2 改成 8E2','改成双层板'])
    await reject(t,s)
  for(const t of ['锁定所有接口和全部走线，P2 改为 RS422','锁定 U12 和所有走线，P2 改成 921600','锁定全部走线，去掉所有终端电阻']){
    const input=await read(t,s)
    assert.throws(()=>plan(input,base),undefined,t)
  }
})

test('通信台 · 追加上电高阻不移动接口，RX 独立接收，原理图不许穿过电容',async()=>{
  const base=await solve(),previous=base.spec
  const lock=await query('所有接口和走线锁定，TTL TX 自动高阻',previous)
  assert.ok(lock.lockRoutes&&lock.txHiZ)
  assert.throws(()=>plan(lock,base))
  const a=await query(requests.guard,previous)
  assert.equal(a.txHiZ,true)
  assert.equal(a.lockRefs.length,10)
  assert.ok(!a.lockRoutes)
  const v=plan(a,base),{board:b,spec:s}=v
  for(const k of a.lockRefs){
    assert.deepEqual(clean([tag(base.board,k)]),clean([tag(b,k)]))
    assert.equal(tag(b,k).locked,true)
  }
  assert.deepEqual(nets(b,'U14'),['3V3','GND','P4_DIN','P4_BOUT','P4_EN','P4_REF'])
  assert.deepEqual(nets(b,'U24'),['P4_REF','GND','P4_BIN','P4_DOUT','P4_REF','3V3'])
  assert.deepEqual(nets(b,'R84'),['P4_EN','GND'])
  assert.ok(s.hub.io[3].en)
  for(const k of ['U14','U24']){
    const c=tag(b,k)
    assert.equal(c.source.mpn,'TXU0101DBVR')
    assert.equal(c.source.lcsc,'C7136368')
    assert.equal(c.pads.length,6)
  }
  assert.notEqual(hubProfile(s).key,hubProfile(previous).key)
  assert.deepEqual([...checkDesign(b,s,base.board),...checkFab(b)].filter(k=>!k.ok),[])
  const files=buildEda(b)
  assert.deepEqual(projectView(b,files).terminals,{pins:270,nc:16,nets:59})
  const sch=records(files['WishPCB/sch/Schematic1/P1.esch2'])
  const page=sch.get(id('sheet')),p=page.find(r=>r.id===id('schematic','C64'))
  const trace=page.find(r=>r.kind==='LINE'&&r.startX>p.x&&r.startX<p.x+200&&r.startY===p.y-15)
  trace.endX=p.x-20
  assert.throws(()=>auditTerminals(b,sch,records(files['WishPCB/pcb/PCB1.epcb2'])),/C64.*穿过/)
  for(const c of b.components)assert.ok(verifyLand(c))
  const backwards=structuredClone(tag(b,'U14'))
  for(const p of backwards.pads)p.x=2*backwards.x-p.x
  assert.throws(()=>verifyLand(backwards),/镜像/)
  for(const [ref,attribute,change]of [['J1','drill',.1],['U24','width',.005],['U1','x',.04],['C64','y',.15]]){
    const moved=structuredClone(tag(b,ref))
    moved.pads[0][attribute]+=change
    assert.throws(()=>verifyLand(moved),/焊盘/)
  }
  // Produce a minimal native-like table for negative tests. Native builds
  // independently consume the editor's actual coordinates.
  const tsv=b.components.map(c=>{
    const mid=axis=>{
      const a=c.pads.map(p=>p[axis])
      return (Math.min(...a)+Math.max(...a))/2
    }
    const xy=[mid('x'),b.heightMm-mid('y'),c.x,b.heightMm-c.y,c.pads[0].x,b.heightMm-c.pads[0].y]
    return [c.ref,c.value,c.footprint,...xy.map(n=>n+'mm'),c.pads.length,'T',0,c.mount==='SMD'?'Yes':'No']
  })
  const readPick=()=>placementData(v,Buffer.from('\ufeffheader\r\n'+tsv.map(row=>row.join('\t')).join('\r\n'),'utf16le'))
  const placement=readPick()
  assert.equal(placement.stats.pins,270)
  const a14=placement.parts.find(c=>c.ref==='U14'),a24=placement.parts.find(c=>c.ref==='U24')
  assert.equal(a14.side,'右上')
  assert.equal(a24.side,'左下')
  assert.deepEqual(a14.opposites,['U24'])
  tsv.find(row=>row[0]==='U14')[7]='1mm'
  assert.throws(readPick,/U14 贴装数据/)
  const broken=structuredClone(b)
  tag(broken,'U24').pads[4].net='P4_EN'
  assert.equal(checkDesign(broken,s,base.board).find(t=>t.id==='mapped').ok,false)
})

test('通信台 · 本地 3.3 V 只门控 TX，不要外部参考脚或第二只转换器',async()=>{
  const {board:b,spec:s}=plan(await query(requests.highz))
  assert.equal(s.layerCount,2)
  assert.equal(s.hub.io[0].rate,9600)
  assert.equal(tag(b,'U11').value,'TXU0101DBVR')
  assert.deepEqual(nets(b,'U11'),['3V3','GND','P1_DIN','P1_BOUT','P1_EN','3V3'])
  assert.equal(tag(b,'U21'),undefined)
  assert.deepEqual(nets(b,'J11'),['P1_TX','P1_RX','GND'])
  assert.deepEqual(nets(b,'R61'),['P1_DOUT','P1_RX'])
  assert.deepEqual(nets(b,'R81'),['P1_EN','GND'])
  assert.deepEqual([...checkDesign(b,s),...checkFab(b)].filter(k=>!k.ok),[])
  const f=coreFiles(b,s)
  assert.ok(!f['firmware/link.html'].includes('/*TTL_POLICY*/'))
})

test('通信台 · 两层 USB 数据线采用独立对地保护，VBUS 不从底层横穿数据对',async()=>{
  const d=plan(await query(requests.uart)),{board:b,spec:s}=d
  assert.equal(s.layerCount,2)
  assert.equal(s.usbProtector,'TPD2E2U06QDBZRQ1')
  const part=tag(b,'D4')
  assert.equal(part.source.mpn,s.usbProtector)
  assert.equal(part.source.lcsc,'C488151')
  assert.deepEqual(nets(b,'D4'),['USB_N','USB_P','GND'])
  assert.deepEqual(part.pads.map(q=>[q.width,q.height]),[[.6,1.3],[.6,1.3],[.6,1.3]])
  assert.ok(!b.traces.some(t=>t.layer==='bottom'&&t.net==='VBUS'&&t.edge.includes('D4')))
  assert.equal(d.checks.find(t=>t.id==='hub-usb-tv').ok,true)
  assert.equal(projectView(b,buildEda(b)).terminals.pins,136)
  assert.deepEqual([...checkDesign(b,s),...checkFab(b)].filter(k=>!k.ok),[])
})
