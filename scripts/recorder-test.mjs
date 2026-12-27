// Exercise the actual emitted main loop, conversion code and record layout.
// No EDA session, physical serial port or target flash is touched.
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,writeFile,rm,readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {parseWish} from '../src/intent.mjs'
import {plan} from '../src/planner.mjs'
import {coreFirmware} from '../src/auto/firmware.mjs'
import {loadDesign,readFiles} from '../src/store.mjs'
import assert from 'node:assert/strict'

import {request as prompt} from './recorder-cases.mjs'
const id=process.argv[2]
const v=id?await loadDesign(id):plan((await parseWish(prompt)).intent)
const source=coreFirmware(v.board,v.spec)
if(id){
  const files=await readFiles(v)
  for(const [file,src] of Object.entries(source))assert.ok(Buffer.from(src).equals(files[file]),file)
}
const root=resolve('.scratch')
const cc=process.env.WISH_HOST_CC||(process.platform==='win32'?'gcc':'cc')
const zig=/(?:^|[/\\])zig(?:\.exe)?$/i.test(cc)
const exe=process.platform==='win32'?'recorder.exe':'recorder'
await mkdir(root,{recursive:true})
const cwd=await mkdtemp(join(root,'recorder-fw-'))
try{
  for(const [k,src] of Object.entries(source)){
    const name=k.slice(9)
    await writeFile(join(cwd,name),['platform.h','i2c.h'].includes(name)?'/* transport in test */\n':src,{flag:'wx'})
  }
  await writeFile(join(cwd,'check.c'),await readFile(new URL('../test/recorder-firmware.c',import.meta.url)))
  const run=(cmd,args)=>execFileSync(cmd,args,{cwd,encoding:'utf8',windowsHide:true,timeout:90000})
  for(const log of [0,1]){
    run(cc,[...(zig?['cc']:[]),'-std=c11','-O2','-Wall','-Wextra','-Werror','-DENABLE_LOG='+log,'check.c','-o',exe])
    console.log(run(join(cwd,exe),[]).trim())
    if(log){
      await writeFile(join(cwd,'serial_test.py'),await readFile(new URL('../test/recorder-serial.py',import.meta.url)))
      const py=process.env.WISH_PYTHON||(process.platform==='win32'?'python':'python3')
      console.log(run(py,['-B','serial_test.py']).trim())
    }
  }
}finally{
  await rm(cwd,{recursive:true,force:true})
}
