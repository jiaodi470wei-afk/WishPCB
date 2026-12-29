// Compare actual saved native projects to their functional requests and
// manufacturing outputs. Do not transfer a proof between equivalent layouts.
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {root,loadDesign,readFiles} from '../src/store.mjs'
import {bundle} from '../src/bundle.mjs'
import {plan} from '../src/planner.mjs'
import {parseWish} from '../src/intent.mjs'
import {testCircuits} from '../src/hub/circuit-test.mjs'
import {hubProfile} from '../src/hub/firmware.mjs'
import {releaseFiles} from '../src/hub/release.mjs'
import {pathQuality} from '../src/hub/check.mjs'
import {projectView} from '../src/eda/view.mjs'
import {comparePlots,unpackPlots} from '../src/eda/manufacture.mjs'
import {buildForWorkspace} from './auto-image.mjs'
import {inspect} from './hub-matrix.mjs'
import {complete,expectations} from './hub-variants.mjs'
import {caseNames,caseText,home,saved,inspectVersion,option} from './hub-qualify.mjs'
import {isDeepStrictEqual as equalObject} from 'node:util'
import {parentOf} from './hub-cases.mjs'
import {placementData} from '../src/hub/assembly.mjs'
import {limits,qualified,conditions,requestedEdge} from '../src/hub/electrical.mjs'
import {mountModel} from '../src/hub/mount.mjs'
import {inspectReference} from './hub-reference.mjs'
export const digest=data=>createHash('sha256').update(data).digest('hex')
const sourcing=new Map(JSON.parse(await readFile(new URL('../docs/hub-parts-20.json',import.meta.url),'utf8')).map(p=>[p.lcsc,p]))
const strip=a=>a.map(({locked,...q})=>q)
const route=q=>({mm:q.length,bends:q.bends,signalVias:q.changes,groundVias:q.returns,powerVias:q.power,vbusVias:q.supply,sharp:q.sharp})

export function verifyImage(v,files,proof,image){
  const m=image.manifest
  const sources=Object.keys(files).filter(path=>path.startsWith('firmware/')).sort()
  assert.ok(sources.length>0)
  assert.equal(m.sourceSha256,digest(JSON.stringify(sources.map(path=>[path.slice('firmware/'.length),digest(files[path])]))),
    '固件包源码摘要与工程不符')
  assert.equal(m.project,v.id)
  assert.equal(m.mcu,v.spec.mcu)
  assert.equal(m.port,'SWD')
  assert.deepEqual(m.hub,hubProfile(v.spec))
  assert.equal(m.viewerSha256,digest(files['firmware/link.html']))
  assert.equal(m.channelMapSha256,digest(files['channel-map.csv']))
  assert.equal(m.pinoutSha256,digest(files['pinout.csv']))
  assert.equal(m.gerberSha256,proof.manufacturing.hashes['gerber.zip'])
  assert.ok(m.flashBytes<=v.board.stm32.device.flashKB*1024)
  assert.ok(m.staticRamBytes+2048<=v.spec.hub.ram)
  // Both archives are small, CRC-protected flat ZIPs with no directory entries.
  const contents=unpackPlots(image.packed,true)
  assert.deepEqual(JSON.parse(contents.get('manifest.json')),m)
  assert.equal(digest(contents.get(m.file)),m.fileSha256)
  for(const name of ['pinout.csv','mcu-pins.csv','transceiver-options.csv','channel-map.csv','link.html','BUILD.md']){
    const key=name.endsWith('.csv')?name:'firmware/'+name
    assert.ok(files[key]?.length&&contents.get(name)?.equals(files[key]),'固件包与工程文件不同 '+name)
  }
  assert.equal(digest(image.packed),image.sha256)
}

// A resumed run may have saved the board before a software update but built
// its first binary afterwards. Only an exact, freshly reproduced archive can
// use the migrated sources. Historical archives must match the saved sources.
export function verifyBaseline(v,files,proof,baseline,rebuilt){
  const deployed=releaseFiles(v,files)
  const same=baseline.packed.equals(rebuilt.packed)
  verifyImage(v,same?deployed:files,proof,baseline)
  verifyImage(v,deployed,proof,rebuilt)
  if(!deployed['firmware-release.json'])assert.ok(same,'同版本固件包复编结果不同')
}

