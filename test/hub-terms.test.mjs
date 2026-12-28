import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
import {stations} from '../scripts/hub-cases.mjs'
import {hubChips,hubEdits} from '../web/hub.js'
import {channelQuery} from '../src/hub/tools/channels.mjs'
import {parsed} from '../scripts/hub-matrix.mjs'
import {complete} from '../scripts/hub-variants.mjs'
import {orderedRequests} from '../scripts/hub-permutations.mjs'

// Descriptions are generated only for language regression, not used by
// the planner. Bind the rate clauses in reverse physical mention order.
function endpointRequest(types,config){
  const labels=['甲端','乙端','丙端','丁端']
  const io=types.map((type,i)=>labels[i]+'接'+({can:'经典CAN',485:'RS-485',422:'RS-422',232:'RS-232',direct:'TTL 3.3V',shifted:'TTL 1.8V'})[type])
  const data=config.links.map(({type,rate,format},i)=>labels[i]+'跑'+(type==='can'?rate/1000+'k':rate+(format?' '+format:'')))
  const terms=['给电脑配个共地的USB联调器',io.join('、'),...data.reverse(),'四层板','用按键确认后才发送','各口独立活动灯','优化布线','R3']
  if(config.silent===false)terms.push('CAN只用控制器监听，不要硬件静默')
  if(config.txHiZ)terms.push('没授权时逻辑口TX不能驱动对端，接收常开')
  for(const [i,e] of config.links.entries())if(e.txHiZ!=null)
    terms.push('J'+(i+11)+(e.txHiZ?'上电、复位和撤销许可后 TX 自动高阻':'用跳帽断开发送'))
  if(config.ordered)terms.push('从左到右与输入顺序一致')
  return terms.join('，')+'。'
}

function panelRequest(types){
  const labels=['左边','中间','中间','右边']
  const io=types.map((type,i)=>{
    const word=types.length===1?'':labels[i===types.length-1?3:i]
    return word+'接'+({can:'CAN',485:'RS485',422:'全双工RS422',232:'RS232',direct:'3.3V调试串口',shifted:'外部参考TTL'})[type]
  })
  return '我想用电脑USB同时调试这些口，'+io.join('，')+'。'+(types.length===1?'按顺序，':'')+'四层，R3。'
}

async function checked(prompt){
  const {intent}=await parseWish(prompt,{provider:'local'})
  assert.ok(intent.hub&&!intent.unsupported,prompt+' '+JSON.stringify(intent.unsupported))
  assert.deepEqual(validateReply(intent,prompt),intent)
  return intent
}

test('通信台 · 575 种电路用设备名绑定、逆序写波特率，与逐口直述的约束一致',async()=>{
  const unique=new Set()
  for(const item of complete()){
    const expected=await parsed(item),prompt=endpointRequest(item.types,expected)
    assert.deepEqual(await checked(prompt),expected,prompt)
    unique.add(prompt)
  }
  assert.equal(unique.size,575)
})
test('通信台 · 741 种基本板边排列用左右位置描述，必须保持实际口序',async()=>{
  const unique=new Set()
  for(const item of orderedRequests()){
    const expected=await parsed(item),prompt=panelRequest(item.types)
    assert.deepEqual(await checked(prompt),expected,prompt)
    unique.add(prompt)
  }
  assert.equal(unique.size,741)
})

test('通信台 · 仪器名称和速率不相邻，重复物理制式与普通串口电平',async()=>{
  const a=await checked('实验台要USB去连PLC的485和打印机的232，打印机19200 8N1，PLC9600 8E1，按顺序，R4')
  assert.ok(a.ordered&&a.cornerRadiusMm===4)
  assert.deepEqual(a.links,[{type:'485',rate:9600,format:'8E1',peer:'PLC'},{type:'232',rate:19200,format:'8N1',peer:'打印机'}])
  const b=await checked('实验室USB调试板，PLC走RS485，HMI接RS485，HMI用38400 8E1，PLC跑9600 8N1。')
  assert.deepEqual(b.links,[{type:'485',rate:9600,format:'8N1',peer:'PLC'},{type:'485',rate:38400,format:'8E1',peer:'HMI'}])
  const c=await checked('USB调试板，接台账系统的扫码枪走RS232，PLC走RS485，PLC9600 8E1，扫码枪115200。')
  assert.deepEqual(c.links,[{type:'232',rate:115200,peer:'扫码枪'},{type:'485',rate:9600,format:'8E1',peer:'PLC'}])
  const d=await checked('做个USB多协议调试板，PLC走485、打印机走232、HMI接422，三路都要独立指示，PLC跑9600 8E1，打印机19200，HMI115200。')
  assert.ok(d.activity)
  assert.deepEqual(d.links,[{type:'485',rate:9600,format:'8E1',peer:'PLC'},{type:'232',rate:19200,peer:'打印机'},{type:'422',rate:115200,peer:'HMI'}])
  const e=await checked('做个双通道485转USB。第一个口9600 8E1，第二个口115200，终端电阻能跳选，上电别发数据。')
  assert.ok(e.termination)
  assert.deepEqual(e.links,[{type:'485',rate:9600,format:'8E1'},{type:'485',rate:115200}])
})

