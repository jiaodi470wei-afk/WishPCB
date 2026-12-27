// Offline replay only regenerates designs. --record additionally checks the
// original native artifacts and compiles the exact stored source for each PCB.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseWish,validateReply} from '../src/intent.mjs'
import {plan,checkDesign} from '../src/planner.mjs'
import {loadDesign,readFiles} from '../src/store.mjs'
import {nativeReport} from '../src/bundle.mjs'
import {inspectFabrication,comparePlots,unpackPlots} from '../src/eda/manufacture.mjs'
import {archive} from '../src/zip.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {compareLayout,compareFacts} from '../src/auto/layout-compare.mjs'
import {coreFiles} from '../src/auto/kit.mjs'
import {routeQuality} from '../src/auto/quality.mjs'
import {usbReport} from '../src/auto/usb.mjs'
import {compile} from './auto-firmware.mjs'
import {request,adjust,dual,otherRails} from './recorder-cases.mjs'

const inputs=[request,adjust,dual,...otherRails]
const digest=buf=>createHash('sha256').update(buf).digest('hex')
const stamp=obj=>digest(JSON.stringify(obj))
const proofFile=new URL('../docs/multi-15.json',import.meta.url)

// A small antipad below one data line does not break the rest of GND.
// Check the local reference path independently of the flood-fill result.
function faultTests(b,raw){
  const data=Object.fromEntries(unpackPlots(raw['gerber.zip'],true))
  const [g,p]=['.G1','.G2'].map(ext=>Object.keys(data).find(k=>k.endsWith(ext)))
  const test=(changes,why)=>{
    const plots={...data,...changes}
    for(const name of Object.keys(plots))if(!plots[name])delete plots[name]
    assert.throws(()=>inspectFabrication(b,{...raw,'gerber.zip':archive(plots)}),why)
  }
  test({[p]:null},/内层数量/)
  test({'Gerber_InnerLayer3.G3':data[p]},/内层数量/)
  test({[g]:data[p],[p]:data[g]},/内层编号/)
  const [,a,z]=b.traces.find(t=>t.net==='USB_N').points
  const x=(a[0]+z[0])/2,y=b.heightMm-(a[1]+z[1])/2
  const gap=[[-1,1],[1,1],[1,-1],[-1,-1],[-1,1]].map(([i,j],k)=>
    'G01X'+Math.round(x*1e5+i*20000)+'Y'+Math.round(y*1e5+j*12000)+(k?'D01*':'D02*')).join('\n')
  const trimmed=data[g].toString('latin1').replace('G37*',gap+'\nG37*')
  test({[g]:Buffer.from(trimmed,'latin1')},/USB_N 下方 L2 缺少参考铜/)
  return ['missing-layer','extra-layer','swapped-planes','usb-return-cut']
}

async function solve(prompt,base,compare){
  const {intent}=await parseWish(prompt,{provider:'local',prior:base?.spec,isRevision:!!base})
  assert.deepEqual(validateReply(intent,prompt,!!base,base?.spec),intent)
  assert.ok(intent.auto&&!intent.mcu&&!intent.humidityPart)
  const d=plan(intent,base)
  const {board,spec,selection}=d,files=buildEda(board)
  assert.deepEqual([...d.checks,...checkDesign(board,spec)].filter(c=>!c.ok),[])
  const kit=coreFiles(board,spec)
  if(base){
    for(const k of ['components','stackup'])assert.deepEqual(board[k],base.board[k])
    for(const k of ['traces','vias'])assert.deepEqual(board[k],base.board[k].map(o=>({...o,locked:true})))
  }
  const fw=Object.entries(kit).filter(([k])=>k.startsWith('firmware/')&&!k.endsWith('.md'))
  const via=routeQuality(board,{separatePower:true})
  assert.equal(via.changes,board.vias.filter(v=>!['GND','3V3','5V','VBUS'].includes(v.net)).length)
  const computed={prompt,intent,mcu:spec.mcu,logicV:spec.logicV,layerCount:spec.layerCount,
    components:board.components.length,estimatedCny:d.bom.unit,
    lcsc:[...new Set(board.components.map(c=>c.source.lcsc))].sort(),
    boardMm:[board.widthMm,board.heightMm,board.cornerRadiusMm],terminals:projectView(board,files).terminals,
    via,traces:board.traces.length,...(base?{lockedTraces:board.traces.length,lockedVias:board.vias.length}:{}),
    ...(spec.usbLink?{usb:usbReport(board)}:{}),
    ...(compare?{stackTrials:selection.stack.trials,comparison:compareFacts(compareLayout({...d,parsed:{intent}},files))}:{}),
    netlistAndLayout:stamp(board),pinout:digest(kit['pinout.csv']),firmware:stamp(fw)}
  return {d,computed}
}

const ipcData=raw=>raw['test.ipc'].toString().replace(/^C  (?:Date|Time):.*$/gm,'')

