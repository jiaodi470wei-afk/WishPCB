// Build a self-contained desktop library from individually verified projects.
// Never archive a directory recursively. Only write checked artifacts.
import {mountModel} from '../src/hub/mount.mjs'
import {join,resolve,dirname} from 'node:path'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {audit,inputs,digest} from './hub-audit.mjs'
import {option} from './hub-qualify.mjs'
import {projectView} from '../src/eda/view.mjs'
import {pcb,schematic} from '../web/board.js'
import {benchData} from '../src/hub/bench.mjs'
import {printBook} from '../src/hub/book.mjs'
import {channelQuery,fitQuery} from '../src/hub/tools/channels.mjs'

const titles={
  main:'四口研发台架',implicit:'双路 485 与 CAN 联调',fast:'提速半双工接口',alt:'高速 RS-232 与偶校验',
  deep:'大缓存与主控扩容',quiet:'CAN 控制器只听',uart:'两层单路逻辑串口',mix:'指定顺序的三总线联调',
  wide:'全双工与 2.5 V 串口',three:'三种逻辑电平',
  guard:'四口台架 · 监听时 TX 高阻',highz:'两层单口 · 监听时 TX 高阻',trioz:'三种电平 · 三路独立收发',
  compact:'紧凑四口研发台架',exact:'固定板框 · 大圆角和安装孔',
  duplex:'紧凑四口 · 全双工与半双工联调',mini:'紧凑两层 · 485 与逻辑串口',
  swap:'原位替换 · 增加一路 485',retime:'保留铜线 · 改总线参数',
  line:'PLC、打印机、HMI 与控制器',shift:'保留铜线 · 按设备名改速率',
  mount:'四口联调 · 避让 7 mm 绝缘垫圈',
  swapic:'保留铜线 · 扩展共模与缓边沿',boost:'保留铜线 · 485 提速并保留共模要求',
  lab:'紧凑四口 · 收发器与结构联合选型',lab2:'紧凑四口 · 固定双层对照版',
  wire:'四口联调 · 差分螺钉端子与 TTL 排针',clamp:'锁定改版 · 四口全部改用螺钉端子',
  pair:'双电平联调 · 1.8 V 自动高阻与 3.3 V 手动跳帽',both:'锁定改版 · 两路 TX 未许可时均高阻',
  ends:'双仪表工位 · 485 中间节点与两种 422 端接',retune:'锁定改版 · P2 接收端接改为 120 Ω',
  refmanual:'独立供电 · 3.3 V 目标板参考与 TX 跳帽',refgate:'独立供电 · 3.3 V 目标板参考与独立发送使能',
  station:'双仪表工位 · 独立主电源与分口端接',feed:'增量改版 · 锁住十个接口改为主板外接 5 V',
  solo:'双层板 · 主板独立供电的半双工转换器',mixedfeed:'三口联调 · 逻辑串口、仪表与经典 CAN 分供电',
  usbback:'增量改版 · 撤掉工位电源，恢复 USB 单线'
}
const text=name=>readFile(new URL('../src/hub/tools/'+name,import.meta.url),'utf8')
export async function libraryPage(records){
  if(!records.length)throw Error('没有已验证的工程。')
  // Chromium may render a file: DXF as text despite the download attribute.
  // Embed each distinct drawing only once, with a forced binary download.
  const pool=new Map()
  const payload=records.map(({drawings,...r})=>({...r,drawings:drawings.map(data=>{
    if(!pool.has(data))pool.set(data,pool.size)
    return pool.get(data)
  })}))
  return (await text('library.html'))
    .replace('/*DRAWINGS*/',()=>JSON.stringify([...pool.keys()]))
    .replace('/*RECORDS*/',()=>JSON.stringify(payload).replaceAll('<','\\u003c'))
    .replace('/*LIBRARY*/',()=>libraryClient)
}
const libraryClient=channelQuery.toString()+'\n'+fitQuery.toString()+'\n'+await text('library.mjs')
const keyName=k=>typeof k==='number'?'c'+String(k).padStart(3,'0'):k
const caption=e=>e.type==='uart'?e.level===3.3&&!e.targetRef?'3.3 V TTL':'参考 TTL':e.name
export function summary({v,proof,files,zipped,image,facts}){
  const {key}=facts,{profile}=benchData(v)
  const ports=[...profile.ports].sort((a,b)=>a.slot-b.slot).map(e=>({
    code:'P'+(e.i+1),bus:caption(e),jack:e.jack,speed:e.speed,voltage:e.voltage,
    connector:v.board.components.find(c=>c.ref===e.jack).source.mpn,
    ...(['485','422','can'].includes(e.type)?{terminationOhm:e.term?e.terminationOhm??120:0}:{}),
    pins:e.wires.join(' / '),part:e.part==='3V3'?'100 Ω 直连':e.part,tx:e.tx,rx:e.rx
  }))
  const ref=keyName(key)
  const model=mountModel(v)
  const fit={drill:model.holes[0].d,radius:Math.min(...model.holes.map(o=>o.radius))}
  const portion=digest(zipped).slice(0,12)
  return {ref,title:titles[key]??ports.length+' 口 · '+ports.map(e=>e.bus).join(' / '),
    group:typeof key==='number'?'matrix':'case',folder:'projects/'+ref+'-'+portion,
    fit,prompt:v.prompt,parent:v.parent,id:v.id,ports,assumptions:v.selection.defaults??[],
    drawings:['outline-mount','access-map'].map(k=>files['mechanical/'+k+'.dxf'].toString('base64')),
    info:facts,reason:v.selection.reason,file:image.filename,pack:'WishPCB-'+v.id+'-'+portion+'.zip',
    schematic:proof.manufacturing.hashes['schematic.pdf'],review:digest(files['review.html']),firmware:image.sha256,archive:digest(zipped)}
}
export async function pack(dest,params){
  const receipts=[],manifest=[]
  // A previous, complete library is immutable. Detect a different case list
  // before emitting anything, even when none of the project names overlap.
  const previous=await readFile(join(dest,'records.json'),'utf8').catch(e=>{
    if(e.code==='ENOENT')return null
    throw e
  })
  if(previous!==null&&params.keys&&JSON.stringify(JSON.parse(previous).map(r=>r.key))!==JSON.stringify(params.keys))
    throw Error('目标目录已包含另一组工程，请另选输出目录。')
  const sealed=await readFile(join(dest,'SHA256SUMS.txt'),'utf8').catch(e=>{
    if(e.code==='ENOENT')return null
    throw e
  })
  const entries=sealed===null?null:new Set(sealed.trim().split(/\r?\n/))
  async function emit(name,data){
    const target=join(dest,name)
    const record=digest(data)+'  '+name
    if(entries&&!(name==='SHA256SUMS.txt'?data===sealed:entries.has(record)))
      throw Error('已封存的工程库与本版不同，请另选输出目录。')
    await mkdir(dirname(target),{recursive:true})
    try{await writeFile(target,data,{flag:'wx'})}
    catch(e){
      if(e.code!=='EEXIST'||digest(await readFile(target))!==digest(data))
        throw Error('输出未写入 '+name+'。如有旧版，请另选空目录。',{cause:e})
    }
    manifest.push(record)
  }
  const results=await audit({...params,consume:async result=>{
    const {v,files,zipped,image}=result,entry=summary(result)
    const write=(name,data)=>emit(entry.folder+'/'+name,data)
    const view=projectView(v.board,files)
    await write('pcb.svg',pcb(v.board,'all','',null,'',view))
    await write('sheet.svg',schematic(v.board,'','',view))
    await write(entry.pack,zipped)
    await write(entry.file,image.packed)
    if(params.books){
      const {data,note}=await printBook(zipped,v,result.proof,true)
      await write('schematic-A4.pdf',data)
      entry.book=note
    }
    for(const k of ['review.html','bench.html','assembly.html','smt-orientation.csv','copper.html','power.html','fit-3d.html','mechanical/board-fit.step','fit-check.pdf','mechanical/outline-mount.dxf',
      'mechanical/access-map.dxf','mechanical/access.csv','mechanical/README.txt','native/pcb.png','native/schematic.pdf','firmware/link.html','channel-map.csv','procurement.csv','accessories.csv','native-check.json'])
      await write(k,files[k])
    receipts.push(entry)
  }})
  if(!libraryClient)throw Error('未找到离线检索程序。')
  await emit('records.json',JSON.stringify(results,null,2)+'\n')
  await emit('index.html',await libraryPage(receipts))
  await emit('README.txt','愿板 · 通信工程库\r\n\r\n保留 projects 目录和文件名，解压到短路径，用浏览器打开 index.html。\r\n'+
    '选择工程后可审图、核对接线、估算流量和试用离线收发。工程压缩包内的 WishPCB 文件夹是可编辑工程，native 子目录是该版原生制造输出。\r\n'+
    '打开 copper.html 可以查看各层实铺铜，按功能分区、网络或焊盘选择裸板探针并导出通断表。通断提示只表示设计预期。\r\n'+
    '打开 fit-3d.html 旋转装配示意，检查支承和插头空间。mechanical/board-fit.step 为简化包络，不含真实引脚、跳帽和线缆。\r\n'+
    '尺寸与孔位见 fit-check.pdf 和 mechanical 目录。access-map.dxf 是机壳复核参考，不能用作切割或制板文件。\r\n'+
    '固件与工程严格按版本和配置码配对。焊接前用 assembly.html 核对 1 脚与实物方向。首次上电前使用 bench.html 核对，全部项目均待实板测试。\r\n'+
    '仅适用于短线共地低压台架，未做电气隔离。不要直连车载、工业现场或高压设备。\r\n'+
    '在 power.html 中点选 IPC 测点。逐项填入独立仪器的上下电、挂起和恢复读数，再导出 CSV。工程包内也含同一页面。\r\n'+
    '全部断电再接线。3.3 V 三针 TTL 的 RX 直连主控，拔 TX 跳帽也不能切断 RX。两端独立上下电请选择四针 REF 方案。\r\n'+
    'USB 挂起与心跳超时不同。整板挂起电流、启动和掉电回灌均未实测。台架评估前请核对供电与上下电顺序。\r\n')
  await emit('SHA256SUMS.txt',manifest.sort().join('\n')+'\n')
  return {records:receipts.length,files:manifest.length}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const dest=resolve(option('out','artifacts/WishPCB-LinkLab-20'))
  const result=await pack(dest,{...await inputs(),books:process.argv.includes('--books')})
  console.log(JSON.stringify({...result,dest}))
}
