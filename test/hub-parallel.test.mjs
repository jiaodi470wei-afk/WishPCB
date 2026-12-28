import test from 'node:test'
import assert from 'node:assert/strict'
import {jobCount,withRoutes,evaluateRoute} from '../src/auto/parallel-route.mjs'
import {parseWish} from '../src/intent.mjs'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {families} from '../src/hub/catalog.mjs'
import {interactivePlan} from '../src/drive/job.mjs'
import {Conflict} from '../src/planner.mjs'
import {place} from '../src/stm32/layout.mjs'
import {routeBoard} from '../src/stm32/route.mjs'

const MiB=1048576
test('通信台 · 试排为客户端留出内存和逻辑核，支持降到串行',()=>{
  assert.equal(jobCount(32,8192*MiB,'4'),4)
  assert.equal(jobCount(6,8192*MiB,'4'),3)
  assert.equal(jobCount(8,2200*MiB,'4'),2)
  assert.equal(jobCount(8,1600*MiB,'4'),1)
  assert.equal(jobCount(1,8192*MiB,'3'),1)
  assert.equal(jobCount(8,8192*MiB,'1'),1)
  assert.equal(jobCount(32,8192*MiB,'18'),4)
})

test('通信台 · 并行试排与逐个布线在不同取用次序下连同统计逐项相等',async()=>{
  const {intent}=await parseWish('USB 转 3.3V TTL 115200，四层板，优化布线',{provider:'local'})
  const r=parameters(intent)
  const d=families.find(x=>x.model==='STM32F103C8T6')
  const boards=poses(r).slice(0,3).map(p=>place(hubSpec(r,d,4,{cornerRadiusMm:2},p)))
  assert.equal(boards.length,3)
  const original=structuredClone(boards)
  const route=(b,usePool)=>{
    const board=structuredClone(b),report={}
    if(usePool)evaluateRoute(board,null,report,false)
    else routeBoard(board,null,0,report,false)
    return {board,report}
  }
  const expected=boards.map(b=>route(b,false))
  await withRoutes(boards.slice(0,2),async()=>{
    for(const i of [1,2,0,1])assert.deepEqual(route(boards[i],true),expected[i])
  },2)
  assert.deepEqual(boards,original)
  assert.deepEqual(route(boards[0],true),expected[0])
})
test('通信台 · 不可行的约束仍由规划器拒绝',async()=>{
  const {intent}=await parseWish('USB 转 RS-485 和 RS-232，四层板，优化布线',{provider:'local'})
  await assert.rejects(interactivePlan({...intent,maxWidthMm:44}),Conflict)
})