test('通信台 · 设备名共用速率、重复提及制式和冲突检测',async()=>{
  const a=await checked('USB联调，PLC和HMI各一路485，打印机一路232，PLC和HMI都用9600 8E1，打印机19200。')
  assert.deepEqual(a.links,[
    {type:'485',peer:'PLC',rate:9600,format:'8E1'},
    {type:'485',peer:'HMI',rate:9600,format:'8E1'},
    {type:'232',peer:'打印机',rate:19200}
  ])
  const b=await checked('USB调试板，PLC走RS485，HMI接RS485，打印机走RS232，PLC的485 9600，HMI的485 19200，打印机的232 115200。')
  assert.deepEqual(b.links.map(e=>[e.peer,e.rate]),[['PLC',9600],['HMI',19200],['打印机',115200]])
  const c=await checked('USB联调，RS485接PLC，RS422接HMI，RS232接打印机，HMI用38400，PLC用9600和打印机用19200。')
  assert.deepEqual(c.links.map(e=>[e.peer,e.rate]),[['PLC',9600],['HMI',38400],['打印机',19200]])
  // The model cannot inject a label or swap two devices.
  const swapped=structuredClone(b)
  swapped.links[0].peer='HMI'
  swapped.links[1].peer='PLC'
  assert.throws(()=>validateReply(swapped,'USB调试板，PLC走RS485，HMI接RS485，打印机走RS232，PLC的485 9600，HMI的485 19200，打印机的232 115200。'))
  assert.throws(()=>parameters({links:[{type:'485',peer:'<test>'}]}))
  assert.throws(()=>parameters({links:[{type:'485',peer:'PLC'},{type:'232',peer:'PLC'}]}))
  for(const q of ['USB转RS485，打印机9600','USB调试板，PLC接485，PLC接232',
    'USB联调，PLC接485，PLC的232 9600','USB调试板，PLC走485，HMI走485，PLC跑19200，PLC用9600']){
    assert.ok((await parseWish(q)).intent.unsupported?.length,q)
  }
})
test('通信台 · 设备名可锁定实际接头，换速率、制式不串口，拒绝父版没有的设备',async()=>{
  const {cornerRadiusMm,...intent}=await checked(stations.line)
  assert.ok(hubChips.some(([,prompt])=>prompt===stations.line))
  const r=parameters(intent)
  const prior=hubSpec(r,families.find(e=>e.series==='F072'),4,{cornerRadiusMm},poses(r)[0])
  const parse=async prompt=>(await parseWish(prompt,{prior,isRevision:true,provider:'local'})).intent
  for(const [name,command] of hubEdits(prior.hub).slice(0,4)){
    const k=prior.hub.io.findIndex(e=>name.startsWith(e.peer))
    assert.notEqual(k,-1)
    const update=await parse(command)
    assert.ok(!update.unsupported,command)
    assert.ok(update.lockRoutes&&update.lockRefs.length===10)
    assert.deepEqual(update.links.flatMap((e,i)=>e.rate===prior.hub.links[i].rate?[]:[i]),[k])
  }
  const shift=await parse(stations.shift)
  assert.deepEqual(validateReply(shift,stations.shift,true,prior),shift)
  assert.deepEqual(shift.links.map(e=>e.peer),['PLC','打印机','HMI','控制器'])
  assert.deepEqual(shift.links.map(e=>e.rate),[115200,19200,115200,500000])
  assert.ok(shift.lockRoutes&&shift.lockRefs.length===10)
  const a=await parse('锁定打印机，PLC和HMI都改成38400。')
  assert.deepEqual(a.links.map(e=>e.rate),[38400,19200,38400,250000])
  assert.deepEqual(a.lockRefs,['J12'])
  const b=await parse('PLC和HMI的位置锁定，控制器500k。')
  assert.deepEqual(b.lockRefs,['J11','J13','J21','J23'])
  assert.equal(b.links[3].rate,500000)
  const c=await parse('把打印机改用RS485 38400，其它接口保持不动。')
  assert.deepEqual(c.links[1],{type:'485',peer:'打印机',rate:38400,format:'8N1'})
  assert.ok(!c.lockRefs.includes('J12')&&c.lockRefs.includes('J11'))
  assert.deepEqual(prior.hub.links.map(e=>e.rate),[9600,19200,115200,250000])
  for(const q of ['锁定仪表，PLC改为19200','让控制器的485改成19200','把PLC改为9600，PLC改为115200',
    '把打印机改为9600，P2改成19200','把HMI改成19200 8E1，HMI改为8N1']){
    assert.ok((await parse(q)).unsupported?.length,q)
  }
})

