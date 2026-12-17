import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { bundle } from '../src/bundle.mjs'
import { loadDesign, readFiles } from '../src/store.mjs'
import { Conflict } from '../src/planner.mjs'

const [id,mode,...extra]=process.argv.slice(2)
const run=promisify(execFile)
try{
  if(!id||extra.length||(mode&&!['--native','--checked'].includes(mode)))
    throw new Conflict('用法 node scripts/export.mjs 版本号 [--native | --checked]')
  const design=await loadDesign(id)
  if(mode==='--native'){
    await readFiles(design)
    try{
      await run(process.execPath,[fileURLToPath(new URL('./verify-native.mjs', import.meta.url)),id],
        {windowsHide:true,timeout:240000})
    }catch{throw new Conflict('本轮原生检查未通过。请运行 lceda-pro doctor 和 node scripts/verify-native.mjs '+id+' 查看原因。')}
  }
  const {zipped,native,count,proof}=await bundle(design,{requireNative:!!mode})
  const sha256=createHash('sha256').update(zipped).digest('hex')
  const file='artifacts/WishPCB-'+id+'-'+sha256.slice(0,12)+'.zip'
  await mkdir('artifacts',{recursive:true})
  try{await writeFile(file,zipped,{flag:'wx'})}
  catch(e){if(e.code!=='EEXIST'||!(await readFile(file)).equals(zipped))throw e}
  const {checkedAt,ercCount,drcCount,netsMatch,geometryMatch,pinCount,traceSegments}=proof??{}
  console.log(JSON.stringify({ok:true,id,native,file,sha256,count,checkedAt,ercCount,drcCount,netsMatch,geometryMatch,pinCount,traceSegments}))
}catch(e){
  console.log(JSON.stringify({ok:false,error:e instanceof Conflict?e.message:'导出失败，请核对版本号、文件及磁盘空间。'}))
  process.exitCode=1
}
