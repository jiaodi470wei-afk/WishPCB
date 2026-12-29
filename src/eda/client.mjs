import { execFile } from 'node:child_process'
import { AsyncLocalStorage } from 'node:async_hooks'
import { promisify } from 'node:util'
import { join, dirname, basename, isAbsolute, parse, relative, resolve } from 'node:path'
import { realpath, mkdir, mkdtemp, writeFile, stat } from 'node:fs/promises'
import { inspectEditor } from './native.mjs'
import { buildEda } from './index.mjs'

const exec = promisify(execFile)
const slash = path => path.replaceAll('\\', '/')
const cliOptions = { windowsHide: true, timeout: 95000, maxBuffer: 12 * 1024 * 1024 }

// 仅供串行批处理显式启用。作用域内只记住根目录和版本，不保存会话或工程。
const directories = new AsyncLocalStorage()
export async function withEdaDirectoryCache(work) {
  const batch = {}
  try { return await directories.run(batch, work) }
  finally { batch.closed = true; batch.entry = undefined }
}

export function call(...args) {
  return runCli(args)
}

async function runCli(args, signal) {
  // The invoke deadline must always expire before the wrapper's deadline.
  const index=args.indexOf('--timeout')
  const deadline=args[0]==='invoke'&&index>0?Number(args[index+1]):0
  const limits=Number.isSafeInteger(deadline)&&deadline>80000
    ?{...cliOptions,timeout:deadline+20000,maxBuffer:32*1024*1024}:cliOptions
  let stdout
  try {
    stdout = (await exec('lceda-pro', args, {...limits,signal})).stdout
  } catch (e) {
    if (!e.stdout) throw new Error('请检查 lceda-pro 的安装路径和运行状态')
    stdout = e.stdout
  }
  const { ok, value, error } = JSON.parse(stdout)
  if (!ok) throw new Error(error?.message || 'EDA 命令失败')
  return value
}

// 仅在客户端已连接时查询模式。断开时直接调用 mode query 可能启动后台服务。
// 这里不打开会话，不读取工程目录，也不向前端返回本机路径或端点。
export async function probeConnection(cli=call,signal) {
  if(signal&&cli===call)cli=(...args)=>runCli(args,signal)
  const issue=(code,label,detail)=>{
    const batch=directories.getStore()
    if(batch)batch.entry=undefined
    return {local:false,code,label,detail}
  }
  let doctor
  try { doctor=await cli('doctor') }
  catch { return issue('unavailable','CLI 不可用','找不到可用的 lceda-pro 命令。请检查专业版安装目录与 PATH。') }
  if(doctor?.connected!==true)
    return issue('disconnected','未连接','请先启动嘉立创 EDA 专业版，进入半离线或全离线模式后再检测。')
  if(doctor.versionMatch!==true)
    return issue('mismatch','版本不匹配','请确认使用的 CLI 与已启动的嘉立创 EDA 专业版版本一致。')
  let mode
  try { mode=(await cli('mode','query'))?.mode } catch { /* 使用下方可公开的简短提示 */ }
  if(mode==='ONLINE')
    return issue('online','全在线模式','当前为全在线模式，无法访问本地工程。请在专业版切换至半离线或全离线模式。若刚启动，请等待加载完成后重试。')
  if(mode!=='HALF_OFFLINE'&&mode!=='OFFLINE')
    return issue('unknown','模式未知','未读到专业版的运行模式。请等待客户端加载完成后重试。')
  return {local:true,code:mode==='HALF_OFFLINE'?'half_offline':'offline',
    label:mode==='HALF_OFFLINE'?'半离线模式':'全离线模式',
    detail:'客户端已连接，CLI 版本匹配。打开副本和原生检查还需本地工程目录与外部交互权限。'}
}

function invokeEditor(cli,sessionId,args) {
  return cli('invoke','--session',String(sessionId),'--args',JSON.stringify(args),
    '--timeout',args.manufacturing?'230000':args.rebuildOnly?'175000':args.path&&!args.viewOnly?'150000':'80000','--code','return await (' + inspectEditor.toString() + ')(eda, __CLI__.args)')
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
    return await invokeEditor(call,sessionId,{...args,sessionPathVerified})
  } finally {
    if (await own()) {
      const result = await call('session', 'close', '--session', String(sessionId), '--destroy', 'true')
      if (result.status !== 'closed') throw new Error('验证窗口未关闭')
    }
  }
}

const absolutePath = path => typeof path === 'string' && isAbsolute(path) &&
  (process.platform !== 'win32' || parse(path).root.length >= 3)

