import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtemp,rm} from 'node:fs/promises'
import {plan} from '../src/planner.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {guide} from '../src/guide.mjs'
import {generate} from '../src/store.mjs'
import {start} from '../src/server.mjs'

test('接线页从两份源文件生成，可离线核对外接端口、地址跳线和逐针连接',()=>{
  const v=plan({controller:'esp32c3',display:true,clock:true,motion:true,thermometer:true,ambient:true,
    button:true,led:true,pullups:true,widthMm:60,heightMm:40,budgetCny:99})
  const html=guide({...v,id:'v1-012345678901',prompt:'桌面仪表 <script>alert(1)</script>'},buildEda(v.board),{archive:'gauge.zip'})
  assert.match(html,/ESP32-C3 综合监测板/)
  assert.match(html,/0x69/)
  assert.match(html,/AD0 接高/)
  assert.match(html,/上拉/)
  assert.match(html,/&#60;script&#62;/)
  assert.doesNotMatch(html,/<script|<iframe|src="https?:|undefined|NaN/)
  assert.equal((html.match(/class="pin\b/g)??[]).length,v.board.components.flatMap(c=>c.pads).length)
  assert.ok(html.includes('../工程包/gauge.zip'))
})

test('本地工作台提供当前版本的接线单及可追溯器件列表',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wishpcb-sheet-'))
  const v=await generate({prompt:'5V 独立闪灯板，每秒闪两次，按住常亮，尽量小'},
    {dir,verify:async()=>({available:false,ok:false,detail:'offline',files:[]})})
  const app=start(0,dir)
  t.after(async()=>{await new Promise(done=>app.close(done));await rm(dir,{recursive:true,force:true})})
  await once(app,'listening')
  const url='http://127.0.0.1:'+app.address().port
  const res=await fetch(url+'/api/guide/'+v.id)
  assert.ok(res.ok)
  assert.match(res.headers.get('Content-Type'),/^text\/html/)
  const html=await res.text()
  assert.match(html,/J1 · 稳压 5 V 输入/)
  assert.match(html,/1 脚接正，2 脚接地/)
  assert.match(html,/SW1/)
  assert.ok(html.includes('/api/fit-pdf/'+v.id))
  assert.ok(html.includes('/api/zip/'+v.id))
  assert.doesNotMatch(html,/底层地铜已填充/)
  const {versions}=await fetch(url+'/api/list').then(r=>r.json())
  assert.ok(versions[0].parts.includes('TLC555CP'))
  assert.equal(versions[0].unit,v.bom.unit)
})
