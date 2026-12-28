import {isDeepStrictEqual as same} from 'node:util'
import {captureFamilies as families} from '../auto/catalog.mjs'
import {usbReport} from '../auto/usb.mjs'
import {checkStm} from '../stm32/check.mjs'
import {parameters,meterSpec,validPose,fields} from './config.mjs'
import {ids,signals,forceNet,busNet,pullRefs,monitorFor} from './catalog.mjs'
import {terminalClearance} from './silk.mjs'
import {budgetFor,copperDrop,leadMm,pathDrop} from './resources.mjs'
import {kelvinPaths} from './lanes.mjs'

const length=p=>p.slice(1).reduce((s,[x,y],i)=>s+Math.hypot(x-p[i][0],y-p[i][1]),0)
const round=x=>Math.round(x*1000)/1000
const point=p=>[p.x,p.y].map(v=>Math.round(8*v)/8)
function paths(board){
  const index=new Map(board.components.flatMap(c=>c.pads.map(p=>[c.ref+'.'+p.number,p])))
  const pad=k=>index.get(k)
  return kelvinPaths(board.stm32.meter,pad,point).map(({a,z,bends,width,role})=>{
    const points=[point(pad(a)),...bends,point(pad(z))]
    const net=pad(a).net
    return {net,edge:[net,a,z].join('|'),points,width,role,mm:round(length(points))}
  })
}
export function pathQuality(b){
  const measured=b.traces.filter(t=>forceNet.test(t.net))
  const force=measured.filter(t=>t.width===2)
  const sense=measured.filter(t=>t.width===.2&&t.edge.split('|')[1].startsWith('R'))
  const vias=b.vias.filter(v=>forceNet.test(v.net)).length
  const distances=kind=>kind.map(t=>round(length(t.points)))
  const nets=re=>b.traces.filter(t=>re.test(t.net))
  const total=re=>round(nets(re).reduce((s,t)=>s+length(t.points),0))
  const kelvin=distances(sense)
  const pairs=b.stm32.meter.io.map(({i,mA})=>{
    const {out,input}=signals(i)
    const path=force.filter(t=>[out,input].includes(t.net))
    const mm=round(distances(path).reduce((a,c)=>a+c,0))
    // Approximation at 20 °C. Excludes plating, lands, terminals and wire.
    const copperMv=round(copperDrop(mA,mm))
    return {mm,copperMv}
  })
  return {pairs,kelvin,kelvinVias:vias,longest:Math.max(...kelvin,0),forceTracks:force.length,
    busLength:total(/^(SDA|SCL|MEM_)/),crystal:total(/^OSC_/)}
}
export function checkMeter(b,s,old){
  const fail=detail=>[{id:'constraints',label:'功耗仪约束',ok:false,detail}]
  try{
    const r=parameters({auto:true,meter:true,...s.requirements})
    const d=families.find(c=>c.model===s.mcu)
    if(!d||!validPose(s.placement,r.rails.length))return fail('主控或摆放组合无记录。')
    const expected=meterSpec(r,d,s.layerCount,{cornerRadiusMm:s.cornerRadiusMm},s.placement,{spec:s},budgetFor(b,r))
    if(!same(s,expected)||![2,4].includes(s.layerCount)||![s.layerCount,'auto'].includes(r.layerCount)||
      ['widthMm','heightMm'].some(k=>s[k]>fields[k][2]||r[k]&&r[k]!==s[k]||!Number.isInteger(s[k])))
      return fail('量程、步进、存储窗口、主控、引脚或板框偏离需求。')
  }catch(e){return fail(e.message)}
  const out=checkStm(b,s,old)
  if(out.some(c=>!c.ok))return out
  const part=ref=>b.components.find(c=>c.ref===ref)
  const wire=(ref,...nets)=>same(part(ref)?.pads.map(p=>p.net),nets)
  const passive=(ref,value,...nets)=>wire(ref,...nets)&&part(ref).value===value
  const {meter:t}=s,p=b.stm32.pinout
  const add=(id,label,ok,detail)=>out.push({id,label,ok:!!ok,detail})
  const coupled=(ref,cap,n)=>{
    const a=part(ref)?.pads[n-1],c=part(cap)?.pads[1]
    return a?.net==='3V3'&&passive(cap,'100nF','GND','3V3')&&Math.hypot(a.x-c.x,a.y-c.y)<2.2
  }
  const ports=t.io.every(e=>{
    const id=ids(e.i),{out:l,input:h}=signals(e.i),[ck,da]=busNet(e.bus)
    const a1=e.address&4?'3V3':'GND',a0=e.address&1?'3V3':'GND'
    const fine=e.type==='ina226'
    return wire(id.port,l,h)&&passive(id.shunt,e.mOhm+'mR',l,h)&&
      part(id.port).y+4<=s.heightMm-.3&&part(id.shunt).source.mpn===e.shunt&&
      wire(id.monitor,a1,a0,...(fine?[null]:[]),da,ck,'3V3','GND',...(fine?[l]:[]),l,h)&&
      e.address===[64,65,68,69][e.i%4]&&coupled(id.monitor,id.cap,fine?6:5)&&
      part(id.monitor).source.mpn===monitorFor(e).source.mpn
  })
  add('meter-ports','高侧串接与参考地',ports&&wire('J10','GND','GND')&&
    t.io.every(e=>[signals(e.i).out,signals(e.i).input].every(net=>
      b.components.filter(c=>c.pads.some(p=>p.net===net)).length===3)),
    '各路仅正极进出。端子 1 为负载侧，2 为供电侧。J10 共地参考，负载回流在板外闭合。')
  add('meter-scale','量程、分流压降与步进',t.io.every(e=>e.maxMv<=t.dropMv&&e.stepUa<=t.stepUa&&e.busUv<=t.busStepUv&&
    e.heatMw<=250*e.watts&&e.maxMv*1000<=.9*e.fsUv&&e.mOhm*e.mA/1000===e.dropMv),
    t.io.map(e=>'CH'+(e.i+1)+' '+e.mOhm+' mΩ / '+e.maxMv+' mV / '+e.stepUa+' µA').join('，')+'。步进不代表精度。')
  const q=pathQuality(b),expected=paths(b)
  const burden=t.io.every(e=>{
    const {mm}=q.pairs[e.i]
    const mv=e.mA*e.mOhm/1000*(1+(e.tolerance??1)/100+45*e.ppm/1e6)
    const total=mv+copperDrop(e.mA,mm)
    return mm===leadMm&&(!t.pathMv||total<=t.pathMv+1e-9)&&(!t.offsetUa||e.offsetUv*1000<=t.offsetUa*e.mOhm)&&
      (!t.dropPct||mv<=e.mV*t.dropPct/100+1e-9)&&(!t.pathPct||total<=e.mV*t.pathPct/100+1e-9)&&
      (!t.maxShuntMw||mv*e.mA/1000<=t.maxShuntMw+1e-9)
  })
  add('meter-burden','测量回路压降',burden,t.io.map(e=>'CH'+(e.i+1)+' '+pathDrop(e,q.pairs[e.i].mm)+' mV').join('，')+
    '。按分流上限加 20 °C 的 35 µm 铜线估算，不含焊盘、端子和线缆。')
  const kelvin=expected.length===b.traces.filter(t=>forceNet.test(t.net)).length&&expected.every(a=>
    b.traces.some(v=>v.edge===a.edge&&v.net===a.net&&v.layer==='top'&&v.width===a.width&&same(a.points,v.points)))
  add('meter-kelvin','载流和取样分路',kelvin&&!q.kelvinVias&&q.forceTracks===2*t.channels&&q.kelvin.length===2*t.channels&&
    q.longest<11&&q.kelvin.every((v,i)=>i%2===0||Math.abs(v-q.kelvin[i-1])<=.05),
    '每路 2 mm 直线进出，0.20 mm 取样线从电阻焊盘单独引出。最长 '+q.longest+' mm，换层 '+q.kelvinVias+' 次。')
  const signal=t.buses.every(({bus,pins})=>busNet(bus).every((net,i)=>p[pins[i]]?.net===net&&
    p[pins[i]].role==='GPIO_OD'&&passive(pullRefs(bus)[i],'2K2','3V3',net)))
  add('meter-serial','总线、地址与采样周期',signal&&t.budgetUs*t.rate<=1e6&&
    new Set(t.io.map(e=>e.bus+'-'+e.address)).size===t.channels&&
    t.io.every(e=>e.bus===Number(e.i>=(s.placement.split?Math.floor(t.channels/2):4))),
    '整组 '+t.rate+' Hz，顺序启动，各通道先后转换。轮询和上传估算 '+t.budgetUs+' µs / '+Math.floor(1e6/t.rate)+' µs。')
  add('meter-memory','缓存与断电记录',t.payload===t.frames*(8+4*t.channels)&&t.bytes<=b.stm32.device.ramKB*1024&&
    (!t.record?!part('U4'):t.slotBytes*2<=t.memoryBytes&&part('U4').source.mpn===t.memory&&
    wire('U4','GND','GND','GND','GND','MEM_DA','MEM_CK','GND','3V3')&&coupled('U4','C14',8)),
    t.frames+' 帧，采样区 '+t.payload+' B，含运行预留 '+t.bytes+' B。'+
    (t.record?'独立总线，双槽共需 '+2*t.slotBytes+' B，配置 '+t.memoryBytes+' B。':'只上传实时数据。'))
  add('meter-io','启动键与告警灯',(!t.indicator||p.PB14.net==='RUN_N'&&wire('D1','RUN_N','LED_A')&&passive('R6','2K2','3V3','LED_A'))&&
    (!t.armKey||p.PB15.net==='ARM_N'&&wire('SW2','ARM_N','GND')&&passive('R8','10K','3V3','ARM_N'))&&
    (!t.faultLeds||t.io.every(({i})=>{
      const {alarm,anode}=signals(i),ref=ids(i)
      return p[t.ledPins[i]].net===alarm&&wire(ref.led,alarm,anode)&&passive(ref.limit,'2K2','3V3',anode)
    })),(t.armKey?'SW2 或主机启动。':'仅主机启动。')+'低于 '+t.underPct+'% 标称电压或达到 '+t.overPct+'% 量程触发。仅提示，不关断电源。')
  const issue=terminalClearance(b)
  add('meter-label','正极进出线标注',!issue,issue??'OUT+ 和 IN+ 均在端子外侧，装配后可见。')
  const usb=usbReport(b)
  add('usb','USB 数据对与供电',usb.good&&s.baud===115200,'两根数据线 '+usb.n+' / '+usb.p+' mm，USB 只给仪器供电。')
  return out
}
