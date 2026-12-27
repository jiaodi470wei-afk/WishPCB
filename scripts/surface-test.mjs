import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {resolve,join,basename} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {coreFirmware} from '../src/auto/firmware.mjs'
import {loadDesign,readFiles} from '../src/store.mjs'

export async function testSurface(v,files){
  assert.ok(v.spec.surface&&v.checks.every(c=>c.ok))
  const firmware=coreFirmware(v.board,v.spec)
  const root=resolve('.scratch')
  await mkdir(root,{recursive:true})
  const cwd=await mkdtemp(join(root,'surface-test-'))
  const run=(cmd,args)=>execFileSync(cmd,args,{cwd,encoding:'utf8',windowsHide:true,timeout:30000,
    env:{...process.env,PYTHONUTF8:'1'}}).trim()
  const cc=process.env.WISH_HOST_CC||(process.platform==='win32'?'gcc':'cc')
  const zig=basename(cc).toLowerCase().replace('.exe','')==='zig'
  try{
    for(const [path,src]of Object.entries(firmware)){
      if(files)assert.ok(Buffer.from(src).equals(files[path]),'固件与工程不符 '+path)
      if(!['platform.h','i2c.h'].includes(basename(path)))await writeFile(join(cwd,basename(path)),src,{flag:'wx'})
    }
    for(const [name,src]of [['platform.h','surface-platform.h'],['i2c.h','surface-i2c.h'],['check.c','surface-firmware.c']])
      await writeFile(join(cwd,name),await readFile(new URL('../test/'+src,import.meta.url)),{flag:'wx'})
    const file=process.platform==='win32'?'check.exe':'check'
    run(cc,[...(zig?['cc']:[]),'-std=c11','-O2','-Wall','-Wextra','-Werror','check.c','-o',file])
    assert.equal(run(join(cwd,file),[]),'surface checks OK')
    if(firmware['firmware/console.py']){
      const py=process.env.WISH_PYTHON||(process.platform==='win32'?'python':'python3')
      const samples=run(py,['-B','console.py','--demo','--csv','test.csv'])
      assert.ok(samples.includes('离线样本'))
      const contents=(await readFile(join(cwd,'test.csv'),'utf8')).trim().split(/\r?\n/)
      assert.equal(contents.length,13)
      assert.ok(contents.every(s=>s.split(',').length===6+Number(!!v.spec.surface.independent)+v.spec.adc+Math.max(v.spec.surface.analogOutputs,v.spec.surface.knobs)))
    }
    return {id:v.id,mcu:v.spec.mcu,host:v.spec.surface.host,passed:true}
  }finally{await rm(cwd,{recursive:true,force:true})}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length<3)throw Error('请传入一个或多个已生成的操作或测试板版本号。')
  for(const id of process.argv.slice(2)){
    const v=await loadDesign(id)
    console.log(JSON.stringify(await testSurface(v,await readFiles(v))))
  }
}
