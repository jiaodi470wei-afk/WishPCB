import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { runAgent } from './agent.mjs'
import { examples, root, loadDesign, readFiles } from '../src/store.mjs'
import { readFabrication } from '../src/eda/manufacture.mjs'
import { archive } from '../src/zip.mjs'
import { review } from '../src/bundle.mjs'

const tasks=[
  {id:'expander',prompt:examples[4],models:['I2C IN','BH1750','MPU6050'],cost:13.7},
  {id:'controls',prompt:examples[5],models:['Seeed XIAO RP2040','470R','RED','KEY'],cost:33.61},
  {id:'station',prompt:'做一块能用 Wi-Fi 的登山板，测温湿度，还要估测海拔，60 × 40 mm，单板预算 55 元。',models:['ESP32-C3 SuperMini','BME280'],cost:24.60},
  {id:'screen',parent:'station',prompt:'配一块小屏让我能直接看清读数，板框、安装孔和 USB-C 接口不动。',models:['ESP32-C3 SuperMini','BME280','SSD1306'],cost:34.55},
  {id:'lock',parent:'screen',prompt:examples[2],reject:'USB-C 接口固定'},
  {id:'undo',parent:'screen',prompt:'移除 OLED 显示屏',models:['ESP32-C3 SuperMini','BME280'],cost:24.60}
]
const sha=source=>createHash('sha256').update(source).digest('hex')
const json=x=>JSON.stringify(x,null,2)+'\n'
const args=process.argv.slice(2)
const native=args.includes('--native')
const live=args.includes('--stdin')
const isolated=args.includes('--isolated')
const runName=/^acceptance-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z$/
const previous=args.find(a=>a.startsWith('--resume=')&&runName.test(a.slice(9)))
const model=args.find(a=>/^--host-model=(?!sk-|gh[pousr]_)[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/i.test(a))
if(model&&!live)throw new Error('模型标注仅用于宿主本轮输入，不可标注离线回放和旧工程')
if(previous&&(live||isolated))throw new Error('复验现有工程和输入新任务不能同时运行')
if(args.includes('--tasks')){console.log(json(tasks.map(({id,parent,prompt})=>({id,parent,prompt}))));process.exit()}
if(args.some(a=>a!==previous&&a!==model&&!['--native','--stdin','--isolated'].includes(a)))throw new Error('用法 node scripts/acceptance.mjs [--stdin [--host-model=名称]] [--isolated] [--resume=acceptance-时间戳] [--native]，或 --tasks')
let source='',prior
if(previous){
  prior=JSON.parse(await readFile(resolve('artifacts',previous.slice(9),'report.json'),'utf8'))
  assert.equal(prior.tasksSha256,sha(json(tasks)))
  assert.equal(prior.tasks.length,tasks.length)
  source=json(prior.tasks.map(row=>row.request.intent))
  assert.equal(prior.responsesSha256,sha(source))
} else if(live){
  if(process.stdin.isTTY)throw new Error('请通过标准输入传入宿主的 6 个意图对象组成的 JSON 数组')
  process.stdin.setEncoding('utf8')
  for await(const chunk of process.stdin){source+=chunk.toString();if(source.length>32000)throw new Error('输入过长')}
} else source=await readFile(new URL('../examples/host-intents.json',import.meta.url),'utf8')
const intents=JSON.parse(source.replace(/^\uFEFF/,''))
assert.ok(Array.isArray(intents)&&intents.length===tasks.length)
const git=(...a)=>{try{return execFileSync('git',a,{windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()}catch{return null}}
const report={startedAt:new Date().toISOString(),command:['node','scripts/acceptance.mjs',...args].join(' '),
  mode:prior?'existing-snapshots':live?'host-provided':'fixture-replay',git:git('rev-parse','HEAD'),gitStatusClean:git('status','--porcelain')==='',
  version:JSON.parse(await readFile(new URL('../package.json',import.meta.url))).version,node:process.version,
  tasksSha256:sha(json(tasks)),responsesSha256:sha(json(intents)),tasks:[],nativeRequested:native,pass:false}
if(model)report.hostModelDeclared=model.slice('--host-model='.length)
if(prior)report.initialRun=prior.initialRun??{git:prior.git,mode:prior.mode,hostModelDeclared:prior.hostModelDeclared,startedAt:prior.startedAt,gitStatusClean:prior.gitStatusClean}
const folder=resolve('artifacts','acceptance-'+report.startedAt.replaceAll(':','-'))
await mkdir(folder,{recursive:true})
const from=prior?.isolated?previous.slice(9):prior?.resumedIsolated
if(from)assert.ok(typeof from==='string'&&runName.test(from))
const runDir=isolated?folder:from?resolve('artifacts',from):process.cwd()
if(isolated)report.isolated=true
if(from)report.resumedIsolated=from
const workspace=runDir===process.cwd()?root:resolve(runDir,'workspace')
const records=resolve(runDir,'artifacts')
const save=()=>writeFile(resolve(folder,'report.json'),json(report))
const designs=new Map()
console.log(folder)
try {
  for(const [index,task] of tasks.entries()){
    const parent=designs.get(task.parent)
    const request={prompt:task.prompt,intent:intents[index],parent:parent?.id}
    const baseline=parent&&await readFiles(parent,workspace)
    const ids=task.reject&&(await readdir(workspace)).sort()
    // 只复用校验过的不可变快照。锁定冲突每次从同一父版重新触发。
    const saved=prior?.tasks[index]
    const result=saved&&!task.reject ? {id:saved.id,ok:saved.ok} : await runAgent(JSON.stringify(request),{dir:workspace})
    if(parent)assert.deepEqual(await readFiles(parent,workspace),baseline)
    const row={task,request,ok:result.ok}
    report.tasks.push(row)
    if(task.reject){
      assert.equal(result.code,'REJECTED')
      assert.ok(result.error.includes(task.reject))
      assert.deepEqual((await readdir(workspace)).sort(),ids)
      row.reason=result.error
      row.parentUnchanged=true
    } else {
      assert.ok(result.ok,result.error)
      const v=await loadDesign(result.id,workspace)
      const files=await readFiles(v,workspace)
      assert.equal(v.prompt,request.prompt)
      assert.equal(v.parent,request.parent??null)
      assert.equal(v.parsed.source,'host')
      if(saved){
        assert.equal(saved.stamp,files['sha256.txt'].toString().trim())
        assert.deepEqual(v.parsed.intent,request.intent)
      }
      designs.set(task.id,v)
      assert.deepEqual(v.board.components.map(c=>c.value),task.models)
      assert.equal(v.bom.unit,task.cost)
      assert.ok(v.checks.every(c=>c.ok))
      for(const key of ['WishPCB/sch/Schematic1/P1.esch2','WishPCB/pcb/PCB1.epcb2','BOM.csv','selection.json','wiring.csv','placement.csv',
        ...['GTL','GBL','GTO','GTS','GBS','GKO'].map(ext=>'fab/WishPCB.'+ext),'fab/WishPCB-PTH.drl','fab/WishPCB-NPTH.drl'])
        assert.ok(files[key]?.length,key)
      if(task.id==='screen'){
        assert.deepEqual(v.board.holes,parent.board.holes)
        assert.deepEqual(v.board.components.slice(0,2),parent.board.components)
        assert.deepEqual(v.board.traces.slice(0,4),parent.board.traces)
        assert.equal(v.board.traces.length,8)
        row.preserved=true
      }
      if(task.id==='undo'){
        const original=designs.get('station')
        assert.deepEqual(original.board,v.board)
        assert.deepEqual(original.bom,v.bom)
        for(const [name,hash] of Object.entries(original.files))if(!['report.md','selection.json'].includes(name))assert.equal(v.files[name],hash,name)
        row.restored=true
      }
      Object.assign(row,{id:v.id,stamp:files['sha256.txt'].toString().trim(),unit:v.bom.unit,
        parts:v.selection.choices.map(c=>c.model),format:v.eda.ok,checks:v.checks.length,boardSha256:sha(json(v.board))})
    }
    console.log(task.id,result.id??row.reason)
    await save()
  }
  if(native){
    const cmd=[fileURLToPath(new URL('./verify-native.mjs',import.meta.url)),...[...designs.values()].map(v=>v.id)]
    execFileSync(process.execPath,cmd,{cwd:runDir,stdio:'inherit',windowsHide:true,timeout:600000})
  }
  for(const row of report.tasks.filter(r=>r.ok)){
    const v=designs.get(row.task.id)
    const files=await readFiles(v,workspace)
    if(native){
      const proof=await readFile(resolve(records,'native-'+v.id+'.json'))
      const r=JSON.parse(proof)
      assert.ok(v.eda.ok&&r.id===row.id&&r.hash===row.stamp&&r.ok&&r.ercCount===0&&r.drcCount===0&&r.netsMatch&&r.geometryMatch)
      const {version,checkedAt,ercCount,drcCount,netsMatch,geometryMatch,pinCount,traceSegments}=r
      row.native={version,checkedAt,ercCount,drcCount,netsMatch,geometryMatch,pinCount,traceSegments}
      assert.ok(r.manufacturing?.ok,r.manufacturing?.detail)
      row.native.manufacturing=r.manufacturing
      Object.assign(files,await readFabrication(records,v.id,r))
      assert.ok(files['native/schematic.png']&&files['native/schematic.pdf'],'缺少原生图纸')
      files['native-check.json']=proof
    }
    const metrics=await review(v,workspace)
    assert.equal(metrics.compared,!!v.parent)
    files['metrics.json']=Buffer.from(json(metrics))
    const zip=archive(files)
    row.zip=row.task.id+'.zip'
    row.zipSha256=sha(zip)
    await writeFile(resolve(folder,row.zip),zip,{flag:'wx'})
  }
  report.pass=true
} finally {
  report.finishedAt=new Date().toISOString()
  await save()
}
console.log('6 项验收通过。'+(native?'已完成嘉立创原生复验。':'未运行原生检查。'))
