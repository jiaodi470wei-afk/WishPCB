import {createHash} from 'node:crypto'
import {readFile,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'

const assets=name=>readFileSync(new URL('../../web/'+name,import.meta.url),'utf8').replaceAll('\r','').trim()
const script=assets('motion-player.js'),style=assets('motion-player.css')
const hash=(data,type='hex')=>createHash('sha256').update(data).digest(type)
const esc=x=>String(x).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
export const replayPolicy="default-src 'none'; style-src 'sha256-"+hash(style,'base64')+"'; script-src 'sha256-"+hash(script,'base64')+"'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"

export const replayName=id=>'motion-'+id+'.json'
export function validSamples(d,samples){
  if(!Array.isArray(samples)||samples.length!==3)return false
  return samples.every((rows,i)=>{
    if(!Array.isArray(rows)||rows.length<20||rows.length>800)return false
    let end=false,drive=false,reversed=false,start=false,restore=false,last=-1
    for(const row of rows){
      if(!Array.isArray(row)||row.length!==12||!row.every(n=>Number.isInteger(n)&&Math.abs(n)<=32767))return false
      const [t,a,b,ra,rb,da,db,state,trip,go,contact,clk]=row
      if(t<=last||t-last>10||t>6000||(last===-1&&t!==0))return false
      last=t
      if(![0,1,2,3].includes(state)||![go,contact,clk].every(n=>n===0||n===1))return false
      if(Math.abs(a)>d.maxRpm||Math.abs(b)>d.maxRpm||Math.abs(da)>850||Math.abs(db)>850||
        (d.axes===1&&(b||rb||db))||Boolean(go)!==(state===2||state===3)||Boolean(clk)!==(state===2))return false
      if(!!contact!==(i!==1||t<1800||t>=1880)||(!contact&&go)||((da||db)&&state!==3))return false
      if(t<339&&go)return false
      if(clk&&t===339)start=true
      if(da>0&&ra>0&&(d.axes===1||db>0&&rb>0))drive=true
      if(t>=1880&&da<0&&ra<0)reversed=true
      if(end&&(go||da||db))return false
      if(i===1&&end&&contact&&t>=1880)restore=true
      if(trip){
        if(trip!==[2,5,6+d.axes][i]||go||da||db)return false
        if(!end){
          if(i===0&&t!==3960+d.timeoutMs)return false
          if(i===1&&t!==1800)return false
          if(i===2&&(t<1800||t>=1800+d.feedbackMs))return false
        }
        end=true
      }
    }
    return start&&drive&&end&&(i!==0||reversed&&rows.some(r=>r[0]>=1880&&!r[5])&&rows.some(r=>r[0]===3960))&&(i!==1||restore)
  })
}
export function makeReplay(v,files,samples){
  if(!validSamples(v.spec.drive,samples))throw Error('这组模型参数未重现三个预期场景，请检查反馈分辨率和超时设置。')
  return {version:1,id:v.id,design:hash(files['design.json']),samples}
}
export async function readReplay(v,files,dir){
  if(!v.spec.drive||!/^v\d+-[0-9a-f]{12}$/.test(v.id))return
  const path=join(dir,'..','artifacts',replayName(v.id))
  try{
    if((await stat(path)).size>220000)return
    const row=JSON.parse(await readFile(path,'utf8'))
    if(row.version===1&&row.id===v.id&&row.design===hash(files['design.json'])&&validSamples(v.spec.drive,row.samples))return row.samples
  }catch{return}
}

// Only numeric data crosses the page boundary. Files saved alongside the
// project cannot supply executable content or arbitrary labels to the UI.
export function replayPage(v,samples){
  const {drive:d,mcu}=v.spec
  if(!validSamples(d,samples))throw Error('测试记录不完整。')
  const dual=d.axes===2
  const stat=(i,name)=>`<div class="reading ax${i}"><div>${name} 轴估算 <small>rpm</small></div><strong id="speed${i}"></strong><div>指令 <b id="cmd${i}"></b> <span>·</span> 占空比 <b id="pwm${i}"></b></div></div>`
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>愿板 · ${dual?'双':'单'}轴调速回放 ${esc(v.id)}</title><style>${style}</style></head>
<body><main>
<header><div class="brand"><i></i>愿板 <span>／</span> 控制验证</div><span class="mark">离线回放 · 合成反馈</span></header>
<section class="intro"><div><h1>${dual?'双':'单'}轴调速台</h1>
<p>${esc(mcu)}　/　${esc(d.driver)}　/　${esc(d.cpr)} 计数每转</p></div>
<nav aria-label="测试场景"><button data-case="0">换向与断联</button><button data-case="1">停机回路</button><button data-case="2">${dual?'B':'A'} 轴丢反馈</button></nav></section>
<section class="panel"><div class="panel-top">
<div class="legend"><b><i></i>A 轴</b>${dual?'<b><i></i>B 轴</b>':''}<span><u></u>上位机目标</span><span><u></u>固件估算</span></div>
<output id="clock"></output></div>
<div id="scope"><canvas id="chart" aria-label="上图为目标与估算转速，下图为有符号占空比。可用下方滑块浏览每个时间点。"></canvas></div>
<div class="play"><button id="play">播放</button><input aria-label="回放进度，毫秒" id="seek" type="range" min="0" step="1"><button id="rate" aria-label="切换播放速度">1×</button></div></section>
<section class="readouts">${stat(0,'A')}${dual?stat(1,'B'):''}<div class="reading"><div>停机触点　<span id="contact"></span></div><strong id="state"></strong><div id="gate"></div></div></section>
<section class="log"><h2 id="title"></h2><p id="explain"></p><div id="events"></div></section>
<footer>${esc(v.id)}　·　控制程序由主机编译执行，时钟、引脚和反馈计数由测试程序提供。每毫秒计算一次，以一阶惯性生成脉冲，A 轴时间常数 90 ms${dual?'，B 轴 125 ms':''}。图中停驱表示驱动许可撤销，机械机构仍可能滑行。曲线用于检查控制逻辑，无法验证实物响应、温升及电气性能。页面不会连接设备。</footer>
</main><script id="samples" type="application/json">${JSON.stringify({dual,samples})}</script><script>${script}</script></body></html>`
}
