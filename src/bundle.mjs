import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { loadDesign, readFiles, root } from './store.mjs'
import { archive } from './zip.mjs'
import { readFabrication, inspectFabrication } from './eda/manufacture.mjs'
import { isDeepStrictEqual as same } from 'node:util'
import {planeNet,totalMm} from './stack.mjs'
import { pcbName, readGround,readPlanes } from './eda/ground.mjs'
import { segments } from './eda/records.mjs'
import { Conflict } from './planner.mjs'
import { comparison } from './metrics.mjs'
import { inspectionPage } from './eda/review.mjs'
import {CircuitError} from './hub/circuit-test.mjs'
import {releaseFiles} from './hub/release.mjs'
import {powerPage} from './hub/power-check.mjs'
import {foilPage} from './hub/foil.mjs'
import {assemblyFiles} from './hub/assembly.mjs'
import {fitFiles} from './hub/fit-view.mjs'
import {mechanicalFiles} from './hub/mechanical.mjs'
import { benchFiles } from './hub/bench.mjs'

export async function review(v,dir=root) {
  let parent
  if(v.parent){
    try{
      const previous=await loadDesign(v.parent,dir)
      await readFiles(previous,dir)
      parent=previous
    }catch{ /* 父版不可用时只报告本版，不虚构增量数据。 */ }
  }
  return comparison(v,parent)
}

function matchesGround(v,files,r){
  if(!(v.schema>=3))return r.groundMatch!==false
  if(!v.board.ground||v.copper?.filled!==true||r.groundMatch!==true)return false
  const rows=files[pcbName].toString().split('\n').filter(s=>s.startsWith('{"type":"POURED"'))
  if(v.board.stackup){
    const fills=readPlanes(v.board,rows),profile=v.board.stackup
    return r.stackMatch===true&&r.stack?.copperLayers===4&&r.stack.thicknessMm===totalMm(profile)&&
      same(r.stack.layers,profile.layers.map(l=>[l.id,l.name,l.mm]))&&
      fills[15].length===r.groundFills&&fills[16].length===r.stack.powerFills&&
      v.copper.parts===r.groundFills+r.stack.powerFills
  }
  return r.groundFills===v.copper.parts&&rows.length===1&&readGround(rows[0]).length===r.groundFills
}

function matchesProduction(v,r){
  const m=r.manufacturing
  if(!m?.ok||!(v.schema>=3))return !!m?.ok
  const pads=v.board.components.flatMap(c=>c.pads)
  if(v.schema>=4&&!(r.outlineMatch===true&&m.outline?.closed&&m.outline.lines===4&&
    m.outline.arcs===(v.board.cornerRadiusMm?4:0)&&m.outline.cornerRadiusMm===v.board.cornerRadiusMm))return false
  const plane=m.plane
  const smd=pads.filter(p=>p.smd).length,vias=v.board.vias??[]
  if(smd&&(m.smd!==smd||m.paste!==smd||r.smdCount!==smd||m.vias!==vias.length||m.ipcVias!==vias.length||
    r.viaCount!==vias.length||plane?.groundVias!==vias.filter(v=>v.net==='GND').length))return false
  if(v.spec.usbLink&&(v.board.stackup||v.spec.hub)){
    const t=plane?.usbReturn
    const traces=v.board.traces.filter(q=>['USB_N','USB_P'].includes(q.net))
    if(t?.launchMm!==1.35||t.checks?.length!==2||traces.length!==2||
      !traces.every(q=>t.checks.some(c=>c.net===q.net&&c.widthMm===q.width&&c.coveredMm>0&&c.stations>=Math.floor(c.coveredMm/.025))))return false
  }
  if(v.board.stackup){
    const p=m.powerPlane,rail=planeNet(v.board)
    if(!p||p.net!==rail||p.layer!==16||!(p.regions>=1&&p.areaMm2>0)||
      p.powerVias!==vias.filter(v=>v.net===rail).length||p.powerPads!==pads.filter(p=>!p.smd&&p.net===rail).length||
      p.thermalSpokes<p.powerPads||p.thermalSpokes+p.regions!==r.stack?.powerFills)return false
  }
  return m.plated===pads.length-smd+vias.length&&m.ipcPins===pads.length&&r.pinCount===pads.length&&
    m.nonPlated===v.board.holes.length&&m.components===v.board.components.length&&
    m.segments===r.traceSegments&&m.segments===Array.from(segments(v.board.traces)).length&&
    plane?.net==='GND'&&plane.layer===(v.board.stackup?15:2)&&plane.regions>=1&&plane.areaMm2>0&&
    plane.groundPads===pads.filter(p=>!p.smd&&p.net==='GND').length&&plane.thermalSpokes>=plane.groundPads&&
    plane.thermalSpokes+plane.regions===r.groundFills&&m.legend?.shapes>0&&m.legend.textSegments>0&&m.legend.minMaskGapMm>=.07&&
    ['pcb.png','schematic.png','schematic.pdf'].every(name=>!!m.hashes?.[name])
}

