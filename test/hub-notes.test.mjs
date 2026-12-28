import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {estimateHub} from '../src/hub/plan.mjs'
import {parameters} from '../src/hub/config.mjs'
import {primary} from '../scripts/hub-cases.mjs'

async function statement(text,prior){
  const {intent}=await parseWish(text,{provider:'local',prior,isRevision:!!prior})
  assert.ok(intent.hub&&!intent.unsupported,JSON.stringify({text,intent}))
  assert.deepEqual(validateReply(intent,text,!!prior,prior),intent)
  return intent
}
const channels=async text=>(await statement(text)).links
test('通信台 · 速率写在物理接口之前时也要分清各口，不从相邻端口借数值',async()=>{
  const two='用电脑接收一条500K的CAN总线和两路波特率9600的RS-485，要求用USB接电脑'
  assert.deepEqual(await channels(two),[{type:'can',rate:500000},{type:'485',rate:9600},{type:'485',rate:9600}])
  const sample='一块USB调试板，既能连500K CAN，又能连9600波特的485，另外加115200的3V3串口'
  assert.deepEqual(await channels(sample),[{type:'can',rate:500000},{type:'485',rate:9600},{type:'uart',level:3.3,rate:115200}])
  const mixed='台架调试器，电脑USB供电，同时接一条250 kbps的CAN、一路115.2K的RS-485、两路3.3伏的UART，波特率分别为9600和115200'
  assert.deepEqual(await channels(mixed),[
    {type:'can',rate:250000},{type:'485',rate:115200},{type:'uart',rate:9600,level:3.3},{type:'uart',rate:115200,level:3.3}])
  assert.deepEqual(await channels('USB转485 9600、RS232'),[{type:'485',rate:9600},{type:'232'}])
  assert.deepEqual(await channels('USB转CAN和两路RS485，一个9600一个115200'),
    [{type:'can'},{type:'485',rate:9600},{type:'485',rate:115200}])
  assert.deepEqual(await channels('USB转485、RS232和CAN，RS485 9600，RS232 115200，CAN 250K'),
    [{type:'485',rate:9600},{type:'232',rate:115200},{type:'can',rate:250000}])
  assert.deepEqual(await channels('我要用USB一边看一条CAN总线，一边看两个485口，两个485都是9600，CAN 250K'),
    [{type:'can',rate:250000},{type:'485',rate:9600},{type:'485',rate:9600}])
  assert.deepEqual(await channels('在USB上看PLC的一对485 A/B和老仪表的232，波特率两边都是19200 8E1'),
    [{type:'485',rate:19200,format:'8E1',peer:'PLC'},{type:'232',rate:19200,format:'8E1',peer:'仪表'}])
})
test('通信台 · 逐口分配逻辑电平与收发设置，并保留操作者要求的指示灯数量',async()=>{
  assert.deepEqual(await channels('USB转串口，3V3电平，115.2k，想在电脑上看收发'),[{type:'uart',level:3.3,rate:115200}])
  assert.deepEqual(await channels('USB转TTL和RS485，TTL用3.3V，485用9600'),[{type:'uart',level:3.3},{type:'485',rate:9600}])
  assert.deepEqual(await channels('用一根USB，同时接两个低压共地的TTL口，电平和波特率分别为1.8V 9600、3.3V 115200'),
    [{type:'uart',level:1.8,rate:9600},{type:'uart',level:3.3,rate:115200}])
  assert.deepEqual(await channels('USB转两路485，1路115200 8N1，2路9600 8E1'),
    [{type:'485',rate:115200,format:'8N1'},{type:'485',rate:9600,format:'8E1'}])
  assert.deepEqual(await channels('USB转双路485，8数据位，无校验，2个停止位，共用19200'),
    Array(2).fill({type:'485',rate:19200,format:'8N2'}))
  const c=await statement('帮我做块通信板，3V3 TTL × 2，5V TTL × 1，一颗灯一颗按键，USB供电')
  assert.deepEqual([c.indicator,c.activity,c.armKey],[true,false,true])
  assert.deepEqual(estimateHub(c).hub.io.map(e=>e.part),['3V3','3V3','TXU0202DCUR'])
  const d=await statement('USB通信台，三路串口分别对接1.8V、2.5V和3.3V的调试口，断联自动高阻')
  assert.deepEqual(d.links.map(e=>e.level),[1.8,2.5,3.3])
  assert.ok(estimateHub(d).hub.io.every(p=>p.txHiZ&&p.en))
  assert.equal((await statement('USB转485和422，差分口用120欧跳帽，1秒没心跳就断开发送')).idleMs,1000)
})
test('通信台 · 第三路指一口，增加一口不能改变同类旧端口，释放 TX 保留接收',async()=>{
  const {cornerRadiusMm,...source}=await statement(primary)
  const prior={hub:{...estimateHub({...source,cornerRadiusMm}).hub},requirements:parameters(source),layerCount:4}
  const changed=await statement('保留所有接口，把第三路换成RS422，19200',prior)
  assert.deepEqual(changed.links.map(p=>[p.type,p.rate]),[['can',500000],['485',115200],['422',19200],['uart',115200]])
  const added=await statement('去掉RS-232，再增加一个RS-485接口跑38400，其他接口不要动',prior)
  assert.deepEqual(added.links.map(p=>[p.type,p.rate]),[['can',500000],['485',115200],['485',38400],['uart',115200]])
  assert.deepEqual(added.lockRefs,['J1','J11','J12','J14','J2','J21','J22','J24','J3'])
  const slot=await statement('其他口位置都不动，只把 P3 换成第二路 RS485 跑38400',prior)
  assert.deepEqual(added,slot)
  const ttl=await statement('保留其他接口位置，P4 的 TTL 自动高阻接收正常',prior)
  assert.ok(ttl.txHiZ&&ttl.lockRefs.length===8&&!ttl.lockRefs.includes('J14')&&!ttl.lockRefs.includes('J24'))
  for(const memo of ['接口和走线都保持不动','所有接口与走线都锁定','保持所有接插件与全部现有走线']){
    const locked=await statement(memo+'，P1改250K，P3 改为 19200 8E1',prior)
    assert.equal(locked.lockRoutes,true)
    assert.equal(locked.lockRefs.length,10)
    assert.deepEqual([locked.links[0].rate,locked.links[2].rate,locked.links[2].format],[250000,19200,'8E1'])
  }
  assert.deepEqual((await statement('锁定 P1、P2 位置，P3 改为 9600',prior)).lockRefs,['J11','J12','J21','J22'])
  for(const memo of ['其他接口不要动','锁定 P5 位置，P1 改为 250K','不要锁定其他接口，P4 改成1.8V','保留其他接口，去掉P2','P4要接收高阻'])
    assert.ok((await parseWish(memo,{provider:'local',prior,isRevision:true})).intent.unsupported?.length,memo)
  const guard=await statement('保留所有接口位置。TTL 要能够释放输出，不影响接收',prior)
  assert.ok(guard.txHiZ&&guard.lockRefs.length===10)
})
test('通信台 · 一句台架功能、前置概述、板框和复述的串口保护',async()=>{
  const short=await statement('给研发做个USB调试小板，同时接CAN、485、232和TTL，先只听，断联TTL发送高阻，装进10×7厘米盒子，尽量小。')
  assert.deepEqual(short.links.map(e=>e.type),['can','485','232','uart'])
  assert.ok(short.txHiZ&&short.compact)
  assert.deepEqual([short.maxWidthMm,short.maxHeightMm],[100,70])
  const sketch=estimateHub(short)
  assert.deepEqual([sketch.width,sketch.height,sketch.model],[96,68,'STM32F072C8T6'])
  const spoken=await statement('电脑上想同时抓CAN和串口的数据。1路CAN 500k，两路485 115200，另一路TTL跟随目标板电平，失联自动高阻，板不超100x70毫米')
  assert.deepEqual(spoken.links.map(e=>e.type),['can','485','485','uart'])
  assert.deepEqual([spoken.links[3].level,spoken.maxWidthMm,spoken.maxHeightMm],['ref',100,70])
  const mixed=await statement('我想用电脑同时看一条CAN总线、485总线、老仪器的232口、目标板3.3V调试串口，插USB就能用')
  assert.deepEqual(mixed.links[3],{type:'uart',level:3.3})
  const seq=await statement('用USB调两路485，一路是9600，另一条115200，外加CAN，接口位置从左往右按我说的顺序排。')
  assert.equal(seq.ordered,true)
  assert.deepEqual(seq.links,[{type:'485',rate:9600},{type:'485',rate:115200},{type:'can'}])
  for(const prompt of ['USB接一条传统串口和CAN总线','USB 转 TTL，不发送时 TX 高阻','一条CAN加USB转可变电平串口','USB接一条CAN和串口'])
    assert.ok((await parseWish(prompt,{provider:'local'})).intent.unsupported?.length,prompt)
})
test('通信台 · 分不清物理制式、冲突的电平和超出固件格式时停止',async()=>{
  for(const text of ['电脑USB转4线RS485，115200','USB转RS485，采用4线制','USB转RS-422用两线',
    'USB转双路RS-485，两个口都用9600，偶校验，2个停止位','USB转两路RS232，RS232用9600',
    'USB转485，速率可调','USB通信板，三路TTL，3.3V，电平5V','USB转CAN和两路RS485，一个9600一个115200，电平3.3V',
    'USB转485 9600和232，485用19200','USB转3V3 TTL，3个停止位','USB转RS485，2条线全双工RS485'])
    assert.ok((await parseWish(text,{provider:'local'})).intent.unsupported?.length,text)
})
