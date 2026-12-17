import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { readFiles, root } from './store.mjs'
import { archive } from './zip.mjs'
import { readFabrication } from './eda/manufacture.mjs'
import { Conflict } from './planner.mjs'

export async function nativeReport(v, dir = root) {
  try {
    const source = join(dir, '..', 'artifacts', 'native-' + v.id + '.json')
    const r = JSON.parse(await readFile(source, 'utf8'))
    const stamp = await readFile(join(dir, v.id, 'sha256.txt'), 'utf8')
    if (r.id !== v.id || r.hash !== stamp.trim()) return null
    await readFiles(v, dir)
    const {ercCount,drcCount,netsMatch,version,geometryMatch,traceSegments,pinCount,checkedAt} = r
    let manufacturing=r.manufacturing
    if(manufacturing?.ok){
      try{await readFabrication(join(dir,'..','artifacts'),v.id,r)}
      catch{manufacturing={ok:false,detail:'原生生产资料有变化，请重新运行原生检查。'}}
    }
    return {
      ok: r.ok === true && ercCount === 0 && drcCount === 0 && netsMatch === true && geometryMatch === true,
      ercCount,drcCount,netsMatch,version,geometryMatch,traceSegments,pinCount,checkedAt,manufacturing
    }
  } catch { return null }
}

// 工作台、终端和 Skill 从同一份快照导出。严格模式下，不能将预览当成原生验收结果。
export async function bundle(v, {dir=root, requireNative=false}={}) {
  const files=await readFiles(v,dir)
  const proof=await nativeReport(v,dir)
  if(requireNative&&(!proof?.ok||!proof.manufacturing?.ok||!v.checks.every(c=>c.ok)))
    throw new Conflict('缺少与本版本匹配的完整原生检查和制造文件，请先运行原生复验。')
  if(proof)files['native-check.json']=Buffer.from(JSON.stringify({id:v.id,hash:files['sha256.txt'].toString().trim(),...proof},null,2)+'\n')
  if(proof?.ok&&proof.manufacturing?.ok){
    try{Object.assign(files,await readFabrication(join(dir,'..','artifacts'),v.id,proof))}
    catch{throw new Conflict('原生制造资料有变化，请先复验。')}
  }
  if(requireNative&&(!files['native/schematic.png']||!files['native/schematic.pdf']))
    throw new Conflict('原生原理图不完整，请重新检查。')
  return {zipped:archive(files),native:!!(proof?.ok&&proof.manufacturing?.ok),count:Object.keys(files).length,proof}
}
