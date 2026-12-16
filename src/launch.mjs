import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { start } from './server.mjs'

const port = Number(process.env.WISH_PORT || 4173)
const url = 'http://127.0.0.1:' + port
const app = start(port)
try {
  await once(app,'listening')
  console.log('愿板工作台已开启。关闭本窗口可停止服务。')
} catch (err) {
  if (err.code !== 'EADDRINUSE') throw err
  const installed = await fetch(url+'/api/list',{signal:AbortSignal.timeout(2000)})
    .then(r=>r.json()).catch(()=>null)
  if (installed?.app !== 'WishPCB') throw new Error('端口被其他程序占用。请另设 WISH_PORT。')
}
console.log(url)
if (process.platform === 'win32')
  execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true},
    error=>{if(error)console.log('请复制上面的链接到浏览器打开工作台。')})
