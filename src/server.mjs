import {foilPage} from './hub/foil.mjs'
import {fitFiles,fitPolicy} from './hub/fit-view.mjs'
import {mechanicalFiles} from './hub/mechanical.mjs'
import {assemblyFile} from './hub/assembly.mjs'
import {benchFiles} from './hub/bench.mjs'
import {releaseFiles} from './hub/release.mjs'
import {powerPage} from './hub/power-check.mjs'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve, isAbsolute } from 'node:path'
import { generate, loadDesign, listDesigns, readFiles, examples, root } from './store.mjs'
import { nativeReport, bundle, review } from './bundle.mjs'
import { readFabrication } from './eda/manufacture.mjs'
import { openEditable, probeConnection } from './eda/client.mjs'
import {buildEda} from './eda/index.mjs'
import {comparison} from './metrics.mjs'
import { configuredModels,parseWish } from './intent.mjs'
import { Conflict,plan,designSchema } from './planner.mjs'
import { projectView } from './eda/view.mjs'
import {compareLayout,comparisonPage} from './auto/layout-compare.mjs'
import { understand } from './requirements.mjs'
import { trialPlanner } from './hub/preview.mjs'
import { readReplay, replayPage, replayPolicy } from './drive/replay.mjs'
import { guide } from './guide.mjs'
import { panelPreview } from './panel-preview.mjs'
import {examples as publicExamples} from '../web/examples.js'
import { bringup } from './bringup.mjs'
import { archive } from './zip.mjs'
const run = promisify(execFile)
export const {version:workbenchVersion} = JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'))

const assets = new Map([
  ['/favicon.ico',['icon.svg','image/svg+xml']],
  ['/', ['index.html','text/html']], ['/app.js',['app.js','text/javascript']],
  ['/example-greenhouse.svg',['../docs/board-13.svg','image/svg+xml']],
  ['/example-eight.svg',['../docs/eight-13.svg','image/svg+xml']],
  ['/example-hybrid.svg',['../docs/hybrid-13.svg','image/svg+xml']],
  ['/auto.html',['auto.html','text/html']],['/gallery.css',['gallery.css','text/css']],['/gallery.js',['gallery.js','text/javascript']],['/examples.js',['examples.js','text/javascript']],
  ['/hub.js',['hub.js','text/javascript']], ['/meter.js',['meter.js','text/javascript']], ['/capture.js',['capture.js','text/javascript']], ['/surface.js',['surface.js','text/javascript']], ['/drive.js',['drive.js','text/javascript']], ['/core.js',['core.js','text/javascript']], ['/style.css',['style.css','text/css']], ['/board.js',['board.js','text/javascript']],
  ['/rtu.js',['rtu.js','text/javascript']], ['/ground.js',['ground.js','text/javascript']],
  ['/try-keys.js',['try-keys.js','text/javascript']], ['/keys.js',['keys.js','text/javascript']], ['/icon.svg',['icon.svg','image/svg+xml']]
])

