import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, dirname, basename, isAbsolute, relative, resolve } from 'node:path'
import { realpath, mkdir, mkdtemp, rmdir, unlink, writeFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createBoard } from '../src/board.mjs'
import { plan } from '../src/planner.mjs'
import { loadDesign, readFiles, root } from '../src/store.mjs'
import { buildEda } from '../src/eda/index.mjs'
import { inspectEditor, evaluateNative } from '../src/eda/native.mjs'
import { storeFabrication } from '../src/eda/manufacture.mjs'
import { verifyEda } from '../src/eda/verify.mjs'

const exec = promisify(execFile)
const slash = path => path.replaceAll('\\', '/')
const cliOptions = { windowsHide: true, timeout: 95000, maxBuffer: 4 * 1024 * 1024 }

async function call(...args) {
  let stdout
  try {
    stdout = (await exec('lceda-pro', args, cliOptions)).stdout
  } catch (e) {
    if (!e.stdout) throw new Error('请检查 lceda-pro 的安装路径和运行状态')
    stdout = e.stdout
  }
  const { ok, value, error } = JSON.parse(stdout)
  if (!ok) throw new Error(error?.message || 'EDA 命令失败')
  return value
}

// 以会话编号、来源和隐藏标志确定归属，绝不复用或关闭已存在的编辑器。
async function inspect(args = {}) {
  const old = await call('session', 'list')
  const pathArgs = args.path ? ['--path', args.path] : []
  const { sessionId, headless } = await call('open', ...pathArgs, '--headless', 'true')
  if (!sessionId || !headless || old.some(s => s.sessionId === sessionId)) throw new Error('未取得独立隐藏会话')
  const own = async () => (await call('session', 'list')).find(s =>
    s.sessionId === sessionId && s.origin === 'cli' && s.headless && s.status === 'alive')
  try {
    const session = await own()
    if (!session || (session.path && slash(session.path) !== args.path)) throw new Error('验证窗口归属不符')
    const sessionPathVerified = !!session.path && slash(session.path) === args.path
    return await call('invoke', '--session', String(sessionId), '--args', JSON.stringify({...args,sessionPathVerified}),
      '--timeout', '80000', '--code', 'return await (' + inspectEditor.toString() + ')(eda, __CLI__.args)')
  } finally {
    if (await own()) {
      const result = await call('session', 'close', '--session', String(sessionId), '--destroy', 'true')
      if (result.status !== 'closed') throw new Error('验证窗口未关闭')
    }
  }
}

async function verify({ board, files, id, hash }, parent, version) {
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
      manufacturing: !!hash,
      sheet: Object.keys(profile.sheets)[0], pcb: Object.keys(profile.pcbs)[0],
    })
    const report={ id, hash, version, ...evaluateNative(board, result) }
    if(hash&&report.ok){
      try{ report.manufacturing=await storeFabrication(resolve('artifacts'),id,board,result.outputs) }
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

async function inputs(ids) {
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
    const v = await loadDesign(id)
    const files = await readFiles(v)
    const hash = (await readFile(join(root, id, 'sha256.txt'), 'utf8')).trim()
    if (hash !== createHash('sha256').update(files['design.json']).digest('hex')) throw new Error('快照校验失败')
    return { id, board: v.board, files, hash }
  }))
}

async function main() {
  const designs = await inputs(process.argv.slice(2))
  const doctor = await call('doctor')
  if (!doctor.connected || !doctor.versionMatch) throw new Error('请启动与 CLI 同版本的嘉立创 EDA 专业版')
  const roots = await inspect()
  if (!roots?.[0] || !isAbsolute(roots[0])) throw new Error('未取得本地工程目录')
  const base = await realpath(roots[0])
  const parent = await realpath(process.env.WISH_EDA_SCRATCH || base)
  const child = relative(base, parent)
  if (child.startsWith('..') || isAbsolute(child)) throw new Error('验证目录需位于第一个本地工程目录内')
  for (const design of designs) {
    const report = await verify(design, parent, doctor.bridgeVersion)
    const data = JSON.stringify(report, null, 2) + '\n'
    if (report.hash) {
      await mkdir(resolve('artifacts'), { recursive: true })
      await writeFile(resolve('artifacts', 'native-' + design.id + '.json'), data)
    }
    console.log(data)
    if (!report.ok) process.exitCode = 1
  }
}

main().catch(e => {
  console.error('原生验证未完成。' + e.message)
  process.exitCode = 1
})