test('通信台 · 工程检索按实际板边排序，逐个绑定设备、接口号与速率，不跨口拼条件',()=>{
  const info={endpoints:['PLC','HMI','控制器'],ports:[
    ['485',9600,'','8E1','THVD1410DR',3],
    ['485',115200,'','8N2','THVD1410DR',1],
    ['can',250000,'','','TCAN330DR',2]
  ]}
  const testQuery=q=>channelQuery(q,info.endpoints)
  for(const q of ['控制器 250k 485 115200 8N2','左起 RS-485 CAN 485','左起 485 → CAN → RS485','PLC 用 9600 8E1 HMI 115.2K','P2=115200 J11@9600 CAN 250kbit/s']){
    assert.ok(testQuery(q).accept(info),q)
    assert.ok(!testQuery(q).rest.trim(),q)
  }
  for(const q of ['PLC 115200','P2 9600','J11 115200','485 9600 485 9600','控制器用500k','485 9600 8N2','左起 485 485 CAN']){
    assert.equal(testQuery(q).accept(info),false,q)
  }
  assert.equal(testQuery('2路485 CAN 65元 R4').rest,'2路485 CAN 65元 R4')
})

test('通信台 · 许可高阻、参考电平、端接、尺寸上限与装配限制',async()=>{
  const a=await checked('USB转三路TTL，一路5V，一路3.3V，一路1.8V，撤销许可后TX不能驱动。')
  assert.ok(a.txHiZ)
  assert.deepEqual(a.links.map(p=>p.level),[5,3.3,1.8])
  const b=await checked('USB转TTL，未授权时发送脚要立即浮空，3.3V。')
  assert.ok(b.txHiZ&&b.links[0].level===3.3)
  const c=await checked('USB转CAN+RS485，无需隔离，两个口都不要端接。')
  assert.equal(c.termination,false)
  const d=await checked('USB to CAN 250kbps + RS485 115200 + RS232 57600 + UART 3.3V 9600. 4 layers. Up to 100x70 mm.')
  assert.deepEqual([d.layerCount,d.maxWidthMm,d.maxHeightMm],[4,100,70])
  assert.deepEqual(d.links.map(e=>e.rate),[250000,115200,57600,9600])
  assert.equal((await checked('USB转485和CAN，不要接线端子，用2.54mm排针。')).links.length,2)
})
test('通信台 · 不偷换方向、端子、跳帽和独立授权，无法分配的命名速率不猜测',async()=>{
  for(const q of [
    'USB调试板，接两台走485的仪表和一台232的扫码枪。仪表都是9600，扫码枪115200。',
    'USB转串口板，需要能直接扫码然后识别内容。','USB通信调试板，PLC走485，PLC接232，PLC9600。',
    'USB转TTL，TX永远浮空，只做纯监听。','USB转TTL，TX不需要高阻，RX在未授权时要高阻。',
    'USB转TTL，停止发送时TX立刻浮空，接收不能关。','USB转双路TTL串口，两个口都是3.3V，P1发送高阻，P2保持常驱动。',
    'USB转485，使用3.81mm螺钉端子。','USB转485，配2.00mm排针。','USB转485，不能有任何跳帽。',
    'USB转RS-422，422必须用半双工。','USB转全双工的485。','USB转两路485，各口独立授权。',
    'USB口转两路485，分别和上位机建立两个独立COM口。','USB转485和CAN，不要跳帽。',
    'USB to isolated RS-485','USB转TTL，5V，3.3V。','USB调试板，左边CAN，中间RS232，要求按这个位置。'
  ])assert.ok((await parseWish(q)).intent.unsupported?.length,q)
})
