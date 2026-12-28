// A reproducible native run. Every entry gets a new project in an isolated
// workspace. Resume only if the saved prompt, design, files and native proof match.
import assert from 'node:assert/strict'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {generate,loadDesign,readFiles} from '../src/store.mjs'
import {nativeReport} from '../src/bundle.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {checkDesign} from '../src/planner.mjs'
import {checkFab} from '../src/fab.mjs'
import {verifySaved} from './verify-native.mjs'
import {withEdaDirectoryCache} from '../src/eda/client.mjs'
import {buildForWorkspace} from './auto-image.mjs'
import {inspect} from './hub-matrix.mjs'
import {complete,expectations} from './hub-variants.mjs'
import {primary,requests,enclosures,panelChanges,stations,parentOf} from './hub-cases.mjs'

export const caseNames=['main',...Object.keys(requests),...Object.keys(enclosures),...Object.keys(panelChanges),...Object.keys(stations)]
export const caseText={main:primary,...requests,...enclosures,...panelChanges,...stations}
export const home=resolve('.scratch','hub-20')
export const option=(name,def)=>process.argv.find(a=>a.startsWith('--'+name+'='))?.slice(name.length+3)??def
const json=x=>JSON.stringify(x,null,2)+'\n'
export async function saved(file){
  try{return JSON.parse(await readFile(file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
}
export async function inspectVersion(v,dir,prompt,parent=null){
  assert.equal(v.prompt,prompt)
  assert.equal(v.parent,parent?.id??null)
  assert.equal(v.spec.hub.io.length,v.spec.requirements.links.length)
  const {intent}=await parseWish(prompt,{prior:parent?.spec,isRevision:!!parent,provider:'local'})
  assert.deepEqual(v.parsed.intent,intent)
  validateReply(v.parsed.intent,v.prompt,!!parent,parent?.spec)
  assert.ok(v.eda?.ok&&v.copper?.filled)
  await readFiles(v,dir)
  assert.deepEqual([...v.checks,...checkDesign(v.board,v.spec,parent?.board),...checkFab(v.board)].filter(k=>!k.ok),[])
  assert.ok(v.board.components.every(c=>/^C\d+$/.test(c.source.lcsc)))
}
export async function runOne(folder,key,test=null){
  const dir=join(folder,'workspace'),stamp=join(folder,'runs',key+'.json')
  const prompt=test?test.prompt:caseText[key]
  const parent=parentOf[key]?await loadDesign((await saved(join(folder,'runs',parentOf[key]+'.json'))).id,dir):null
  const started=await saved(stamp)
  const v=started?await loadDesign(started.id,dir):await generate({prompt,parent:parent?.id??null},{dir})
  if(!started)await writeFile(stamp,json({id:v.id}),{flag:'wx'})
  await inspectVersion(v,dir,prompt,parent)
  const row=test?inspect(test,v):undefined
  if(row)assert.deepEqual(row.schemes,expectations(test))
  let proof=await nativeReport(v,dir)
  if(!proof?.ok||!proof.manufacturing?.ok){
    await verifySaved([v.id],dir)
    proof=await nativeReport(v,dir)
  }
  assert.ok(proof?.ok&&proof.manufacturing?.ok,key+' 原生检查或生产资料不完整。')
  const {manifest,filename,packed}=await buildForWorkspace(v,dir)
  await writeFile(join(folder,'images',key+'.zip'),packed)
  const out={id:v.id,row,proof,manifest,filename}
  await writeFile(join(folder,'info',key+'.json'),json(out))
  return out
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const folder=resolve(option('root',home))
  const all=process.argv.includes('--all')
  const one=Number(option('one',0))
  const tasks=[
    ...(all||process.argv.includes('--cases')?caseNames.map(k=>[k]):[]),
    ...complete().filter(t=>all||t.id===one||
        process.argv.includes('--matrix')&&t.id<=111||
        process.argv.includes('--extra')&&t.id>111&&t.id<=293||
        process.argv.includes('--expanded')&&t.id<=293||
        process.argv.includes('--highz')&&t.id>293&&t.id<=467||
        process.argv.includes('--mixed')&&t.id>467).map(t=>[String(t.id),t])
  ]
  if(!tasks.length)throw Error('请指定 --cases、--one=1 至 575、--matrix、--extra、--expanded、--highz、--mixed 或 --all。需要本机专业版和 WISH_ARM_BIN。')
  for(const k of ['runs','info','images'])await mkdir(join(folder,k),{recursive:true})
  const run=async()=>{
    for(const [key,test]of tasks){
      const {id,proof,manifest}=await runOne(folder,key,test)
      console.log(key,id,proof.version,proof.ercCount,proof.drcCount,manifest.mcu,manifest.flashBytes)
    }
  }
  if(process.argv.includes('--reuse-directory'))await withEdaDirectoryCache(run)
  else await run()
}
