import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { start, workbenchVersion } from './server.mjs'
import { designSchema } from './planner.mjs'
import { prepareDesktop } from './eda/startup.mjs'

// 升级时旧进程可能仍在使用之前的需求解析规则。保留旧窗口和未提交的输入，
// 仅当它确实是旧版愿板时才尝试相邻端口。不得把用户带到无关服务。
async function workbench(port,remaining=8){
  const url='http://127.0.0.1:'+port
  const app=start(port)
  try{
    await once(app,'listening')
    console.log('愿板工作台已开启。关闭本窗口可停止服务。')
  }catch(err){
    if(err.code!=='EADDRINUSE')throw err
    const installed=await fetch(url+'/api/list',{signal:AbortSignal.timeout(4000),redirect:'error'})
      .then(r=>r.ok?r.json():null).catch(()=>null)
    if(installed?.app!=='WishPCB')throw new Error('端口被其他程序占用。请另设 WISH_PORT。')
    if(installed.designSchema!==designSchema||installed.release!==workbenchVersion){
      if(remaining&&port<65535)return workbench(port+1,remaining-1)
      throw new Error('相邻端口均有不同版本的愿板在运行。请另设 WISH_PORT。')
    }
  }
  return url
}
const selection=process.argv.indexOf('--design')
const design=selection<0?null:process.argv[selection+1]
if(selection>=0&&!/^v[1-9]\d{0,5}-[a-f0-9]{12}$/.test(design??''))throw new Error('请指定有效的工程版本号。')
const base=await workbench(Number(process.env.WISH_PORT||4173))
if(process.platform==='win32'&&process.argv.includes('--eda')){
  const status=await prepareDesktop()
  console.log(status.local?'嘉立创 EDA 已连接，'+status.label+'。':status.detail+' 仍可使用愿板本地设计。')
}
const url=base+(design?'/#'+design:process.argv.includes('--new')?'/?flow=eda#new':process.argv.includes('--auto')?'/auto.html#new':'')
console.log(url)
if (process.platform === 'win32')
  execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true},
    error=>{if(error)console.log('请复制上面的链接到浏览器打开工作台。')})
