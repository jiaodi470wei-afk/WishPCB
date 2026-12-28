// Speculatively route independent NEW communication layouts. This pool runs
// inside a planning worker. Only that worker can use these in-memory results,
// in the original selection order and after checking the complete input board.
// No files, EDA sessions, user models or previous-project copper enter the pool.
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads'
import {AsyncLocalStorage} from 'node:async_hooks'
import {availableParallelism,freemem} from 'node:os'
import {isDeepStrictEqual as same} from 'node:util'
import {routeBoard} from '../stm32/route.mjs'
const scope=new AsyncLocalStorage()
export function jobCount(cores=availableParallelism(),bytes=freemem(),option=process.env.WISH_ROUTE_WORKERS){
  const cap=/^[1-4]$/.test(option)?Number(option):4
  // Leave headroom for the EDA client, browser and interactive apps.
  return Math.max(1,Math.min(cap,Math.floor(cores/2),Math.floor((bytes/1048576-1350)/400)))
}
export function evaluateRoute(board,old,report,refine){
  if(!old&&!refine){
    const rows=scope.getStore()
    if(rows){
      const key=JSON.stringify(board)
      const hit=rows.get(key)
      if(hit&&same(hit.before,board)){
        rows.delete(key)
        const {result}=hit
        Object.assign(report,result.report)
        if(result.error)throw Error(result.error)
        board.traces=result.traces
        board.vias=result.vias
        return board
      }
    }
  }
  return routeBoard(board,old,0,report,refine)
}
if(!isMainThread&&workerData?.hubTrial){
  parentPort.on('message',({index,board})=>{
    const report={}
    try{
      routeBoard(board,null,0,report,false)
      parentPort.postMessage({index,report,traces:board.traces,vias:board.vias})
    }catch(e){parentPort.postMessage({index,report,error:e.message})}
  })
}
export async function withRoutes(boards,run,count=jobCount()){
  const n=Math.min(boards.length,count)
  if(n<2)return run()
  let next=0
  const cache=new Map(),pool=[]
  const lane=()=>new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{hubTrial:true},execArgv:[]})
    pool.push(worker)
    let current
    const step=()=>{
      if(next>=boards.length){resolve();return}
      current=next++
      worker.postMessage({index:current,board:boards[current]})
    }
    worker.on('message',result=>{
      if(result.index!==current){reject(Error('试排结果次序异常'));return}
      const before=boards[current]
      cache.set(JSON.stringify(before),{before,result})
      step()
    })
    worker.once('error',reject)
    worker.once('exit',()=>reject(Error('并行布线工作进程提前退出')))
    step()
  })
  try{
    await Promise.all(Array.from({length:n},lane))
  }catch{
    // An interrupted pool is no reason to skip validation or lose a design.
    cache.clear()
  }finally{
    await Promise.allSettled(pool.map(worker=>worker.terminate()))
  }
  return scope.run(cache,run)
}