function fixedJacks(base,v,except=[],retune=false){
  const refs=base.v.board.components.filter(c=>c.ref.startsWith('J')&&!except.includes(c.ref)).map(c=>c.ref).sort()
  assert.deepEqual(v.parsed.intent.lockRefs,refs)
  for(const ref of refs){
    const a=base.v.board.components.find(c=>c.ref===ref),b=v.board.components.find(c=>c.ref===ref)
    assert.ok(b.locked)
    if(retune&&ref==='J22'){
      assert.deepEqual([a.value,b.value],['100R','120R'])
      assert.deepEqual(strip([{...a,value:b.value}]),strip([b]))
    }else assert.deepEqual(strip([a]),strip([b]))
  }
  return refs
}

function locked(base,v,files){
  const comparable=['traces','vias']
  for(const k of comparable){
    assert.deepEqual(strip(v.board[k]),strip(base.v.board[k]))
    assert.ok(v.board[k].every(c=>c.locked))
  }
  const part=(version,ref)=>version.board.components.find(c=>c.ref===ref)
  const retune=v.prompt===caseText.retune
  fixedJacks(base,v,[],retune)
  const plots=comparePlots(base.files['native/gerber.zip'],files['native/gerber.zip'])
  if(retune){
    assert.deepEqual(plots.changed,['Gerber_TopSilkscreenLayer.GTO'])
    const geometry=d=>d.board.components.map(({ref,x,y,footprint,pads})=>({ref,x,y,footprint,pads}))
    assert.deepEqual(geometry(v),geometry(base.v))
    assert.deepEqual(v.board.holes,base.v.board.holes)
  }else assert.ok(plots.match)
  const changes=v.board.components.flatMap(c=>{
    const old=part(base.v,c.ref)
    return c.source.mpn===old.source.mpn?[]:[{ref:c.ref,before:old.source.mpn,after:c.source.mpn}]
  })
  assert.equal(changes.length,[caseText.retime,caseText.shift].includes(v.prompt)?0:v.prompt===caseText.swapic?2:1)
  return {traces:v.board.traces.length,vias:v.board.vias.length,connectors:v.parsed.intent.lockRefs.length,plots,changes}
}

