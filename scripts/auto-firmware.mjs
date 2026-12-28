// Build generated sample applications in an isolated directory. This tool
// never calls a programmer. It does not install compilers or modify PATH.
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {resolve,relative,join,basename,isAbsolute} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {loadDesign,readFiles} from '../src/store.mjs'
import {coreFirmware,toolchain} from '../src/auto/firmware.mjs'
import {families as hubFamilies} from '../src/hub/catalog.mjs'
import {families,captureFamilies} from '../src/auto/catalog.mjs'
import {cases,examples} from './auto-benchmark.mjs'

const digest=b=>createHash('sha256').update(b).digest('hex')
const switches=['-DENABLE_LOG=1','-DTEST_PWM=1','-DENABLE_PARAM_WRITE=1']
const location=resolve('.scratch')
const binaries={wch:'WISH_WCH_BIN',avr:'WISH_AVR_BIN',st:'WISH_ARM_BIN'}

export function inspectImage(elf,bin,d){
  const u16=x=>elf.readUInt16LE(x),u32=x=>elf.readUInt32LE(x)
  const arm=d.family==='st',avr=d.family==='avr'
  assert.equal(elf.subarray(0,6).toString('hex'),'7f454c460101')
  assert.equal(u16(16),2,'需要已链接的 ELF')
  assert.equal(u16(18),arm?40:avr?83:243,'目标架构不一致')
  const entry=u32(24),address=arm?0x08000000:0,ram=avr?0x800100:0x20000000
  let flashEnd=address,ramEnd=ram
  assert.ok(u16(42)>=32&&u16(44)>0)
  for(let i=0;i<u16(44);i++){
    const k=u32(28)+i*u16(42)
    if(u32(k)!==1)continue
    const v=u32(k+8),p=u32(k+12),size=u32(k+16),mem=u32(k+20)
    if(size){
      assert.ok(p>=address&&p+size<=address+1024*d.flashKB,'程序映像超出 Flash')
      flashEnd=Math.max(flashEnd,p+size)
      assert.ok(size<=mem&&u32(k+4)+size<=elf.length)
    }
    if(v>=ram)ramEnd=Math.max(ramEnd,v+mem)
  }
  assert.ok(ramEnd-ram<d.ramKB*1024,'静态数据没有为栈留出空间')
  assert.ok(flashEnd>address+64&&bin.length===flashEnd-address,'镜像与 ELF 装载段不一致')
  if(arm){
    assert.equal(bin.readUInt32LE(0),ram+1024*d.ramKB,'初始栈地址')
    assert.equal(bin.readUInt32LE(4),entry,'复位向量')
    const vectors=d.series==='F303'?112:80
    assert.ok(bin.length>=vectors*4,'向量表不完整')
    for(let i=1;i<vectors;i++){
      const v=bin.readUInt32LE(i*4)
      assert.ok(v&1&&v>=address+vectors*4&&v<flashEnd,'无效的中断向量 '+i)
    }
  }else assert.equal(entry,0,'复位入口地址')
  return {flashBytes:bin.length,staticRamBytes:ramEnd-ram,imageSha256:digest(bin)}
}

function selectTools(family,prefix,cwd,compileFlags){
  const path=process.env[binaries[family]]
  const command=tool=>path?resolve(path,prefix+tool+(process.platform==='win32'?'.exe':'')):prefix+tool
  const run=(tool,args)=>execFileSync(command(tool),args,
    {cwd,windowsHide:true,stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout:90000})
  const version=run('gcc',['-dumpfullversion']).trim()
  // Some Windows GCC distributions lose non-ASCII characters in the linker
  // search path. Supply a relative path for the selected multilib if needed.
  let opts=process.env[binaries[family].replace('_BIN','_LIB')]
  if(!opts&&path&&family!=='avr'){
    const sub=run('gcc',[...compileFlags.filter(f=>f.startsWith('-m')),'-print-multi-directory']).trim()
    const candidate=resolve(path,'../lib/gcc',prefix.slice(0,-1),version,sub)
    if(existsSync(join(candidate,'libgcc.a')))opts=candidate
  }
  const flags=opts?['-L'+(relative(cwd,resolve(opts))||'.')]:[]
  return {run,version,flags}
}

// AVR output is at most 32 KiB. The supplied linker script uses flat Flash
// addresses. Reconstruct every byte, rejecting overlaps and EEPROM records.
export function checkAvrHex(data,bin){
  let eof=false,pos=0
  for(const row of data.toString('ascii').trim().split(/\r?\n/)){
    assert.ok(!eof&&/^:(?:[0-9A-Fa-f]{2}){5,}$/.test(row),'HEX 记录格式')
    const bytes=Buffer.from(row.slice(1),'hex')
    assert.equal(bytes[0]+5,bytes.length,'HEX 长度')
    assert.equal(bytes.reduce((n,x)=>n+x,0)&255,0,'HEX 校验和')
    const addr=bytes.readUInt16BE(1)
    if(bytes[3]===1){
      assert.equal(bytes[0]+addr,0,'HEX 结束记录')
      eof=true
      continue
    }
    assert.ok(bytes[3]===0&&addr===pos&&bytes[0]>0,'HEX 地址或类型')
    const body=bytes.subarray(4,-1)
    assert.ok(body.equals(bin.subarray(pos,pos+body.length)),'HEX 数据不符')
    pos+=body.length
  }
  assert.ok(eof&&pos===bin.length,'HEX 缺少尾记录或数据')
}