async function locateDirectory(cli, session, canonical, batch) {
  const cached = batch?.entry
  if (batch) batch.entry = undefined
  const doctor = await cli('doctor')
  if (!doctor.connected || !doctor.versionMatch) throw new Error('请启动与 CLI 同版本的嘉立创 EDA 专业版')
  const version = doctor.bridgeVersion
  const reuse = version && cached?.version === version
  const roots = reuse ? [cached.root] : await session()
  const root = roots?.[0]
  if (typeof root !== 'string' || !isAbsolute(root) || (batch && (!Array.isArray(roots) || !absolutePath(root))))
    throw new Error('未取得本地工程目录')
  const base = await canonical(root)
  if (reuse && cached.base !== base) throw new Error('本地工程目录的实际路径已变化')
  return { root, base, version }
}

export async function clientDirectory() {
  const { base, version } = await locateDirectory(call, inspect, realpath)
  return { base, version }
}

// 只在成功回读后才允许下次沿用。始终重新检查连接、版本和目录映射，
// 并由每个独立的隐藏会话在操作画布前核对编辑器实际配置的第一根目录。
export async function withValidationDirectory(work, {cli=call, session=inspect, canonical=realpath}={}) {
  const batch = directories.getStore()
  if (!batch) {
    const {base,version} = await locateDirectory(cli,session,canonical)
    return work({base,version,inspect:session})
  }
  if (batch.closed) throw new Error('工程目录批次已结束')
  try {
    const entry = await locateDirectory(cli,session,canonical,batch)
    const {base,version,root} = entry
    if (!(await stat(base)).isDirectory()) throw new Error('本地工程目录不可用')
    let checked = false
    const check = async args => {
      checked = false
      if (batch.closed) throw new Error('工程目录批次已结束')
      if (!absolutePath(args.path) || await canonical(root) !== base)
        throw new Error('本地工程目录的实际路径已变化')
      const path = await canonical(args.path)
      const child = relative(base,path)
      if (!child || child.startsWith('..') || isAbsolute(child) || path !== resolve(args.path))
        throw new Error('验证副本路径已变化')
      const result = await session({...args,expectedRoot:slash(root)})
      if (await canonical(root) !== base) throw new Error('本地工程目录的实际路径已变化')
      checked = true
      return result
    }
    const result = await work({base,version,inspect:check,absolutePath})
    if (checked && !batch.closed) batch.entry = entry
    return result
  } catch (error) {
    batch.entry = undefined
    throw error
  }
}

// 用户在工作台点击打开时保留一份独立编辑副本，绝不把不可变快照交给双向同步窗口。
export async function openEditable(v,files,{directory=clientDirectory,cli=call}={}) {
  if(!/^v[1-9][0-9]{0,5}-[0-9a-f]{12}$/.test(v.id))throw new Error('工程编号无效')
  const name='WishPCB/WishPCB.eprj3'
  const {profile}=JSON.parse(files[name])
  const [sheet]=Object.keys(profile.sheets),[pcb]=Object.keys(profile.pcbs)
  if(!sheet||!pcb)throw new Error('工程缺少原理图或 PCB')
  const {base}=await directory()
  const previous=await cli('session','list')
  const folder=await mkdtemp(join(base,'WishPCB-'+v.id+'-'))
  for(const file of Object.keys(buildEda(v.board))){
    const path=join(folder,file)
    await mkdir(dirname(path),{recursive:true})
    await writeFile(path,files[file],{flag:'wx'})
  }
  const project=slash(join(folder,name))
  const session=await cli('open','--path',project,'--headless','false')
  if(!session.sessionId||session.headless!==false||slash(session.path)!==project)
    throw new Error('未能确认编辑副本已打开')
  // 可见窗口交给用户。只在本次新建、路径相符的窗口打开图页，失败时保留副本供手动打开。
  const copy={folder:basename(folder),name,tabsReady:false}
  if(previous.some(s=>s.sessionId===session.sessionId))return copy
  try{
    const current=(await cli('session','list')).find(s=>s.sessionId===session.sessionId)
    if(current?.origin!=='cli'||current.status!=='alive'||current.headless!==false||
      !current.path||slash(current.path)!==project)return copy
    const view=await invokeEditor(cli,session.sessionId,{
      path:project,sessionPathVerified:true,sheet,pcb,viewOnly:true
    })
    copy.tabsReady=view?.sheet===sheet&&view?.pcb===pcb
  }catch{ /* 已创建独立副本，不能将图页加载失败误报成工程未创建。 */ }
  return copy
}
