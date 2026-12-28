// Re-solve each natural request in a worker. Only after comparing the complete
// geometry, reapply that project's own native fill to compare all source files.
// This is a determinism check. It does not create any new native evidence.
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {parseWish} from '../src/intent.mjs'
import {loadDesign,readFiles,root} from '../src/store.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {prepareGround} from '../src/eda/ground.mjs'
import {interactivePlan} from '../src/drive/job.mjs'
import {caseNames,caseText,home,option,saved} from './hub-qualify.mjs'
import {parentOf} from './hub-cases.mjs'
import {expanded,complete} from './hub-variants.mjs'

const normalized=value=>JSON.parse(JSON.stringify(value))
export async function replay(key,dir,id,base=null){
  const v=await loadDesign(id,dir)
  const prompt=caseText[key]??complete().find(t=>t.id===key)?.prompt
  assert.equal(v.prompt,prompt)
  assert.equal(v.parent,base?.id??null)
  const {intent}=await parseWish(prompt,{prior:base?.spec,isRevision:!!base,provider:'local'})
  assert.deepEqual(intent,v.parsed.intent)
  const p=await interactivePlan(intent,base)
  for(const field of ['spec','board','bom','checks'])
    assert.deepEqual(normalized(p[field]),v[field],key+' 复算差异 '+field)
  assert.deepEqual(normalized(p.selection.routing),v.selection.routing,key+' 布线统计不同')
  const priorFiles=await readFiles(v,dir)
  const files=buildEda(p.board)
  const copper=await prepareGround(p.board,files,{previous:v,priorFiles,enabled:false})
  assert.ok(copper.filled&&copper.source==='identical-geometry')
  for(const [path,data] of Object.entries(files))
    assert.equal(createHash('sha256').update(data).digest('hex'),v.files[path],key+' 原生源文件不同 '+path)
  return {v,report:{key,mcu:p.spec.mcu,layers:p.spec.layerCount,parts:p.board.components.length,
    mm:p.selection.routing.length,files:Object.keys(files).length,
    trials:p.selection.stack.trials?.map(t=>[t.count,t.q?.length??null])}}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const folder=resolve(option('root',home))
  const ids=option('ids')?await saved(option('ids')):null
  if(option('ids'))assert.ok(ids,'找不到工程版本表')
  const keys=process.argv.includes('--complete')?complete().map(t=>t.id):
    process.argv.includes('--highz')?complete().slice(293,467).map(t=>t.id):
    process.argv.includes('--mixed')?complete().slice(467).map(t=>t.id):
    process.argv.includes('--expanded')?expanded().map(t=>t.id):
    process.argv.includes('--matrix')?expanded().slice(0,111).map(t=>t.id):caseNames
  // Bound expensive, independent matrix jobs without skipping a parent revision.
  const from=Number(option('from',1)), through=Number(option('through',keys.length))
  if(option('from')!==undefined||option('through')!==undefined){
    assert.ok(process.argv.includes('--complete'),'分段复算只适用于 --complete')
    assert.ok(Number.isInteger(from)&&Number.isInteger(through)&&1<=from&&from<=through&&through<=keys.length,'复算编号范围无效')
  }
  const bases=new Map()
  for(const key of keys.slice(from-1,through)){
    const workspace=ids&&typeof key==='string'
    const id=workspace?ids[key]:(await saved(join(folder,'runs',key+'.json')))?.id
    assert.ok(id,'未找到工程 '+key)
    const {v,report}=await replay(key,workspace?root:join(folder,'workspace'),id,bases.get(parentOf[key])??null)
    if(Object.values(parentOf).includes(key))bases.set(key,v)
    console.log(JSON.stringify(report))
  }
}