export function start(port = 4173, dir = root, {probe=probeConnection} = {}) {
  let checking = false
  let pendingProbe
  const trials=trialPlanner()
  // Compilation from the UI is opt-in, restricted to the configured local
  // toolchain and the current, verified board. Never accept sources or flags.
  const imageBuild=s=>!!(dir===root&&s.auto&&process.env[s.stm32?'WISH_ARM_BIN':s.controller==='avr'?'WISH_AVR_BIN':'WISH_WCH_BIN'])
  // Explicit local tool paths enable the optional, offline host tests.
  const motionBuild=dir===root&&[process.env.WISH_HOST_CC,process.env.WISH_PYTHON].every(p=>p&&isAbsolute(p))
  async function describe(v){
    let files
    try{files=await readFiles(v,dir)}
    catch{return {...v,metrics:await review(v,dir),native:null,invalid:'工程文件与快照不符。当前显示快照，不能派生或导出，原生检查结果已失效。'}}
    const view=v.board.artwork?projectView(v.board,files):undefined
    if(v.spec.hub){
      // Older verified projects keep their original on-disk sources. Compare
      // and build the independently regenerated release used by downloads.
      try{files=releaseFiles(v,files)}catch{return {...v,view,metrics:await review(v,dir),native:await nativeReport(v,dir),firmwareUpdated:true,imageBuild:false}}
    }
    const firmwareUpdated=v.spec.auto
      ?Object.entries(bringup(v.board,v.spec)).some(([name,value])=>name.startsWith('firmware/')&&!files[name]?.equals(Buffer.from(value)))
      :!!v.spec.instrument&&!files['firmware/main.py']?.equals(Buffer.from(bringup(v.board,v.spec)['firmware/main.py']))
    return {...v,metrics:await review(v,dir),native:await nativeReport(v,dir),view,firmwareUpdated,
      motionBuild:!!(motionBuild&&v.spec.drive&&!firmwareUpdated),motionReplay:!!(v.spec.drive&&!firmwareUpdated&&await readReplay(v,files,dir)),imageBuild:imageBuild(v.spec)&&!firmwareUpdated}
  }
  const connection=()=>pendingProbe??=probe().finally(()=>{pendingProbe=undefined})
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
      if(path==='/auto.html')res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
      if (req.method === 'GET') {
        if (assets.has(path)) {
          const [file,type] = assets.get(path)
          const data = await readFile(new URL('../web/' + file, import.meta.url))
          res.writeHead(200, {'Content-Type':type+'; charset=utf-8'})
          return res.end(data)
        }
        if (path === '/api/list') return send({app:'WishPCB',release:workbenchVersion,designSchema,...await listDesigns(dir), examples, models:configuredModels()})
        const match = path.match(/^\/api\/(design|zip|firmware|schematic|schematic-pdf|pcb|fit|fit-pdf|layout|guide|procurement|truth-table|panel-preview|motion|logic|rail|link|bench|assembly|mechanical|fit3d|copper|power)\/([\w-]+)$/)
        if (match) {
          const v = await loadDesign(match[2], dir)
          if (match[1] === 'design') return send(await describe(v))
          if(['bench','assembly','mechanical','fit3d','copper','power'].includes(match[1])){
            if(!v.spec.hub)return send({error:'本版没有该配套工具。'},404)
            const proof=await nativeReport(v,dir)
            if(!proof?.ok||!proof.manufacturing?.ok)return send({error:'请先复验本版制造文件。'},409)
            const tool=match[1]
            if(tool==='power'){
              const source=await readFiles(v,dir)
              const raw=await readFabrication(join(dir,'..','artifacts'),v.id,proof)
              const page=powerPage(v,{...raw,'firmware/board.h':source['firmware/board.h']},proof)
              res.writeHead(200,{'Content-Type':'text/html; charset=utf-8',
                'Content-Disposition':'attachment; filename="'+v.id+'-power.html"'})
              return res.end(page)
            }
            if(tool==='copper'){
              const source=await readFiles(v,dir)
              const raw=await readFabrication(join(dir,'..','artifacts'),v.id,proof)
              const page=foilPage(v,{...raw,'firmware/board.h':source['firmware/board.h']},proof)
              res.writeHead(200,{'Content-Type':'text/html; charset=utf-8',
                'Content-Disposition':'attachment; filename="'+v.id+'-copper.html"'})
              return res.end(page)
            }
            if(tool==='fit3d'){
              await readFiles(v,dir)
              await readFabrication(join(dir,'..','artifacts'),v.id,proof)
              const page=fitFiles(v)['fit-3d.html']
              res.writeHead(200,{'Content-Type':'text/html; charset=utf-8',
                'Content-Security-Policy':fitPolicy(page)+";frame-ancestors 'none'"})
              return res.end(page)
            }
            if(tool==='mechanical'){
              const files=await readFiles(v,dir)
              await readFabrication(join(dir,'..','artifacts'),v.id,proof)
              const pdf=files['fit-check.pdf']
              if(!pdf)return send({error:'本版没有孔位图。'},404)
              const zipped=archive({'fit-check.pdf':Buffer.from(pdf),...mechanicalFiles(v),...fitFiles(v)})
              res.writeHead(200,{'Content-Type':'application/zip',
                'Content-Disposition':'attachment; filename="'+v.id+'-mechanical.zip"'})
              return res.end(zipped)
            }
            const data=tool==='bench'?benchFiles(v)['bench.html']:
              assemblyFile(v,(await readFabrication(join(dir,'..','artifacts'),v.id,proof))['native/pick.tsv'])
            res.writeHead(200,{'Content-Type':'text/html; charset=utf-8',
              'Content-Disposition':'attachment; filename="'+v.id+'-'+tool+'.html"'})
            return res.end(data)
          }
          if(['logic','rail','link'].includes(match[1])){
            const page=match[1]+'.html'
            const data=(match[1]==='link'?v.spec.hub:match[1]==='logic'?v.spec.capture:v.spec.meter)&&releaseFiles(v,await readFiles(v,dir))['firmware/'+page]
            if(!data)return send({error:'本版没有该配套工具。'},404)
            res.writeHead(200,{'Content-Type':'text/html; charset=utf-8',
              'Content-Disposition':'attachment; filename="'+v.id+'-'+page+'"'})
            return res.end(data)
          }
          if(match[1]==='motion'){
            const files=await readFiles(v,dir)
            const rows=await readReplay(v,files,dir)
            if(!rows)return send({error:'本版没有匹配的控制测试记录。'},404)
            res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':replayPolicy})
            return res.end(replayPage(v,rows))
          }
          if(match[1]==='firmware'){
            if(!v.spec.instrument&&!v.spec.stm32&&!v.spec.auto)return send({error:'本版没有可单独下载的程序。'},404)
            // 保留通过验收的历史 ZIP。只按已核验的快照重新生成当前程序，不读取用户的本地网络配置。
            await readFiles(v,dir)
            const current=bringup(v.board,v.spec)
            const zipped=archive(Object.fromEntries(Object.entries(current).map(([k,data])=>[k,Buffer.from(data)])))
            res.writeHead(200,{'Content-Type':'application/zip',
              'Content-Disposition':'attachment; filename="WishPCB-'+v.id+'-firmware.zip"'})
            return res.end(zipped)
          }
          if(['procurement','truth-table'].includes(match[1])){
            const csv=(await readFiles(v,dir))[match[1]+'.csv']
            if(!csv)return send({error:match[1]==='procurement'?'本版未生成备料清单。':'本版没有按键状态表。'},404)
            res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8',
              'Content-Disposition':'attachment; filename="'+v.id+'-'+match[1]+'.csv"'})
            return res.end(csv)
          }
          if(match[1]==='panel-preview'){
            if(v.spec.controller!=='panel')return send({error:'仅按键指示板可下载离线试按页。'},404)
            const html=await panelPreview([v.id],{dir})
            res.writeHead(200,{'Content-Type':'text/html; charset=utf-8',
              'Content-Disposition':'attachment; filename="'+v.id+'-keys.html"'})
            return res.end(html)
          }
          if(match[1]==='layout'){
            const pair=compareLayout(v,await readFiles(v,dir))
            const html=comparisonPage(v,pair,await nativeReport(v,dir))
            res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
            return res.end(html)
          }
          if(match[1]==='guide'){
            if(!v.board.artwork)return send({error:'请先优化历史版本的图纸与 PCB。'},404)
            const html=guide(v,await readFiles(v,dir))
            res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
            return res.end(html)
          }
          if (match[1] === 'fit'||match[1] === 'fit-pdf') {
            const pdf=match[1]==='fit-pdf'
            const name='fit-check.'+(pdf?'pdf':'svg')
            const files=await readFiles(v,dir)
            if(!files[name])return send({error:'本版没有孔位图'},404)
            res.writeHead(200,{'Content-Type':pdf?'application/pdf':'image/svg+xml; charset=utf-8',
              'Content-Disposition':'inline; filename="'+v.id+'-'+name+'"'})
            return res.end(files[name])
          }
          if(['schematic','schematic-pdf','pcb'].includes(match[1])){
            const proof = await nativeReport(v,dir)
            const native=await readFabrication(join(dir,'..','artifacts'),v.id,proof)
            const pdf=match[1]==='schematic-pdf'
            const name=pdf?'native/schematic.pdf':'native/'+match[1]+'.png'
            if(!native[name])return send({error:'没有匹配的原生图纸'},404)
            res.writeHead(200,{'Content-Type':pdf?'application/pdf':'image/png'})
            return res.end(native[name])
          }
          const {zipped}=await bundle(v,{dir})
          res.writeHead(200, {'Content-Type':'application/zip', 'Content-Disposition':'attachment; filename="WishPCB-'+v.id+'.zip"'})
          return res.end(zipped)
        }
      }
      if (req.method === 'POST') {
        if (req.headers['content-type'] !== 'application/json' || req.headers['x-wishpcb'] !== '1')
          return send({error:'需要本地工作台请求'},403)
        if(path==='/api/eda-status')return send(await connection())
        const replay=path.match(/^\/api\/motion\/(v[1-9][0-9]{0,5}-[0-9a-f]{12})$/)
        if(replay&&motionBuild){
          if(checking)return send({error:'正在处理另一份工程，请稍后再试。'},409)
          checking=true
          try{
            const v=await loadDesign(replay[1],dir)
            if(!v.spec.drive)return send({error:'当前工程没有运动控制器。'},422)
            const files=await readFiles(v,dir)
            const script=fileURLToPath(new URL('../scripts/drive-replay.mjs',import.meta.url))
            await run(process.execPath,[script,v.id],{windowsHide:true,timeout:330000})
            const rows=await readReplay(v,files,dir)
            if(!rows)return send({error:'没有与当前工程匹配的回放。'},422)
            return send({id:v.id,stopMs:rows.map(r=>r.find(t=>t[8])[0])})
          }catch{return send({error:'未能完成回放，请检查本机 C 编译器、Python 和固件版本。若反馈太稀疏，先在命令行检查各状态。'},422)}
          finally{checking=false}
        }
        const desk=path.match(/^\/api\/desk\/(v[1-9][0-9]{0,5}-[0-9a-f]{12})$/)
        if(desk){
          if(checking)return send({error:'正在处理另一份工程，请稍后再试。'},409)
          checking=true
          try{
            const v=await loadDesign(desk[1],dir)
            if(!v.spec.hub)return send({error:'请选择通信调试板。'},404)
            const {desktopKit}=await import('./hub/desk.mjs')
            const {packed,filename,book}=await desktopKit(v,{dir,firmware:imageBuild(v.spec),book:'auto'})
            res.writeHead(200,{'X-WishPCB-Book':book,'Content-Type':'application/zip','Content-Disposition':'attachment; filename="'+filename+'"'})
            return res.end(packed)
          }catch{return send({error:'无法生成交付包。请核对本版原生复验、工程与制造资料，以及已启用的交叉编译器。'},422)}
          finally{checking=false}
        }
        const image=path.match(/^\/api\/(selftest|recorder)\/(v[1-9][0-9]{0,5}-[0-9a-f]{12})$/)
        if(image&&dir===root){
          if(checking)return send({error:'正在处理另一份工程，请稍后再试。'},409)
          checking=true
          try{
            const v=await loadDesign(image[2],dir)
            if(!imageBuild(v.spec))return send({error:'此平台尚未配置本机交叉编译器。'},422)
            const {selfTest,recorder}=await import('../scripts/auto-image.mjs')
            const {packed,filename}=await (image[1]==='recorder'?recorder:selfTest)(v)
            res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="'+filename+'"'})
            return res.end(packed)
          }catch{return send({error:'未能生成固件包。请核对记录功能、原生复验状态、工程和当前源码是否匹配，以及本机编译工具链。'},422)}
          finally{checking=false}
        }
        const edit = path.match(/^\/api\/open\/(v[1-9][0-9]{0,5}-[0-9a-f]{12})$/)
        if(edit && dir === root){
          if(checking)return send({error:'嘉立创 EDA 正在处理其他工程。'},409)
          checking=true
          try {
            const v=await loadDesign(edit[1],dir)
            const files=await readFiles(v,dir)
            const status=await connection()
            if(!status.local)return send({error:status.detail,connection:status},422)
            try{return send(await openEditable(v,files),201)}
            catch{return send({error:'未能确认副本已打开。请检查本地工程目录及外部交互权限，或先导出工程。'},422)}
          }finally{checking=false}
        }
        const check = path.match(/^\/api\/native\/(v[1-9][0-9]{0,5}-[0-9a-f]{12})$/)
        if(check && dir === root) {
          if(checking) return send({error:'正在检查另一份工程，请稍后再试。'},409)
          checking = true
          try {
            const v = await loadDesign(check[1], dir)
            await readFiles(v,dir)
            const status=await connection()
            if(!status.local)return send({error:status.detail,connection:status},422)
            const last = await nativeReport(v,dir)
            const script = fileURLToPath(new URL('../scripts/verify-native.mjs',import.meta.url))
            const failed = await run(process.execPath,[script,v.id],{windowsHide:true}).then(()=>false,()=>true)
            const next = await nativeReport(v,dir)
            if(!next || next.checkedAt===last?.checkedAt || (failed && next.ok && next.manufacturing?.ok))
              return send({error:'未取得新检查结果。请核对本地工程目录和外部交互权限。已保存的记录不代表本次通过。'},422)
            return send(next)
          } finally { checking = false }
        }
        if (path !== '/api/design'&&path !== '/api/trial'&&path!=='/api/understand') return send({error:'找不到内容'},404)
        let raw = ''
        req.setEncoding('utf8')
        for await (const part of req) {
          raw += part
          if (raw.length > 12000) return send({error:'输入过长'},413)
        }
        const {prompt, parent, provider, sample} = JSON.parse(raw)
        if(path==='/api/understand'){
          if(provider!==undefined&&provider!=='local')return send({error:'输入预览只使用本地解析。'},422)
          const previous=parent==null?null:await loadDesign(parent,dir)
          try{return send(await understand(prompt,previous))}
          catch(e){return send({issue:e.message})}
        }
        if(checking)return send({error:'正在处理另一份工程，请稍后再试。'},409)
        checking=true
        try{
          if(path==='/api/trial'){
            if(provider!==undefined&&provider!=='local')throw new Conflict('试排只使用本地规则。')
            if(sample!==undefined){
              const item=publicExamples.find(e=>e.name===sample)
              if(!item||prompt!==undefined||parent!==undefined)throw new Conflict('请选择已有的功能示例。')
              const chain=[]
              for(let e=item;e;e=publicExamples.find(a=>a.name===e.parent))chain.unshift(e)
              let previous=null,v=null
              for(const e of chain){
                previous=v
                const {intent}=await parseWish(e.prompt,{isRevision:!!previous,prior:previous?.spec,provider:'local'})
                v=plan(intent,previous)
              }
              return send({...v,metrics:comparison(v,previous),view:projectView(v.board,buildEda(v.board))})
            }
            const previous=parent==null?null:await loadDesign(parent,dir)
            if(previous)await readFiles(previous,dir)
            let parsed
            try{parsed=await parseWish(prompt,{provider:'local',isRevision:!!previous,prior:previous?.spec})}
            catch(e){throw new Conflict(e.message)}
            const v=await trials.preview(parsed.intent,previous)
            return send({...v,metrics:comparison(v,previous),view:projectView(v.board,buildEda(v.board))})
          }
          const design=await generate({prompt,parent,provider},{dir,solve:trials.commit})
          return send(await describe(design),201)
        }finally{checking=false}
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
