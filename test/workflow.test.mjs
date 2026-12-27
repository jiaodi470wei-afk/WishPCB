import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile, readFile, readdir, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { generate, examples, readFiles, listDesigns } from '../src/store.mjs'
import { openEditable } from '../src/eda/client.mjs'
import { start } from '../src/server.mjs'
import { bundle } from '../src/bundle.mjs'
import { createHash } from 'node:crypto'

async function work(t) {
  const dir = await mkdtemp(join(tmpdir(),'wishpcb-'))
  t.after(() => rm(dir, {force:true,recursive:true}))
  return {dir,verify: async () => ({available:false,ok:false,detail:'测试环境'})}
}

test('从中文需求生成独立快照、保护手改文件、清理未发布版本', async t => {
  const options = await work(t)
  const v1 = await generate({prompt:examples[0]},options)
  const v2 = await generate({prompt:examples[1],parent:v1.id},options)
  assert.equal(v2.spec.light,true)
  assert.deepEqual((await readFiles(v1,options.dir))['WishPCB/WishPCB.eprj3'],
    (await readFiles(v2,options.dir))['WishPCB/WishPCB.eprj3'])
  await assert.rejects(generate({prompt:examples[2],parent:v2.id},options), /固定/)
  await assert.rejects(generate({prompt:examples[0]},{...options,verify:async () => ({available:true,ok:false,detail:'测试失败'})}), /测试失败/)
  assert.equal((await readdir(options.dir)).length,2)
  await writeFile(join(options.dir,v2.id,'WishPCB/pcb/PCB1.epcb2'),'手动修改')
  await assert.rejects(generate({prompt:'移除光照',parent:v2.id},options), /外部修改/)
  assert.equal((await listDesigns(options.dir)).versions.length,2)
})

test('工作台可读回工程与下载 ZIP，忽略额外文件，拒绝跨源请求', async t => {
  const options = await work(t)
  const v = await generate({prompt:examples[0]}, options)
  await writeFile(join(options.dir,v.id,'scratch.txt'),'sensitive scratch content')
  const app = start(0,options.dir)
  t.after(() => app.close())
  await once(app, 'listening')
  const url = 'http://127.0.0.1:' + app.address().port
  const res = await fetch(url + '/api/zip/' + v.id)
  const zip = Buffer.from(await res.arrayBuffer())
  assert.equal(zip.readUInt32LE(0),0x04034b50)
  assert.ok(zip.includes(Buffer.from('BOM.csv')))
  assert.ok(!zip.includes(Buffer.from('sensitive scratch content')))
  assert.equal((await fetch(url+'/api/list',{headers:{Origin:'https://example.com'}})).status,403)
  const status=await fetch(url+'/api/list').then(r=>r.json())
  assert.equal(status.designSchema,5)
  assert.ok((await fetch(url+'/').then(r=>r.text())).includes('WishPCB '+status.release))
  assert.equal((await fetch(url+'/api/design',{method:'POST'})).status,403)
  assert.equal((await fetch(url+'/api/design/'+v.id).then(r=>r.json())).id,v.id)
})

test('原生检查记录必须对应本版设计与文件，失效的结果不显示也不随包导出', async t => {
  const options = await work(t)
  const dir = join(options.dir, 'workspace')
  const proofDir = join(options.dir, 'artifacts')
  await mkdir(proofDir)
  const v = await generate({prompt:examples[0]}, {...options,dir})
  const app = start(0,dir)
  t.after(() => app.close())
  await once(app, 'listening')
  const url = 'http://127.0.0.1:' + app.address().port
  const get = async () => (await fetch(url+'/api/design/'+v.id).then(r=>r.json())).native
  const bundle = async () => Buffer.from(await fetch(url+'/api/zip/'+v.id).then(r=>r.arrayBuffer()))
  const record = {id:v.id,hash:'old',ok:true,netsMatch:true,geometryMatch:true,ercCount:0,drcCount:0}
  const path = join(proofDir,'native-'+v.id+'.json')
  await writeFile(path,JSON.stringify(record))
  assert.equal(await get(),null)
  assert.equal((await bundle()).includes('native-check.json'),false)
  record.hash = (await readFile(join(dir,v.id,'sha256.txt'),'utf8')).trim()
  await writeFile(path,JSON.stringify(record))
  // 只有地线和 POUR 边界的三版工程不能借用缺少实铺数据的旧验证记录。
  assert.equal((await get()).ok,false)
  assert.equal((await get()).groundMatch,false)
  assert.equal((await bundle()).includes('native-check.json'),true)
  record.groundMatch=true
  record.groundFills=99
  await writeFile(path,JSON.stringify(record))
  assert.equal((await get()).ok,false)
  await writeFile(join(dir,v.id,'WishPCB/pcb/PCB1.epcb2'),'编辑过的文件')
  assert.equal(await get(),null)
})

