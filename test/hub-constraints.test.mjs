import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {parameters,hubSpec,poses} from '../src/hub/config.mjs'
import {stations} from '../scripts/hub-cases.mjs'
import {families} from '../src/hub/catalog.mjs'
import {place} from '../src/stm32/layout.mjs'

const query=async (text,prior)=>(await parseWish(text,{provider:'local',isRevision:!!prior,prior})).intent
async function accept(text,prior){
  const intent=await query(text,prior)
  assert.ok(!intent.unsupported,text+' '+JSON.stringify(intent))
  assert.deepEqual(validateReply(intent,text,!!prior,prior),intent)
  return intent
}
async function fail(text,prior){
  const r=await query(text,prior)
  assert.ok(r.unsupported?.length,text+' '+JSON.stringify(r))
  assert.throws(()=>validateReply({auto:true,hub:true,links:[{type:'485',rate:9600}]},text,!!prior,prior),text)
}
function spec(intent,prior){
  const {cornerRadiusMm,...rest}=intent
  const r=parameters(rest,prior?{spec:prior}:undefined)
  const family=families.find(f=>f.model==='STM32F072C8T6')
  return hubSpec(r,family,4,{cornerRadiusMm:cornerRadiusMm??prior?.cornerRadiusMm??3},poses(r)[0])
}
const origin=spec(await accept(stations.station))
const edit=text=>accept(text,origin)

test('通信台 · 从父版按制式数第几路，再约束速率、端接、接头和其余锁位',async()=>{
  const a=await edit('其他口都不变，只改第一路 422 的波特率为 57600。')
  assert.deepEqual(a.links,origin.hub.links.map((e,i)=>i===1?{...e,rate:57600}:e))
  assert.deepEqual(a.lockRefs,['J1','J11','J13','J14','J2','J23','J24','J3','J4'])
  for(const q of ['2号 422 设为 57600','RS-422 的第 2 路改成 57600','把第 2 个 RS422 改为57600']){
    const r=await edit(q)
    assert.deepEqual(r.links,origin.hub.links.map((e,i)=>i===2?{...e,rate:57600}:e))
  }
  const b=await edit('第二路 422 不要端接，第一路 422 换成排针。')
  assert.deepEqual(b.links.map(e=>[e.connector,e.terminationOhm]),[['screw',0],['header',100],['screw',0],['screw',120]])
  const c=await edit('第一路 RS-422 的接收端改为 120 Ω。')
  assert.deepEqual(c.links.map(e=>e.terminationOhm),[0,120,120,120])
  const d=await edit('将第1路422和第2路422速率都改为115200。')
  assert.deepEqual(d.links.map(e=>e.rate),[38400,115200,115200,500000])
  const e=await edit('把 P3 换成第二路 RS485')
  assert.deepEqual(e.links.map(x=>x.type),['485','422','485','can'])
  for(const q of ['第三路422改成9600','第2路CAN改成125k','RS-232的第1路改成9600，优化布局'])
    await fail(q,origin)
})

test('通信台 · 范围排除和“也一样”只修改该组的明确属性，复用改动不能复用整口',async()=>{
  const expected=origin.hub.links.map((e,i)=>[1,2].includes(i)?{...e,rate:57600}:e)
  for(const q of ['除了 P1，其他两个串口都用 57600 8N1。','除 P1 和 P4 以外，其余两口改成 57600。',
    'P2 改成 57600，P3 同上。','P2 改 57600，另一路 RS-422 也一样。']){
    const a=await edit(q)
    assert.deepEqual(a.links,expected,q)
  }
  const b=await edit('P2 改成 57600，P3 也一样，其他接口别动。')
  assert.deepEqual(b.links,expected)
  assert.deepEqual(b.lockRefs,['J1','J11','J14','J2','J24','J3','J4'])
  const c=await edit('除了 P2，其他接口都不要端接。')
  assert.equal(c.termination,undefined)
  assert.deepEqual(c.links.map(e=>e.terminationOhm),[0,100,0,0])
  assert.deepEqual((await edit('P2 除外，剩下三口统一采用排针。')).links.map(e=>e.connector),['header','screw','header','header'])
  const wrong=structuredClone(c)
  wrong.links[1].terminationOhm=0
  assert.throws(()=>validateReply(wrong,'除了 P2，其他接口都不要端接。',true,origin))
  for(const q of ['P2 改成 57600，P4 也一样','P3也一样，成本降到120元','P3改成和P2一样，优化布局',
    '除了P5，其它串口都用57600','除了P2，其他三个串口都用9600','除了P1，其他口都设为57600',
    'P2和P3同样处理，优化布局','除了P2，全部取消端接','P1改成 9600，另一路也一样'])await fail(q,origin)
})

test('通信台 · 分句、混合制式和父版端口的双工方向必须匹配，正确前后缀不互相干扰',async()=>{
  for(const q of ['485 9600，全双工','485 38400 8E1 四线制','422，半双工','422 115200，2线',
    'RS485 9600 全双工、RS422 115200 半双工','485 9600、422 115200，P1 全双工，P2 半双工',
    'UART，单线半双工','TTL，TX 开漏输出','TTL，发送端采用开集电极','反相串口 TTL'])
    await fail('USB 转 '+q)
  for(const q of ['半双工 RS-485 9600、全双工 RS-422 115200',
    '485 9600 半双工、422 115200 全双工','485 9600、422 115200，P1 半双工，P2 全双工'])
    assert.deepEqual((await accept('USB 转 '+q)).links.map(e=>e.type),['485','422'])
  for(const q of ['P1 改成全双工','P2 改成两线半双工'])await fail(q,origin)
})

