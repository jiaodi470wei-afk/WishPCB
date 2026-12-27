// RS-485 从站的全交叉试排。仅执行本地图纸生成、网络回读和程序核对。
// 嘉立创专业版的客户端验证另用 board-lab.mjs --wired。
import assert from 'node:assert/strict'
import {Worker,isMainThread,workerData,parentPort} from 'node:worker_threads'
import {plan} from '../src/planner.mjs'
import {instrumentFacts} from '../src/instrument.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {bringup} from '../src/bringup.mjs'
import {boardGraphics,assemblyGraphics} from '../src/eda/artwork.mjs'
import {rsPins} from '../src/rs485.mjs'

const inputs=[[],['4-20mA'],[10,'0-20mA'],[5,'4-20mA',10],['4-20mA',10,'0-20mA',3.3]]
const contexts=[
  {light:true},{air:true},{sensor:'DS18B20'},{air:true,logging:true},
  {light:true,display:true,clock:true,logging:true},
  {sensor:'DS18B20',logging:true,clock:true,display:true},
  {air:true,light:true,fan:true,display:true,clock:true,logging:true},
  {sensor:'DS18B20',fan:true,display:true,clock:true,logging:true}
]
const tasks=[]
for(const termination of ['jumper','end','none'])for(const signals of inputs){
  for(const externalAdc of signals.length?[false,true]:[false])for(const extra of contexts){
    const i=tasks.length
    tasks.push({instrument:true,rs485:true,station:1+i%247,termination,
      baud:i%2?9600:19200,framing:i%3?'8E1':'8N2',idleSafe:i%5===0,budgetCny:280,
      ...(signals.length?{inputs:signals.length,signals,externalAdc}:{}),...extra})
  }
}
function verify(intent){
  const v=plan(intent)
  const {board:b,spec:s,checks}=v
  assert.ok(checks.every(c=>c.ok))
  assert.ok(b.widthMm<=120&&b.heightMm<=100)
  assert.equal(s.rsPart,s.idleSafe?'MAX3072EEPA+':'MAX3485EBN')
  const {terminals}=projectView(b,buildEda(b))
  const pads=b.components.flatMap(c=>c.pads)
  assert.equal(terminals.pins,pads.length)
  assert.equal(terminals.nets,new Set(pads.map(p=>p.net).filter(Boolean)).size)
  const port=ref=>b.components.find(c=>c.ref===ref)?.pads.map(p=>p.net)
  assert.deepEqual(port('U6'),rsPins)
  assert.deepEqual(port('J6'),['RS_B','RS_A','GND'])
  assert.deepEqual(port('J7'),s.termination==='jumper'?['RS_A','TERM_A']:undefined)
  assert.equal(!!port('R50'),s.termination!=='none')
  const ink=assemblyGraphics(b)
  assert.ok([...ink.values()].every(c=>c.label))
  const labels=boardGraphics(b,ink).labels.map(l=>l.value)
  for(const mark of ['A+','B-','0V',...(port('J7')?['120R']:[])])assert.ok(labels.includes(mark),mark+' 丝印缺失')
  const ports=b.components.filter(c=>c.kind==='header')
  for(const port of ports)assert.ok(labels.includes(port.value),port.ref+' 模块丝印缺失')
  assert.equal(labels.filter(v=>v==='SDA').length,ports.length,'I²C 针序标注缺失')
  const files=bringup(b,s),program=files['firmware/main.py']
  const cfg=JSON.parse(JSON.parse(program.match(/^CONFIG = json\.loads\((.+)\)$/m)[1]))
  assert.ok(files['firmware/poll.py'].includes(s.station+', '+s.baud+', "'+s.framing+'"'))
  assert.deepEqual([cfg.pins.RS_TX,cfg.pins.RS_RX,cfg.pins.RS_EN],[0,1,2])
  if(s.externalAdc)assert.deepEqual([cfg.pins.SPI_MOSI,cfg.pins.SPI_MISO],[26,4])
  if(s.sensor==='DS18B20')assert.equal(cfg.pins.DQ,!s.externalAdc&&s.inputs===4?4:29)
  assert.equal(cfg.profile.filter(Boolean).length,intent.inputs??0)
  const f=instrumentFacts(b,s),{a,b:inv,termA=0,termB=0}=f.line
  return {pins:terminals.pins,nets:terminals.nets,bus:Math.max(a,inv),delta:Math.abs(a-inv),
    branch:Math.max(termA,termB),rail:f.railMa}
}

if(!isMainThread){
  for(const i of workerData){
    try{parentPort.postMessage({i,stats:verify(tasks[i])})}
    catch(e){parentPort.postMessage({i,error:e.message.slice(0,200)})}
  }
}else{
  const chosen=process.argv.slice(2).map(Number)
  const keys=chosen.length?chosen:tasks.map((_,i)=>i)
  if(keys.some(i=>!tasks[i]))throw new Error('指定的用例序号不在矩阵内。')
  const count=Math.min(4,keys.length)
  const workers=Array.from({length:count},(_,thread)=>new Worker(new URL(import.meta.url),{workerData:keys.filter((_,i)=>i%count===thread)}))
  const stats={ok:0,failed:0,pins:0,nets:0,bus:0,delta:0,branch:0,rail:0}
  await Promise.all(workers.map(w=>new Promise((resolve,reject)=>{
    w.on('message',({i,stats:row,error})=>{
      if(error){
        ++stats.failed
        console.error(i,JSON.stringify(tasks[i]),error)
      }else{
        ++stats.ok
        for(const key of ['pins','nets'])stats[key]+=row[key]
        for(const key of ['bus','delta','branch','rail'])stats[key]=Math.max(stats[key],row[key])
      }
      if((stats.ok+stats.failed)%24===0)console.log('进度',stats.ok+stats.failed,'/',keys.length)
    })
    w.on('error',reject)
    w.on('exit',code=>code?reject(Error('验证线程未正常退出')):resolve())
  })))
  console.log(JSON.stringify(stats))
  assert.equal(stats.ok,keys.length)
}
