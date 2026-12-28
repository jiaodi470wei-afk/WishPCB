import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {parseWish} from '../src/intent.mjs'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
import {place} from '../src/stm32/layout.mjs'
import {coreFirmware} from '../src/auto/firmware.mjs'
import {hubProfile} from '../src/hub/firmware.mjs'
import {fitScene,fitPolicy} from '../src/hub/fit-view.mjs'
import {checkDeskFirmware,deskPage,desktopKit} from '../src/hub/desk.mjs'
import {archive} from '../src/zip.mjs'

const sha=x=>createHash('sha256').update(x).digest('hex')
async function fixture(){
  const {intent}=await parseWish('USB 转一路经典 CAN 500k 和一路全双工 RS422 115200，按键许可发送。',{provider:'local'})
  assert.ok(!intent.unsupported)
  const {cornerRadiusMm=3,...req}=intent
  const r=parameters(req)
  const spec=hubSpec(r,families.find(e=>e.model==='STM32F072C8T6'),4,{cornerRadiusMm},poses(r)[0])
  return {id:'v1-123456abcdef',spec,board:place(spec)}
}
function example(v){
  const {id,board,spec}=v,{mcu}=spec
  const sources={}
  for(const [f,b]of Object.entries(coreFirmware(board,spec)))sources[f]=Buffer.from(b)
  const sourceSha256=sha(JSON.stringify(Object.keys(sources).sort().map(f=>[f.slice(9),sha(sources[f])])))
  const file=id+'-'+mcu+'-app.bin'
  const files={[file]:Buffer.from('app-'+hubProfile(spec).key),'README.md':Buffer.from('readme')}
  for(const f of ['pinout.csv','mcu-pins.csv','transceiver-options.csv','channel-map.csv'])
    sources[f]=files[f]=Buffer.from(f)
  sources['native/gerber.zip']=Buffer.from('plots')
  for(const f of ['link.html','BUILD.md'])files[f]=sources['firmware/'+f]
  const record={project:id,mcu,file,port:'SWD',mode:'default',supply:spec.inputV,logic:spec.logicV,
    hub:hubProfile(spec),sourceSha256,fileSha256:sha(files[file]),imageSha256:sha(files[file]),gerberSha256:sha(sources['native/gerber.zip']),
    viewerSha256:sha(files['link.html']),pinoutSha256:sha(files['pinout.csv']),channelMapSha256:sha(files['channel-map.csv'])}
  function pack(meta={},extra={}){
    const manifest=JSON.parse(JSON.stringify({...record,...meta}))
    const packed=archive({...files,...extra,'manifest.json':Buffer.from(JSON.stringify(manifest))})
    const sha256=sha(packed),filename='WishPCB-'+id+'-'+mcu+'-link-'+sha256.slice(0,12)+'.zip'
    return {packed,manifest,sha256,filename}
  }
  return {pack,sources,file,record}
}

test('通信台 · 离线交付核对固件、接线、源码和制造版本，拒绝复用其它配置',async()=>{
  const v=await fixture(),{sources,pack,file,record}=example(v)
  assert.equal(checkDeskFirmware(v,sources,pack()).hub.key,record.hub.key)
  const wrong=structuredClone(record.hub)
  wrong.ports[0].rate++
  for(const patch of [{hub:wrong},{project:'v1-edcba6543210'},{port:'ISP'},{mode:'test'},{logic:5},{sourceSha256:sha('different')}])
    assert.throws(()=>checkDeskFirmware(v,sources,pack(patch)))
  const wrongChip=Buffer.from('configuration key missing'),hash=sha(wrongChip)
  assert.throws(()=>checkDeskFirmware(v,sources,pack({fileSha256:hash,imageSha256:hash},{[file]:wrongChip})))
  for(const f of [file,'link.html','mcu-pins.csv','transceiver-options.csv','channel-map.csv','pinout.csv','BUILD.md','extra.bin'])
    assert.throws(()=>checkDeskFirmware(v,sources,pack({},{[f]:Buffer.from('bad')})))
  for(const f of ['native/gerber.zip','firmware/main.c','firmware/link.html','pinout.csv'])
    assert.throws(()=>checkDeskFirmware(v,{...sources,[f]:Buffer.from('bad')},pack()))
  await assert.rejects(desktopKit({spec:{}}),/复验/)
  await assert.rejects(desktopKit({...v,id:'../invalid'}),/复验/)
})
test('通信台 · 交付页保留输入原文，阻止需求或变更说明注入脚本，固定叠层也有实测行',async()=>{
  const v=await fixture()
  const prompt='</script><script>untrusted()</script>'
  Object.assign(v,{prompt,parent:'v1-987654fedcba',changes:[prompt],bom:{unit:31},
    selection:{candidates:[],fronts:[],reason:prompt,routing:{length:125.5,bends:49,changes:2}}})
  const files={'mechanical/board-fit.step':fitScene(v).body}
  const proof={ercCount:0,drcCount:0,version:'4',manufacturing:{ipcVias:17,ipcPins:200,segments:500}}
  const page=deskPage(v,files,proof,'project.zip').toString()
  assert.ok(!page.includes(prompt)&&page.includes('&lt;/script&gt;')&&page.includes(fitPolicy(page)))
  assert.match(page,/4 层 · 选用/)
  assert.match(page,/125\.5 mm/)
  assert.match(page,/本次未编译/)
  assert.equal((page.match(/<script>/g)||[]).length,1)
  assert.throws(()=>deskPage(v,{'mechanical/board-fit.step':Buffer.from('wrong')},proof,'project.zip'))
})
