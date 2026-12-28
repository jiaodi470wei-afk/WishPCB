import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
import {place} from '../src/stm32/layout.mjs'
import {coreFirmware} from '../src/auto/firmware.mjs'
import {releaseFiles} from '../src/hub/release.mjs'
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
test('通信台 · 同版本不创建迁移清单，禁止未知固件替换',async()=>{
  const {v,old}=await fixture(false)
  assert.deepEqual(releaseFiles(v,old),old)
  const path='firmware/main.c',x=Buffer.from('unrecognized')
  assert.throws(()=>releaseFiles({...v,files:{...v.files,[path]:sha(x)}},{...old,[path]:x}),/板图不匹配/)
})
