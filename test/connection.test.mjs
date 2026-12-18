import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { probeConnection } from '../src/eda/client.mjs'
import { start } from '../src/server.mjs'

test('连接检测只在已连接且版本匹配时读取模式，不暴露端点与异常',async()=>{
  const connected={connected:true,versionMatch:true,endpoint:'private-endpoint'}
  for(const [doctor,mode,code] of [
    [new Error('private-path'),null,'unavailable'],
    [{connected:false},null,'disconnected'],
    [{connected:true,versionMatch:false},null,'mismatch'],
    [connected,new Error('private-path'),'unknown'],
    [connected,'FUTURE_MODE','unknown'],
    [connected,'ONLINE','online'],
    [connected,'OFFLINE','offline'],
    [connected,'HALF_OFFLINE','half_offline']
  ]){
    const commands=[]
    const status=await probeConnection(async(...args)=>{
      commands.push(args)
      const response=commands.length===1?doctor:mode
      if(response instanceof Error)throw response
      return commands.length===1?doctor:{mode}
    })
    assert.deepEqual(commands,mode===null?[['doctor']]:[['doctor'],['mode','query']])
    assert.equal(status.code,code)
    assert.equal(status.local,code==='offline'||code==='half_offline')
    assert.doesNotMatch(JSON.stringify(status),/private-/)
    if(code==='online')assert.match(status.detail,/半离线/)
  }
})

test('工作台只接受同源主动检测，每次重试都会读取最新模式',async t=>{
  let count=0
  const app=start(0,undefined,{probe:async()=>({local:++count>1})})
  t.after(()=>app.close())
  await once(app,'listening')
  const url='http://127.0.0.1:'+app.address().port+'/api/eda-status'
  const headers={'content-type':'application/json','x-wishpcb':'1'}
  assert.equal((await fetch(url)).status,404)
  assert.equal((await fetch(url,{method:'POST'})).status,403)
  assert.equal((await fetch(url,{method:'POST',headers:{...headers,origin:'https://example.com'}})).status,403)
  assert.equal(count,0)
  for(const local of [false,true]){
    const res=await fetch(url,{method:'POST',headers,body:'{}'})
    assert.equal(res.status,200)
    assert.deepEqual(await res.json(),{local})
  }
  assert.equal(count,2)
})
