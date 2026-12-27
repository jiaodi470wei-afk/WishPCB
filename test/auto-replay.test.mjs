import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {cases,examples} from '../scripts/auto-benchmark.mjs'
import {families} from '../src/auto/catalog.mjs'
import {coreFirmware} from '../src/auto/firmware.mjs'
import {groups,cardData,cardTitle,localVersions,strictReplacement} from '../web/examples.js'

const hash=b=>createHash('sha256').update(b).digest('hex')
const evidence=async()=>JSON.parse(await readFile(new URL('../docs/auto-13.json',import.meta.url),'utf8'))

test('公开的功能实例无需工程缓存即可重建双图、相同固件源码、锁线和制造计数',async()=>{
  const lab=await evidence()
  const archived=new Map(lab.examples.map(r=>[r.name,r]))
  assert.equal(examples.length,28)
  assert.equal(archived.size,examples.length)
  assert.deepEqual(groups.flatMap(([,names])=>names).sort(),examples.map(e=>e.name).sort())
  const fresh=await cases(({name},v,base)=>{
    const {native:n,firmware}=archived.get(name),m=n.manufacturing
    const card=cardData(v,n)
    assert.ok(cardTitle(name))
    assert.equal(card.chip,v.spec.mcu)
    assert.equal(card.candidates.length,families.length)
    assert.ok(n.ok&&n.netsMatch&&n.geometryMatch&&n.groundMatch&&n.outlineMatch&&m.ok)
    assert.equal(card.proof.erc,0)
    assert.equal(card.proof.drc,0)
    assert.equal(card.proof.regions,1)
    assert.equal(n.pinCount,card.pins)
    assert.equal(m.ipcPins,card.pins)
    assert.equal(m.smd,v.board.components.flatMap(c=>c.pads).filter(p=>p.smd).length)
    assert.equal(m.paste,m.smd)
    assert.equal(m.plated,card.pins-m.smd+card.vias)
    assert.equal(m.nonPlated,4)
    assert.equal(m.ipcVias,card.vias)
    assert.equal(m.segments,v.board.traces.reduce((sum,t)=>sum+t.points.length-1,0))
    assert.equal(m.components,card.count)
    assert.ok(m.outline.closed&&m.outline.lines===4&&m.outline.arcs===4)
    assert.equal(m.outline.cornerRadiusMm,card.radius)
    assert.equal(m.plane.groundVias,v.board.vias.filter(p=>p.net==='GND').length)
    assert.match(m.gerberSha256,/^[0-9a-f]{64}$/)
    assert.equal(firmware.mcu,v.spec.mcu)
    const files=Object.entries(coreFirmware(v.board,v.spec)).map(([k,s])=>[k.slice(9),hash(s)])
    files.sort(([a],[b])=>a===b?0:a<b?-1:1)
    assert.equal(hash(JSON.stringify(files)),firmware.sourceSha256)
    assert.deepEqual(firmware.builds.map(b=>b.mode),['default','test'])
    for(const b of firmware.builds){
      assert.ok(b.flashBytes>0&&b.flashBytes<=1024*card.flash)
      assert.ok(b.staticRamBytes>=0&&b.staticRamBytes<1024*card.ram)
      assert.match(b.imageSha256,/^[0-9a-f]{64}$/)
    }
    if(base)assert.deepEqual(v.board.holes,base.board.holes)
  })
  assert.deepEqual(fresh,lab.examples.map(({native,firmware,...rest})=>rest))
  assert.deepEqual(new Set(fresh.map(r=>r.mcu)),new Set(families.map(r=>r.model)))
  assert.ok(lab.matrix.count===72&&lab.matrix.passed===72&&!lab.matrix.errors.length)
})

test('实例匹配必须核实公开原文和完整父链，不能打开无关的同名改版',()=>{
  const [root,first,second]=['greenhouse','weeks','threshold'].map((name,i)=>({
    id:String(i),parent:i?String(i-1):null,spec:{auto:true},prompt:examples.find(e=>e.name===name).prompt
  }))
  const selected=v=>localVersions(v).find(e=>e.name==='threshold').id
  assert.equal(selected([second,root,first]),'2')
  assert.equal(selected([second,first]),null)
  assert.equal(selected([second,first,{...root,prompt:'不同的用户工程'}]),null)
  assert.equal(selected([second,first,{...root,spec:{auto:false}}]),null)
  assert.equal(selected([second,root,{...first,parent:'2'}]),null)
})

test('AVR 上电自检 HEX 要求地址连续、与镜像相同且有正确的结束记录',async()=>{
  const {checkAvrHex}=await import('../scripts/auto-firmware.mjs')
  const line=':0400000001020304F2',end=':00000001FF',bytes=Buffer.from([1,2,3,4])
  const check=text=>checkAvrHex(Buffer.from(text),bytes)
  check([line,end,''].join('\r\n'))
  for(const row of [':0400000001020304F3',':0400010001020304F1',':0400000001020305F1',':0400000201020304F0'])
    assert.throws(()=>check(row+'\n'+end))
  for(const data of [line,end,line+'\n'+line+'\n'+end,line+'\n'+end+'\n'+end])assert.throws(()=>check(data))
})

test('有完全匹配的严格恢复版本才在公开试验旧版给出纠正入口',()=>{
  const prompt=examples.find(e=>e.name==='greenhouse').prompt
  const alarm={metric:'humidity',direction:'high',trip:85,release:70,strict:true}
  const old={id:'v1-abcdef123456',prompt,spec:{auto:true,alarm}}
  const fix={id:'v1-fedcba654321',prompt,spec:{auto:true,alarm:{...alarm,releaseStrict:true}}}
  assert.equal(strictReplacement(old,[fix,old]),fix.id)
  assert.equal(strictReplacement(fix,[fix,old]),undefined)
  assert.equal(strictReplacement(old,[{...fix,prompt:'其他需求'},old]),undefined)
  assert.equal(strictReplacement(old,[{...fix,spec:{auto:true,alarm:{...alarm,trip:84,releaseStrict:true}}},old]),undefined)
})

test('无须历史版本即可读取三幅公开 PCB 预览，不触发生成或外部模型',async t=>{
  const {start}=await import('../src/server.mjs')
  const {once}=await import('node:events')
  const app=start(0,undefined,{probe:async()=>{throw Error('只读预览无需连接编辑器')}})
  t.after(()=>{app.closeAllConnections();app.close()})
  await once(app,'listening')
  const base='http://127.0.0.1:'+app.address().port
  for(const [name,file] of [['greenhouse','board'],['eight','eight'],['hybrid','hybrid']]){
    const res=await fetch(base+'/example-'+name+'.svg')
    assert.equal(res.status,200)
    assert.match(res.headers.get('content-type'),/^image\/svg\+xml/)
    const doc=await res.text()
    assert.equal(doc,await readFile(new URL('../docs/'+file+'-13.svg',import.meta.url),'utf8'))
    assert.match(doc,/^<svg /)
    assert.doesNotMatch(doc,/\bNaN\b|undefined|<script|file:\/\//i)
  }
  assert.equal((await fetch(base+'/example-private.svg')).status,404)
})