export async function nativeReport(v, dir = root) {
  try {
    const source = join(dir, '..', 'artifacts', 'native-' + v.id + '.json')
    const r = JSON.parse(await readFile(source, 'utf8'))
    const stamp = await readFile(join(dir, v.id, 'sha256.txt'), 'utf8')
    if (r.id !== v.id || r.hash !== stamp.trim()) return null
    const files=await readFiles(v, dir)
    const {ercCount,drcCount,netsMatch,version,geometryMatch,traceSegments,pinCount,checkedAt,groundFills} = r
    const groundMatch=matchesGround(v,files,r)
    const outlineMatch=v.schema>=4?r.outlineMatch===true:true
    let manufacturing=r.manufacturing
    if(manufacturing?.ok&&(!groundMatch||!matchesProduction(v,r)))
      manufacturing={ok:false,detail:'板框、地铜、热焊、丝印、原图或制造记录不匹配，请先检查该版是否已实铺。'}
    if(manufacturing?.ok){
      try{await readFabrication(join(dir,'..','artifacts'),v.id,r)}
      catch{manufacturing={ok:false,detail:'原生生产资料有变化，请重新运行原生检查。'}}
    }
    return {
      id:r.id,ok: r.ok === true && ercCount === 0 && drcCount === 0 && netsMatch === true && geometryMatch === true && groundMatch && outlineMatch,
      ercCount,drcCount,netsMatch,version,geometryMatch,traceSegments,pinCount,checkedAt,manufacturing,
      ...(v.board.stackup?{stackMatch:r.stackMatch,stack:r.stack}:{}),
      ...(v.schema>=3?{groundMatch,groundFills}:{}),...(v.schema>=4?{outlineMatch}:{})
    }
  } catch { return null }
}

// 工作台、终端和 Skill 从同一份快照导出。严格模式下，不能将预览当成原生验收结果。
export async function bundle(v, {dir=root, requireNative=false, includeFiles=false}={}) {
  const files=releaseFiles(v,await readFiles(v,dir))
  const result=await review(v,dir)
  files['metrics.json']=Buffer.from(JSON.stringify(result,null,2)+'\n')
  const proof=await nativeReport(v,dir)
  if(requireNative&&(!proof?.ok||!proof.manufacturing?.ok||!v.checks.every(c=>c.ok)))
    throw new Conflict('缺少与本版本匹配的完整原生检查和制造文件，请先运行原生复验。')
  if(proof)files['native-check.json']=Buffer.from(JSON.stringify({id:v.id,hash:files['sha256.txt'].toString().trim(),...proof},null,2)+'\n')
  if(proof?.ok&&proof.manufacturing?.ok){
    try{
      const production=await readFabrication(join(dir,'..','artifacts'),v.id,proof)
      if(v.schema>=3){
        const raw=Object.fromEntries(Object.entries(production).map(([name,data])=>[name.slice(7),data]))
        const {hashes,...metrics}=proof.manufacturing
        if(!same(metrics,inspectFabrication(v.board,raw)))throw new Error('原生复验数据与光绘不符')
      }
      Object.assign(files,production)
      if(v.spec.hub){
        Object.assign(files,benchFiles(v),mechanicalFiles(v),fitFiles(v))
        Object.assign(files,assemblyFiles(v,files['native/pick.tsv']))
        files['copper.html']=foilPage(v,files,proof)
        files['power.html']=powerPage(v,files,proof)
      }
      if(v.spec.surface||v.spec.capture||v.spec.meter||v.spec.hub)files['review.html']=Buffer.from(inspectionPage(v,files))
    }
    catch(e){throw new Conflict(e instanceof CircuitError?e.message:'原生制造资料有变化，请先复验。')}
  }
  if(requireNative&&(!files['native/schematic.png']||!files['native/schematic.pdf']))
    throw new Conflict('原生原理图不完整，请重新检查。')
  return {zipped:archive(files),native:!!(proof?.ok&&proof.manufacturing?.ok),count:Object.keys(files).length,proof,...(includeFiles?{files}:{})}
}
