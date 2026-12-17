import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { generate, loadDesign, listDesigns, readFiles, examples, root } from './store.mjs'
import { archive } from './zip.mjs'
import { readFabrication } from './eda/manufacture.mjs'
import { openEditable } from './eda/client.mjs'
import { configuredModels } from './intent.mjs'
import { Conflict } from './planner.mjs'
const run = promisify(execFile)

const assets = new Map([
  ['/', ['index.html','text/html']], ['/app.js',['app.js','text/javascript']],
  ['/style.css',['style.css','text/css']], ['/board.js',['board.js','text/javascript']],
  ['/icon.svg',['icon.svg','image/svg+xml']]
])

async function nativeReport(v, dir) {
  try {
    const source = join(dir, '..', 'artifacts', 'native-' + v.id + '.json')
    const r = JSON.parse(await readFile(source, 'utf8'))
    const stamp = await readFile(join(dir, v.id, 'sha256.txt'), 'utf8')
    if (r.id !== v.id || r.hash !== stamp.trim()) return null
    await readFiles(v, dir)
    const {ercCount,drcCount,netsMatch,version,geometryMatch,traceSegments,pinCount,checkedAt} = r
    let manufacturing=r.manufacturing
    if(manufacturing?.ok){
      try{await readFabrication(join(dir,'..','artifacts'),v.id,r)}
      catch{manufacturing={ok:false,detail:'原生生产资料有变化，请重新运行原生检查。'}}
    }
    return {
      ok: r.ok === true && ercCount === 0 && drcCount === 0 && netsMatch === true && geometryMatch === true,
      ercCount,drcCount,netsMatch,version,geometryMatch,traceSegments,pinCount,checkedAt,manufacturing
    }
  } catch { return null }
}

export function start(port = 4173, dir = root) {
  let checking = false
  const app = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    const send = (obj, status = 200) => {
      res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify(obj))
    }
    const endpoint = '127.0.0.1:' + app.address().port
    if (req.headers.host !== endpoint || (req.headers.origin && req.headers.origin !== 'http://' + endpoint))
      return send({error:'仅允许本机同源访问'},403)
    try {
      const path = req.url.split('?')[0]
      if (req.method === 'GET') {
        if (assets.has(path)) {
          const [file,type] = assets.get(path)
          const data = await readFile(new URL('../web/' + file, import.meta.url))
          res.writeHead(200, {'Content-Type':type+'; charset=utf-8'})
          return res.end(data)
        }
        if (path === '/api/list') return send({app:'WishPCB',...await listDesigns(dir), examples, models:configuredModels()})
        const match = path.match(/^\/api\/(design|zip|schematic)\/([\w-]+)$/)
        if (match) {
          const v = await loadDesign(match[2], dir)
          if (match[1] === 'design') return send({...v, native: await nativeReport(v, dir)})
          const proof = await nativeReport(v,dir)
          if(match[1]==='schematic'){
            const native=await readFabrication(join(dir,'..','artifacts'),v.id,proof)
            if(!native['native/schematic.png'])return send({error:'没有匹配的原生图纸'},404)
            res.writeHead(200,{'Content-Type':'image/png'})
            return res.end(native['native/schematic.png'])
          }
          const files = await readFiles(v,dir)
          if (proof) files['native-check.json'] = Buffer.from(JSON.stringify({id:v.id,hash:files['sha256.txt'].toString().trim(),...proof},null,2)+'\n')
          if(proof?.ok&&proof.manufacturing?.ok){
            try{Object.assign(files,await readFabrication(join(dir,'..','artifacts'),v.id,proof))}
            catch{throw new Conflict('原生制造资料有变化，请先复验。')}
          }
          const zipped = archive(files)
          res.writeHead(200, {'Content-Type':'application/zip', 'Content-Disposition':'attachment; filename="WishPCB-'+v.id+'.zip"'})
          return res.end(zipped)
        }
      }
      if (req.method === 'POST') {
        if (req.headers['content-type'] !== 'application/json' || req.headers['x-wishpcb'] !== '1')
          return send({error:'需要本地工作台请求'},403)
        const edit = path.match(/^\/api\/open\/(v[1-9][0-9]{0,5}-[0-9a-f]{12})$/)
        if(edit && dir === root){
          if(checking)return send({error:'嘉立创 EDA 正在处理其他工程。'},409)
          checking=true
          try {
            const v=await loadDesign(edit[1],dir)
            const files=await readFiles(v,dir)
            try{return send(await openEditable(v,files),201)}
            catch{return send({error:'未能确认副本已打开。请启动嘉立创 EDA 专业版并确认本地工程可用，或先导出工程。'},422)}
          }finally{checking=false}
        }
        const check = path.match(/^\/api\/native\/(v[1-9][0-9]{0,5}-[0-9a-f]{12})$/)
        if(check && dir === root) {
          if(checking) return send({error:'正在检查另一份工程，请稍后再试。'},409)
          checking = true
          try {
            const v = await loadDesign(check[1], dir)
            await readFiles(v,dir)
            const last = await nativeReport(v,dir)
            const script = fileURLToPath(new URL('../scripts/verify-native.mjs',import.meta.url))
            const failed = await run(process.execPath,[script,v.id],{windowsHide:true}).then(()=>false,()=>true)
            const next = await nativeReport(v,dir)
            if(!next || next.checkedAt===last?.checkedAt || (failed && next.ok))
              return send({error:'未取得新检查结果。请确认嘉立创 EDA 专业版已启动且可用本地工程。'},422)
            return send(next)
          } finally { checking = false }
        }
        if (path !== '/api/design') return send({error:'找不到内容'},404)
        let raw = ''
        req.setEncoding('utf8')
        for await (const part of req) {
          raw += part
          if (raw.length > 12000) return send({error:'输入过长'},413)
        }
        const {prompt, parent, provider} = JSON.parse(raw)
        return send(await generate({prompt, parent, provider}, {dir}),201)
      }
      send({error:'找不到内容'},404)
    } catch (e) {
      if (e instanceof Conflict) return send({error:e.message,checks:e.checks},422)
      if (e.code === 'ENOENT') return send({error:'找不到文件，请检查当前工程或刷新。'},404)
      if (e instanceof SyntaxError) return send({error:'数据无法解析，请检查版本。'},400)
      console.error('处理请求时出错', e.code ?? e.name)
      send({error:'工程操作未完成，请检查磁盘空间、版本完整性和本地服务。'},500)
    }
  })
  app.listen(port,'127.0.0.1')
  return app
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const app = start(Number(process.env.WISH_PORT || 4173))
  app.on('listening', () => console.log('愿板工作台  http://127.0.0.1:' + app.address().port))
  app.on('error', e => {
    console.error(e.code === 'EADDRINUSE' ? '端口已占用。若工作台已启动，请使用已有页面，或另设 WISH_PORT。' : e.message)
    process.exitCode = 1
  })
}
