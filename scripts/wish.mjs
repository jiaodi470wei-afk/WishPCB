// One local instruction -> a new immutable engineering snapshot -> native
// verification -> checked bundle. No shell, remote API, editor mode change,
// programmer, order or overwrite of an existing editor session.
import {pathToFileURL,fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {generate,loadDesign,readFiles,root} from '../src/store.mjs'
import {openEditable,probeConnection} from '../src/eda/client.mjs'
import {Conflict} from '../src/planner.mjs'
import {runAgent} from './agent.mjs'
import {exportDesign} from './export.mjs'
import {selfTest,exportImages} from './auto-image.mjs'

const usage='node scripts/wish.mjs [--open] [--firmware] [--parent 版本号] "一句需求"。也可从标准输入读取原文，或用 --host 从标准输入接收宿主 JSON。'
const checkId=/^v[1-9]\d{0,5}-[a-f0-9]{12}$/
export async function instruction(args,stream){
  const flags=new Set()
  let parent=null,text
  for(let i=0;i<args.length;i++){
    const token=args[i]
    if(token==='--parent'){
      if(parent||!checkId.test(args[i+1]??''))throw new Conflict(usage)
      parent=args[++i]
    }else if(['--host','--open','--firmware'].includes(token)){
      if(flags.has(token))throw new Conflict(usage)
      flags.add(token)
    }else{
      if(token==='--')i++
      else if(token.startsWith('-'))throw new Conflict(usage)
      text=args.slice(i).join(' ')
      break
    }
  }
  const host=flags.has('--host')
  if(host&&(text!==undefined||parent))throw new Conflict(usage)
  if(text===undefined){
    if(!stream||stream.isTTY)throw new Conflict(usage)
    const pieces=[]
    let total=0
    for await(const chunk of stream){
      total+=chunk.length
      if(total>32768)throw new Conflict('标准输入最多 32 KiB。')
      pieces.push(chunk)
    }
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(pieces)).trim()}
    catch{throw new Conflict('请用 UTF-8 编码输入需求。')}
  }
  if(!text.trim())throw new Conflict(usage)
  return {host,parent,text,open:flags.has('--open'),firmware:flags.has('--firmware')}
}
async function create(o){
  if(!o.host)return generate({provider:'local',prompt:o.text,parent:o.parent})
  const v=await runAgent(o.text,{dir:root})
  if(!v.ok)throw new Conflict(v.error)
  return loadDesign(v.id)
}
async function image(id){
  let result
  await exportImages([id],selfTest,output=>{result=output})
  return result
}
const defaults={probe:probeConnection,create,pack:exportDesign,image,read:readFiles,show:openEditable}

export async function deliver(input,actions=defaults,progress=()=>{}){
  const report={ok:false}
  const phase=(name,detail)=>{report.phase=name;progress(detail)}
  try{
    phase('connect','检查专业版与本地连接')
    const status=await actions.probe()
    if(!status.local)throw new Conflict(status.detail)
    phase('design','提取功能、筛选器件、布局布线并生成工程')
    const v=await actions.create(input)
    const folder='workspace/'+v.id+'/'
    Object.assign(report,{id:v.id,parent:v.parent,title:v.title,source:v.parsed.source,intent:v.parsed.intent,
      model:v.spec.mcu??v.spec.controller,layers:v.spec.layerCount??2,parts:v.board.components.length,
      unitCny:v.bom.unit,project:folder+'WishPCB/WishPCB.eprj3',report:folder+'report.md'})
    phase('verify',v.id+' · 复验原理图、PCB、网络和制造文件')
    const zip=await actions.pack(v.id,'--native')
    if(!zip.ok||!zip.native||zip.id!==v.id||zip.ercCount!==0||zip.drcCount!==0||!zip.netsMatch||!zip.geometryMatch)
      throw new Conflict('版本或图板复验结果不符，请检查 '+v.id+'。')
    report.bundle=zip
    if(input.firmware){
      phase('firmware','编译本版程序并核对目标架构')
      if(!v.spec.auto)throw new Conflict('本工程没有适配的自动编译目标，已保留复验工程包。')
      report.firmware=await actions.image(v.id)
    }
    if(input.open){
      phase('open','在嘉立创打开独立副本')
      report.editor=await actions.show(v,await actions.read(v))
      if(!report.editor.tabsReady)throw new Conflict('已创建独立副本，但图页未确认就绪。请从该副本的工程树打开 P1 和 PCB1。')
    }
    report.ok=true
    phase('done','完成')
  }catch(e){
    const hint={firmware:'编译未通过。已保留复验工程包，请核对本机交叉编译器和本版源码。',
      open:'未能确认编辑器状态，请先核对已打开的副本。工程包仍可用。',
      verify:'复验或打包失败，请核对本机连接与工程文件。'}
    report.error=e instanceof Conflict?e.message:hint[report.phase]??'工程未完成。请核对本地工程、权限和磁盘。'
  }
  return report
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  if(process.argv.length===3&&process.argv[2]==='--help')console.log(usage)
  else{
    let output
    try{
      if(root!==resolve(fileURLToPath(new URL('../workspace/',import.meta.url))))throw new Conflict('请在愿板仓库根目录运行。')
      const input=await instruction(process.argv.slice(2),process.stdin)
      output=await deliver(input,defaults,detail=>console.error(detail))
    }catch(e){
      output={ok:false,phase:'input',error:e instanceof Conflict?e.message:usage}
    }
    console.log(JSON.stringify(output))
    if(!output.ok)process.exitCode=1
  }
}