export async function engineeringFacts(key,v,files,proof,image,base){
  const {spec:s,board:b,selection:{routing:q}}=v
  const {terminals}=projectView(b,files)
  const m=proof.manufacturing
  const assembly=placementData(v,files['native/pick.tsv'])
  assert.equal(assembly.pickSha256,m.hashes['pick.tsv'])
  assert.equal(assembly.stats.pins,terminals.pins)
  for(const part of assembly.parts){
    const row=sourcing.get(part.supplier)
    assert.ok(row&&row.product===part.mpn&&row.mpn===part.mpn,part.ref+' 物料编号需要复核')
  }
  assert.ok(proof.ok&&m.ok&&proof.groundMatch&&proof.outlineMatch&&proof.netsMatch&&proof.geometryMatch)
  assert.equal(proof.ercCount,0)
  assert.equal(proof.drcCount,0)
  assert.equal(proof.pinCount,terminals.pins)
  assert.equal(m.ipcPins,terminals.pins)
  assert.equal(m.segments,proof.traceSegments)
  assert.equal(m.vias,b.vias.length)
  assert.equal(m.ipcVias,b.vias.length)
  assert.equal(m.components,b.components.length)
  assert.ok(m.outline.closed&&m.outline.arcs===4&&m.outline.cornerRadiusMm===s.cornerRadiusMm)
  assert.ok(m.plane.net==='GND'&&m.plane.regions===1&&m.plane.usbReturn)
  if(s.layerCount===4)assert.ok(proof.stackMatch&&m.powerPlane.net==='3V3'&&m.powerPlane.regions===1)
  for(const [file,sha]of Object.entries(m.hashes))assert.equal(digest(files['native/'+file]),sha)
  assert.equal(q.returns+q.power+q.supply+q.changes,b.vias.length)
  for(const [net,number] of [['3V3',q.power],['VBUS',q.supply],['GND',q.returns]])
    assert.equal(b.vias.filter(t=>t.net===net).length,number,net)
  const metric=pathQuality(b)
  for(const [k,val]of Object.entries(metric))assert.deepEqual(q[k],val)
  assert.ok(metric.skew<=.1&&metric.busVias===0)
  const external=inspectReference(b,files['native/gerber.zip'])
  assert.equal(external.length,2*metric.pairs.length)
  assert.deepEqual(external.filter(k=>k.centerMissing||k.edgeMissing),[],key+' 总线下方存在未预期的参考铜缺口')
  const reference={pitchMm:.025,headerMarginMm:.325,signals:external.length,
    stations:external.reduce((n,e)=>n+e.checked,0),missing:0,usb:m.plane.usbReturn}
  verifyImage(v,files,proof,image)
  const {compiler,flashBytes,staticRamBytes,sourceSha256,fileSha256,hub}=image.manifest
  const {stats,groups}=testCircuits(files,hub)
  const connectionTest={...stats,bomSha256:m.hashes['bom.tsv'],headerSha256:digest(files['firmware/board.h'])}
  assert.equal(stats.pins,terminals.pins)
  assert.equal(stats.nets,terminals.nets)
  assert.equal(stats.nc,terminals.nc)
  assert.equal(groups.length,s.hub.io.length+2)
  assert.equal(stats.parts,b.components.length)
  assert.equal(stats.ports,s.hub.io.length)
  assert.ok(stats.joined>0&&stats.separate>0)
  const list=s.hub.io.map(e=>[e.type,e.rate,e.level??'',e.format??'',e.part,e.slot+1,e.tx,e.rx])
  const facts={key,source:v.parsed.source,mcu:s.mcu,layers:s.layerCount,size:[s.widthMm,s.heightMm],radius:s.cornerRadiusMm,ports:list,
    parts:b.components.length,unit:v.bom.unit,...terminals,checks:v.checks.length,
    routing:{...route(q),maxSkew:metric.skew,busVias:metric.busVias,pump:metric.pump,attempts:q.attempts,complete:q.complete,
      traces:b.traces.length,vias:b.vias.length,placements:q.placements,routed:q.routed},
    assembly:{...assembly.stats,pickSha256:assembly.pickSha256},connectionTest,
    native:{checkedAt:proof.checkedAt,eda:proof.version,reference,erc:proof.ercCount,drc:proof.drcCount,nets:proof.netsMatch,geometry:proof.geometryMatch,
      stack:proof.stackMatch??null,ground:proof.groundMatch,outline:proof.outlineMatch,segments:m.segments,ipcPins:m.ipcPins,ipcVias:m.ipcVias,
      plated:m.plated,nonPlated:m.nonPlated,groundAreaMm2:m.plane.areaMm2,powerAreaMm2:m.powerPlane?.areaMm2??null,
      gerberSha256:m.hashes['gerber.zip'],ipcSha256:m.hashes['test.ipc'],schematicSha256:digest(files['WishPCB/sch/Schematic1/P1.esch2']),
      pcbSha256:digest(files['WishPCB/pcb/PCB1.epcb2'])},
    firmware:{compiler,flashBytes,staticRamBytes,profile:hub.key,sourceSha256,fileSha256}}
  if(['main','guard','compact','line','mount','lab','wire','pair','ends'].includes(key)){
    const text=(key==='guard'?caseText.main:caseText[key])
      .replace('自动选层','四层板').replace('优化布局布线','常规布局')+
      (key==='guard'?'逻辑串口上电、复位和撤销许可后 TX 自动高阻，接收常开。':'')
    const a=plan((await parseWish(text)).intent)
    assert.equal(a.spec.mcu,s.mcu)
    assert.equal(a.spec.layerCount,s.layerCount)
    assert.deepEqual(a.spec.hub.links,s.hub.links)
    const functional=({tidy,layerCount,...o})=>o
    assert.deepEqual(functional(a.spec.requirements),functional(s.requirements))
    for(const k of ['widthMm','heightMm','cornerRadiusMm'])assert.equal(a.spec[k],s[k])
    assert.deepEqual(a.checks.filter(e=>!e.ok),[])
    assert.deepEqual(a.board.components.map(c=>c.source.mpn).sort(),b.components.map(c=>c.source.mpn).sort())
    facts.baseline=route(a.selection.routing)
    for(const k of ['mm','bends','signalVias'])assert.ok(facts.routing[k]<facts.baseline[k])
  }
  if(s.hub.supportMm){
    const h=mountModel(v)
    assert.equal(h.contacts.length,0)
    assert.equal(h.holes.length,4)
    assert.ok(v.checks.some(c=>c.id==='hub-support'&&c.ok))
    facts.support={diameter:s.hub.supportMm,requested:s.hub.supportMarginMm,inset:s.mountingInsetMm,
      usb:s.usbCenterY,minRadius:Math.min(...h.holes.map(o=>o.radius))}
    assert.ok(facts.support.minRadius>=facts.support.diameter/2+facts.support.requested)
  }
  const matching=['ends','retune','station','feed','usbback'].includes(key)
  if(s.hub.external5V){
    const mount=mountModel(v),j2=mount.headers.find(o=>o.ref==='J2')
    assert.equal(mount.contacts.length,0)
    assert.ok(mount.xh?.clear&&j2.limit>=.8)
    assert.ok(v.checks.some(c=>c.id==='hub-plugs'&&c.ok))
    const probes=['J4','D5','U8','R10','R11','R12','R13','C27','C28']
    for(const ref of probes)assert.ok(b.components.some(c=>c.ref===ref))
    const links=['BR_TX','BR_RX'].map(net=>{
      const path=b.traces.filter(t=>t.net===net)
      assert.ok(path.length&&path.every(t=>t.layer==='top'))
      assert.ok(!b.vias.some(t=>t.net===net))
      const mm=path.reduce((s,t)=>s+t.points.slice(1).reduce((a,[x,y],i)=>a+Math.hypot(x-t.points[i][0],y-t.points[i][1]),0),0)
      assert.ok(mm<28)
      return {net,mm:+mm.toFixed(3),vias:0}
    })
    facts.external5V={uid:hub.key,links,sideMm:mount.xh.margin,topMm:mount.xh.top,spareMm:mount.xh.spare,
      edgeMm:mount.xh.edge,swdLimitMm:j2.limit}
    assert.equal(hub.external5V,true)
    for(const path of ['pinout.csv','accessories.csv','first-article.csv','power.html','bench.html','firmware/link.html','firmware/BUILD.md'])
      assert.ok(files[path].toString().includes('J4'),path)
    if(key==='feed'){
      facts.lockedJacks=fixedJacks(base,v)
      assert.deepEqual(s.hub.links,base.v.spec.hub.links)
      const kept=k=>strip(base.v.board[k]).filter(a=>strip(b[k]).some(z=>equalObject(a,z))).length
      facts.kept={traces:kept('traces'),vias:kept('vias')}
      assert.ok(facts.kept.traces>=.9*base.v.board.traces.length&&facts.kept.vias>=.9*base.v.board.vias.length)
    }
  }
  if(key==='usbback'){
    assert.equal(s.hub.external5V,false)
    assert.ok(!b.components.some(c=>['J4','D5','U8','C27','C28','R10','R11','R12','R13'].includes(c.ref)))
    assert.ok(!b.traces.some(t=>['EXT5V','VIN_SAFE','USB_V3','BR_TX','BR_RX'].includes(t.net)))
    assert.deepEqual(s.hub.links,base.v.spec.hub.links)
  }
  if(matching){
    facts.terminationOhm=s.hub.io.map(e=>e.terminationOhm)
    assert.deepEqual(facts.terminationOhm,[0,key==='retune'?120:100,120,120])
    const part=ref=>b.components.find(c=>c.ref===ref)
    assert.ok(!part('J21')&&!part('R41')&&!b.components.some(c=>c.pads.some(p=>p.net==='P1_TERM')))
    for(const n of [2,3,4]){
      const r=part('R4'+n),j=part('J2'+n),ohms=facts.terminationOhm[n-1],net='P'+n+'_'
      assert.equal(r.source.mpn,ohms===100?'PS06W2F1000T5E':'RC1206FR-07120RL')
      assert.equal(r.value,ohms+'R')
      assert.equal(j.value,r.value)
      assert.deepEqual(j.pads.map(p=>p.net),[net+(n===4?'L':'B'),net+'TERM'])
      assert.deepEqual(r.pads.map(p=>p.net),[net+'TERM',net+(n===4?'H':'A')])
    }
  }
  const buffered=['refmanual','refgate'].includes(key)
  if(matching||buffered||['wire','clamp','pair','both'].includes(key)){
    const dual=buffered||key==='pair'||key==='both'
    const {accessTests:a}=mountModel(v),all=key==='clamp'
    assert.equal(a.length,dual?6:matching?16:all?15:11)
    assert.ok(a.every(t=>t.spare>=0&&t.nearest!==t.ref&&t.radius===2&&t.slope===.5))
    assert.ok(v.checks.some(t=>t.id==='hub-tools'&&t.ok))
    assert.deepEqual(s.hub.io.map(e=>e.slot),[0,1,2,3])
    const parts=dual?['TSW-104-07-G-S',buffered?'TSW-104-07-G-S':'TSW-103-07-G-S','JL102-35003G01','JL102-35003G01']:
      ['JL102-35003G01','JL102-35005G01',matching?'JL102-35005G01':all?'JL102-35004G01':'TSW-104-07-G-S','JL102-35003G01']
    facts.connectors=parts.map((mpn,i)=>{
      const ref='J'+(11+i),p=b.components.find(c=>c.ref===ref)
      const screw=mpn.startsWith('JL102-')
      assert.equal(p.source.mpn,mpn)
      assert.equal(s.hub.io[i].connector,screw?'screw':'header')
      const tests=a.filter(t=>t.ref===ref)
      assert.equal(tests.length,screw?p.pads.length:0)
      assert.deepEqual(tests.map(t=>t.net),screw?p.pads.map(q=>q.net):[])
      const pitch=screw?3.5:2.54,drill=p.pads[0].drill
      if(screw)assert.equal(drill,1.1)
      assert.ok(p.pads.every((q,j)=>q.drill===drill&&Math.abs(q.x-p.pads[0].x-j*pitch)<1e-6))
      return {ref,mpn,pins:p.pads.length,drill,pitch}
    })
    facts.tool={count:a.length,spare:Math.min(...a.map(t=>t.spare))}
  }
  if(matching||['swapic','boost','lab','lab2','wire','clamp'].includes(key)){
    const needed=s.hub.io.filter(qualified)
    assert.equal(needed.length,2)
    assert.deepEqual(needed.map(e=>e.part),[key==='boost'?'THVD2450DR':'THVD2410DR','SN65HVD1470DR'])
    facts.drivers=needed.map(e=>{
      const limit=limits[e.part],min=requestedEdge(e),cm=e.cmV??0
      assert.ok(!min||min<=limit.rise[0])
      assert.ok(!cm||cm<=limit.cm)
      assert.ok(v.checks.some(t=>t.id==='hub-phy'+(e.i+1)&&t.ok))
      assert.ok(files['transceiver-options.csv'].toString().includes(conditions(e)))
      assert.ok(files['first-article.csv'].toString().includes(conditions(e)))
      return {port:'P'+(e.i+1),mpn:e.part,minNs:min||null,commonV:cm||null,grade:limit,summary:conditions(e)}
    })
  }
  if(['line','shift','mount','swapic','boost'].includes(key)){
    facts.endpoints=s.hub.io.map(e=>e.peer)
    assert.deepEqual(facts.endpoints,['PLC','打印机','HMI','控制器'])
    assert.deepEqual(s.hub.io.map(e=>e.slot),[0,1,2,3])
    assert.deepEqual(s.hub.io.map(e=>e.rate),key==='shift'?[115200,19200,115200,500000]:[key==='boost'?921600:9600,19200,115200,250000])
    for(const name of facts.endpoints)assert.ok(files['WishPCB/sch/Schematic1/P1.esch2'].toString().includes(name))
  }
  if(['fast','alt','deep','retime','shift','swapic','boost','retune'].includes(key))facts.preserved=locked(base,v,files)
  if(key==='implicit')assert.equal(v.selection.defaults.length,4)
  if(key==='guard')facts.lockedJacks=fixedJacks(base,v)
  if(key==='swap'){
    assert.deepEqual(s.hub.links.map(e=>e.type),['can','485','485','uart'])
    assert.equal(s.hub.links[2].rate,38400)
  }
  if(key==='clamp'){
    assert.deepEqual({...s.hub.links[2],connector:'header'},base.v.spec.hub.links[2])
    assert.equal(s.hub.links[2].connector,'screw')
    for(const [from,to]of [[base.v.board,b],[b,base.v.board]]){
      const delta=k=>strip(from[k]).filter(p=>!strip(to[k]).some(q=>equalObject(p,q)))
      assert.deepEqual(delta('components').map(c=>c.ref),['J13'])
      assert.deepEqual(delta('traces').map(t=>t.net).sort(),['GND','P3_REF','P3_RX','P3_TX'])
      assert.deepEqual(delta('vias').map(t=>t.net),['GND'])
    }
  }
  if(buffered||key==='clamp'||key==='swap'||key==='both'){
    // The modified port owns its jumper. In clamp it stays in place but
    // was deliberately not part of the nine explicitly locked objects.
    facts.lockedJacks=fixedJacks(base,v,buffered||key==='both'?['J12','J22']:key==='clamp'?['J13','J23']:['J13'])
    for(const n of buffered||key==='both'?[0,2,3]:[0,1,3])assert.deepEqual(s.hub.links[n],base.v.spec.hub.links[n])
    if(buffered){
      const {io,links}=s.hub
      assert.deepEqual(links[1],{...base.v.spec.hub.links[1],targetRef:true})
      assert.equal(io[1].level,3.3)
      assert.equal(io[1].part,key==='refgate'?'TXU0101DBVR':'TXU0202DCUR')
      assert.deepEqual(b.components.find(c=>c.ref==='J12').pads.map(p=>p.net),['P2_TX','P2_RX','P2_REF','GND'])
      assert.notEqual(facts.firmware.profile,base.facts.firmware.profile)
      const text=v.prompt.replace('，优化布局布线','')
      const {intent}=await parseWish(text,{provider:'local',prior:base.v.spec,isRevision:true})
      const alternate=plan(intent,base.v)
      assert.deepEqual(alternate.spec.requirements,s.requirements)
      assert.deepEqual(alternate.checks.filter(c=>!c.ok),[])
      facts.baseline=route(alternate.selection.routing)
      assert.ok(facts.routing.sharp===0&&facts.routing.signalVias<facts.baseline.signalVias&&facts.routing.bends<facts.baseline.bends)
    }
    if(key==='both'){
      assert.equal(base.v.spec.hub.links[1].txHiZ,false)
      assert.deepEqual(s.hub.links[1],{...base.v.spec.hub.links[1],txHiZ:true})
      assert.notEqual(facts.firmware.profile,base.facts.firmware.profile)
      assert.ok(s.hub.io.slice(0,2).every(e=>e.txHiZ&&e.en))
    }
    const kept=k=>strip(base.v.board[k]).filter(a=>strip(b[k]).some(z=>equalObject(a,z))).length
    facts.kept={traces:kept('traces'),vias:kept('vias')}
  }
  const logic=s.hub.io.filter(e=>e.type==='uart')
  const remote=logic.filter(e=>e.targetRef)
  if(remote.length)facts.targetRef=remote.map(e=>'P'+(e.i+1))
  const manual=logic.filter(e=>!e.txHiZ)
  const pins=ref=>b.components.find(c=>c.ref===ref)?.pads.map(p=>p.net)
  for(const e of logic){
    const i=e.i,n='P'+(i+1)+'_',ext=e.level!==3.3||e.targetRef===true
    assert.equal(Boolean(e.txHiZ),s.hub.links[i].txHiZ??s.hub.txHiZ??false)
    assert.deepEqual(pins('R'+(51+i)),[n+(ext||e.txHiZ?'BOUT':'DIN'),n+'JTX'])
    assert.deepEqual(pins('R'+(61+i)),[n+(ext?'BIN':'DOUT'),n+'RX'])
    assert.deepEqual(pins('J'+(21+i)),[n+'JTX',n+'TX'])
    if(e.txHiZ)continue
    assert.ok(!e.en&&e.part===(ext?'TXU0202DCUR':'3V3'))
    assert.equal(pins('R'+(81+i)),undefined)
    assert.equal(pins('U'+(21+i)),undefined)
    assert.deepEqual(pins('U'+(11+i)),ext?[n+'BIN','GND','3V3',n+'DOUT',n+'DIN','3V3',n+'REF',n+'BOUT']:undefined)
  }
  if(s.hub.links.some(e=>'txHiZ' in e)&&manual.length)facts.manual=manual.map(e=>'P'+(e.i+1))
  if(['guard','highz','trioz'].includes(key)||s.hub.txHiZ||logic.some(e=>e.txHiZ)){
    const channels=logic.filter(e=>e.txHiZ)
    assert.ok(channels.length)
    facts.highImpedance=channels.map(e=>{
      const port='P'+(e.i+1),n=port+'_',ext=e.level!==3.3||e.targetRef===true
      const ref='R'+(81+e.i)
      assert.ok(e.txHiZ&&e.en&&e.part==='TXU0101DBVR')
      assert.deepEqual(pins('U'+(11+e.i)),['3V3','GND',n+'DIN',n+'BOUT',n+'EN',ext?n+'REF':'3V3'])
      assert.deepEqual(pins('U'+(21+e.i)),ext?[n+'REF','GND',n+'BIN',n+'DOUT',n+'REF','3V3']:undefined)
      assert.deepEqual(pins(ref),[n+'EN','GND'])
      assert.equal(b.components.find(c=>c.ref===ref).value,'10K')
      assert.deepEqual(pins('R'+(61+e.i)),[n+(ext?'BIN':'DOUT'),n+'RX'])
      return {port,en:e.en,pullDown:ref,receiver:ext?'U'+(21+e.i):'3V3'}
    })
  }
  return facts
}

