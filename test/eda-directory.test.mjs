import test from 'node:test'
import assert from 'node:assert/strict'
import {realpath} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join,dirname} from 'node:path'
import {withEdaDirectoryCache,withValidationDirectory,probeConnection} from '../src/eda/client.mjs'
import {inspectEditor} from '../src/eda/native.mjs'

// 只读取现有文件的路径。以到达工程树查询为界，完全模拟会话与 CLI。
const file = await realpath(fileURLToPath(import.meta.url))
const root = dirname(file)
const other = dirname(root)
const slash = s=>s.replaceAll('\\','/')
function fixture() {
  const state={roots:[root],version:'1',doctors:0,queries:0,sessions:0,reads:0,trees:0}
  const cli=async cmd=>{
    assert.equal(cmd,'doctor')
    state.doctors++
    if (state.failure==='doctor') throw Error('doctor failed')
    return {connected:true,versionMatch:true,bridgeVersion:state.version}
  }
  const session=async args=>{
    if (!args) {
      state.queries++
      if (state.failure==='query') throw Error('query failed')
      return state.roots
    }
    state.sessions++
    if (state.failure==='session') throw Error('session failed')
    const reached=Error('ready')
    const eda={
      sys_Environment:{isHalfOfflineMode:()=>true},
      sys_FileSystem:{getProjectsPaths:async()=>{
        state.reads++
        if (state.failure==='read') throw Error('read failed')
        return state.roots
      }},
      dmt_Project:{getReadyState:async()=>{state.trees++;throw reached}}
    }
    try { await inspectEditor(eda,args) }
    catch (error) { if (error!==reached) throw error }
    return args
  }
  const run=(fn=({inspect})=>inspect({path:slash(file)}))=>
    withValidationDirectory(fn,{cli,session,canonical:state.canonical})
  return {state,run}
}

test('默认逐次查根，批次只省略空会话，铺铜和复验都重新核对配置',async()=>{
  const {state:s,run}=fixture()
  await run()
  await run()
  assert.deepEqual([s.queries,s.reads],[2,0])
  await withEdaDirectoryCache(async()=>{
    for (const flags of [{rebuildOnly:true},{manufacturing:true}]) {
      const response=await run(({inspect})=>inspect({path:slash(file),...flags}))
      assert.deepEqual(response,{path:slash(file),...flags,expectedRoot:slash(root)})
    }
    assert.deepEqual([s.doctors,s.queries,s.sessions,s.reads,s.trees],[4,3,4,2,4])
    s.version='2'
    await run()
    assert.equal(s.queries,4)
  })
  await withEdaDirectoryCache(()=>run())
  await run()
  assert.deepEqual([s.queries,s.reads],[6,4])
})

test('批次拒绝缺根、相对路径、普通文件与不在根内的副本',async()=>{
  const {state:s,run}=fixture()
  await withEdaDirectoryCache(async()=>{
    for (const roots of [undefined,[],[''],['.'],[{}],[file],{0:root}]) {
      s.roots=roots
      await assert.rejects(run(),/本地工程目录/)
    }
    s.roots=[root]
    await assert.rejects(run(({inspect})=>inspect({path:'relative'})),/路径已变化/)
    await assert.rejects(run(({inspect})=>inspect({path:join(other,'package.json')})),/副本路径/)
    assert.equal(s.sessions,0)
  })
})

test('未进入画布、不知道版本、已退出的批次均不可沿用目录',async()=>{
  const {state:s,run}=fixture()
  let escaped
  await withEdaDirectoryCache(async()=>{
    await run(({inspect})=>{escaped=inspect})
    await run()
    assert.equal(s.queries,2)
    s.version=undefined
    await run()
    await run()
    assert.equal(s.queries,4)
  })
  await assert.rejects(escaped({path:file}),/批次已结束/)
  assert.equal(s.sessions,3)
})

test('当前根切换或丢失时在读取工程树之前停止，下一次重新查根',async()=>{
  for (const roots of [[],[other,root],undefined]) {
    const {state:s,run}=fixture()
    await withEdaDirectoryCache(async()=>{
      await run()
      s.roots=roots
      await assert.rejects(run(),/工程目录已切换/)
      assert.deepEqual([s.queries,s.reads,s.trees],[1,2,1])
      s.roots=[other]
      const result=await run()
      assert.equal(result.expectedRoot,slash(other))
      assert.equal(s.queries,2)
    })
  }
})

test('模拟目录链接改指与副本链接越界，不能使用旧路径进入编辑器',async()=>{
  const {state:s,run}=fixture()
  await withEdaDirectoryCache(async()=>{
    await run()
    s.canonical=async path=>path===root?other:realpath(path)
    await assert.rejects(run(),/实际路径已变化/)
    s.canonical=async path=>path===root?root:join(other,'package.json')
    await assert.rejects(run(),/副本路径已变化/)
    assert.deepEqual([s.queries,s.sessions],[2,1])
    s.canonical=undefined
    await run()
    assert.equal(s.queries,3)
  })
})

test('重新查询、连接、会话、目录回读以及后处理失败均清空批次缓存',async()=>{
  const {state:s,run}=fixture()
  await withEdaDirectoryCache(async()=>{
    await run()
    for (const failure of ['doctor','query','session','read','local','offline']) {
      s.failure=failure
      if (failure==='query') s.version='2'
      if (failure==='offline') {
        const status=await probeConnection(async()=>({connected:false}))
        assert.equal(status.local,false)
      } else if (failure==='local') {
        await assert.rejects(run(async({inspect})=>{
          await inspect({path:file})
          throw Error('local failed')
        }),/local failed/)
      } else await assert.rejects(run(),new RegExp(failure+' failed'))
      s.failure=undefined
      const queries=s.queries
      await run()
      assert.equal(s.queries,queries+1)
    }
  })
})
