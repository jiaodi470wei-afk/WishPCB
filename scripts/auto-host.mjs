// Exercise the same headers and Python utilities shipped with three real
// projects, using in-memory sensor words, I²C registers and an EEPROM image.
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,writeFile,rm,readFile} from 'node:fs/promises'
import {join,relative,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {parseWish} from '../src/intent.mjs'
import {plan} from '../src/planner.mjs'
import {coreFirmware} from '../src/auto/firmware.mjs'
import {examples} from '../web/examples.js'
import {pwmFrame} from '../web/core.js'

const root=resolve('.scratch'),compiler=process.env.WISH_HOST_CC||'cc',python=process.env.WISH_PYTHON||'python'
const zig=/(?:^|[/\\])zig(?:\.exe)?$/i.test(compiler)
const exe=process.platform==='win32'?'check.exe':'check'
await mkdir(root,{recursive:true})
for(const [name,file] of [['greenhouse','auto-fw'],['duty','auto-pwm'],['storage','auto-parameters']]){
  const {prompt}=examples.find(e=>e.name===name)
  const {board,spec}=plan((await parseWish(prompt)).intent)
  const cwd=await mkdtemp(join(root,'host-fw-'))
  const run=(command,args)=>execFileSync(command,args,{cwd,windowsHide:true,encoding:'utf8',timeout:90000})
  try{
    const files=coreFirmware(board,spec)
    for(const [k,source] of Object.entries(files))await writeFile(join(cwd,k.slice(9)),source,{flag:'wx'})
    await writeFile(join(cwd,'check.c'),await readFile(new URL('../test/'+file+'.c',import.meta.url)))
    run(compiler,[...(zig?['cc']:[]),'-std=c11','-O1','-Wall','-Wextra','-Werror','check.c','-o',exe])
    console.log(run(join(cwd,exe),name==='greenhouse'?['image.bin']:[]).trim())
    if(name==='greenhouse'){
      const rows=run(python,['-B','readlog.py','image.bin']).trim().split(/\r?\n/)
      assert.equal(rows.length,2049)
      assert.ok(rows[1].startsWith('3,600,')&&rows.at(-1).startsWith('2050,614700,'))
    }else if(name==='duty'){
      for(const [channel,ticks] of [[0,0],[1,2048],[7,0],[16,4096]])
        assert.equal(run(python,['-B','pwmctl.py',String(channel),String(ticks)]).trim(),pwmFrame(channel,ticks))
    }
  }finally{
    if(/^host-fw-[A-Za-z0-9]+$/.test(relative(root,cwd)))await rm(cwd,{recursive:true,force:true})
  }
}
