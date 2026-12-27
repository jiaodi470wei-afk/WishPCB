// Compile the exported application with host-side register doubles. No port
// access, target programming, SWD commands or real actuator calls.
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {resolve,join,basename} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {coreFirmware} from '../src/auto/firmware.mjs'
import {loadDesign,readFiles} from '../src/store.mjs'
import {plan} from '../src/planner.mjs'
import {parseWish} from '../src/intent.mjs'
import {request,variants} from './drive-cases.mjs'

export async function testDrive(v,files,{trace=false}={}){
  assert.ok(v.spec.drive&&v.checks.every(c=>c.ok))
  const firmware=coreFirmware(v.board,v.spec)
  const root=resolve('.scratch')
  await mkdir(root,{recursive:true})
  const cwd=await mkdtemp(join(root,'motion-test-'))
  const run=(cmd,args)=>execFileSync(cmd,args,{cwd,encoding:'utf8',windowsHide:true,timeout:30000,
    env:{...process.env,PYTHONUTF8:'1'}}).trim()
  const cc=process.env.WISH_HOST_CC||(process.platform==='win32'?'gcc':'cc')
  const zig=basename(cc).toLowerCase().replace('.exe','')==='zig'
  const py=process.env.WISH_PYTHON||(process.platform==='win32'?'python':'python3')
  try{
    for(const [path,src] of Object.entries(firmware)){
      if(files)assert.ok(Buffer.from(src).equals(files[path]),'固件与工程不符 '+path)
      if(path!=='firmware/platform.h')await writeFile(join(cwd,basename(path)),src,{flag:'wx'})
    }
    for(const [name,src]of [['platform.h','drive-platform.h'],['check.c','drive-firmware.c'],['check.py','drive-link.py']])
      await writeFile(join(cwd,name),await readFile(new URL('../test/'+src,import.meta.url)),{flag:'wx'})
    const result=[],samples=[]
    for(const bench of [false,true]){
      const name=bench?'bench':'monitor',file=name+(process.platform==='win32'?'.exe':'')
      run(cc,[...(zig?['cc']:[]),'-std=c11','-O2','-Wall','-Wextra','-Werror','-DENABLE_DRIVE='+Number(bench),'check.c','-o',file])
      const out=run(join(cwd,file),[])
      assert.equal(out,name+' checks OK')
      assert.equal(run(py,['-B','check.py',join(cwd,file),String(Number(bench))]),'protocol OK')
      if(bench&&trace){
        for(const line of run(join(cwd,file),['--trace']).split(/\r?\n/)){
          const [scenario,...values]=line.split(',').map(Number)
          assert.ok([0,1,2].includes(scenario)&&values.length===12&&values.every(Number.isInteger))
          ;(samples[scenario]??=[]).push(values)
        }
      }
      result.push(name)
    }
    return {id:v.id,mcu:v.spec.mcu,driver:v.spec.drive.driver,axes:v.spec.drive.axes,passed:result,...(trace?{samples}:{})}
  }finally{await rm(cwd,{recursive:true,force:true})}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length>2){
    for(const id of process.argv.slice(2)){
      const v=await loadDesign(id)
      console.log(JSON.stringify(await testDrive(v,await readFiles(v))))
    }
  }else for(const text of [request,...variants]){
    console.log(JSON.stringify(await testDrive(plan((await parseWish(text)).intent))))
  }
}
