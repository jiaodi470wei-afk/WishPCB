// Host oracle and optional execution of actual, verified firmware exports.
// No serial ports, programming tools or connected boards are accessed.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {resolve,join,relative} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {selfTest} from './auto-image.mjs'
import {loadDesign} from '../src/store.mjs'
import {stimulus,verifySignals} from './capture-stimulus.mjs'
import {FrameReader,asCSV,fromCSV,asVCD,decodeFrame,demonstration} from '../src/capture/fw/codec.mjs'

const sha=data=>createHash('sha256').update(data).digest('hex')
const local=name=>fileURLToPath(new URL('../test/capture-'+name,import.meta.url))
const run=(program,args)=>execFileSync(program,args,{encoding:'utf8',windowsHide:true,timeout:180000})
async function temp(work){
  const base=resolve('.scratch')
  await mkdir(base,{recursive:true})
  const dir=await mkdtemp(join(base,'capture-test-'))
  try{return await work(dir)}
  finally{await rm(dir,{recursive:true,force:true})}
}
export const windows=()=>temp(async dir=>{
  const exe=join(dir,process.platform==='win32'?'window.exe':'window')
  run(process.env.WISH_HOST_CC||'gcc',['-std=c11','-O2','-Wall','-Wextra','-Werror',relative('.',local('window.c')),'-o',relative('.',exe)])
  const result=JSON.parse(run(exe,[]))
  assert.equal(result.matched+result.timeouts,result.windows)
  assert.ok(result.windows>4400&&result.wraps>200&&result.timeouts>=128)
  return result
})
export async function exercise(v,{timed=false}={}){
  // Generate the archive again from the immutable project, compare all
  // bytes, then use the actual on-disk file as input to the emulator.
  const {packed,manifest:m,filename,sha256}=await selfTest(v)
  const file=resolve('artifacts',filename)
  assert.ok(packed.equals(await readFile(file)),filename)
  const p=m.capture
  assert.ok(p&&p.mcu===v.spec.mcu&&m.mode==='default')
  const reference=timed?stimulus(p):null
  const bytes=reference?.data??demonstration(p)
  return temp(async dir=>{
    const stim=join(dir,'input.bin'),trace=join(dir,'output.uart')
    await writeFile(stim,bytes,{flag:'wx'})
    const log=JSON.parse(run(process.env.WISH_PYTHON||'python',
      ['-B',local('mcu.py'),file,'--stimulus',stim,'--trace',trace]))
    assert.deepEqual([log.mcu,log.key,log.image],[p.mcu,p.key,m.imageSha256])
    const result=[],reader=new FrameReader(p,e=>result.push(e)),stream=await readFile(trace)
    for(let i=0;i<stream.length;){
      const end=i+1+(i*17)%71
      reader.push(stream.subarray(i,end))
      i=end
    }
    assert.deepEqual(result.map(e=>e.type),['ready','armed','data'])
    const frame=result[2]
    assert.deepEqual([frame.cmd,frame.sequence],['000000',1])
    assert.deepEqual(frame.bytes,bytes)
    const csv=asCSV(p,frame.bytes),vcd=asVCD(p,frame.bytes)
    assert.deepEqual(fromCSV(p,csv),bytes)
    const decoded=reference?verifySignals(p,frame.bytes,reference):decodeFrame(p,frame.bytes)
    const test={tests:log.tests,points:bytes.length,events:decoded.length,
      stimulus:sha(bytes),uart:sha(stream),csv:sha(csv),vcd:sha(vcd)}
    const {compiler,sourceSha256,imageSha256,flashBytes,staticRamBytes,mode}=m
    const build={compiler,sourceSha256,imageSha256,flashBytes,staticRamBytes,mode,zip:sha256}
    return {test,build}
  })
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  console.log(await windows())
  const args=process.argv.slice(2),timed=args[0]==='--timed'
  for(const id of args.slice(timed?1:0))console.log(id,await exercise(await loadDesign(id),{timed}))
}
