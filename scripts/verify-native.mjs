import {pathToFileURL} from 'node:url'
import { withValidationDirectory } from '../src/eda/client.mjs'
import { join, dirname, basename, isAbsolute, relative, resolve } from 'node:path'
import { realpath, mkdir, mkdtemp, rmdir, unlink, writeFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createBoard } from '../src/board.mjs'
import { plan } from '../src/planner.mjs'
import { loadDesign, readFiles, root } from '../src/store.mjs'
import { buildEda } from '../src/eda/index.mjs'
import { evaluateNative } from '../src/eda/native.mjs'
import { storeFabrication } from '../src/eda/manufacture.mjs'
import { verifyEda } from '../src/eda/verify.mjs'
import { prepareGround } from '../src/eda/ground.mjs'

const slash = path => path.replaceAll('\\', '/')

async function verify({ board, files, id, hash }, parent, {version,inspect}, output=resolve('artifacts')) {
  if(!hash&&board.ground)await prepareGround(board,files)
  const folder = await mkdtemp(join(parent, 'WishPCB-validation-'))
  const written = []
  try {
    for (const name of Object.keys(buildEda(board))) {
      const path = join(folder, name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, files[name], { flag: 'wx' })
      written.push(path)
    }
    const checked = await verifyEda(folder)
    if (!checked.ok) throw new Error(checked.detail)
    const { profile } = JSON.parse(files['WishPCB/WishPCB.eprj3'])
    const result = await inspect({
      path: slash(join(folder, 'WishPCB/WishPCB.eprj3')),
      manufacturing: !!hash, ground:!!board.ground,multilayer:!!board.stackup,
      sheet: Object.keys(profile.sheets)[0], pcb: Object.keys(profile.pcbs)[0],
    })
    const report={ id, hash, version, ...evaluateNative(board, result) }
    if(hash&&report.ok){
      try{ report.manufacturing=await storeFabrication(output,id,board,result.outputs) }
      catch(e){report.manufacturing={ok:false,detail:e.code?'原生资料缺失、格式异常或写入失败':e.message}}
    }
    return report
  } finally {
    // 仅移除本次写入的文件。目录若含其他内容，保留并报错。
    const dir = await realpath(folder)
    if (dirname(dir) !== parent || dir !== folder || !/^WishPCB-validation-[\w-]{6}$/.test(basename(dir)))
      throw new Error('验证目录已变化，未清理')
    for (const path of written) {
      // 编辑器可能重写清单的末尾换行。
      const source = files[slash(relative(folder, path))].toString().trimEnd()
      if (await realpath(path) !== path || source !== (await readFile(path, 'utf8')).trimEnd())
        throw new Error('临时文件有变化，已保留验证目录')
    }
    const directories = new Set([dir])
    for (const path of written) {
      await unlink(path)
      for (let d = dirname(path); d !== dir; d = dirname(d)) directories.add(d)
    }
    for (const d of [...directories].sort((a, b) => b.length - a.length)) await rmdir(d)
  }
}

async function inputs(ids,dir=root) {
  if (ids.length === 1 && ids[0] === '--matrix') {
    const first = plan({ controller: 'esp32c3', temperature: true })
    const added = plan({ light: true, clock: true, led: true, button: true }, first)
    return [
      ['passive-bus', plan({ controller: 'passive', light: true, motion: true, clock: true })],
      ['xiao-controls', plan({ controller: 'xiao', temperature: true, light: true, led: true, button: true })],
      ['esp32c3-removed-j2', plan({ light: false }, added)],
    ].map(([id, { board }]) => ({ id, board, files: buildEda(board) }))
  }
  if (!ids.length) return [false, true].map(light => {
    const board = createBoard({ light })
    return { board, files: buildEda(board), id: light ? 'demo-light' : 'demo-base' }
  })
  return Promise.all(ids.map(async id => {
    const v = await loadDesign(id,dir)
    const files = await readFiles(v,dir)
    const hash = (await readFile(join(dir, id, 'sha256.txt'), 'utf8')).trim()
    if (hash !== createHash('sha256').update(files['design.json']).digest('hex')) throw new Error('快照校验失败')
    return { id, board: v.board, files, hash }
  }))
}

export async function verifySaved(ids,dir=root,emit=()=>{}) {
  const designs = await inputs(ids,dir)
  return withValidationDirectory(directory=>verifyAll(designs,dir,emit,directory))
}

async function verifyAll(designs,dir,emit,directory) {
  const output=resolve(dir,'..','artifacts'),results=[]
  const {base} = directory
  const scratch = process.env.WISH_EDA_SCRATCH || base
  if (directory.absolutePath && !directory.absolutePath(scratch)) throw new Error('验证目录必须为绝对路径')
  const parent = await realpath(scratch)
  const child = relative(base, parent)
  if (child.startsWith('..') || isAbsolute(child)) throw new Error('验证目录需位于第一个本地工程目录内')
  for (const design of designs) {
    const report = await verify(design, parent, directory, output)
    const data = JSON.stringify(report, null, 2) + '\n'
    if (report.hash) {
      await mkdir(output, { recursive: true })
      await writeFile(resolve(output, 'native-' + design.id + '.json'), data)
    }
    results.push(report)
    emit(report,data)
  }
  return results
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
verifySaved(process.argv.slice(2),root,(report,data)=>{
  console.log(data)
  if (!report.ok || (report.hash&&!report.manufacturing?.ok)) process.exitCode = 1
}).catch(e => {
  console.error('原生验证未完成。' + e.message)
  process.exitCode = 1
})
