import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareDesktop,reserveLaunch} from '../src/eda/startup.mjs'
import {probeConnection} from '../src/eda/client.mjs'

function client(...modes){
  let starts=0,checks=0
  const calls=[]
  const cli=async(cmd,sub)=>{
    calls.push([cmd,sub])
    if(cmd==='doctor'){
      checks++
      if(modes[0]==='missing')throw Error('missing')
      if(modes[0]==='down'){modes.shift();return {connected:false}}
      return {connected:true,versionMatch:modes[0]!=='mismatch'}
    }
    assert.deepEqual([cmd,sub],['mode','query'])
    return {mode:modes.shift()}
  }
  return {run:overrides=>prepareDesktop({reserve:async()=>()=>{},probe:()=>probeConnection(cli),pause:async()=>{},
    launch:async()=>{starts++},log:()=>{},...overrides}),counts:()=>[starts,checks],calls}
}
test('新建 · 仅在专业版未运行时启动一次，等待本地配置加载',async()=>{
  const c=client('down','down','ONLINE','HALF_OFFLINE')
  const status=await c.run()
  assert.equal(status.local,true)
  assert.equal(status.code,'half_offline')
  assert.deepEqual(c.counts(),[1,4])
  assert.deepEqual(c.calls.filter(([cmd])=>cmd!=='doctor'),[['mode','query'],['mode','query']])
})
test('新建 · 复用已连接的编辑器，版本不符、全在线或缺失 CLI 均不另起程序',async()=>{
  for(const [mode,code] of [['OFFLINE','offline'],['HALF_OFFLINE','half_offline'],['ONLINE','online'],
    ['missing','unavailable'],['mismatch','mismatch'],['other','unknown']]){
    const c=client(mode)
    assert.equal((await c.run()).code,code)
    assert.deepEqual(c.counts(),[0,1])
  }
})
test('新建 · 桌面进程启动失败或响应超时均回到本地工作台',async()=>{
  const c=client(...Array(12).fill('down'))
  assert.equal((await c.run()).code,'startup_timeout')
  assert.deepEqual(c.counts(),[1,11])
  const failed=client('down')
  assert.equal((await failed.run({launch:async()=>{throw Error('permission')}})).code,'startup_failed')
  const stalled=client('OFFLINE')
  assert.equal((await stalled.run({probe:()=>new Promise(()=>{}),timeout:20})).code,'startup_timeout')
  assert.deepEqual(stalled.counts(),[0,0])
})
test('新建 · 启动或轮询卡住都按统一超时释放占用，超时的探测不能稍后启动编辑器',async()=>{
  for(const stage of ['launch','pause','probe']){
    const c=client('down','OFFLINE')
    let release=0,resume,signal
    const task=c.run({timeout:25,reserve:async()=>()=>{release++},
      [stage]:arg=>{signal=arg;return new Promise(resolve=>{resume=resolve})}})
    assert.equal((await task).code,'startup_timeout')
    assert.equal(release,1)
    if(stage==='probe')assert.ok(signal.aborted)
    resume({code:'disconnected'})
    await new Promise(resolve=>setImmediate(resolve))
    assert.deepEqual(c.counts(),stage==='probe'?[0,0]:stage==='pause'?[1,1]:[0,1])
  }
})
test('新建 · 同一用户连续启动两次时只由首个进程拉起编辑器',async()=>{
  const c=client('down','HALF_OFFLINE')
  const status=await c.run({reserve:async()=>null})
  assert.ok(status.local)
  assert.deepEqual(c.counts(),[0,2])
  if(process.platform==='win32'){
    const first=await reserveLaunch()
    assert.equal(typeof first,'function')
    try{
      const second=await reserveLaunch()
      second?.()
      assert.equal(second,null)
    }finally{first()}
    const next=await reserveLaunch()
    assert.equal(typeof next,'function')
    next()
  }
})
