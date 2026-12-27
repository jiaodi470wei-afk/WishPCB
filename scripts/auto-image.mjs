// Package the unmodified default build for one verified board. No programmer,
// serial port or online service is invoked. Never export the write/test build.
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {mkdir,writeFile,readFile}from 'node:fs/promises'
import assert from 'node:assert/strict'
import {compile} from './auto-firmware.mjs'
import {readFiles,loadDesign} from '../src/store.mjs'
import {nativeReport} from '../src/bundle.mjs'
import {archive} from '../src/zip.mjs'

const sha=data=>createHash('sha256').update(data).digest('hex')

export async function selfTest(v){
  const proof=await nativeReport(v)
  assert.ok(v.spec.auto&&proof?.ok&&proof.manufacturing?.ok,'自检包仅用于已完成原生复验的自动选型工程。')
  const files=await readFiles(v)
  const {artifact:{file,payload},compiler,mcu,sourceSha256,builds}=await compile(v,files,{image:true})
  const [build]=builds
  assert.ok(builds.length===1&&build.mode==='default')
  const name=v.id+'-'+mcu+'-'+file
  const port=v.spec.stm32?'SWD':v.spec.controller==='avr'?'ISP':'WCH SWIO'
  const manifest={project:v.id,mcu,port,compiler,file:name,supply:v.spec.inputV,logic:v.spec.logicV,sourceSha256,
    gerberSha256:proof.manufacturing.hashes['gerber.zip'],pinoutSha256:sha(files['pinout.csv']),
    fileSha256:sha(payload),...build}
  const notes=[
    '# 愿板 · '+mcu+' 上电自检','',
    '仅适用于工程 '+v.id+'。请逐项核对实物、接口电平和 pinout.csv。下载器使用 '+port+'。程序未经实物验证。','',
    '本包只含默认配置的用户程序映像。核对 manifest.json 中版本、料号和 fileSha256，再阅读 BUILD.md。不要跨版本或跨主控使用。','',
    '- J1 稳压 '+v.spec.inputV+' V，逻辑 '+v.spec.logicV+' V。断开外设、负载及下载器供电，检查短路和极性后独立限流上电。不同目标的引脚顺序可能不同。',
    '- 不包含擦写脚本。请先备份目标程序，核对设备和 Flash 起始地址。勿更改熔丝、选项字节或写入 EEPROM。',
    '- 默认不写入参数或环境日志，不生成上电测试 PWM。若有串口 PWM 控制，发指令前断开负载。按需求修改时请从原工程源码重新编译。',
    '- 文件 SHA-256 为 '+manifest.fileSha256+'。AVR 的 fileSha256 对应 HEX 文本，imageSha256 对应解码后的程序字节。',''
  ].join('\n')
  const packed=archive({[name]:payload,'README.md':Buffer.from(notes),
    'manifest.json':Buffer.from(JSON.stringify(manifest,null,2)+'\n'),
    'pinout.csv':files['pinout.csv'],'mcu-pins.csv':files['mcu-pins.csv'],'BUILD.md':files['firmware/BUILD.md']})
  const sha256=sha(packed)
  return {packed,manifest,sha256,filename:'WishPCB-'+v.id+'-'+mcu+'-selftest-'+sha256.slice(0,12)+'.zip'}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const ids=process.argv.slice(2)
  if(!ids.length)throw new Error('用法 node scripts/auto-image.mjs 版本ID [其他版本ID ...]')
  await mkdir('artifacts',{recursive:true})
  for(const id of ids){
    const {packed,manifest,sha256,filename}=await selfTest(await loadDesign(id))
    const file='artifacts/'+filename
    try{await writeFile(file,packed,{flag:'wx'})}
    catch(e){if(e.code!=='EEXIST'||!packed.equals(await readFile(file)))throw e}
    console.log(JSON.stringify({id,file,sha256,mcu:manifest.mcu}))
  }
}
