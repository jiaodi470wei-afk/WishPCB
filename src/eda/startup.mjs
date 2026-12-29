// Desktop startup is opt-in at the launcher. Never change the editor mode,
// open an empty project, close a session or block local design on a CLI error.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {createHash} from 'node:crypto'
import {homedir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import {probeConnection} from './client.mjs'

async function openDesktop(){
  const desktop=spawn('lceda-pro',[],{detached:true,stdio:'ignore',windowsHide:true})
  await once(desktop,'spawn')
  desktop.unref()
}

// The named pipe acts only as a per-user lock. Windows releases it when its
// owner exits. Launchers started together can all probe, but only one starts EDA.
export async function reserveLaunch(){
  if(process.platform!=='win32')return ()=>{}
  const key=createHash('sha256').update(homedir()).digest('hex').slice(0,20)
  const lock=createServer(socket=>socket.destroy())
  try{
    lock.listen('\\\\.\\pipe\\WishPCB-EDA-'+key)
    await once(lock,'listening')
    return ()=>lock.close()
  }catch(e){
    if(e.code==='EADDRINUSE'||e.code==='EACCES')return null
    throw e
  }
}

export async function prepareDesktop({probe=signal=>probeConnection(undefined,signal),launch=openDesktop,
  reserve=reserveLaunch,pause=wait,log=console.log,timeout=24000}={}){
  const expired={local:false,code:'startup_timeout',detail:'专业版仍在启动。稍后可在工作台重新检测。'}
  const controller=new AbortController(),{signal}=controller
  let release,timer
  async function connect(){
    const lock=await reserve()
    if(signal.aborted){lock?.();return expired}
    release=lock
    let status=await probe(signal)
    if(signal.aborted)return expired
    if(status.code!=='disconnected')return status
    if(lock){
      log('正在启动嘉立创 EDA 专业版…')
      await launch()
    }
    // The bridge can report ONLINE transiently while loading a local profile.
    // Re-read it, never request a mode switch.
    for(let n=0;n<10;n++){
      if(signal.aborted)return expired
      await pause(700,undefined,{signal})
      if(signal.aborted)return expired
      status=await probe(signal)
      if(!['disconnected','online','unknown'].includes(status.code))return status
    }
    return status.code==='disconnected'?expired:status
  }
  try{
    const limit=new Promise(resolve=>{timer=setTimeout(()=>resolve(expired),timeout)})
    return await Promise.race([connect(),limit])
  }catch{
    return {local:false,code:'startup_failed',detail:'无法启动专业版。请检查安装和 CLI 路径。'}
  }finally{
    clearTimeout(timer)
    controller.abort()
    release?.()
  }
}
