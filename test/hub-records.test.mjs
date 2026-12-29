import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {caseNames,caseText} from '../scripts/hub-qualify.mjs'
import {parentOf} from '../scripts/hub-cases.mjs'
import {hardware} from '../src/hub/connection.mjs'
import {transceivers,independent,extendedDrivers,rx100} from '../src/hub/catalog.mjs'
const load=async name=>JSON.parse(await readFile(new URL('../docs/hub-'+name+'-20.json',import.meta.url),'utf8'))
const digest=h=>assert.match(h,/^[0-9a-f]{64}$/)

function receipt(v){
  const {assembly:a,native:n,firmware:f,routing:r,ports}=v
  assert.ok(v.pins>v.parts*2&&v.nets>0&&v.nc>=0&&v.nc<v.pins)
  assert.ok(v.layers===4?n.stack&&n.powerAreaMm2>0:v.layers===2&&!n.powerAreaMm2)
  assert.equal(n.erc,0)
  assert.equal(n.drc,0)
  for(const field of ['geometry','nets','ground','outline'])assert.equal(n[field],true)
  assert.ok(n.eda&&Number.isFinite(Date.parse(n.checkedAt)))
  assert.equal(n.ipcPins,v.pins)
  assert.equal(n.ipcVias,r.vias)
  assert.equal(r.vias,r.signalVias+r.powerVias+r.groundVias+r.vbusVias)
  assert.ok(n.segments>=r.traces&&n.groundAreaMm2>0)
  assert.equal(r.busVias,0)
  assert.ok(r.maxSkew<=.1&&r.mm>0)
  const diff=ports.reduce((count,[t])=>count+(['can','485'].includes(t)?2:t==='422'?4:0),0)
  assert.equal(n.reference.signals,diff)
  assert.equal(n.reference.missing,0)
  assert.equal(n.reference.stations>0,diff>0)
  assert.deepEqual(n.reference.usb.checks.map(x=>x.net).sort(),['USB_N','USB_P'])
  assert.ok(n.reference.usb.checks.every(x=>x.stations>0&&x.coveredMm>0))
  const expected=ports.flatMap((e,i)=>e[0]==='485'?[[i+1,e[4]]]:[])
  assert.deepEqual(v.turn.map(e=>[e.port,e.part]),expected)
  assert.equal(new Set(v.turn.map(e=>e.en)).size,expected.length)
  for(const e of v.turn){
    assert.equal(e.enableUs,({THVD1410DR:11,THVD1450DR:10,THVD2410DR:4,THVD2450DR:4})[e.part])
    assert.equal(e.clockMHz,v.mcu.startsWith('STM32F103')?72:48)
    assert.match(e.en,/^P[AB]\d{1,2}$/)
    assert.ok(Math.min(e.single,e.full)>=e.clockMHz*e.enableUs)
  }
  const w=v.watchdog
  assert.equal(w.fileSha256,f.fileSha256)
  assert.ok(w.cssOn&&w.cssReadbackReset&&w.iwdgBusyReset&&w.emulator==='Unicorn')
  assert.equal(w.nmi,w.hardFault)
  assert.equal(Number(w.aircr),0x05fa0004)
  assert.deepEqual([w.pr,w.rlr,w.lsiCycles,w.frozenRefreshes,w.irqOnlyRefreshes],[1,749,6000,0,0])
  assert.equal(w.servicedBeforeRefresh,ports.length)
  assert.deepEqual(w.foregroundTicks,[1,2,6,4294967295,0])
  assert.equal(!!v.canFault,ports.some(p=>p[0]==='can'))
  if(v.canFault){
    const q=v.canFault
    assert.equal(q.fileSha256,f.fileSha256)
    assert.ok(q.listenRecovery&&q.busOffRecovery&&q.cancelOutcomes===3&&q.tickBoundaries===4)
    assert.equal(q.serialPorts,ports.length-1)
    assert.equal(q.idleMs,v.loop.expiryMs)
    assert.deepEqual([q.enterPolls,q.revokePolls,q.expiryPolls,q.frozenExitPolls],[256,256,256,8192])
  }
  const ct=v.connectionTest
  assert.deepEqual([ct.parts,ct.ports,ct.nets,ct.pins,ct.nc],[v.parts,v.ports.length,v.nets,v.pins,v.nc])
  assert.ok(ct.joined>=14&&ct.separate>=4)
  digest(ct.headerSha256)
  digest(ct.bomSha256)
  assert.equal(a.parts,v.parts)
  assert.equal(a.pins,v.pins)
  assert.equal(a.smd+a.tht,v.parts)
  const {angles:h,stencil:z}=v
  assert.equal(h.smd,a.smd)
  assert.ok(h.groups<=a.unique&&h.varied<=h.groups&&2*h.varied<=h.different&&h.different<=a.smd)
  digest(h.sha256)
  assert.equal(z.smdPads,z.pasteOpenings)
  assert.equal(z.smdPads+z.thtPads,v.pins)
  assert.equal(z.thtPads+r.vias,n.plated)
  assert.equal(z.topMaskOpenings,v.pins+4)
  assert.equal(z.bottomMaskOpenings,z.thtPads+4)
  assert.equal(z.wires,v.page.labels)
  assert.ok(z.wireSegments>=z.wires)
  for(const kind of ['MaskWeb','PasteWeb','ViaMask','ViaPaste','DrillPaste']){
    assert.ok(z['min'+kind+'Mm']>0)
    const pair=z['min'+kind+'Pair']
    assert.equal(pair.length,2)
    assert.notEqual(...pair)
  }
  assert.ok(z.minMaskWebMm<=z.minPasteWebMm&&z.minViaMaskMm<=z.minViaPasteMm&&z.minAnnularRingMm>0)
  assert.match(f.profile,/^[0-9A-F]{12}$/)
  assert.ok(f.flashBytes>0&&f.staticRamBytes>0)
  const {mechanical:m,copper:c,solid:t}=v
  assert.equal(t.case,m.case)
  const p=v.page
  digest(p.pdfSha256)
  assert.deepEqual([p.case,p.parts,p.nets,p.collisions],[m.case,v.parts,v.nets,0])
  assert.ok(p.minTextPt>=5&&p.labels>=v.nets&&p.runs>=2*v.parts+p.labels)
  const book=v.book
  digest(book.sha256)
  assert.ok(book.minPt>=5&&book.pages>book.circuits&&book.circuits>0)
  assert.ok(book.sections>=book.circuits&&book.links>=p.labels)
  assert.equal(t.solids,v.parts+1)
  assert.equal(t.holes,m.npth+m.pth)
  assert.ok(t.volumeMm3>0&&t.volumeMm3<=v.size[0]*v.size[1]*1.6)
  digest(t.stepSha256)
  assert.deepEqual(m.size,v.size)
  assert.equal(m.case,c.case)
  assert.equal(m.pth+c.vias,c.pth)
  assert.equal(m.npth,4)
  assert.deepEqual([c.pins,c.nc,c.nets,c.vias,c.npth,c.pth],[v.pins,v.nc,v.nets,r.vias,4,n.plated])
  assert.equal(Object.keys(c.layers).length,v.layers)
  assert.ok(c.minGapMm>0&&m.locations>0)
  assert.equal(c.minGapMm,Math.min(...Object.values(c.closest).map(e=>e[0])))
  for(const [key,[gap,x,y]]of Object.entries(c.closest))assert.ok(c.layers[key]>0&&gap>0&&x!==y)
  for(const h of [m.outlineSha256,a.pickSha256,n.gerberSha256,n.ipcSha256,n.schematicSha256,n.pcbSha256,f.sourceSha256,f.fileSha256])digest(h)
}
function playback(v,repeat,loop){
  const {key,mcu,layers,parts,routing,ports,firmware}=v
  const {trials,...rest}=repeat
  assert.deepEqual(rest,{key,mcu,layers,parts,files:4,mm:routing.mm})
  if(trials)assert.ok(trials.some(([n,d])=>n===layers&&d===routing.mm))
  assert.equal(loop.case,typeof key==='number'?'c'+String(key).padStart(3,'0'):key)
  assert.equal(loop.model,mcu)
  assert.equal(loop.profile,firmware.profile)
  assert.ok(loop.expiryMs>0)
  assert.equal(loop.source,'virtual-peripherals')
  for(const k of ['ports','rx','tx'])assert.equal(loop[k],ports.length)
  assert.equal(loop.csvRows,ports.length*2)
}
test('通信台 · 39 次原生导出记录与 39 次重算、浏览器收发及锁定结果交叉核对',async()=>{
  const {configurations:cases,control}=await load('cases')
  assert.deepEqual(cases.map(v=>v.key),caseNames)
  assert.equal(control.mismatchBlocked,true)
  assert.equal(cases.reduce((n,v)=>n+v.ports.length,0),139)
  const total=fn=>cases.reduce((n,v)=>n+fn(v),0)
  assert.deepEqual([total(v=>v.angles.smd),total(v=>v.stencil.pasteOpenings),total(v=>v.stencil.thtPads),total(v=>v.stencil.wires)],
    [2320,8304,1399,6805])
  const desk=cases.find(v=>v.key==='station')
  assert.deepEqual([desk.book.pages,desk.book.sections,desk.book.links],[18,16,481])
  assert.deepEqual([desk.angles.groups,desk.angles.varied,desk.angles.different],[26,6,40])
  assert.deepEqual(cases.filter(v=>v.source==='host').map(v=>v.key),['main','implicit','guard','compact'])
  for(const v of cases){
    assert.equal(v.request,caseText[v.key])
    const parent=parentOf[v.key]
    if(parent)assert.ok(caseNames.indexOf(parent)>=0&&caseNames.indexOf(parent)<caseNames.indexOf(v.key))
    assert.equal(v.revision,parent?1+cases.find(c=>c.key===parent).revision:1)
    assert.equal(v.parsed.source,v.source)
    assert.ok(v.parsed.intent.hub)
    receipt(v)
    playback(v,v.repeat,v.loop)
    if(['feed','station','mixedfeed','solo'].includes(v.key)){
      const e=v.external5V
      assert.ok(e&&e.uid===v.firmware.profile)
      assert.ok(e.spareMm>=0&&e.edgeMm>=0&&e.swdLimitMm>=.8)
      assert.deepEqual(e.links.map(o=>o.net),['BR_TX','BR_RX'])
      assert.ok(e.links.every(o=>o.vias===0&&o.mm>0&&o.mm<28))
      assert.equal(e.topMm,19.8)
      assert.equal(v.parsed.intent.external5V,true)
      assert.equal(v.layers,v.key==='solo'?2:4)
      if(['feed','station'].includes(v.key)){
        assert.deepEqual(v.terminationOhm,[0,100,120,120])
        assert.deepEqual([v.size,v.parts,v.pins,v.mcu],[[104,74],78,279,'STM32F072C8T6'])
        assert.equal(v.tool.count,16)
      }
      if(v.key==='feed'){
        assert.equal(v.lockedJacks.length,10)
        assert.deepEqual(v.kept,{traces:157,vias:69})
      }
    }else assert.equal(v.external5V,undefined)
    if(v.key==='usbback'){
      const first=cases.find(t=>t.key==='ends')
      assert.equal(v.firmware.profile,first.firmware.profile)
      assert.equal(v.parsed.intent.external5V,false)
      assert.deepEqual([v.parts,v.pins,v.ports],[first.parts,first.pins,first.ports])
    }
    if(v.key==='compact'){
      assert.deepEqual(v.size,[96,68])
      assert.deepEqual([v.parts,v.pins,v.nets,v.nc,v.layers,v.radius],[79,270,59,16,4,3])
      assert.deepEqual([v.baseline.mm,v.baseline.bends,v.baseline.signalVias],[1118.99,194,8])
      assert.deepEqual([v.routing.mm,v.routing.bends,v.routing.signalVias],[1084.96,140,4])
      assert.deepEqual(v.highImpedance,[{port:'P4',en:'PB1',pullDown:'R84',receiver:'U24'}])
      assert.deepEqual(v.ports.toSorted((a,b)=>a[5]-b[5]).map(p=>p[0]),['232','485','uart','can'])
      assert.deepEqual(v.repeat.trials,[[2,null],[4,1084.96]])
      assert.equal(v.copper.minGapMm,.1822)
      assert.deepEqual([v.connectionTest.joined,v.connectionTest.separate],[53,10])
    }
    if(v.key==='swap'){
      assert.deepEqual(v.ports.map(e=>e[0]),['can','485','485','uart'])
      assert.equal(v.ports[2][1],38400)
      assert.deepEqual(v.kept,{traces:159,vias:67})
      assert.ok(v.lockedJacks.length===9&&!v.lockedJacks.includes('J13'))
    }
    if(['line','shift','mount'].includes(v.key)){
      assert.deepEqual(v.endpoints,['PLC','打印机','HMI','控制器'])
      assert.deepEqual(v.ports.map(p=>p[5]),[1,2,3,4])
      assert.deepEqual(v.ports.map(p=>p[0]),['485','232','422','can'])
      assert.deepEqual([v.size,v.radius,v.parts,v.layers],[[110,72],4,73,4])
      assert.deepEqual([v.routing.mm,v.routing.bends,v.routing.signalVias],[v.key==='mount'?1201.56:1200.73,152,7])
      if(v.key==='mount'){
        assert.deepEqual(v.support,{diameter:7,requested:.25,inset:3.875,usb:13.75,minRadius:3.79414})
        assert.deepEqual(v.ports.map(p=>p[1]),[9600,19200,115200,250000])
        assert.equal(v.loop.expiryMs,1500)
        for(const k of ['mm','bends','signalVias'])assert.ok(v.routing[k]<v.baseline[k])
      }else if(v.key==='line'){
        assert.deepEqual([v.baseline.mm,v.baseline.bends,v.baseline.signalVias],[1227.92,203,10])
        assert.deepEqual(v.ports.map(p=>p[1]),[9600,19200,115200,250000])
        assert.equal(v.loop.expiryMs,1500)
      }else{
        const p=v.preserved
        assert.deepEqual(v.ports.map(p=>p[1]),[115200,19200,115200,500000])
        assert.deepEqual([p.connectors,p.traces,p.vias,p.plots.files],[10,182,82,16])
        assert.ok(p.plots.match&&!p.plots.changed.length&&!p.changes.length)
        assert.equal(v.loop.expiryMs,1000)
      }
    }
    if(['swapic','boost','lab','lab2'].includes(v.key)){
      const fast=v.key==='boost'
      assert.equal(v.drivers.length,2)
      assert.equal(v.drivers[0].commonV,20)
      assert.equal(v.drivers[0].grade.cm,25)
      assert.equal(v.drivers[0].mpn,fast?'THVD2450DR':'THVD2410DR')
      assert.equal(v.drivers[1].mpn,'SN65HVD1470DR')
      assert.equal(v.drivers[1].minNs,100)
      assert.equal(v.drivers[1].grade.rise[0],100)
      assert.equal(v.ports[0][1],fast?921600:9600)
      if(v.key==='lab2'){
        const selected=cases.find(v=>v.key==='lab')
        assert.equal(v.layers,2)
        assert.deepEqual(v.size,selected.size)
        assert.deepEqual(v.ports,selected.ports)
        assert.deepEqual(v.highImpedance,selected.highImpedance)
        assert.deepEqual(v.support,selected.support)
        assert.deepEqual([v.routing.mm,v.routing.bends,v.routing.signalVias],[1345.44,179,5])
        assert.equal(v.routing.mm,selected.repeat.trials[0][1])
        assert.notEqual(v.native.pcbSha256,selected.native.pcbSha256)
      }else if(v.key==='lab'){
        assert.deepEqual(v.size,[98,68])
        assert.deepEqual(v.ports.map(p=>p[0]),['485','422','uart','can'])
        assert.deepEqual(v.repeat.trials,[[2,1345.44],[4,1126.96]])
        assert.deepEqual([v.unit,v.parts,v.layers],[84.21,77,4])
        assert.deepEqual(v.highImpedance,[{port:'P3',en:'PB1',pullDown:'R83',receiver:'U23'}])
        assert.deepEqual([v.baseline.mm,v.baseline.bends,v.baseline.signalVias],[1151.14,193,8])
        assert.deepEqual([v.routing.mm,v.routing.bends,v.routing.signalVias],[1126.96,149,2])
        assert.equal(v.support.diameter,6)
        assert.equal(v.support.minRadius,3.25)
      }else{
        const p=v.preserved
        assert.deepEqual(v.endpoints,['PLC','打印机','HMI','控制器'])
        assert.deepEqual([p.connectors,p.traces,p.vias,p.plots.files],[10,182,82,16])
        assert.ok(p.plots.match&&!p.plots.changed.length)
        assert.deepEqual(p.changes.map(c=>c.ref).sort(),fast?['U11']:['U11','U13'])
        assert.deepEqual(v.support,cases.find(c=>c.key==='mount').support)
      }
    }
    if(v.key==='wire'||v.key==='clamp'){
      const all=v.key==='clamp'
      assert.deepEqual(v.size,[104,74])
      assert.deepEqual([v.parts,v.pins,v.nets,v.layers,v.radius],[77,266,56,4,4])
      assert.deepEqual(v.drivers.map(c=>c.mpn),['THVD2410DR','SN65HVD1470DR'])
      assert.deepEqual(v.connectors.map(p=>p.mpn),['JL102-35003G01','JL102-35005G01',all?'JL102-35004G01':'TSW-104-07-G-S','JL102-35003G01'])
      assert.deepEqual(v.connectors.map(p=>p.pins),[3,5,4,3])
      for(const p of v.connectors.filter(e=>e.mpn.startsWith('JL102-')))assert.deepEqual([p.pitch,p.drill],[3.5,1.1])
      assert.deepEqual(v.tool,{count:all?15:11,spare:1.255})
      assert.deepEqual(v.ports.map(p=>p[0]),['485','422','uart','can'])
      assert.deepEqual(v.ports.map(p=>p[5]),[1,2,3,4])
      assert.equal(v.routing.signalVias,2)
      assert.equal(v.routing.busVias,0)
      assert.equal(v.routing.maxSkew,0)
      assert.equal(v.support.requested,.5)
      assert.ok(v.support.minRadius>=3.5)
      assert.equal(v.unit,all?89.61:88.13)
      if(all){
        assert.deepEqual(v.lockedJacks,['J1','J11','J12','J14','J2','J21','J22','J24','J3'])
        assert.deepEqual(v.kept,{traces:179,vias:76})
        assert.deepEqual([v.routing.mm,v.routing.bends],[1162.76,155])
      }else{
        assert.deepEqual(v.repeat.trials,[[2,1389.02],[4,1174.81]])
        assert.deepEqual([v.baseline.mm,v.baseline.bends,v.baseline.signalVias],[1188.75,187,10])
        assert.deepEqual([v.routing.mm,v.routing.bends],[1174.81,152])
      }
    }
    if(['pair','both'].includes(v.key)){
      const high=v.key==='both'
      assert.deepEqual(v.size,[104,74])
      assert.deepEqual([v.parts,v.pins,v.nets,v.layers,v.radius],high?[80,262,55,4,4]:[75,248,53,4,4])
      assert.deepEqual(v.connectors.map(c=>c.mpn),['TSW-104-07-G-S','TSW-103-07-G-S','JL102-35003G01','JL102-35003G01'])
      assert.equal(v.tool.count,6)
      assert.ok(v.tool.spare>=0&&v.support.minRadius>=3.5)
      assert.deepEqual(v.ports.map(p=>p[0]),['uart','uart','485','can'])
      assert.deepEqual(v.ports.map(p=>p[5]),[1,2,3,4])
      assert.deepEqual(v.ports.map(p=>p[4]),['TXU0101DBVR',high?'TXU0101DBVR':'3V3','THVD1410DR','TCAN330DR'])
      assert.deepEqual(v.highImpedance[0],{port:'P1',en:'PA5',pullDown:'R81',receiver:'U21'})
      assert.equal(v.routing.maxSkew,0)
      assert.equal(v.routing.signalVias,4)
      assert.equal(v.unit,high?62.80:59.38)
      assert.equal(v.loop.expiryMs,1000)
      if(high){
        assert.deepEqual(v.highImpedance[1],{port:'P2',en:'PA7',pullDown:'R82',receiver:'3V3'})
        assert.equal(v.manual,undefined)
        assert.deepEqual(v.lockedJacks,['J1','J11','J13','J14','J2','J21','J23','J24','J3'])
        assert.deepEqual(v.kept,{traces:162,vias:67})
        assert.deepEqual([v.routing.mm,v.routing.bends],[1159.61,134])
        assert.notEqual(v.firmware.profile,cases.find(r=>r.key==='pair').firmware.profile)
      }else{
        assert.equal(v.highImpedance.length,1)
        assert.deepEqual(v.manual,['P2'])
        assert.deepEqual(v.repeat.trials,[[2,1334.36],[4,1108.17]])
        assert.deepEqual([v.baseline.mm,v.baseline.bends,v.baseline.signalVias],[1130.16,175,8])
        assert.deepEqual([v.routing.mm,v.routing.bends],[1108.17,127])
      }
    }
    if(v.key==='ends'||v.key==='retune'){
      const changed=v.key==='retune'
      assert.deepEqual(v.size,[104,74])
      assert.deepEqual([v.parts,v.pins,v.nets,v.layers,v.radius],[69,255,54,4,4])
      assert.deepEqual(v.ports.map(p=>p[4]),['THVD2410DR','SN65HVD1470DR','THVD1452DR','TCAN330DR'])
      assert.deepEqual(v.terminationOhm,[0,changed?120:100,120,120])
      assert.deepEqual(v.connectors.map(p=>p.pins),[3,5,5,3])
      assert.equal(v.tool.count,16)
      assert.equal(v.unit,changed?91.27:91.31)
      assert.deepEqual([v.routing.mm,v.routing.bends,v.routing.signalVias],[1171.62,167,2])
      assert.equal(v.routing.busVias,0)
      assert.equal(v.routing.maxSkew,0)
      if(changed){
        const p=v.preserved
        assert.deepEqual([p.connectors,p.traces,p.vias,p.plots.files],[10,172,75,16])
        assert.equal(p.plots.match,false)
        assert.deepEqual(p.plots.changed,['Gerber_TopSilkscreenLayer.GTO'])
        assert.deepEqual(p.changes,[{ref:'R42',before:'PS06W2F1000T5E',after:'RC1206FR-07120RL'}])
      }else assert.deepEqual([v.baseline.mm,v.baseline.bends,v.baseline.signalVias],[1191.42,198,10])
    }
    if(['refmanual','refgate'].includes(v.key)){
      const gated=v.key==='refgate'
      assert.deepEqual(v.targetRef,['P2'])
      assert.deepEqual([v.parts,v.pins,v.nets,v.layers,v.radius],gated?[83,273,57,4,4]:[79,263,56,4,4])
      assert.deepEqual(v.connectors.map(c=>c.pins),[4,4,3,3])
      assert.deepEqual(v.ports.map(p=>p[4]),['TXU0101DBVR',gated?'TXU0101DBVR':'TXU0202DCUR','THVD1410DR','TCAN330DR'])
      assert.deepEqual(v.highImpedance.map(p=>p.receiver),gated?['U21','U22']:['U21'])
      assert.deepEqual(v.manual,gated?undefined:['P2'])
      assert.equal(v.lockedJacks.length,9)
      assert.ok(v.lockedJacks.every(k=>!['J12','J22'].includes(k)))
      assert.deepEqual(v.kept,gated?{traces:165,vias:71}:{traces:156,vias:65})
      assert.equal(v.unit,gated?66.24:63.30)
      assert.deepEqual([v.routing.mm,v.routing.bends,v.routing.signalVias,v.routing.sharp],gated?[1202.42,138,4,0]:[1155.89,131,3,0])
      assert.deepEqual([v.baseline.mm,v.baseline.bends,v.baseline.signalVias,v.baseline.sharp],gated?[1205.44,144,6,1]:[1151.32,132,4,0])
    }
    if(v.key==='retime'){
      const p=v.preserved
      assert.deepEqual([p.connectors,p.traces,p.vias,p.plots.files],[10,187,81,16])
      assert.ok(p.plots.match&&!p.plots.changed.length&&!p.changes.length)
      assert.equal(v.loop.expiryMs,1000)
    }
    if(['fast','alt','deep'].includes(v.key)){
      const p=v.preserved
      assert.deepEqual([p.connectors,p.traces,p.vias,p.plots.files],[10,176,77,16])
      assert.ok(p.plots.match&&!p.plots.changed.length)
      assert.equal(p.changes.length,1)
    }
    if(v.key==='guard'){
      assert.equal(v.lockedJacks.length,10)
      assert.deepEqual(v.highImpedance,[{port:'P4',en:'PA5',pullDown:'R84',receiver:'U24'}])
      assert.deepEqual([v.parts,v.nets,v.pins,v.nc],[79,59,270,16])
      assert.deepEqual([v.routing.mm,v.routing.bends,v.routing.signalVias],[1243.81,145,5])
    }
  }
})
test('通信台 · 575 种基础组合逐一对照本地选型、专业版回读与单板固件',async()=>{
  const {configurations:boards,control}=await load('native')
  const reference=(await Promise.all(['matrix','variants','highz','mixed'].map(load))).flat()
  assert.equal(reference.length,575)
  assert.deepEqual(boards.map(x=>x.key),reference.map(x=>x.id))
  assert.equal(control.mismatchBlocked,true)
  const seen=new Set()
  for(const v of boards){
    const s=reference[v.key-1]
    assert.equal(v.source,'local')
    assert.equal(v.layers,4)
    assert.equal(v.radius,3)
    assert.equal(v.ports.length,s.types.length)
    assert.deepEqual(v.ports.map(e=>e[0]),s.types.map(t=>['direct','shifted'].includes(t)?'uart':t))
    assert.deepEqual(v.ports.map(e=>e[4]),s.schemes)
    for(const k of ['mcu','parts','unit','pins','nc','nets'])assert.equal(v[k],s[k],v.key+'/'+k)
    for(const k of ['mm','bends','signalVias','busVias'])assert.equal(v.routing[k],s[k],v.key+'/'+k)
    assert.equal(v.routing.maxSkew,s.pairSkew)
    assert.deepEqual(s.missing,[])
    assert.ok(!seen.has(v.native.gerberSha256),'Gerber 重复 '+v.key)
    seen.add(v.native.gerberSha256)
    receipt(v)
    playback(v,v.repeat,v.loop)
  }
})
test('通信台 · 四种外接供电工程的 39 项断线回放，未确认时禁止重发',async()=>{
  const {configurations}=await load('cases')
  const records=await load('disconnect')
  const external=configurations.filter(b=>b.external5V)
  assert.deepEqual(records.map(t=>t.project).sort(),external.map(t=>t.key).sort())
  assert.equal(records.flatMap(t=>t.runs).length,39)
  for(const row of records){
    const board=external.find(b=>b.key===row.project)
    assert.equal(row.profile,board.firmware.profile)
    assert.equal(row.source,'virtual-peripherals')
    const expected=['immediate','unplug','eof','silent','noReply','keyOnly','statusOnly','success','lateTx']
    if(board.ports.length>1)expected.push('multi')
    assert.deepEqual(row.runs.map(t=>t.case),expected)
    const primary=Math.max(0,board.ports.findIndex(p=>p[0]==='can'))
    for(const {case:name,ports,mode,commands,outcome,deviceErrors} of row.runs){
      assert.equal(mode,board.ports[primary][0])
      assert.deepEqual(ports,name==='multi'?board.ports.map((_,i)=>i+1):[primary+1])
      assert.equal(outcome,['success','lateTx'].includes(name)?'confirmed':'unknown')
      // This interval begins after the send click for a silent device.
      assert.equal(commands.filter(c=>c===5).length,name==='silent'?0:1)
      assert.ok(commands.every(c=>[1,4,5].includes(c)))
      if(['unplug','eof'].includes(name))assert.deepEqual(commands,[5])
      else assert.deepEqual(commands.slice(name==='silent'?0:1,name==='silent'?2:3),[4,1])
      if(mode==='can'&&['immediate','multi'].includes(name))assert.deepEqual(deviceErrors,[[4,primary+1,7]])
    }
  }
})
test('通信台 · 物料记录的型号、订货号和链接相互对应',async()=>{
  const rows=await load('parts')
  assert.equal(rows.length,49)
  assert.equal(rows.find(p=>p.lcsc==='C158012').mpn,'B2B-XH-A(LF)(SN)')
  assert.equal(rows.find(p=>p.lcsc==='C92506').mpn,'B240A-13-F')
  assert.equal(new Set(rows.map(e=>e.lcsc)).size,rows.length)
  assert.equal(new Set(rows.map(e=>e.mpn)).size,rows.length)
  for(const p of rows){
    const url=new URL(p.url)
    assert.equal(url.origin,'https://www.lcsc.com')
    assert.ok(url.pathname.endsWith('/'+p.lcsc+'.html'))
    assert.equal(p.product,p.mpn)
    assert.match(p.lcsc,/^C\d+$/)
  }
  for(const {source}of [...transceivers,independent,...extendedDrivers,...hardware,{source:rx100}]){
    if(source.mpn==='3V3')continue
    assert.equal(rows.find(p=>p.lcsc===source.lcsc)?.mpn,source.mpn)
  }
})