test('通信台 · 电源、共地、参考电压、驱动方式及只听的物理边界不能悄悄忽略',async()=>{
  for(const phrase of ['不能共地','不得与电脑共地','总线侧地与电脑地不得相连','禁止共地','给外设供电',
    '额外输出 5 V 电源','接口具备 ESD 防护','永久禁止发帧','不能发送'])
    await fail('USB 转 RS-485 9600，'+phrase)
  for(const phrase of ['上电只听','未许可时不发送','未许可时禁止发送','无需隔离','地线相连'])
    assert.equal((await accept('USB 转 485 9600，'+phrase)).links[0].type,'485')
  for(const q of ['3.3 V TTL 9600，TX 只能输出 1.8 V','TTL 115200，IO 电压是 1.2 V',
    '1.8 V TTL 9600，不接 REF','1.8 V TTL 9600，不提供参考电源','TTL，自带参考 5V',
    '3.3 V TTL 9600，目标板独立供电，不接 REF','485 9600 和 3.3V TTL 115200，TTL 输出只能是 1.8V'])
    await fail('USB 转 '+q)
  for(const q of ['可断电','需要可单独断电','关闭供电']){
    const a=await accept('USB 转 3.3 V TTL 9600，目标板'+q)
    assert.equal(a.links[0].targetRef,true)
    const jack=place(spec(a)).components.find(c=>c.ref==='J11')
    assert.equal(jack.pads.length,4)
  }
  const level=await accept('USB 转 TTL 115200，IO 电压为 1.8 V')
  assert.equal(level.links[0].level,1.8)
})

test('通信台 · 否定端接不能反转。唯一差分口可按线缆角色选电阻，多个口有歧义则拒绝',async()=>{
  for(const phrase of ['不加终端电阻','去掉所有板载终端电阻','不要板载终端电阻','终端电阻去掉',
    '不装任何端接电阻','禁用 120 Ω 端接','端接不要','不装跳帽端接','不加120欧姆终端电阻']){
    const a=await accept('USB 转 RS-485 9600，'+phrase)
    assert.equal(a.termination,false,phrase)
    assert.ok(!place(spec(a)).components.some(c=>['J21','R41'].includes(c.ref)))
  }
  for(const phrase of ['接收侧 100R 终端','100 ohm 端接','接收端在100Ω双绞线末端']){
    const a=await accept('USB 转 RS-422 115200，'+phrase)
    assert.equal(a.links[0].terminationOhm,100)
    assert.equal(place(spec(a)).components.find(c=>c.ref==='R41').value,'100R')
  }
  assert.equal((await accept('USB 转 RS485 9600，在总线中间')).links[0].terminationOhm,0)
  assert.equal((await accept('USB 转 RS485 9600，端接 120R')).termination,true)
  for(const q of ['RS485 9600，用 100R 端接电阻','3.3 V TTL 9600，配 120 Ω 终端电阻',
    'RS-422 9600，发送端接 120 Ω 电阻','485 与 422，100 Ω 端接','两路 422，100R 端接',
    'RS-485，固定 120 Ω 端接'])await fail('USB 转 '+q)
})

test('通信台 · 路数、数据宽度、帧格式和速率均不得落入默认配置',async()=>{
  for(const q of ['RS-485 9600，九位数据，偶校验','485 9600，要求 7-E-1','3.3V TTL，至少跑到 1 兆波特',
    'RS-485，共 3 个物理接口','2 套独立的 CAN 总线'])await fail('USB 转 '+q)
  assert.equal((await accept('USB 转 RS-485 38400，8-E-1')).links[0].format,'8E1')
  assert.equal((await accept('USB 转 RS-485 和 RS-422，共 2 个物理接口')).links.length,2)
})

test('通信台 · 同一改版的所有编号都指父版，不会把接收端、功能、端接或后续 CAN 口一并删掉',async()=>{
  const copy=structuredClone(origin)
  for(const ask of ['删掉一路 RS-422','只移除第二路 RS-422','P2 不需要 RS422 发送，接收保留',
    '取消 P3 的发送功能','去掉 P1 发送线','P4 不需要 CAN FD','移除 P2，P2 端接改为 120 Ω',
    '删除 P2，锁定 P3','保留所有接口，去掉 P2','移除 P2，再移除 P2','删除 P1 的 RS422 接口'])
    await fail(ask,origin)
  for(const ask of ['移除 P2，移除 P3','删除 P2 和 P3','移除所有 RS422']){
    const e=await edit(ask)
    assert.deepEqual(e.links,[origin.hub.links[0],origin.hub.links[3]])
  }
  const remove=await edit('删除 P2 的 RS-422 接口，P3 的端接改成 100R')
  assert.deepEqual(remove.links,[origin.hub.links[0],{...origin.hub.links[2],terminationOhm:100},origin.hub.links[3]])
  const off=await edit('取消 P2 与 P3 两个端接电阻')
  assert.deepEqual(off.links.map(e=>e.terminationOhm),[0,0,0,120])
  assert.equal((await edit('取消 485 的端接')).links.length,4)
  for(const [ask,rate,fmt]of [['P2 和 P3 都改成 57600',57600,'8N1'],['P2 和 P3 都用 115200 8E1',115200,'8E1']]){
    const out=await edit(ask)
    assert.deepEqual(out.links,origin.hub.links.map((p,i)=>i===1||i===2?{...p,rate,format:fmt}:p))
    const tampered=structuredClone(out)
    tampered.links[0].rate=rate
    assert.throws(()=>validateReply(tampered,ask,true,origin))
  }
  assert.deepEqual(origin,copy)
})
