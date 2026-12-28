import {mkdir,mkdtemp,writeFile,realpath,lstat,unlink,rmdir} from 'node:fs/promises'
import {basename,dirname,join} from 'node:path'
import {isDeepStrictEqual as same} from 'node:util'
import {withValidationDirectory,probeConnection} from './client.mjs'
import {buildEda} from './index.mjs'
import {id} from './records.mjs'
import {planeSources,matchPours} from './planes.mjs'
import {editorStackMatches} from '../stack.mjs'

export const pcbName='WishPCB/pcb/PCB1.epcb2'
const manifest='WishPCB/WishPCB.eprj3'
const pid=id('ground','bottom')

// 缓存的坐标由专业版按内部单位返回，保留原精度。仅把随机填充 ID 替换成稳定序号。
export function readGround(record,planeId=pid){
  const [header,value]=String(record).trim().replace(/\|$/,'').split('||').map(x=>JSON.parse(x))
  if(header.type!=='POURED'||header.id!==JSON.stringify(['POURED',planeId])||!Array.isArray(value.pourFill)||
     !value.pourFill.some(p=>p?.fill===true))throw new Error('没有与指定铺铜边界关联的实心铜区')
  return value.pourFill.map(({path,fill,strokeWidth},i)=>{
    if(typeof fill!=='boolean'||!Number.isFinite(strokeWidth)||strokeWidth<0||!Array.isArray(path)||!path.length||
      path.some(r=>!Array.isArray(r)||r.length<3||r.some(v=>!Number.isFinite(v)&&!['L','ARC','CIRCLE','R'].includes(v))))
      throw new Error('专业版的铺铜路径格式无法识别')
    return {strokeWidth,fill,path,id:id(planeId,'fill',i)}
  })
}

// Multiple records need not arrive in PCB layer order. Index by the original
// pour ID and reject duplicates and unrecognised inner copper.
export function readPlanes(board,rows){
  const sources=planeSources(board)
  if(!Array.isArray(rows)||rows.length!==sources.length)throw new Error('实铺铜区的数量与叠层不符')
  const fills={}
  for(const row of rows){
    const h=JSON.parse(row.split('||')[0])
    const source=sources.find(l=>h.id===JSON.stringify(['POURED',l.pid]))
    if(!source||fills[source.layer])throw new Error('铜区缺少关联或重复')
    fills[source.layer]=readGround(row,source.pid)
  }
  return fills
}

const layoutKey=b=>({
  stack:b.stackup,
  size:[b.widthMm,b.heightMm,b.cornerRadiusMm??0],holes:b.holes,ground:b.ground,
  terminals:b.components.flatMap(c=>c.pads),vias:b.vias??[],
  traces:b.traces.map(({net,layer,width,points})=>({net,layer,width,points}))
})

async function rebuild(board,files,{base,inspect}){
  const folder=await mkdtemp(join(base,'WishPCB-ground-'))
  const written=[],dirs=new Set([folder])
  let complete=false
  try{
    for(const key of Object.keys(buildEda(board))){
      const path=join(folder,key)
      for(let d=dirname(path);d!==folder;d=dirname(d))dirs.add(d)
      await mkdir(dirname(path),{recursive:true})
      await writeFile(path,files[key],{flag:'wx'})
      written.push(path)
    }
    const {profile}=JSON.parse(files[manifest])
    const res=await inspect({path:join(folder,manifest).replaceAll('\\','/'),rebuildOnly:true,
      ...(board.stackup?{planes:planeSources(board).map(p=>[p.net,p.layer])}:{}),
      sheet:Object.keys(profile.sheets)[0],pcb:Object.keys(profile.pcbs)[0]})
    complete=true
    if(board.stackup){
      const fills=readPlanes(board,res.records)
      if(!editorStackMatches(board,res.stack)||!matchPours(board,res)||res.fills.some(([,l,n])=>n!==fills[l]?.length))
        throw new Error('内层物理顺序、网络或实铺数据与设计不符。')
      return fills
    }
    const fill=readGround(res.record)
    if(!same(res.pours,[[pid,'GND',2,false]])||!same(res.fills,[[pid,2,fill.length]]))
      throw new Error('地铜的层别、网络、孤岛设置或填充数量有误')
    return fill
  }finally{
    // 重建覆铜后编辑器会重写临时文件。仅清理本次生成的四个文件，保留路径异常或未确认关闭的现场。
    if(complete){
      if(await realpath(folder)!==folder||dirname(folder)!==base||!/^WishPCB-ground-[\w-]{6}$/.test(basename(folder)))
        throw new Error('铺铜目录已变化')
      for(const path of written)if(await realpath(path)!==path||!(await lstat(path)).isFile())
        throw new Error('铺铜副本路径已变化')
      for(const path of written)await unlink(path)
      for(const path of [...dirs].sort((a,b)=>b.length-a.length))await rmdir(path)
    }
  }
}

// 无客户端时仍可得到包含显式地线和 POUR 边界的工程。只对通过回读的版本标注已铺铜。
export async function prepareGround(board,files,{previous,priorFiles,enabled=true}={}){
  const commit=(fill,source)=>{
    if(board.stackup){
      const layers=planeSources(board).map(p=>({layer:p.layer,net:p.net,parts:fill[p.layer].length}))
      files[pcbName]=buildEda({...board,ground:{...board.ground,fills:fill}})[pcbName]
      return {filled:true,source,layers,parts:layers.reduce((n,p)=>n+p.parts,0),
        detail:'内层已由嘉立创实铺。'+layers.map(({net,parts},i)=>'L'+(i+2)+' '+net+' '+parts+' 个填充图元').join('，')+'。'}
    }
    const full={...board,ground:{...board.ground,fill}}
    files[pcbName]=buildEda(full)[pcbName]
    return {filled:true,source,parts:fill.length,detail:'底层 GND 已由嘉立创生成，保留显式地线，铺铜含 '+fill.length+' 个填充图元。'}
  }
  if(previous?.copper?.filled&&priorFiles&&same(layoutKey(previous.board),layoutKey(board))){
    const rows=priorFiles[pcbName].toString().split('\n').filter(s=>s.startsWith('{"type":"POURED"'))
    return commit(board.stackup?readPlanes(board,rows):readGround(rows[0]),'identical-geometry')
  }
  if(!enabled||!(await probeConnection()).local)return {filled:false,source:'outline',
    detail:board.stackup?'L2 与 L3 均只有铺铜边界。需在专业版实铺地和电源并复验后方可用于制板。':board.stm32||board.core?'底层 GND 尚未实铺，地过孔之间可能断开。先在专业版重铺并通过 DRC，当前不能投板。':'底层已布显式地线和 GND 铜区边界，尚未实铺。连接本地专业版后用“优化原理图和PCB”生成带覆铜的版本再复验。'}
  return withValidationDirectory(async directory=>commit(await rebuild(board,files,directory),'lceda-pro'))
}
