// Build a self-contained desktop library from individually verified projects.
// Never archive a directory recursively. Only write checked artifacts.
import {join,resolve,dirname} from 'node:path'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {audit,inputs,digest} from './hub-audit.mjs'
import {option} from './hub-qualify.mjs'
import {projectView} from '../src/eda/view.mjs'
import {pcb,schematic} from '../web/board.js'
import {benchData} from '../src/hub/bench.mjs'

const titles={
  main:'四口研发台架',implicit:'双路 485 与 CAN 联调',fast:'提速半双工接口',alt:'高速 RS-232 与偶校验',
  deep:'大缓存与主控扩容',quiet:'CAN 控制器只听',uart:'两层单路逻辑串口',mix:'指定顺序的三总线联调',
  wide:'全双工与 2.5 V 串口',three:'三种逻辑电平',
  guard:'四口台架 · 监听时 TX 高阻',highz:'两层单口 · 监听时 TX 高阻',trioz:'三种电平 · 三路独立收发'
}
const text=name=>readFile(new URL('../src/hub/tools/'+name,import.meta.url),'utf8')
export async function libraryPage(records){
  if(!records.length)throw Error('没有已验证的工程。')
  return (await text('library.html'))
    .replace('/*RECORDS*/',()=>JSON.stringify(records).replaceAll('<','\\u003c'))
    .replace('/*LIBRARY*/',()=>libraryClient)
}
const libraryClient=await text('library.mjs')
const keyName=k=>typeof k==='number'?'c'+String(k).padStart(3,'0'):k
const caption=e=>e.type==='uart'?e.level===3.3?'3.3 V TTL':'参考 TTL':e.name
export function summary({v,proof,files,zipped,image,facts}){
  const {key}=facts,{profile}=benchData(v)
  const ports=[...profile.ports].sort((a,b)=>a.slot-b.slot).map(e=>({
    code:'P'+(e.i+1),bus:caption(e),jack:e.jack,speed:e.speed,voltage:e.voltage,
    pins:e.wires.join(' / '),part:e.part==='3V3'?'100 Ω 直连':e.part,tx:e.tx,rx:e.rx
  }))
  const ref=keyName(key)
  const portion=digest(zipped).slice(0,12)
  return {ref,title:titles[key]??ports.length+' 口 · '+ports.map(e=>e.bus).join(' / '),
    group:typeof key==='number'?'matrix':'case',folder:'projects/'+ref+'-'+portion,
    prompt:v.prompt,parent:v.parent,id:v.id,ports,assumptions:v.selection.defaults??[],
    info:facts,reason:v.selection.reason,file:image.filename,pack:'WishPCB-'+v.id+'-'+portion+'.zip',
    schematic:proof.manufacturing.hashes['schematic.pdf'],review:digest(files['review.html']),firmware:image.sha256,archive:digest(zipped)}
}
export async function pack(dest,params){
  const receipts=[],manifest=[]
  async function emit(name,data){
    const target=join(dest,name)
    await mkdir(dirname(target),{recursive:true})
    try{await writeFile(target,data,{flag:'wx'})}
    catch(e){
      if(e.code!=='EEXIST'||digest(await readFile(target))!==digest(data))
        throw Error('输出未写入 '+name+'。如有旧版，请另选空目录。',{cause:e})
    }
    manifest.push(digest(data)+'  '+name)
  }
  const results=await audit({...params,consume:async result=>{
    const {v,files,zipped,image}=result,entry=summary(result)
    const write=(name,data)=>emit(entry.folder+'/'+name,data)
    const view=projectView(v.board,files)
    await write('pcb.svg',pcb(v.board,'all','',null,'',view))
    await write('sheet.svg',schematic(v.board,'','',view))
    await write(entry.pack,zipped)
    await write(entry.file,image.packed)
    for(const k of ['review.html','bench.html','assembly.html','native/pcb.png','native/schematic.pdf','firmware/link.html','channel-map.csv','procurement.csv','accessories.csv','native-check.json'])
      await write(k,files[k])
    receipts.push(entry)
  }})
  if(!libraryClient)throw Error('未找到离线检索程序。')
  await emit('records.json',JSON.stringify(results,null,2)+'\n')
  await emit('index.html',await libraryPage(receipts))
  await emit('README.txt','愿板 · 通信工程库\r\n\r\n保留 projects 目录和文件名，解压到短路径，用浏览器打开 index.html。\r\n'+
    '选择工程后可审图、核对接线、估算流量和试用离线收发。工程压缩包内的 WishPCB 文件夹是可编辑工程，native 子目录是该版原生制造输出。\r\n'+
    '固件与工程严格按版本和配置码配对。焊接前用 assembly.html 核对 1 脚与实物方向。首次上电前使用 bench.html 核对，全部项目均待实板测试。\r\n'+
    '仅适用于短线共地低压台架，未做电气隔离。不要直连车载、工业现场或高压设备。\r\n')
  await emit('SHA256SUMS.txt',manifest.sort().join('\n')+'\n')
  return {records:receipts.length,files:manifest.length}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const dest=resolve(option('out','artifacts/WishPCB-LinkLab-20'))
  const result=await pack(dest,await inputs())
  console.log(JSON.stringify({...result,dest}))
}
