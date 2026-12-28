// Check the exact generated C with substitute peripherals and, optionally,
// the packaged production binary in a GPIO-level Cortex-M fixture.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {resolve,join,relative,basename} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {loadDesign,readFiles} from '../src/store.mjs'
import {meterProfile} from '../src/rail/firmware.mjs'
import {checksum32,csvOf,packLog,recordMeta,seriesOf,unpackLog,verifiedWindow} from '../src/rail/fw/codec.mjs'
import {selfTest} from './auto-image.mjs'

const script=s=>fileURLToPath(new URL('../test/rail-'+s,import.meta.url))
const run=(name,args,options={})=>execFileSync(name,args,{timeout:480000,encoding:'utf8',windowsHide:true,maxBuffer:8e6,...options})
const sha=p=>createHash('sha256').update(p).digest('hex')
async function temporary(processor){
  const root=resolve('.scratch')
  await mkdir(root,{recursive:true})
  const dir=await mkdtemp(join(root,'rail-check-'))
  try{return await processor(dir)}
  finally{await rm(dir,{force:true,recursive:true})}
}
export async function checkHost(files,p){
  return temporary(async dir=>{
    for(const name of ['board.h','store.h','window.h']){
      await writeFile(join(dir,basename(name)),files['firmware/'+name],{flag:'wx'})
    }
    const exe=join(dir,process.platform==='win32'?'host.exe':'host')
    run(process.env.WISH_HOST_CC||'gcc',['-std=c11','-O3','-Wall','-Wextra','-I'+relative('.',dir),
      relative('.',script('host.c')),'-o',relative('.',exe)])
    const stream=run(exe,[],{stdio:['ignore','pipe','inherit']})
    const frames=seriesOf(stream.trim().split(/\r?\n/),p)
    const trigger=p.record?p.pre:p.rate
    assert.equal(frames.length,p.record?p.frames:2*p.rate+1)
    assert.equal(frames.at(-1).gaps,0)
    for(const [k,f] of frames.entries()){
      assert.equal(f.us,Math.floor(1e6*k/p.rate))
      assert.equal(f.low,+(k===trigger))
      assert.equal(f.high,+(k===trigger)<<(p.channels-1))
      if(p.channels>1||k!==trigger)assert.ok(f.values[0].mA<0)
    }
    if(p.record)verifiedWindow(frames,{crc:checksum32(frames)},p)
    const file=packLog(frames,p,false,trigger)
    const data=unpackLog(file,p)
    assert.deepEqual(data.frames,frames)
    return {frames:frames.length,trigger,cuts:p.record?49+p.frames*p.frameBytes:0,wire:sha(stream),log:sha(file)}
  })
}
export async function exercise(v,{hostOnly=false}={}){
  const p=meterProfile(v.spec),files=await readFiles(v)
  const host=await checkHost(files,p)
  if(hostOnly)return {host}
  const {packed,manifest:m,filename,sha256}=await selfTest(v)
  const file=resolve('artifacts',filename)
  assert.ok((await readFile(file)).equals(packed))
  assert.deepEqual(m.meter,p)
  assert.equal(m.mode,'default')
  return temporary(async dir=>{
    const trace=join(dir,'output.uart')
    const result=JSON.parse(run(process.env.WISH_PYTHON||'python',['-B',script('mcu.py'),file,'--trace',trace]))
    assert.deepEqual([result.mcu,result.key,result.image],[p.mcu,p.key,m.imageSha256])
    const data=await readFile(trace,'utf8')
    const lines=data.trim().split('\n')
    const split=lines.findIndex(line=>line.startsWith('REPLAY '))
    assert.equal(split>0,p.record)
    const scan=seriesOf(lines.slice(0,split<0?undefined:split).filter(line=>line.startsWith('@')),p)
    assert.equal(scan.length,result.scans)
    assert.equal(scan.at(-1).gaps,0)
    assert.equal(scan.findIndex(f=>f.low||f.high),p.pre+3)
    let frames=scan
    if(p.record){
      const saved=recordMeta(lines[split-2],p)
      const replay=recordMeta(lines[split],p)
      assert.deepEqual(replay,saved)
      const payload=seriesOf(lines.slice(split+1,-1),p)
      frames=verifiedWindow(payload,saved,p)
      assert.deepEqual(frames,verifiedWindow(scan.slice(-p.frames),replay,p))
      assert.equal(frames[p.pre].low,1)
      assert.equal(frames[p.pre].high,1<<(p.channels-1))
    }
    const csv=csvOf(frames,p,p.record?'REPLAY':'LIVE',p.record?p.pre:-1)
    assert.equal(csv.trim().split(/\r?\n/).length,frames.length+1)
    const {compiler,sourceSha256,imageSha256,flashBytes,staticRamBytes}=m
    return {host,arm:{...result,frames:frames.length,uart:sha(data),csv:sha(csv)},
      build:{compiler,sourceSha256,imageSha256,flashBytes,staticRamBytes,zip:sha256}}
  })
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const args=process.argv.slice(2),hostOnly=args[0]==='--host-only'
  if(hostOnly)args.shift()
  if(!args.length)throw Error('请指定功耗仪版本号。')
  for(const id of args)console.log(JSON.stringify({id,...await exercise(await loadDesign(id),{hostOnly})}))
}