export async function examine(key,{folder=home,ids,base,reference,release}={}){
  const test=typeof key==='number'?complete().find(t=>t.id===key):null
  assert.ok(test||caseNames.includes(key))
  const external=!test&&ids
  const dir=external?root:join(folder,'workspace')
  const state=external?null:await saved(join(folder,'info',key+'.json'))
  const id=external?ids[key]:state?.id
  assert.ok(id,'未找到已复验的 '+key)
  const v=await loadDesign(id,dir)
  const parent=parentOf[key]?base.v:null
  await inspectVersion(v,dir,test?.prompt??caseText[key],parent)
  if(test){
    const current=inspect(test,v)
    assert.deepEqual(current,state.row)
    assert.deepEqual(current.schemes,expectations(test))
    if(reference){
      assert.equal(reference[key-1]?.id,key,'缺少对应的本地布线记录 '+key)
      assert.deepEqual(current,reference[key-1])
    }
  }
  const out=await bundle(v,{dir,requireNative:true,includeFiles:true})
  const image=await buildForWorkspace(v,dir)
  if(!external){
    assert.deepEqual(out.proof,{id:v.id,...state.proof})
    const original=await readFile(join(folder,'images',key+'.zip'))
    if(test&&release){
      const next=await saved(join(release,'info',key+'.json'))
      assert.equal(next.id,v.id)
      assert.equal(next.baseline,digest(original))
      verifyBaseline(v,await readFiles(v,dir),out.proof,{packed:original,sha256:next.baseline,manifest:state.manifest},image)
      assert.equal(next.sha256,digest(await readFile(join(release,'images',key+'.zip'))))
      assert.equal(image.filename,next.filename)
      assert.equal(image.sha256,next.sha256)
      assert.deepEqual(image.manifest,next.manifest)
    }else{
      assert.deepEqual(image.manifest,state.manifest)
      assert.equal(image.sha256,digest(original))
    }
  }
  const facts=await engineeringFacts(key,v,out.files,out.proof,image,base)
  return {v,...out,image,facts}
}

