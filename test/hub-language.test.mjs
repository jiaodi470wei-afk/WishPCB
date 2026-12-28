import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {estimateHub} from '../src/hub/plan.mjs'
import {interactivePlan} from '../src/drive/job.mjs'
import {Conflict} from '../src/planner.mjs'
import {hubChips} from '../web/hub.js'
import {primary,requests} from '../scripts/hub-cases.mjs'

async function decode(text){
  const {intent}=await parseWish(text,{provider:'local'})
  assert.ok(intent.hub&&!intent.unsupported,JSON.stringify({text,intent}))
  assert.deepEqual(validateReply(intent,text),intent)
  return intent
}
test('通信台 · 常用口语顺序、数字写法和省略单位',async()=>{
  assert.deepEqual(hubChips.slice(0,2).map(a=>a[1]),[primary,requests.implicit])
  const variants=[
    'USB双路485，分别9600跟115200',
    '需要一块USB双路RS485，一路9600，另一路115200',
    'USB双路485，第一路9600，另一路115200',
    'USB转双路485，两个口分别跑9600和115200，带收发灯',
    'USB转RS485两路，P1 9600，P2 115200',
    'USB转双路485，通道1波特率9600，通道2为115200',
    'USB转485，2路，分别用9600和115200',
    'USB调试板，485两路，速率9600、115200',
    '帮我做个USB转双路485，第一路9600，第二路115200',
    '做个非隔离的USB转 RS-485 2 路，分别为 9600 和 115200',
    '共地USB调试板，2×485，分别9600、115200'
  ]
  for(const text of variants){
    const intent=await decode(text)
    assert.deepEqual(intent.links,[{type:'485',rate:9600},{type:'485',rate:115200}],text)
    const {hub:t}=estimateHub(intent)
    assert.deepEqual(t.io.map(a=>a.rate),[9600,115200])
    assert.notEqual(t.io[0].controller,t.io[1].controller)
  }
  for(const text of ['USB转TTL，三路分别要1.8V 3.3V 5V','USB转三路TTL，电平分别为1.8、3.3和5V','USB转TTL，三路分别1.8V，3.3V，5V']){
    const intent=await decode(text)
    assert.deepEqual(intent.links.map(e=>e.level),[1.8,3.3,5])
    assert.deepEqual(estimateHub(intent).hub.io.map(e=>e.part),['TXU0202DCUR','3V3','TXU0202DCUR'])
  }
  const mixed=await decode('联调几块低压控制板，用一根USB看CAN报文和两路485串口，分路亮灯')
  assert.deepEqual(mixed.links,[{type:'can'},{type:'485'},{type:'485'}])
  assert.ok(mixed.activity)
  const reduced=await decode('USB转CAN+双路RS485，不做隔离，灯和按键都不要')
  assert.deepEqual(reduced.links,mixed.links)
  assert.ok(!reduced.indicator&&!reduced.armKey&&!reduced.activity)
  assert.deepEqual((await decode('做个USB转485小板，一路CAN，一路RS232，给电脑调试用')).links,
    [{type:'485'},{type:'can'},{type:'232'}])
})
test('通信台 · 分离的速率或逻辑电平不能默默改配到其它口',async()=>{
  const one=await decode(requests.highz)
  assert.equal(one.txHiZ,true)
  assert.equal(one.layerCount,2)
  assert.deepEqual(one.links,[{type:'uart',level:3.3,rate:9600}])
  assert.deepEqual((await decode('只要USB双串口，3.3V电平')).links,[{type:'uart',level:3.3},{type:'uart',level:3.3}])
  assert.deepEqual((await decode('USB转CAN和两个485 监听时不主动发数据')).links,[{type:'can'},{type:'485'},{type:'485'}])
  for(const q of ['USB双路485，接收指示灯，9600','USB转一路3.3V TTL 115200，按键确认，9600',
      'USB转RS485，TX高阻','USB转TTL，要求RX高阻','共地USB转CAN，硬件收发，TTL高阻接收']){
    assert.ok((await parseWish(q)).intent.unsupported?.length,q)
  }
})
test('通信台 · 区分物理端口和设备数，阻止不明确或越界设置',async()=>{
  for(const s of ['联调两台485设备和一台232设备','两路485，第一路9600，第一路为115200',
    '485*2，P3 9600','一条CAN，接口要隔离','TTL跟随12V目标电压','RS485，板子用12V就可以',
    'RS422，收发灯分开','RS485，逻辑电平3.3V','TTL两路，电平分别1.8V、3.3V、5V',
    '485两路，三个口分别跑9600和115200']){
    assert.ok((await parseWish('USB通信调试板，'+s)).intent.unsupported?.length,s)
  }
  await assert.rejects(interactivePlan({auto:true,hub:true,links:[{type:'can'},{type:'can'}]}),
    err=>err instanceof Conflict&&err.message.includes('上限'))
})