export async function compile(v,provided,{image=false,record=false}={}){
  const {spec,board}=v
  if(record)assert.ok(image&&spec.accessories?.records&&!spec.parameters&&!spec.expander,'记录版仅支持独立环境日志存储，无参数区或输出扩展。')
  assert.ok(spec.auto&&v.checks.every(c=>c.ok))
  const chip=(spec.hub?hubFamilies:spec.capture||spec.meter?captureFamilies:families).find(d=>d.model===spec.mcu)
  assert.ok(chip,'未知器件')
  const {prefix,flags}=toolchain(spec)
  const generated=coreFirmware(board,spec)
  const files={}
  for(const [path,src] of Object.entries(generated)){
    const body=provided?provided[path]:Buffer.from(src)
    assert.ok(body?.equals(Buffer.from(src)),path+' 与当前板图派生的固件不同')
    files[basename(path)]=body
  }
  const hashes=Object.keys(files).sort().map(k=>[k,digest(files[k])])
  await mkdir(location,{recursive:true})
  const cwd=await mkdtemp(join(location,'auto-fw-'))
  try{
    for(const [name,buf] of Object.entries(files))await writeFile(join(cwd,name),buf,{flag:'wx'})
    const tools=selectTools(chip.family,prefix,cwd,flags)
    const builds=[]
    let artifact
    // The record image must never inherit factory-test PWM or parameter-write flags.
    for(const extra of image||spec.hub||spec.surface||spec.capture||spec.meter?[record?['-DENABLE_LOG=1']:[]]:[[],spec.drive?['-DENABLE_DRIVE=1']:switches]){
      tools.run('gcc',[...tools.flags,...extra,...flags,'-o','app.elf'])
      tools.run('objcopy',['-O','binary',...(chip.family==='avr'?['-R','.eeprom']:[]),'app.elf','image.bin'])
      const bin=await readFile(join(cwd,'image.bin'))
      const stats=inspectImage(await readFile(join(cwd,'app.elf')),bin,chip)
      if(spec.hub){
        assert.ok(stats.staticRamBytes>=spec.hub.need*spec.hub.rxSize,'串口环形缓冲区没有完整链接')
        assert.ok(stats.staticRamBytes+2048<=spec.hub.ram,'通信固件超过选型时的 SRAM 预算')
      }
      if(spec.meter){
        if(spec.meter.record)assert.ok(stats.staticRamBytes>=spec.meter.payload,'故障采样区未完整链接')
        assert.ok(chip.ramKB*1024-stats.staticRamBytes>=2048,'功耗仪固件可用栈空间不足 2 KiB')
      }
      if(spec.capture){
        assert.ok(stats.staticRamBytes>=spec.capture.ring,'采样缓冲区未完整链接')
        assert.ok(chip.ramKB*1024-stats.staticRamBytes>=1024,'固件可用栈空间不足 1 KiB')
      }
      if(image){
        let payload=bin
        if(chip.family==='avr'){
          tools.run('objcopy',['-O','ihex','-R','.eeprom','app.elf','app.hex'])
          payload=await readFile(join(cwd,'app.hex'))
          checkAvrHex(payload,bin)
        }
        artifact={file:toolchain(spec).file,payload}
      }
      builds.push({mode:record?'record':extra.length?(spec.drive?'bench':'test'):'default',...stats})
    }
    return {mcu:chip.model,compiler:prefix+'gcc '+tools.version,sourceSha256:digest(JSON.stringify(hashes)),builds,...(image?{artifact}:{})}
  }catch(e){
    if(e.stderr)console.error(e.stderr)
    if(e.code==='ENOENT')console.error('请安装相应的 GCC，或用 '+binaries[chip.family]+' 指向 bin 目录。')
    throw e
  }finally{
    const key=relative(location,cwd)
    if(!isAbsolute(key)&&/^auto-fw-[A-Za-z0-9]+$/.test(key))await rm(cwd,{recursive:true,force:true})
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2),results=[]
  if(args.length){
    for(const id of args){
      const v=await loadDesign(id)
      const name=examples.find(e=>e.prompt===v.prompt)?.name
      results.push({...(name?{name}:{}),id,...await compile(v,await readFiles(v))})
    }
  }else await cases(async({name},d)=>results.push({name,...await compile(d)}))
  console.log(JSON.stringify(results,null,2))
}
