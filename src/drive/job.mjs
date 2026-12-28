import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads'
import {freshHubJob} from '../hub/plan.mjs'
import {plan,Conflict} from '../planner.mjs'

// One routing job per active HTTP request. The server already serializes
// design mutations. Keep navigation, download and inspection responsive
// while the solver evaluates multiple pin maps and stacks.
export async function interactivePlan(intent,base){
  if(!intent.drive&&!base?.spec?.drive&&!intent.surface&&!base?.spec?.surface&&!intent.hub&&!base?.spec?.hub)return plan(intent,base)
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{motionJob:true,intent,base},execArgv:[]})
    worker.once('message',m=>m.error?reject(new Conflict(m.error,m.checks)):resolve(m.result))
    worker.once('error',reject)
    worker.once('exit',()=>reject(new Error('试排结束前没有返回结果。')))
  })
}

if(!isMainThread&&workerData?.motionJob){
  try{
    const {intent,base}=workerData
    const run=()=>plan(intent,base)
    const result=intent.hub&&!base?await freshHubJob(intent,run):run()
    parentPort.postMessage({result})
  }catch(e){
    if(!(e instanceof Conflict))throw e
    parentPort.postMessage({error:e.message,checks:e.checks})
  }
}
