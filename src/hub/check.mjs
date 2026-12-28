import {checkSeparate} from './supply.mjs'
import {isDeepStrictEqual as same} from 'node:util'
import {fitting,panelClearance} from './frame.mjs'
import {makeSilk} from '../stm32/silk.mjs'
import {hubMark} from './silk.mjs'
import {qualified,conditions,electricalReason} from './electrical.mjs'
import {mountModel} from './mount.mjs'
import {usbReport} from '../auto/usb.mjs'
import {checkStm} from '../stm32/check.mjs'
import {parameters,hubSpec,validPose,fields} from './config.mjs'
import {busNet,chargeNet,differential} from './lanes.mjs'
import {screw,usesBlocks,isJL,widthFor} from './connection.mjs'
import {usesReference,families,ids,lines,net,balanced,pinNets,splitRx,rxNets,jumper,label,rateText} from './catalog.mjs'

const round=x=>Math.round(x*1000)/1000
const point=p=>[p.x,p.y].map(v=>Math.round(8*v)/8)
const length=t=>t.points.slice(1).reduce((l,[x,y],i)=>l+Math.hypot(x-t.points[i][0],y-t.points[i][1]),0)
export function pathQuality(b){
  const t=b.stm32.hub
  const total=n=>round(b.traces.filter(v=>v.net===n).reduce((l,a)=>l+length(a),0))
  const pairs=t.io.filter(balanced).flatMap(e=>{
    const groups=e.type==='can'?['LH']:e.type==='485'?['AB']:['AB','YZ']
    return groups.map(s=>{
      const nets=[...s].map(k=>net(e,k)),mm=nets.map(total)
      return {nets,mm,skew:round(Math.abs(mm[0]-mm[1]))}
    })
  })
  return {pairs,skew:Math.max(0,...pairs.map(p=>p.skew)),busVias:b.vias.filter(v=>busNet(v.net)).length,
    pump:Math.max(0,...b.traces.filter(v=>chargeNet(v.net)).map(v=>total(v.net))),
    data:round(b.traces.filter(v=>/^P\d+_D(IN|OUT)$/.test(v.net)).reduce((l,a)=>l+length(a),0)),
    crystal:round(total('OSC_IN')+total('OSC_OUT'))}
}
export function checkHub(b,s,old){
  const fail=detail=>[{id:'hub',label:'通信台约束',ok:false,detail}]
  try{
    const r=parameters({auto:true,hub:true,...s.requirements})
    const d=families.find(c=>c.model===s.mcu)
    if(!d||!validPose(s.placement)||s.placement.fan>=8&&!usesBlocks(r))return fail('无此主控或布置。')
    const expected=hubSpec(r,d,s.layerCount,{cornerRadiusMm:s.cornerRadiusMm},s.placement,{spec:s})
    if(!same(expected,s)||![2,4].includes(s.layerCount)||!['auto',s.layerCount].includes(r.layerCount)||
      ['widthMm','heightMm'].some(k=>s[k]>fields[k][2]||r[k]&&s[k]!==r[k]||!Number.isInteger(s[k])))
      return fail('资源、速率、接口、电平、板框或选型偏离需求。')
  }catch(e){return fail(e.message)}
  const out=checkStm(b,s,old)
  if(out.some(c=>!c.ok))return out
  const add=(id,label,ok,detail)=>out.push({id,label,ok:!!ok,detail})
  const m=s.hub.supportMm||s.hub.external5V||usesBlocks(s.hub)?mountModel({id:'verify',board:b,spec:s}):null
  if(s.hub.external5V){
    const swd=m.headers.find(c=>c.ref==='J2')
    const clear=m.xh?.clear&&!m.contacts.length&&swd?.limit>=.8
    add('hub-plugs','电源与下载插头',clear,clear?'J4 每侧留 1 mm，外壳上方留直出线空间，距板边还余 '+m.xh.edge+
      ' mm。J2 每侧按 0.8 mm 复核，可用上限 '+swd.limit+' mm。须核对实际插头与线束。':'J4 与 J2 必须同时容得下线束，检查插接空间和本体间距。')
  }
  if(s.hub.supportMm){
    const radius=s.hub.supportMm/2,min=Math.min(...m.holes.map(o=>o.radius))
    const left=+(min-radius).toFixed(6)
    const ok=!m.contacts.length&&left>=s.hub.supportMarginMm&&b.components.find(c=>c.ref==='J1')?.y===s.usbCenterY
    add('hub-support','安装孔支承与 USB 避让',ok,'绝缘面 Ø'+s.hub.supportMm+' mm，中心内移至距相邻直边 '+s.mountingInsetMm+
      ' mm。扣除外径后最小径向余量 '+left+' mm，要求 '+s.hub.supportMarginMm+' mm。USB 中心距上边 '+s.usbCenterY+' mm。')
  }
  if(fitting(s.requirements)){
    const space=panelClearance(b)
    add('hub-fit','接口与机壳空间',space.ok,space.ok?space.count+(usesBlocks(s.hub)?' 组接口和跳帽，距相邻器件至少 ':' 组排针和跳帽，距相邻器件至少 ')+space.gap+' mm，端口分区要求至少 '+space.pitch+' mm。':space.problems.join('，'))
  }
  if(usesBlocks(s.hub)){
    const tests=m.accessTests??[],best=tests.toSorted((a,b)=>a.spare-b.spare)[0]
    const need=s.hub.io.filter(screw).reduce((n,e)=>n+lines(e).length,0)
    add('hub-tools','端子拧线空间',tests.length===need&&best?.spare>=0&&!m.contacts.length,
      best?need+' 个螺钉逐一检查，按直径 4 mm 工具杆估算。最紧位置 '+best.ref+'.'+best.pin+' 靠近 '+best.nearest+'，余量下界 '+best.spare+' mm。需实物复核。':'接线端子缺失。')
  }
  const part=id=>b.components.find(c=>c.ref===id)
  const wire=(id,...nets)=>same(part(id)?.pads.map(p=>p.net),nets)
  const passive=(ref,value,...nets)=>part(ref)?.value===value&&same(part(ref)?.pads.map(p=>p.net).sort(),nets.sort())
  const {hub:t}=s,{pinout:p,device:d}=b.stm32
  const unique=new Set(t.io.map(e=>e.controller)).size===t.io.length
  const usb=usbReport(b)
  add('usb','USB 通信与供电',usb.good&&s.baud===921600&&Math.abs(t.pc.ppm)<=15000&&p.PA9.net==='TX1'&&p.PA10.net==='RX1',
    'USB 数据对 '+usb.n+' / '+usb.p+' mm，主机独占 USART1，921600 8N1。')
  if(t.external5V)add('split','独立供电与收发通路',checkSeparate(b),
    'J4 正端串联 D5 后供主板，USB 5 V 只供桥侧。U8 的两侧分别供电，串口上拉不跨电源。共地，须实测掉电与漏电。')
  if(s.layerCount===2)add('hub-usb-tv','数据线保护与回流',part('D4')?.source?.mpn===s.usbProtector&&
    wire('D4','USB_N','USB_P','GND')&&!b.traces.some(t=>t.edge.startsWith('VBUS|D4.')),
    'D4 仅保护 D− 与 D+，VBUS 不穿过数据线下方。导出后复验底层光绘。')
  add('hub-resources','控制器与缓存',unique&&t.ram<=d.ramKB*1024&&t.io.every(e=>{
    const z=e.timing
    return p[e.tx].net===net(e,'DIN')&&p[e.rx].net===net(e,'DOUT')&&
      (e.type==='can'?z.clock===e.rate*z.brp*(1+z.bs1+z.bs2)&&z.sjw<=z.bs2&&z.samplePct>=75&&z.samplePct<=90:
        e.controller!==1&&Math.abs(z.clock/z.div/e.rate-1)<=.015)
  }),t.need+' 路异步串口 + 1 路电脑串口'+(t.hasCan?' + 独立 CAN':'')+'，估计需 '+t.ram+' B SRAM（含预留）。')
  for(const e of t.io){
    const id=ids(e.i),f=k=>net(e,k),ic=part(id.u),g=jumper(e)
    const ohms=e.terminationOhm??120
    const ok=wire(id.j,...lines(e))&&(!g?!part(id.link):wire(id.link,...g))&&
      (!e.term?!part(id.term):part(id.term)?.value===ohms+'R'&&part(id.link)?.value===ohms+'R'&&
        part(id.term)?.source.mpn===(ohms===100?'PS06W2F1000T5E':'RC1206FR-07120RL')&&
        wire(id.term,f('TERM'),f(e.type==='can'?'H':e.type==='422'?'A':'B')))
    const near=(k,supply,n,chip=ic)=>{
      if(!chip)return false
      const pad=chip.pads[k-1],cap=part(id.c(n))
      const power=cap?.pads.find(p=>p.net===supply)
      return cap?.value==='100nF'&&cap.pads.some(p=>p.net==='GND')&&pad.net===supply&&power&&Math.hypot(power.x-pad.x,power.y-pad.y)<2.4
    }
    const receive=part(id.rxu),remote=splitRx(e)
    const guard=!e.txHiZ||!!e.en&&passive(id.gate,'10K',f('EN'),'GND')&&
      (remote?receive?.value===e.part&&wire(id.rxu,...rxNets(e))&&
        near(1,f('REF'),2,receive)&&near(6,'3V3',3,receive):
        !receive&&passive(id.idle,'47K','3V3',f('DOUT')))
    const coupled=e.txHiZ?near(1,'3V3',0)&&near(6,remote?f('REF'):'3V3',1):!ic||near(({can:3,485:8,422:14,232:15,uart:3})[e.type],'3V3',0)&&
      (e.type!=='uart'||near(7,f('REF'),1))
    const idle=passive(e.type==='uart'?id.bias:id.idle,'10K','3V3',f('DIN'))
    const pump=e.type!=='232'||[['C1P','C1M'],['C2P','C2M'],['VP'],['VM']].every(([a,b],i)=>
      passive(id.c(i+1),'100nF',f(a),b?f(b):'GND'))
    const ttl=e.type!=='uart'||part(id.tx)?.value==='100R'&&part(id.rx)?.value==='100R'&&
      (!usesReference(e)||passive(id.idle,'47K',f('BIN'),f('REF')))
    const valid=ok&&guard&&coupled&&idle&&pump&&ttl&&(e.part==='3V3'?!ic&&e.level===3.3&&!e.targetRef:ic?.value===e.part&&wire(id.u,...pinNets(e)))&&
      (e.type!=='can'||wire(id.esd,f('L'),f('H'),'GND')&&(!e.hwSilent||wire(id.bias,f('S'),'3V3')))&&
      (!e.led||p[e.led].net===f('LED')&&wire(id.led,f('LED'),f('ALED'))&&wire(id.limit,'3V3',f('ALED')))&&
      (!e.en||p[e.en].net===f(e.hwSilent?'S':'EN')&&passive(e.txHiZ?id.gate:id.bias,'10K',e.hwSilent?'3V3':'GND',f(e.hwSilent?'S':'EN')))&&
      (e.type!=='uart'||wire(id.tx,f(ic?'BOUT':'DIN'),f('JTX'))&&wire(id.rx,f(usesReference(e)?'BIN':'DOUT'),f('RX')))
    if(screw(e)||isJL(part(id.j)??{})){
      const jack=part(id.j),n=lines(e).length
      const good=screw(e)&&jack?.source.mpn==='JL102-3500'+n+'G01'&&jack.footprint==='JL102_1x0'+n+'_P3.50'&&
        jack.y===s.heightMm-8&&jack.body.width===widthFor(n)&&jack.body.height===11.4&&
        jack.pads.every((p,i)=>p.drill===1.1&&p.diameter===2&&p.y===jack.y&&Math.abs(p.x-jack.x-(i-(n-1)/2)*3.5)<1e-5)
      add('hub-connector'+(e.i+1),'P'+(e.i+1)+' · 螺钉端子与进线',good,n+' 位，3.50 mm 脚距，1.10 mm 成品孔径。端子朝板边，针序从左到右。')
    }
    if(qualified(e))add('hub-phy'+(e.i+1),'P'+(e.i+1)+' · 收发器电气条件',
      ic?.source?.mpn===e.part&&!electricalReason(e,e.part),conditions(e))
    add('hub-p'+(e.i+1),'P'+(e.i+1)+' · '+label[e.type],valid,rateText(e)+'，'+e.part+'，'+
      (e.type==='can'?'采样点 '+e.timing.samplePct+'%':('波特率误差 '+e.timing.ppm+' ppm'))+'。'+
      (e.txHiZ?'TX 默认高阻，RX 常开。':'')+(g?id.link+(e.term?' 跳选 '+ohms+' Ω。':' 断开时不输出 TX。'):''))
  }
  const q=pathQuality(b)
  const pad=k=>{const [id,n]=k.split('.');return part(id).pads[+n-1]}
  const paths=t.io.filter(balanced).flatMap(e=>differential(e,{pad,point}))
  const bus=b.traces.filter(t=>busNet(t.net))
  add('hub-pairs','差分通道与终端',!q.busVias&&q.skew<=.1&&paths.length===bus.length&&paths.every(([a,z,bends])=>
    bus.some(t=>t.edge===[pad(a).net,a,z].join('|')&&t.layer==='top'&&t.width===.22&&same(t.points,[point(pad(a)),...bends,point(pad(z))]))),
    q.pairs.length?q.pairs.length+' 组，全程顶层，最大线长差 '+q.skew+' mm。按走线中心线计算，不表示阻抗已实测。':'本版无差分接口。')
  const pumps=b.traces.filter(t=>chargeNet(t.net))
  add('hub-pump','电荷泵短回路',pumps.length===6*t.io.filter(e=>e.type==='232').length&&pumps.every(v=>v.layer==='top')&&
    !b.vias.some(v=>chargeNet(v.net))&&q.pump<=5.5,q.pump?'四颗飞跨与储能电容。最长连接 '+q.pump+' mm，不换层。':'本版不需要电荷泵。')
  const silk=makeSilk(b)
  const missing=b.components.filter(c=>{
    const mark=hubMark(c)
    if(!mark)return false
    const matches=([x,y],[a,z])=>Math.hypot(x-c.x-a,y-c.y-z)<.002
    return !silk.get(c.ref)?.paths.some(({points:p})=>p?.length>=2&&matches(p[0],mark[2])&&matches(p[1],mark[3]))
  })
  if(t.external5V){
    const pos=silk.get('J4'),marks=pos?.labels
    if(!marks?.some(l=>l.value==='+5V'&&l.x>part('J4').x)||!marks?.some(l=>l.value==='G'&&l.x<part('J4').x))missing.push(part('J4'))
    if(!silk.get('D5')?.paths.some(p=>p.points?.length===2&&p.points.every(q=>q[0]>part('D5').x+3.5)))missing.push(part('D5'))
  }
  const unlabeled=b.components.filter(c=>!silk.get(c.ref)?.label)
  const lights=t.io.filter(e=>e.led&&part(ids(e.i).led).y<10&&
    !silk.get('board').labels.some(q=>q.value==='P'+(e.i+1)))
  add('hub-labels','位号与灯号',!unlabeled.length&&!lights.length,
    (unlabeled.length?'缺位号 '+unlabeled.map(c=>c.ref).join('、')+'。':b.components.length+' 个元件均有位号。')+
    (lights.length?'缺端口灯号 '+lights.map(e=>'P'+(e.i+1)).join('、')+'。':''))
  add('hub-ink','方向与引脚标记',missing.length===0,missing.length?missing.map(c=>c.ref).join('、')+' 的 1 脚标志被遮挡。':
    '逐个比对接口芯片与 CAN 保护器件的 1 脚丝印，出图后再核对顶层光绘。')
  add('hub-safety','复位与许可',(!t.key||wire('SW2','ARM_N','GND')&&wire('R8','3V3','ARM_N')&&p[t.key].net==='ARM_N')&&
    (!t.run||wire('D1','RUN_N','LED_A')&&p[t.run].net==='RUN_N')&&t.idleMs>0,
    '复位不发帧。'+(t.key?'按 SW2 后允许上位机确认。':'仅由电脑确认。')+t.idleMs+' ms 无心跳撤销许可。TTL 硬件断开需取下 TX 跳帽。')
  return out
}