export async function audit({folder=home,ids,release,keys=caseNames,consume=async()=>{}}={}){
  const reference=await saved('docs/hub-matrix-20.json')
  if(reference&&keys.some(k=>typeof k==='number'&&k>111)){
    const extra=await saved('docs/hub-variants-20.json')
    if(extra)reference.push(...extra)
    if(keys.some(k=>typeof k==='number'&&k>293)){
      const more=await saved('docs/hub-highz-20.json')
      if(more&&extra)reference.push(...more)
      if(keys.some(k=>typeof k==='number'&&k>467)){
        const mix=await saved('docs/hub-mixed-20.json')
        if(mix&&more&&extra)reference.push(...mix)
      }
    }
  }
  const rows=[]
  const bases=new Map()
  for(const key of keys){
    const base=bases.get(parentOf[key])
    const result=await examine(key,{folder,ids,base,reference,release})
    if(Object.values(parentOf).includes(key))bases.set(key,result)
    await consume(result)
    rows.push(result.facts)
    console.error(key,result.facts.mcu,result.facts.native.erc,result.facts.native.drc,result.facts.firmware.flashBytes)
  }
  return rows
}
export async function inputs(){
  const ids=option('ids')?await saved(option('ids')):undefined
  if(option('ids'))assert.ok(ids,'找不到工程版本表')
  const count=Number(option('count',process.argv.includes('--complete')?575:process.argv.includes('--expanded')?293:111))
  assert.ok(Number.isInteger(count)&&count>=1&&count<=575)
  const keys=[...(!process.argv.includes('--matrix-only')?caseNames:[]),
    ...(!process.argv.includes('--cases-only')?complete().slice(0,count).map(t=>t.id):[])]
  assert.ok(keys.length)
  return {folder:resolve(option('root',home)),ids,keys,release:option('release')&&resolve(option('release'))}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  console.log(JSON.stringify(await audit(await inputs()),null,2))