export async function native(v,dir,first,test){
  const proof=await nativeReport(v,dir)
  assert.ok(proof?.ok&&proof.manufacturing?.ok)
  const {hashes,...m}=proof.manufacturing
  const raw={}
  for(const [name,sha] of Object.entries(hashes)){
    const file=await readFile(join(dir,'..','artifacts','native-'+v.id,name))
    assert.equal(digest(file),sha)
    raw[name]=file
  }
  assert.deepEqual(inspectFabrication(v.board,raw),m)
  const checked={version:proof.version,checkedAt:proof.checkedAt,erc:proof.ercCount,drc:proof.drcCount,
    nets:proof.netsMatch,geometry:proof.geometryMatch,ground:proof.groundMatch,
    ...(v.board.stackup?{stack:proof.stack,stackMatch:proof.stackMatch}:{}),
    manufacturing:m,gerberSha256:hashes['gerber.zip'],ipcDataSha256:digest(ipcData(raw))}
  if(test)checked.rejected=faultTests(v.board,raw)
  if(first){
    const comparison=comparePlots(first['gerber.zip'],raw['gerber.zip'])
    assert.deepEqual(comparison,{files:16,match:true,changed:[]})
    for(const name of ['pick.tsv','bom.tsv','pcb.png'])assert.ok(first[name].equals(raw[name]),name)
    assert.equal(ipcData(first),ipcData(raw))
    assert.ok(!first['schematic.png'].equals(raw['schematic.png']))
    checked.comparison=comparison
  }
  return {checked,raw}
}

export async function record(ids,dir='workspace',references=dir){
  assert.equal(ids.length,inputs.length)
  const data=[]
  let base,original
  for(const [i,id] of ids.entries()){
    const root=i<2?dir:references
    const v=await loadDesign(id,root)
    assert.equal(v.prompt,inputs[i])
    assert.equal(v.parent,i===1?ids[0]:null)
    const {checked,raw}=await native(v,root,i===1?original:null,i===0)
    const {d,computed}=await solve(v.prompt,i===1?base:null,i===0)
    assert.deepEqual(computed.intent,v.parsed.intent)
    assert.equal(stamp(v.board),computed.netlistAndLayout)
    assert.deepEqual(d.spec,v.spec)
    const sources=await readFiles(v,root)
    assert.equal(digest(sources['pinout.csv']),computed.pinout)
    const builds=[]
    let compiler,sourceSha256
    for(const record of i<=2?[false,true]:[false]){
      const result=await compile(v,sources,{image:true,record})
      assert.equal(result.builds[0].mode,record?'record':'default')
      compiler=result.compiler
      sourceSha256=result.sourceSha256
      builds.push(...result.builds)
    }
    data.push({id,parent:v.parent,source:v.parsed.source,computed,native:checked,compiler,sourceSha256,builds})
    if(!i){original=raw;base=d}
  }
  consistent(data)
  return data
}

function consistent(data){
  assert.equal(data.length,inputs.length)
  const [a,b,dual,five,three]=data
  for(const [i,{id,parent,computed:c,native:n,builds}] of data.entries()){
    assert.ok(id&&c.prompt===inputs[i]&&parent===(i===1?a.id:null))
    assert.ok(n.erc===0&&n.drc===0&&n.nets&&n.geometry&&n.ground)
    const m=n.manufacturing
    assert.ok(m.ok&&m.outline.closed&&m.plane.regions===1)
    assert.equal(m.ipcPins,c.terminals.pins)
    assert.equal(m.vias,c.via.vias)
    assert.equal(m.plane.groundVias,c.via.returns)
    if(c.layerCount===4){
      assert.ok(n.stackMatch&&m.powerPlane.regions===1)
      assert.equal(m.powerPlane.powerVias,c.via.power)
      assert.equal(m.powerPlane.net,c.logicV===5?'5V':'3V3')
    }else assert.ok(c.layerCount===2&&!m.powerPlane)
    assert.deepEqual(builds.map(x=>x.mode),i<=2?['default','record']:['default'])
    assert.ok(builds.every(x=>x.flashBytes>0&&/^[a-f0-9]{64}$/.test(x.imageSha256)))
  }
  assert.equal(a.native.rejected.length,4)
  assert.deepEqual(a.computed.stackTrials.map(t=>t.q),[dual.computed.via,a.computed.via])
  const comparison=a.computed.comparison
  assert.equal(comparison.stack.layers,2)
  assert.equal(comparison.actual.layers,4)
  for(const [k,n] of Object.entries(dual.computed.via))assert.equal(comparison.stack[k],n)
  assert.deepEqual(b.native.comparison,{files:16,match:true,changed:[]})
  assert.equal(a.native.ipcDataSha256,b.native.ipcDataSha256)
  assert.equal(a.computed.pinout,b.computed.pinout)
  assert.notEqual(a.builds[1].imageSha256,b.builds[1].imageSha256)
  assert.equal(new Set([a,five,three].map(r=>r.computed.mcu)).size,3)
}

export async function replay(data){
  data??=JSON.parse(await readFile(proofFile,'utf8'))
  consistent(data)
  let base
  for(const [i,row] of data.entries()){
    const {d,computed}=await solve(inputs[i],i===1?base:null,i===0)
    assert.deepEqual(computed,row.computed,row.id+' 本地复算结果有变化')
    assert.equal(d.board.traces.reduce((n,t)=>n+t.points.length-1,0),row.native.manufacturing.segments)
    if(!i)base=d
  }
  return data.length
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  if(process.argv[2]==='--record'){
    const ids=process.argv.slice(3)
    const references=ids.length===inputs.length+1?ids.pop():undefined
    console.log(JSON.stringify(await record(ids,'workspace',references),null,2))
  }else console.log('离线复算 '+await replay()+' 个工程通过。EDA 与编译结果为已保存的历史记录。')
}
