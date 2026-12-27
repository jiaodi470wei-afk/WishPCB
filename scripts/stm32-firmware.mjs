// Optional integration test. All builds and Zig caches stay under .scratch/.
// Usage: node scripts/stm32-firmware.mjs [path-to-zig-0.14.1] [python]
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {parseWish} from '../src/intent.mjs'
import {plan} from '../src/planner.mjs'
import {stmFiles} from '../src/stm32/kit.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const tmp=path.join(root,'.scratch','stm32-firmware')
fs.mkdirSync(tmp,{recursive:true})
const zig=process.argv[2]?path.resolve(process.argv[2]):'zig'
const python=process.argv[3]||'python'
const env={...process.env,TEMP:tmp,TMP:tmp,TMPDIR:tmp,
  ZIG_GLOBAL_CACHE_DIR:path.join(tmp,'global'),ZIG_LOCAL_CACHE_DIR:path.join(tmp,'cache')}
const run=(exe,args,cwd)=>execFileSync(exe,args,{cwd,env,timeout:180000,windowsHide:true,encoding:'utf8'})
const warnings=['-Wall','-Wextra','-Werror']
const jobs=[
  'STM32F103C8T6 72MHz，串口、按键和 LED。',
  'STM32F030C8T6 3.3 V，8MHz，极简版。',
  'STM32 128 KB Flash，两个串口和 SPI，4 路 ADC，4 路 PWM。',
  '低成本 STM32，8 MHz 外部晶振、串口2、按键、LED。',
  'STM32F103C8T6 内部时钟，3.3V，串口2。',
  'STM32F103，紧凑版，3.3 V，内部时钟，不要串口，I2C、SPI2，4路ADC、4路PWM、12个GPIO，按键。',
  'STM32，板载测温，每5分钟记录一次，保留7天。',
  'STM32F030，板载 TMP75，3.3V，极简版。',
  'STM32 低成本，EEPROM 64KB，串口2。',
  'STM32 低成本温度记录仪，每10分钟记录，保留一天。',
  'STM32 128 KB Flash，温度记录仪，每5分钟保存一次，保留两周。',
  'STM32，3.3V，极简版，8MHz，板载测温，每30秒记录，保存两小时。'
]
let count=0
for(const text of jobs){
  const {intent}=await parseWish(text)
  const {board,spec}=plan(intent)
  const {device}=board.stm32
  const files=stmFiles(board,spec)
  for(const write of spec.accessories?.records?[false,true]:[false]){
    const dir=path.join(tmp,'firmware-'+count++)
    fs.mkdirSync(dir,{recursive:true})
    for(const [name,body] of Object.entries(files))if(name.startsWith('firmware/'))fs.writeFileSync(path.join(dir,path.basename(name)),body)
    const commands=files['firmware/BUILD.md'].split('\n').filter(l=>l.startsWith('zig '))
    assert.equal(commands.length,2)
    for(const line of commands){
      const args=line.slice(4).split(' ')
      if(args[0]==='cc')args.splice(1,0,...warnings,...(write?['-DWISH_LOG_ENABLE=1']:[]))
      run(zig,args,dir)
    }
    const elf=fs.readFileSync(path.join(dir,'wish.elf'))
    const bin=fs.readFileSync(path.join(dir,'wish.bin'))
    assert.equal(elf.readUInt16LE(18),40)
    assert.equal(elf.readUInt32LE(24),bin.readUInt32LE(4))
    assert.equal(bin.readUInt32LE(0),0x20000000+device.ramKB*1024)
    assert.ok(bin.length<=device.flashKB*1024)
    for(let i=1;i<80;i++){
      const a=bin.readUInt32LE(i*4)
      assert.ok((a&1)&&a>=0x08000141&&a<0x08000000+bin.length)
    }
    assert.notEqual(bin.readUInt32LE(15*4),bin.readUInt32LE(2*4))
    console.log(device.model,write?'启用记录':'自检',bin.length,'B')
  }
}

// Run actual ring-buffer code compiled for WebAssembly, then cross-check
// the resulting image with the Python tool supplied to the user.
for(const bytes of [8192,32768,65536]){
  const name='log-'+bytes+'.wasm'
  run(zig,['cc','-target','wasm32-freestanding','-std=c11','-Os','-ffreestanding','-fno-builtin',
    ...warnings,'-DEEPROM_BYTES='+bytes,'-nostdlib','-Wl,--no-entry','-Wl,--export=simulate','-Wl,--export=dump',
    '-Wl,--export-memory',path.join(root,'test','stm32-log.c'),'-o',name],tmp)
  const {instance}=await WebAssembly.instantiate(fs.readFileSync(path.join(tmp,name)))
  const {simulate,dump,memory}=instance.exports
  assert.equal(simulate(),0,'EEPROM 故障注入在测试源码的指定行失败')
  const raw=Buffer.from(memory.buffer,dump(),bytes)
  const decode=()=>{
    fs.writeFileSync(path.join(tmp,'dump.bin'),raw)
    return run(python,['-X','utf8',path.join(root,'firmware','stm32-readlog.py'),'dump.bin'],tmp).trim().split(/\r?\n/)
  }
  const csv=decode()
  assert.equal(csv.length,bytes/16+1)
  assert.equal(csv[1],'3,903,-4.5,3')
  assert.equal(csv.at(-1).split(',')[0],String(bytes/16+2))
  raw[60]^=1
  assert.equal(decode().length,bytes/16)
  console.log(bytes/1024,'KB 断电续写、校验、覆盖及 CSV 回读通过')
}
console.log(count,'组 ARM 镜像检查通过，未写入实物。')
