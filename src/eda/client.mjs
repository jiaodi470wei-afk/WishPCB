import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, dirname, basename, isAbsolute } from 'node:path'
import { realpath, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { inspectEditor } from './native.mjs'
import { buildEda } from './index.mjs'

const exec = promisify(execFile)
const slash = path => path.replaceAll('\\', '/')
const cliOptions = { windowsHide: true, timeout: 95000, maxBuffer: 4 * 1024 * 1024 }

export async function call(...args) {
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
export async function inspect(args = {}) {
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

export async function clientDirectory() {
  const doctor = await call('doctor')
  if (!doctor.connected || !doctor.versionMatch) throw new Error('请启动与 CLI 同版本的嘉立创 EDA 专业版')
  const roots = await inspect()
  if (!roots?.[0] || !isAbsolute(roots[0])) throw new Error('未取得本地工程目录')
  return { base:await realpath(roots[0]), version:doctor.bridgeVersion }
}

// 用户在工作台点击打开时保留一份独立编辑副本，绝不把不可变快照交给双向同步窗口。
export async function openEditable(v,files,{directory=clientDirectory,cli=call}={}) {
  if(!/^v[1-9][0-9]{0,5}-[0-9a-f]{12}$/.test(v.id))throw new Error('工程编号无效')
  const {base}=await directory()
  const folder=await mkdtemp(join(base,'WishPCB-'+v.id+'-'))
  for(const name of Object.keys(buildEda(v.board))){
    const path=join(folder,name)
    await mkdir(dirname(path),{recursive:true})
    await writeFile(path,files[name],{flag:'wx'})
  }
  const project=slash(join(folder,'WishPCB/WishPCB.eprj3'))
  const session=await cli('open','--path',project,'--headless','false')
  if(!session.sessionId||session.headless!==false||slash(session.path)!==project)
    throw new Error('未能确认编辑副本已打开')
  return {folder:basename(folder),name:'WishPCB/WishPCB.eprj3'}
}
