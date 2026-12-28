// Rebuild only the software against already verified boards. Never call the
// EDA or replace any existing workspace, qualification, image, or CAM file.
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {loadDesign,readFiles} from '../src/store.mjs'
import {nativeReport} from '../src/bundle.mjs'
import {releaseFiles} from '../src/hub/release.mjs'
import {buildForWorkspace} from './auto-image.mjs'
import {option,saved,home} from './hub-qualify.mjs'
import {digest,verifyImage} from './hub-audit.mjs'

async function put(path,body){
  try{await writeFile(path,body,{flag:'wx'})}
  catch(e){
    if(e.code!=='EEXIST')throw e
    assert.ok((await readFile(path)).equals(Buffer.from(body)),'输出已有不同记录，另选空目录。')
  }
}
export async function rebuild(folder,release,key){
  assert.ok(Number.isInteger(key)&&key>0&&key<=575)
  assert.notEqual(resolve(folder),resolve(release))
  const dir=join(folder,'workspace'),state=await saved(join(folder,'info',key+'.json'))
  const old=await readFile(join(folder,'images',key+'.zip'))
  assert.equal((await saved(join(folder,'runs',key+'.json'))).id,state.id)
  const v=await loadDesign(state.id,dir),files=await readFiles(v,dir)
  const proof=await nativeReport(v,dir)
  assert.ok(proof?.ok&&proof.manufacturing?.ok)
  assert.deepEqual(proof,{id:v.id,...state.proof})
  verifyImage(v,files,proof,{packed:old,sha256:digest(old),manifest:state.manifest})
  assert.ok(state.filename.endsWith('-'+digest(old).slice(0,12)+'.zip'))
  const image=await buildForWorkspace(v,dir),deployed=releaseFiles(v,files)
  verifyImage(v,deployed,proof,image)
  if(!deployed['firmware-release.json'])assert.equal(image.sha256,digest(old))
  const info={id:v.id,baseline:digest(old),sha256:image.sha256,manifest:image.manifest,filename:image.filename}
  for(const name of ['info','images'])await mkdir(join(release,name),{recursive:true})
  await put(join(release,'images',key+'.zip'),image.packed)
  await put(join(release,'info',key+'.json'),JSON.stringify(info,null,2)+'\n')
  return info
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const folder=resolve(option('root',home))
  assert.ok(option('release'),'请用 --release=目录 指定独立的复编目录。')
  const release=resolve(option('release'))
  const first=Number(option('from','1')),last=Number(option('through','575'))
  assert.ok(Number.isInteger(first)&&Number.isInteger(last)&&first>=1&&last<=575&&first<=last)
  for(let i=first;i<=last;i++){
    const out=await rebuild(folder,release,i)
    console.log(i,out.id,out.manifest.flashBytes,out.sha256)
  }
}
