// Construct a portable offline collection. Use only the explicit public
// project IDs, never sweep the user's workspace into a shareable archive.
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {loadDesign,readFiles} from '../src/store.mjs'
import {bundle} from '../src/bundle.mjs'
import {guide} from '../src/guide.mjs'
import {archive} from '../src/zip.mjs'
import {projectView} from '../src/eda/view.mjs'
import {pcb,schematic} from '../web/board.js'
import {cardData,cardTitle,groups,examples,localVersions} from '../web/examples.js'

const images=process.argv.includes('--images')
const ids=process.argv.slice(2).filter(arg=>arg!=='--images')
if(!ids.length||ids.length>examples.length)throw Error('用法 node scripts/auto-gallery.mjs 版本ID [其他示例版本ID ...]')
const digest=b=>createHash('sha256').update(b).digest('hex')
const files={},rows=[]
const put=(path,body)=>{
  if(!/^[a-zA-Z0-9_./-]+$/.test(path)||path.includes('..')||path.startsWith('/')||files[path])throw Error('无效或重复路径')
  files[path]=Buffer.isBuffer(body)?body:Buffer.from(body)
}
const input=await Promise.all(ids.map(id=>loadDesign(id)))
const matches=localVersions(input).filter(e=>e.id)
if(matches.length!==ids.length||matches.some(m=>m.parent&&matches.find(e=>e.name===m.parent)?.id!==input.find(v=>v.id===m.id).parent))
  throw Error('仅支持公开示例。每个场景限一个版本，改版需同时提供对应的父版。')
for(const item of matches){
  const v=input.find(d=>d.id===item.id)
  if(v.parsed.source!=='local')throw Error('只接收本地解析的公开需求')
  const {name}=item
  const {zipped,proof}=await bundle(v,{requireNative:true})
  const data=await readFiles(v),view=projectView(v.board,data)
  const dir=name+'/',zip='WishPCB-'+name+'.zip'
  const port=guide(v,data,{archive:zip}).replaceAll('../打开愿板.html','../index.html#'+name)
    .replaceAll('../workspace/'+v.id+'/','').replaceAll('../artifacts/native-'+v.id+'/','')
    .replaceAll('../工程包/'+zip,zip)
  put(dir+'guide.html',port)
  put(dir+zip,zipped)
  const svg={pcb:pcb(v.board,'all','',null,'',view),sch:schematic(v.board,'','',view),
    gnd:pcb(v.board,'bottom','',null,'GND',view),outline:pcb(v.board,'outline','',null,'',view)}
  for(const [key,body] of Object.entries(svg))put(dir+key+'.svg',body)
  for(const path of ['procurement.csv','pinout.csv','mcu-pins.csv','BOM.csv','report.md','fit-check.pdf'])put(dir+path,data[path])
  for(const path of ['schematic.pdf','schematic.png','pcb.png']){
    const b=await readFile(join('artifacts','native-'+v.id,path))
    if(digest(b)!==proof.manufacturing.hashes[path])throw Error('原生图纸已变化')
    put(dir+path,b)
  }
  const docs=[['原理图 PDF','schematic.pdf'],['网络与接线','guide.html'],['装配图','fit-check.pdf'],
    ['排针表','pinout.csv'],['芯片引脚','mcu-pins.csv'],['备料表','procurement.csv'],['BOM','BOM.csv'],['设计报告','report.md']]
  let imageInfo={}
  if(images){
    const {selfTest}=await import('./auto-image.mjs')
    const {packed,manifest,filename,sha256}=await selfTest(v)
    put(dir+filename,packed)
    docs.push(['上电自检包',filename])
    imageInfo={selfTest:{file:dir+filename,manifest,sha256}}
  }
  const art={PCB:'pcb.svg',原理图:'sch.svg',底层地铜:'gnd.svg',圆角板框:'outline.svg','原生 PCB':'pcb.png','原生原理图':'schematic.png'}
  rows.push({...item,...imageInfo,...cardData(v,proof),title:cardTitle(name),download:dir+zip,sha256:digest(zipped),
    files:docs.map(([k,p])=>[k,dir+p]),art:Object.fromEntries(Object.entries(art).map(([k,p])=>[k,dir+p]))})
}
const html=await readFile(new URL('../web/auto.html',import.meta.url),'utf8')
const safe=JSON.stringify({rows,groups}).replaceAll('<','\\u003c').replaceAll('&','\\u0026')
put('index.html',html.replace('<template id="examples"></template>',()=>'<template id="examples">'+safe+'</template>'))
for(const path of ['gallery.css','gallery.js','icon.svg'])put(path,await readFile(new URL('../web/'+path,import.meta.url)))
put('projects.json',JSON.stringify(rows,null,2)+'\n')
const packed=archive(files)
const dest=join('artifacts','WishPCB-Auto-'+digest(packed).slice(0,10))
async function save(path,buf){
  await mkdir(dirname(path),{recursive:true})
  try{await writeFile(path,buf,{flag:'wx'})}
  catch(e){if(e.code!=='EEXIST'||!(await readFile(path)).equals(buf))throw e}
}
for(const [p,b] of Object.entries(files))await save(join(dest,p),b)
await save(dest+'.zip',packed)
console.log(JSON.stringify({folder:dest,file:dest+'.zip',sha256:digest(packed),size:packed.length,designs:rows.length}))
