// Compile the shipped main loop with mock transports, never flash a target.
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,writeFile,rm,readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {parseWish} from '../src/intent.mjs'
import {plan} from '../src/planner.mjs'
import {coreFirmware} from '../src/auto/firmware.mjs'

const prompt='做一块桌面倾角提醒器，倾斜超过 20° 持续 2 秒就声光报警，回到 15° 以内解除，按键校零，每秒把角度发给电脑，5 V 供电，板框四角 R3。'
const {board,spec}=plan((await parseWish(prompt)).intent)
const root=resolve('.scratch')
const cc=process.env.WISH_HOST_CC||'cc'
const zig=/(?:^|[/\\])zig(?:\.exe)?$/i.test(cc)
const exe=process.platform==='win32'?'angle.exe':'angle'
await mkdir(root,{recursive:true})
const cwd=await mkdtemp(join(root,'tilt-fw-'))
try{
  for(const [k,src] of Object.entries(coreFirmware(board,spec))){
    const name=k.slice(9)
    await writeFile(join(cwd,name),['platform.h','i2c.h'].includes(name)?'/* mock in test */\n':src,{flag:'wx'})
  }
  await writeFile(join(cwd,'check.c'),await readFile(new URL('../test/tilt-firmware.c',import.meta.url)))
  const run=(cmd,args)=>execFileSync(cmd,args,{cwd,encoding:'utf8',windowsHide:true,timeout:90000})
  run(cc,[...(zig?['cc']:[]),'-std=c11','-O1','-Wall','-Wextra','-Werror','check.c','-lm','-o',exe])
  console.log(run(join(cwd,exe),[]).trim())
}finally{
  await rm(cwd,{recursive:true,force:true})
}