test('打开 EDA 时只复制四份工程文件，编辑副本不改变基线或报告',async t=>{
  const options=await work(t)
  const v=await generate({prompt:examples[3]},options)
  const files=await readFiles(v,options.dir)
  const calls=[]
  const sessions=[]
  const {profile}=JSON.parse(files['WishPCB/WishPCB.eprj3'])
  const sheet=Object.keys(profile.sheets)[0],pcb=Object.keys(profile.pcbs)[0]
  const open=()=>openEditable(v,files,{
    directory:async()=>({base:options.dir}),
    cli:async(...args)=>{
      calls.push(args)
      if(args[0]==='session'&&args[1]==='list')return [...sessions]
      if(args[0]==='open'){
        const session={sessionId:'copy-'+sessions.length,path:args[2],headless:false,origin:'cli',status:'alive'}
        sessions.push(session)
        return session
      }
      assert.equal(args[0],'invoke')
      assert.equal(args[2],sessions.at(-1).sessionId)
      assert.deepEqual(JSON.parse(args[args.indexOf('--args')+1]),
        {path:sessions.at(-1).path,sessionPathVerified:true,viewOnly:true,sheet,pcb})
      return {sheet,pcb}
    }
  })
  const first=await open(),second=await open()
  assert.equal(first.tabsReady,true)
  assert.equal(second.tabsReady,true)
  assert.notEqual(first.folder,second.folder)
  const folder=join(options.dir,first.folder)
  assert.deepEqual(await readdir(folder),['WishPCB'])
  assert.deepEqual(calls.map(a=>a[0]),['session','open','session','invoke','session','open','session','invoke'])
  assert.deepEqual(calls[1],['open','--path',join(folder,first.name).replaceAll('\\','/'),'--headless','false'])
  for(const name of Object.keys(files).filter(n=>n.startsWith('WishPCB/'))){
    assert.deepEqual(await readFile(join(folder,name)),files[name])
  }
  await writeFile(join(folder,'WishPCB/pcb/PCB1.epcb2'),'编辑器保存')
  assert.deepEqual(await readFiles(v,options.dir),files)
})

test('可见副本拒绝操作已存在或归属不符的窗口，图页失败仍保留副本',async t=>{
  const options=await work(t)
  const v=await generate({prompt:examples[0]},options)
  const files=await readFiles(v,options.dir)
  for(const issue of ['previous','user','headless','wrongPath','closed','noSession','invalidReply','timeout']){
    const calls=[]
    let opened
    const copy=await openEditable(v,files,{
      directory:async()=>({base:options.dir}),
      cli:async(...args)=>{
        calls.push(args.slice(0,2).join(' '))
        if(args[0]==='open')return opened={sessionId:'copy',path:args[2],headless:false}
        if(args[0]==='session'&&args[1]==='list'){
          if(!opened)return issue==='previous'?[{sessionId:'copy'}]:[]
          if(issue==='noSession')return []
          return [{...opened,headless:issue==='headless',origin:issue==='user'?'user':'cli',
            status:issue==='closed'?'closed':'alive',path:issue==='wrongPath'?'elsewhere':opened.path}]
        }
        if(issue==='timeout')throw new Error('private endpoint')
        return {sheet:'other',pcb:'wrong'}
      }
    })
    assert.equal(copy.tabsReady,false)
    assert.ok(calls.every(c=>['session list','open --path','invoke --session'].includes(c)))
    assert.equal(calls.includes('invoke --session'),['invalidReply','timeout'].includes(issue))
    assert.deepEqual(await readFile(join(options.dir,copy.folder,copy.name)),files[copy.name])
    assert.deepEqual(Object.keys(copy).sort(),['folder','name','tabsReady'])
  }
})

