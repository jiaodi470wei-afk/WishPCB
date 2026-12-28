import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {parameters} from '../src/hub/config.mjs'

const bench='共地 USB 通信调试板，RS-485 9600 8E1。'
const dedicated='电脑 USB 只给通信桥供电，板上逻辑用外接稳压 5 V，拔掉 USB 后主控保持供电。'
const independent='主板由外部 5V 独立供电，USB 只负责通信。'
const links=[{type:'485',rate:9600,format:'8E1'}]
const simple={auto:true,hub:true,links}
const existing=external5V=>({hub:{links,io:links},requirements:{links,...(external5V?{external5V}:{})}})
async function parse(text,prior){
  return (await parseWish(text,{provider:'local',prior,isRevision:!!prior})).intent
}
async function check(text,want,prior){
  const actual=await parse(text,prior)
  assert.deepEqual(actual,want,text)
  assert.deepEqual(validateReply(actual,text,!!prior,prior),want)
  return actual
}

test('通信台 · 主板独立稳压供电，USB 桥和外部电路的 5 V 不能误解为 TTL',async()=>{
  for(const clause of [dedicated,independent,
    'USB 5V 只给 USB 转串口桥供电，外部稳压限流 5 V 专供本板主控与其余电路，两路共地。',
    '板上逻辑使用外接稳压限流 5.0 V 直流电源，通信桥由 USB 供电，拔下 USB 线后主控不能掉电。',
    '主控用外接稳压五伏电源供电。']){
    await check(bench+clause,{...simple,external5V:true})
    await check(clause,{auto:true,hub:true,external5V:true},existing(false))
  }
  await check(bench+dedicated+'电脑断联 1 秒撤销许可。',{...simple,external5V:true,idleMs:1000})
  await check('主板供电从 USB 5V 改成外部稳压 5V。',{auto:true,hub:true,external5V:true},existing(false))
})

test('通信台 · 主板电源变更不覆盖逐口端子、端接及差分收发器要求',async()=>{
  const request='共地 USB 联调板，半双工 RS-485 38400 8E1、全双工 RS-422 115200、全双工 RS-422 230400 和经典 CAN 500 kbit/s。'+
    'P1 在总线中间，不装端接。P2 接收端在 100 Ω 双绞线末端。P3 接收端在 120 Ω 双绞线末端。P4 可选 120 Ω 终端。'+
    'P1 收发器共模输入范围至少 ±20 V，P2 采用缓边沿。四个信号口都用螺钉端子。电脑断联 1 秒撤销。'
  const original=await parse(request)
  assert.deepEqual(original.links.map(e=>e.terminationOhm),[0,100,120,120])
  assert.ok(original.links.every(e=>e.connector==='screw'))
  assert.equal(original.links[0].cmV,20)
  assert.equal(original.links[1].slowEdge,true)
  assert.equal(original.external5V,undefined)
  await check(request+dedicated,{...original,external5V:true})
})

test('通信台 · 仅在明确切回整板 USB 取电时撤去独立电源',async()=>{
  const prev=existing(true)
  for(const clause of ['改回 USB 单线','主板供电改为 USB 5V','切回 USB 一根线供电，取消外接 5V。',
    '改回一根 USB 线供电。','取消外接稳压限流5V电源。','主板从外接 5 V 切换到 USB 单线供电。']){
    const edit=await check(clause,{auto:true,hub:true,external5V:false},prev)
    assert.equal(parameters(edit,{spec:prev}).external5V,false)
  }
  const changed=await check('P1 改成 38400 8N1。',{auto:true,hub:true,links:[{type:'485',rate:38400,format:'8N1'}]},prev)
  assert.equal(parameters(changed,{spec:prev}).external5V,true)
  await check('USB 只给通信桥供电。',{auto:true,hub:true},prev)
  await check('USB 给主控发送数据。',{auto:true,hub:true},prev)
  await check('拔掉 USB 后主控保持供电。',{auto:true,hub:true},prev)
})

test('通信台 · USB 整板取电、目标板独立供电与逻辑电平保留原字段',async()=>{
  for(const supply of ['一根线供电并连接电脑。','USB 5 V 供电。','主板由 USB 供电。','USB 给通信桥供电。','主板由 USB 供电，通信桥由 USB 供电。'])
    await check(bench+supply,simple)
  const tty='USB 转 3.3 V TTL 115200，'
  const ref={auto:true,hub:true,links:[{type:'uart',rate:115200,level:3.3,targetRef:true}]}
  for(const clause of ['P1 目标板独立供电','与本板独立供电','目标板与本板分别供电','P1 使用外部独立电源'])
    await check(tty+clause,ref)
  await check(tty+'P1 目标板独立供电。'+dedicated,{...ref,external5V:true})
  await check('USB 调试板外接 5 V TTL 9600，目标板独立供电。',{auto:true,hub:true,links:[{type:'uart',level:5,rate:9600}]})
  await check('USB 调试板外接 PLC 用 485 9600。',{auto:true,hub:true,links:[{type:'485',rate:9600,peer:'PLC'}]})
  await check('USB 转 5 V TTL 9600，目标板独立供电。',{auto:true,hub:true,links:[{type:'uart',level:5,rate:9600}]})
  await check('USB 转 5 V TTL 9600。'+independent,{auto:true,hub:true,external5V:true,links:[{type:'uart',level:5,rate:9600}]})
})

test('通信台 · 电源冲突、离线操作和未承诺的硬件条件必须明确拒绝',async()=>{
  for(const clause of ['主板由外部 12 V 供电','主板外接 3.3 V','主板外接电源','USB 只负责通信',
    '拔掉USB后主控保持供电','USB 不能供电','主板由外部 5 V 独立供电，整板由 USB 供电',
    '一根线供电并连接电脑。'+independent,'通信桥由外部 5V 供电','USB 桥不供电','拔线后继续工作',
    '主板供电由目标板提供','外接3.3V输入','外部5V与USB互为备用',
    ...['外接 12 V 转 5 V','两路电源自动切换','USB 和外部 5 V 同时供电','电源混供',
      '给电池充电','不要共地','两路地线分开','两路无压差','不允许压降','拔线后继续记录',
      '离线存储报文','断开 USB 后继续发送','拔线后仍能收发','改回 USB 单线供电',
      'USB 桥也由外部 5 V 供电','USB 5V 为主板供电','USB 和主板共用5V电源'].map(x=>independent+x)])
    assert.ok((await parse(bench+clause)).unsupported?.length,clause)
  for(const clause of ['目标板由 USB 供电','给目标板供电','目标板由本板提供 5 V'])
    assert.ok((await parse('USB 转 5 V TTL 9600，'+clause)).unsupported?.length,clause)
})

test('通信台 · 宿主不能注入、遗漏或反转供电意图',async()=>{
  const prev=existing(true)
  for(const external5V of [true,false,'true',1,null]){
    assert.throws(()=>validateReply({...simple,external5V},bench))
    assert.throws(()=>validateReply({auto:true,hub:true,external5V},'USB 只给通信桥供电。',true,prev))
  }
  assert.throws(()=>validateReply(simple,bench+independent))
  assert.throws(()=>validateReply({...simple,external5V:false},bench+dedicated))
  assert.throws(()=>validateReply({...simple,external5V:true},bench+'主板外接12V供电'))
  assert.throws(()=>validateReply({auto:true,hub:true,external5V:true},'改回 USB 单线。',true,prev))
  assert.throws(()=>parameters({...simple,external5V:1}))
})
