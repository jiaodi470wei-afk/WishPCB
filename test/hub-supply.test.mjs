import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWish,validateReply} from '../src/intent.mjs'
import {parameters,hubSpec,poses} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
import {place} from '../src/stm32/layout.mjs'
import {makeSilk} from '../src/stm32/silk.mjs'
import {routeBoard} from '../src/stm32/route.mjs'
import {checkHub} from '../src/hub/check.mjs'
import {checkFab} from '../src/fab.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {usbReport} from '../src/auto/usb.mjs'
import {checkInk} from '../src/eda/plot-check.mjs'
import {checkSeparate} from '../src/hub/supply.mjs'
import {hubProfile} from '../src/hub/firmware.mjs'
import {benchFiles} from '../src/hub/bench.mjs'
import {electricalReview} from '../src/hub/tools/limits.mjs'
import {screen,worksheet} from '../src/hub/tools/power-rules.mjs'
import {hubChips,hubEdits} from '../web/hub.js'
import {stations} from '../scripts/hub-cases.mjs'

const leaf=(v,ref)=>v.board.components.find(p=>p.ref===ref)
async function trial(name){
  const prompt=stations[name]
  assert.doesNotMatch(prompt,/STM|TXU|B240|THVD|SN65|CH340|TCAN|JST/i)
  const {intent}=await parseWish(prompt,{provider:'local'})
  assert.deepEqual(validateReply(intent,prompt),intent)
  const {cornerRadiusMm,...rest}=intent
  const r=parameters(rest),n=r.layerCount===2?2:4
  const spec=hubSpec(r,families.find(c=>c.series==='F072'),n,{cornerRadiusMm},poses(r)[0])
  return {id:'test',board:place(spec),spec}
}

test('分供电 · 输入、板端、配置与回退命令一致，额外元件不能挤进旧板框',async()=>{
  const {spec:s}=await trial('station')
  assert.equal(s.hub.external5V,true)
  assert.ok(hubChips.some(([,ask])=>ask===stations.station))
  assert.ok(hubEdits(s.hub).some(([,ask])=>ask===stations.usbback))
  assert.deepEqual(hubProfile(s).external5V,true)
  assert.notEqual(hubProfile(s).key,hubProfile({...s,hub:{...s.hub,external5V:false}}).key)
  assert.throws(()=>parameters({auto:true,hub:true,...s.requirements,maxWidthMm:100}),/104/)
})

test('分供电 · 接反、误拉到对侧、多连电源以及去耦失配均会被拒绝',async()=>{
  const v=await trial('station')
  assert.ok(checkSeparate(v.board))
  for(const [ref,n,net] of [['J4',1,'VBUS'],['D5',1,'EXT5V'],['U9',8,'VBUS'],['U8',7,'3V3'],
    ['R10',2,'VBUS'],['R12',2,'3V3'],['U8',1,'BR_RX'],['U8',6,'VBUS'],['U9',4,'EXT5V'],['D1',1,'BR_RX']]){
    const c=structuredClone(v)
    leaf(c,ref).pads[n-1].net=net
    assert.equal(checkSeparate(c.board),false,ref)
    assert.equal(usbReport(c.board).good,false,ref)
  }
  const cap=leaf(v,'C23')
  cap.value='10nF'
  assert.equal(checkSeparate(v.board),false)
  cap.value='100nF'
  cap.pads[0].x+=8
  assert.equal(checkSeparate(v.board),false)
})

test('分供电 · 从 Gerber 识别电源插座极性、倒角与二极管阴极，漏画任何一根条纹都会阻止放行',async()=>{
  const {board}=await trial('station')
  const m=makeSilk(board)
  const b={...board,components:board.components.filter(c=>['D5','J4'].includes(c.ref))}
  const j=m.get('J4'),d=m.get('D5')
  // Convert the real outline paths to Gerber strokes. Text here only needs
  // registration strokes. The native tests use EasyEDA’s entire GTO layer.
  const unit=v=>Math.round(v*1e5)
  const line=([x,y],mode)=>'G01X'+unit(x)+'Y'+unit(b.heightMm-y)+'D0'+mode+'*'
  const plot=(jack=j.paths,diode=d.paths,labels=j.labels)=>{
    const txt=labels.flatMap(({x,y})=>[0,.08,.16].map(dx=>[[x+dx,y],[x+dx,y+.12]]))
    const strokes=paths=>paths.flatMap(p=>p.map((q,i)=>line(q,i?1:2)))
    return ['%FSLAX45Y45*%','%MOMM*%','%ADD10C,0.14*%','G04 Text Start*','G54D10*',
      ...strokes(txt),'G04 PolygonModel Start*',...strokes([...jack,...diode].map(p=>p.points)),'M02*'].join('\n')
  }
  assert.equal(checkInk(b,plot()).shapes,16)
  for(let i=0;i<d.paths.length;i++)
    assert.throws(()=>checkInk(b,plot(undefined,d.paths.filter((_,k)=>k!==i))),i<2?/SMA/:/阴极条纹/)
  for(let i=0;i<j.paths.length;i++)assert.throws(()=>checkInk(b,plot(j.paths.filter((_,k)=>k!==i))),/1 脚倒角/)
  assert.throws(()=>checkInk(b,plot(undefined,undefined,[j.labels[0],j.labels[0]])),/极性文字/)
  d.paths.forEach(p=>p.points.reverse())
  assert.equal(checkInk(b,plot()).shapes,16)
  b.components.find(c=>c.ref==='D5').pads.reverse()
  assert.throws(()=>checkInk(b,plot()),/阴极条纹/)
})

