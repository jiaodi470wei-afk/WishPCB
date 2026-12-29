import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
import {place} from '../src/stm32/layout.mjs'
import {coreFirmware} from '../src/auto/firmware.mjs'
import {releaseFiles} from '../src/hub/release.mjs'
import {hubProfile} from '../src/hub/firmware.mjs'
import {verifyBaseline} from '../scripts/hub-audit.mjs'
import {archive} from '../src/zip.mjs'
import {parseWish} from '../src/intent.mjs'

const sha=b=>createHash('sha256').update(b).digest('hex')
async function fixture(older){
  const family=families.find(e=>e.model==='STM32F072C8T6')
  const {intent}=await parseWish('USB 转一路经典 CAN 500k 和一路全双工 RS422 115200，按键许可发送。',{provider:'local'})
  assert.ok(!intent.unsupported,JSON.stringify(intent))
  const {cornerRadiusMm=3,...req}=intent
  const r=parameters(req)
  const spec=hubSpec(r,family,4,{cornerRadiusMm},poses(r)[0])
  const v={id:'v1-fixture',spec,board:place(spec)}
  const fresh=coreFirmware(v.board,spec),copy={...fresh}
  if(older){
    for(const name of ['main.c','can.h'])copy['firmware/'+name]=readFileSync(new URL('fixtures/hub-release/'+name+'.txt',import.meta.url),'utf8').replaceAll('\r','')
  }
  if(older===true){
    copy['firmware/can.h']=copy['firmware/can.h']
      .replace(/\/\* Avoid blocking[\s\S]+?(?=static int can_mode)/,'')
      .replaceAll('can_ack(','wait_bits(&MSR,')
    copy['firmware/main.c']=copy['firmware/main.c'].replace('can_fault=1;permit=0;','can_fault=1;')
    copy['firmware/BUILD.md']+='\nprevious instructions'
    copy['firmware/link.html']+='\nprevious viewer'
  }
  v.files=Object.fromEntries(Object.entries(copy).map(([path,body])=>[path,sha(body)]))
  const old=Object.fromEntries(Object.entries(copy).map(([path,body])=>[path,Buffer.from(body)]))
  old['design.json']=Buffer.from(JSON.stringify(v))
  return {v,old,fresh}
}