test('旧版严格导出要求匹配快照、原生复验、原图和制造记录，浏览器与命令行下载完全一致',async t=>{
  const options=await work(t)
  const dir=join(options.dir,'workspace')
  const v=await generate({prompt:examples[5]},{...options,dir})
  // 用旧版记录验证兼容性。第三版的正式光绘复读由 board-lab 以真实 EDA 导出物验证。
  v.schema=2
  delete v.board.ground
  delete v.board.artwork
  delete v.copper
  delete v.files['fit-check.svg']
  delete v.files['fit-check.pdf']
  const snap=JSON.stringify(v,null,2)+'\n'
  await writeFile(join(dir,v.id,'design.json'),snap)
  await writeFile(join(dir,v.id,'sha256.txt'),createHash('sha256').update(snap).digest('hex')+'\n')
  const checked=()=>bundle(v,{dir,requireNative:true})
  await assert.rejects(checked,/缺少/)
  const base=join(options.dir,'artifacts','native-'+v.id)
  await mkdir(base,{recursive:true})
  const hash=(await readFile(join(dir,v.id,'sha256.txt'),'utf8')).trim()
  const hashes={}
  const save=()=>writeFile(base+'.json',JSON.stringify({id:v.id,hash,ok:true,ercCount:0,drcCount:0,netsMatch:true,geometryMatch:true,
    manufacturing:{ok:true,hashes}}))
  async function attach(name){
    const data='stub-'+name
    await writeFile(join(base,name),data)
    hashes[name]=createHash('sha256').update(data).digest('hex')
  }
  for(const name of ['gerber.zip','test.ipc','pick.tsv','bom.tsv'])await attach(name)
  await save()
  await assert.rejects(checked,/原理图/)
  for(const name of ['schematic.png','schematic.pdf'])await attach(name)
  await save()
  const {native,zipped}=await checked()
  assert.ok(native&&zipped.includes('native/schematic.pdf')&&zipped.includes('native/gerber.zip'))
  const app=start(0,dir)
  t.after(()=>app.close())
  await once(app,'listening')
  const url='http://127.0.0.1:'+app.address().port
  assert.deepEqual(Buffer.from(await (await fetch(url+'/api/zip/'+v.id)).arrayBuffer()),zipped)
  await writeFile(join(base,'pick.tsv'),'modified')
  await assert.rejects(checked,/缺少/)
  const fallback=await bundle(v,{dir})
  assert.ok(!fallback.native&&!fallback.zipped.includes('native/gerber.zip'))
})

test('按已核对的引脚单独下载采集程序，拒绝被改动的工程且不夹带网络配置',async t=>{
  const options=await work(t)
  const v=await generate({prompt:'无线四路0到5V直流电压采集，配温控风扇。'},options)
  const other=await generate({prompt:examples[0]},options)
  const app=start(0,options.dir)
  t.after(()=>app.close())
  await once(app,'listening')
  const url='http://127.0.0.1:'+app.address().port+'/api/'
  const file=key=>join(options.dir,v.id,'firmware',key)
  const endpoint=url+'firmware/'+v.id
  await writeFile(file('wifi_config.py'),'PRIVATE_VALUE')
  const design=await (await fetch(url+'design/'+v.id)).json()
  assert.equal(design.firmwareUpdated,false)
  const response=await fetch(endpoint)
  assert.equal(response.status,200)
  assert.ok(response.headers.get('content-disposition').includes(v.id+'-firmware.zip'))
  const zip=Buffer.from(await response.arrayBuffer())
  for(const key of ['main.py','receive.py','README.md']){
    assert.ok(zip.includes(Buffer.from('firmware/'+key)))
    assert.ok(zip.includes(await readFile(file(key))))
  }
  assert.ok(!zip.includes(Buffer.from('PRIVATE_VALUE'))&&!zip.includes(Buffer.from('design.json')))
  assert.equal((await fetch(url+'firmware/'+other.id)).status,404)
  await writeFile(file('main.py'),'modified')
  assert.equal((await fetch(endpoint)).status,422)
})