test('分供电 · 双层板优先保留转换器出线，两侧串口与旁路铜线及丝印完整',async()=>{
  const v=await trial('solo'),{board:b,spec}=v
  routeBoard(b,null,1)
  assert.deepEqual([...checkHub(b,spec,null),...checkFab(b)].filter(c=>!c.ok),[])
  for(const n of ['BR_RX','BR_TX']){
    const traces=b.traces.filter(t=>t.net===n)
    assert.equal(traces.length,2)
    assert.ok(traces.every(t=>t.layer==='top'))
    assert.ok(!b.vias.some(t=>t.net===n))
    for(const {points}of traces)for(const [x,y]of points)
      if(y<leaf(v,'U9').y-3)assert.ok(x<leaf(v,'D4').x-3)
  }
  for(const id of ['3V3|U8.3|C27.1','VBUS|U8.7|C28.1','USB_V3|U9.8|C23.1','VBUS|U9.5|C22.2'])
    assert.ok(b.traces.some(t=>t.edge===id&&t.layer==='top'),id)
  const silk=makeSilk(b)
  assert.deepEqual(silk.get('J4').labels.map(p=>p.value),['G','+5V'])
  assert.ok(silk.get('U8').paths.some(p=>p.points.slice(0,2).every(([x,y])=>x>leaf(v,'U8').x&&y<leaf(v,'U8').y)))
  const files=coreFiles(b,spec),bench=benchFiles(v)
  for(const f of ['pinout.csv','assembly-check.csv','firmware/BUILD.md','firmware/link.html'])assert.match(files[f].toString(),/J4/)
  for(const f of ['accessories.csv','first-article.csv','bench.html'])assert.match(bench[f].toString(),/J4/)
  const sheet=buildEda(b)['WishPCB/sch/Schematic1/P1.esch2']
  for(const key of ['工位电源输入','通信桥电平转换','VIN_SAFE','USB_V3','BR_TX','BR_RX','B240A-13-F'])assert.ok(sheet.includes(key),key)
  assert.ok(!sheet.includes('V3 与 VCC 接 3V3'))
})

// Synthetic meter inputs below are only for testing the rejection logic.
test('分供电 · 只对 J1 筛查 USB 电流，按实测压差、负载和环境温度估算 U2 结温',()=>{
  const s={vbus:4.5,ext:5,safe:4.81,rail:4.8,logic:3.3,before:14,declared:25,running:15,suspend:.15,cut:0,
    mainCurrent:150,mainLoad:145,ambient:25,onlyHost:.01,onlyMain:.03}
  const steps=Object.fromEntries(worksheet([],true).actions.map(([n])=>[n,'ok']))
  const run=x=>screen({...s,...x},steps,[],true)
  const base=run()
  assert.ok(base.heat.tj>65&&base.heat.tj<66)
  assert.deepEqual([base.missing,base.issues,base.review],[[],[],[]])
  const fields={declared:50,startup:14,active:15,vin:4.8,vout:3.3,load:145,ta:25}
  assert.ok(electricalReview(fields).issues.length)
  assert.deepEqual(electricalReview(fields,{external5V:true,ports:[]}).issues,[])
  assert.ok(run({mainLoad:182,mainCurrent:184,ambient:50}).issues.some(n=>n.includes('结温')))
  for(const change of [{onlyMain:.10},{onlyHost:.10},{mainCurrent:120},{suspend:2.51},{ext:4.89},{ext:5.11},{running:51}])
    assert.equal(run(change).state,'异常，停止联调')
  assert.ok(run({safe:4.72}).review.length)
  assert.ok(run({mainLoad:null}).missing.length)
  assert.equal(run({mainCurrent:null}).state,'等待实测')
})