test('通信台 · 断点续跑允许首包晚于硬件快照，拒绝混用源码和旧联调页',async()=>{
  const {v,old}=await fixture(true)
  const proof={manufacturing:{hashes:{'gerber.zip':sha('test gerber')}}}
  const tables=['channel-map.csv','pinout.csv','mcu-pins.csv','transceiver-options.csv']
  for(const file of tables)old[file]=Buffer.from(file)
  const current=releaseFiles(v,old)
  function build(files,code,override={},replacements={}){
    const data=Buffer.from(code)
    const keys=Object.keys(files).filter(path=>path.startsWith('firmware/')).sort()
    const manifest={
      project:v.id,mcu:v.spec.mcu,hub:hubProfile(v.spec),port:'SWD',
      file:'test.bin',fileSha256:sha(data),flashBytes:data.length,staticRamBytes:200,
      viewerSha256:sha(files['firmware/link.html']),channelMapSha256:sha(files['channel-map.csv']),
      gerberSha256:proof.manufacturing.hashes['gerber.zip'],pinoutSha256:sha(files['pinout.csv']),
      sourceSha256:sha(JSON.stringify(keys.map(path=>[path.slice(9),sha(files[path])]))),...override
    }
    const packed=archive({'manifest.json':Buffer.from(JSON.stringify(manifest)),'test.bin':data,
      'link.html':files['firmware/link.html'],'BUILD.md':files['firmware/BUILD.md'],
      ...Object.fromEntries(tables.map(k=>[k,files[k]])),...replacements})
    return {packed,manifest,sha256:sha(packed)}
  }
  const before=build(old,'previous'),now=build(current,'updated')
  verifyBaseline(v,old,proof,before,now)
  verifyBaseline(v,old,proof,now,now)
  const check=first=>verifyBaseline(v,old,proof,first,now)
  assert.throws(()=>check(build(current,'different binary')),/源码摘要/)
  assert.throws(()=>check(build(old,'previous',{sourceSha256:now.manifest.sourceSha256})),/源码摘要/)
  assert.throws(()=>check(build(old,'previous',{viewerSha256:now.manifest.viewerSha256})))
  assert.throws(()=>check({...now,manifest:before.manifest}))
  for(const name of [...tables,'BUILD.md','link.html'])
    assert.throws(()=>check(build(old,'previous',{},{[name]:Buffer.from('wrong')})),/工程文件不同/)
})
test('通信台 · 重新发布使用已校验的引脚和时钟，旧调试页仅作为文本归档',async()=>{
  const {v,old,fresh}=await fixture(true)
  const result=releaseFiles(v,old)
  const record=JSON.parse(result['firmware-release.json'])
  assert.equal(record.designSha256,sha(old['design.json']))
  assert.equal(record.id,v.id)
  assert.equal(record.changes.length,4)
  for(const {path,original,before,after}of record.changes){
    assert.equal(before,sha(old[path]))
    assert.equal(before,v.files[path])
    assert.equal(after,sha(fresh[path]))
    assert.equal(after,sha(result[path]))
    assert.equal(original,'snapshot/'+path+'.txt')
    assert.deepEqual(result[original],old[path])
  }
  assert.deepEqual(result['design.json'],old['design.json'])
  assert.deepEqual(result['firmware/board.h'],old['firmware/board.h'])
  assert.ok(!old['firmware-release.json'])
  for(const name of ['board.h','can.h','main.c','link.html','stm32.ld']){
    const path='firmware/'+name
    assert.throws(()=>releaseFiles(v,{...old,[path]:Buffer.from('changed')}),/快照不符/)
  }
  const other='firmware/link.html'
  const bad=Buffer.from('wrong profile')
  assert.throws(()=>releaseFiles({...v,files:{...v.files,[other]:sha(bad)}},{...old,[other]:bad}),/配置码不匹配/)
  const header='firmware/board.h'
  assert.throws(()=>releaseFiles({...v,files:{...v.files,[header]:sha(bad)}},{...old,[header]:bad}),/板图不匹配/)
})
test('通信台 · 原有超时保护版可更新，混用不同发布版本中的旧文件时拒绝迁移',async()=>{
  const {v,old,fresh}=await fixture('bounded')
  const result=releaseFiles(v,old)
  const record=JSON.parse(result['firmware-release.json'])
  assert.deepEqual(record.changes.map(c=>c.path).sort(),['firmware/can.h','firmware/main.c'])
  assert.equal(result['firmware/main.c'].toString(),fresh['firmware/main.c'])
  const mixed=(await fixture(true)).old['firmware/can.h']
  const key='firmware/can.h'
  assert.throws(()=>releaseFiles({...v,files:{...v.files,[key]:sha(mixed)}},{...old,[key]:mixed}),/板图不匹配/)
})
test('通信台 · 已归档的看门狗版只更新 CAN 时间采样，原始源码仍与硬件版本哈希相符',async()=>{
  const {v,old}=await fixture(false)
  const file='firmware/main.c'
  const earlier=Buffer.from(old[file].toString().replace(/        \/\* Read time first\.[\s\S]*?        u32 now=ticks;\n/,'')
    .replaceAll('&&now-pending.stamp>=','&&ticks-pending.stamp>='))
  assert.equal(sha(earlier),'215fe87edae39bffc6250c194ff4f8c6adab130eca55482d4999b78467da599a')
  const version={...v,files:{...v.files,[file]:sha(earlier)}}
  const result=releaseFiles(version,{...old,[file]:earlier})
  const record=JSON.parse(result['firmware-release.json'])
  assert.deepEqual(record.changes.map(c=>c.path),[file])
  assert.deepEqual(result['snapshot/firmware/main.c.txt'],earlier)
  assert.deepEqual(result[file],old[file])
})
test('通信台 · 只升级上位机时保留板图与控制器版本，校验历史页面配置码',async()=>{
  const {v,old}=await fixture(false)
  const changed=Object.fromEntries(['firmware/link.html','firmware/BUILD.md'].map(name=>
    [name,Buffer.from(old[name].toString()+'\n')]))
  const version={...v,files:{...v.files,...Object.fromEntries(Object.entries(changed).map(([name,b])=>[name,sha(b)]))}}
  const result=releaseFiles(version,{...old,...changed})
  const record=JSON.parse(result['firmware-release.json'])
  assert.deepEqual(record.changes.map(c=>c.path).sort(),Object.keys(changed).sort())
  assert.deepEqual(result['firmware/main.c'],old['firmware/main.c'])
  assert.deepEqual(result['firmware/can.h'],old['firmware/can.h'])
  assert.deepEqual(result['snapshot/firmware/link.html.txt'],changed['firmware/link.html'])
  assert.deepEqual(result['firmware/link.html'],old['firmware/link.html'])
})
test('通信台 · 同版本不创建迁移清单，禁止未知固件替换',async()=>{
  const {v,old}=await fixture(false)
  assert.deepEqual(releaseFiles(v,old),old)
  const path='firmware/main.c',x=Buffer.from('unrecognized')
  assert.throws(()=>releaseFiles({...v,files:{...v.files,[path]:sha(x)}},{...old,[path]:x}),/板图不匹配/)
})
