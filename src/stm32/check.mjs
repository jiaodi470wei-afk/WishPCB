import {busSummary} from '../auto/bus.mjs'
import {stackValid} from '../stack.mjs'
import {isDeepStrictEqual as same} from 'node:util'
import {edgeDistance,boxDistance} from '../outline.mjs'
import {obstacles,clear,gap} from './geometry.mjs'
import {connectivity} from './return.mjs'
import {byName} from './catalog.mjs'
import {mountingDrills,mounting} from './mechanics.mjs'
import {clockFor} from './config.mjs'
import {instruments} from './peripherals.mjs'
import {place} from './layout.mjs'

const result=(id,label,ok,detail)=>({id,label,ok:!!ok,detail})
const good=(id,label,s)=>result(id,label,true,s)
const bad=(id,label,s)=>result(id,label,false,s)
const pair=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const validPoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)
const duplicate=items=>new Set(items).size!==items.length
const mm=n=>Number(n.toFixed(3))

export function checkMixed(board,placementOnly=false){
  const failures=[],pads=board.components.flatMap(c=>c.pads),smd=pads.filter(p=>p.smd)
  const holes=[...board.holes,...board.vias,...pads.filter(p=>!p.smd)]
  const all=obstacles(board)
  const l=board.traces,v=board.vias
  const actual=new Set(pads.map(p=>p.net).filter(Boolean))
  function expect(ok,reason){if(!ok&&failures.length<3)failures.push(reason)}
  const fixtures=board.holes.filter(p=>!p.owner),pegs=board.holes.filter(p=>p.owner)
  const jack=board.components.find(c=>c.kind==='din')
  expect(board.stm32?.surface?.din?jack?.ref==='J11'&&pegs.length===2&&pegs.every((h,i)=>h.owner===jack.ref&&h.x===jack.x+(i?7.5:-7.5)&&h.y===7&&h.drill===2.4):!pegs.length,'定位孔需与 DIN 插座匹配')
  expect(!!board.ground&&fixtures.length===4&&fixtures.every(p=>mountingDrills.includes(p.drill)&&p.drill===board.holes[0].drill),'缺少地铜区或安装孔')
  expect(!duplicate([...l,...v].map(t=>t.id))&&!duplicate(board.components.map(c=>c.ref)),'标识重复')
  expect(pads.every(p=>p.smd?p.drill===0&&p.width>=.3&&p.height>=.3:p.drill>=.3&&p.diameter>=p.drill+.34),'焊盘尺寸无效')
  expect(v.every(p=>actual.has(p.net)&&p.drill===.3&&p.diameter===.65),'过孔网络、钻径或铜环无效')
  expect(l.every(t=>actual.has(t.net)&&['top','bottom'].includes(t.layer)&&Number.isFinite(t.width)&&t.width>=.18&&
    t.width<=(board.stm32?.meter&&/^(SRC|LOAD)[1-8]$/.test(t.net)?2:board.stm32?.drive&&/^(VM(_IN)?|M[AB][12])$/.test(t.net)?1:.5)&&
    t.points.length>1&&t.points.every((p,i)=>{
      if(!validPoint(p))return false
      if(!i)return true
      const [x,y]=t.points[i-1],a=Math.abs(x-p[0]),b=Math.abs(y-p[1])
      return a+b>0&&(a===0||b===0||Math.abs(a-b)<1e-7)
    })),'走线层、线宽、长度或转角无效')
  const nearEdge=(x,y)=>edgeDistance(board,x,y)
  for(const [i,c] of board.components.entries()){
    const a=c.body
    const nose=c.kind==='usb-b'&&c.ref==='J1'&&c.footprint==='USB-B01_SOF-G006_E'
    if(nose)expect(Math.abs(a.x+a.width-board.widthMm-2.81)<.001,'J1 插拔面必须在右板边外 2.81 mm')
    const din=c.kind==='din'&&c.footprint==='SDS-50J_N'&&c.ref==='J11'
    if(din)expect(a.y===-.5&&c.locked,'J11 插拔面外伸 0.5 mm，须与定位孔一起锁定')
    expect(boxDistance(board,a.x,din?.5:a.y,nose?board.widthMm-.5:a.x+a.width,a.y+a.height)>=.3,c.ref+' 的本体过于靠近板边')
    for(const q of board.components.slice(i+1)){
      const b=q.body
      const dx=Math.max(a.x-b.x-b.width,b.x-a.x-a.width,0)
      const dy=Math.max(a.y-b.y-b.height,b.y-a.y-a.height,0)
      expect(Math.hypot(dx,dy)>=.2-1e-8,c.ref+' 与 '+q.ref+' 本体间距不足')
    }
    for(const h of board.holes){
      if(h.owner===c.ref&&din)continue
      const dx=Math.max(a.x-h.x,h.x-a.x-a.width,0),dy=Math.max(a.y-h.y,h.y-a.y-a.height,0)
      expect(Math.hypot(dx,dy)>=(h.drill>2.7?3:2.5),c.ref+' 侵入 '+h.id+' 装配空间')
    }
  }
  for(const [i,p] of holes.entries()){
    expect(nearEdge(p.x,p.y)>=p.drill/2+.65,'孔至板边不足')
    for(const q of holes.slice(i+1))expect(pair(p,q)>=(p.drill+q.drill)/2+.45-1e-8,'孔间距不足')
  }
  let web=Infinity,smallest=Infinity
  const mask=p=>p.kind==='smd'?.04:p.kind==='pth'?.05:null
  for(const [i,a] of all.entries()){
    const edge=a.rect?boxDistance(board,a.x,a.y,a.u,a.v):Math.min(nearEdge(a.x,a.y),nearEdge(a.u,a.v))-a.r
    expect(edge>=.32-1e-7,a.ref+' 板边间距不足')
    for(let j=0;j<i;j++){
      const b=all[j]
      if(!(a.layers&b.layers))continue
      if(!clear(a,b))expect(false,a.ref+' 与 '+b.ref+' 铜间距 '+mm(gap(a,b))+' mm')
      if(a.net!==b.net&&a.kind!=='hole'&&b.kind!=='hole')smallest=Math.min(smallest,gap(a,b))
      if(mask(a)!==null&&mask(b)!==null)web=Math.min(web,gap(a,b)-mask(a)-mask(b))
    }
  }
  expect(web>=.1-1e-7,'阻焊桥不足 0.10 mm')
  if(failures.length)return [bad('mixed-clearance','混装几何检查',failures.join('，'))]
  if(placementOnly)return []
  const {broken,isolated,plane,power}=connectivity(board,all)
  const links=broken.concat(isolated.map(group=>group[0].ref))
  return [
    good('mixed-clearance','板边、线距与阻焊桥','最小异网铜间距 '+mm(smallest)+' mm，最小阻焊桥 '+mm(web)+' mm。'),
    good('mixed-holes','焊盘和钻孔',smd.length+' 个顶层贴片焊盘，'+(pads.length-smd.length)+' 个通孔焊盘，'+v.length+' 个 0.30 mm 过孔。'),
    ...(power?[result('planes','内层供电和回流',links.length===0&&power.area>0&&plane.area>0,
      'L2 地铜估算 '+Math.floor(plane.area)+' mm²，L3 电源铜估算 '+Math.floor(power.area)+' mm²。检查所有过孔和通孔是否接入对应平面。')]:[]),
    result('mixed-nets','逐层物理连通性',links.length===0,links.length?'断开的网络或地端 '+links.join('、'):
      actual.size+' 个网络逐层核对。'+(power?'两个内层':'底层可达地铜估算 '+Math.floor(plane.area)+' mm²，')+'需用专业版实铺复验。')
  ]
}

export function costing(board,spec){
  const items=board.components.map(c=>({ref:c.ref,name:c.value+' / '+c.source.mpn,count:1,price:c.price,total:c.price}))
  const unit=+items.reduce((sum,r)=>sum+r.total,0).toFixed(2)
  return {estimated:true,items,unit,batch:+(unit*spec.quantity).toFixed(2)}
}

// J1 is a mechanically locked two-pin input. An explicit voltage change relabels
// its positive pin. Preserve polarity, pin numbers and every physical dimension.
const pose=c=>[c.value,c.footprint,c.x,c.y,c.locked,c.pads.map(({net,...p})=>
  c.ref==='J1'&&p.number==='1'&&['3V3','5V'].includes(net)&&p.name===net?{...p,name:'VIN'}:p)]
// The RS-422 two-pin shunt is labelled with the adjacent load. Retuning
// that resistor may update the legend only. Even its net names must match.
function rxLegend(board,c){
  const n=c.ref.match(/^J2([1-4])$/)?.[1]
  if(!n||c.kind!=='header'||c.footprint!=='HDR_1x2_P2.54_H')return false
  const e=board.stm32?.hub?.io?.[+n-1],ohms=e?.terminationOhm??120
  return e?.type==='422'&&e.term&&[100,120].includes(ohms)&&c.value===ohms+'R'&&
    same(c.pads.map(p=>p.net),['P'+n+'_B','P'+n+'_TERM'])&&
    board.components.some(r=>r.ref==='R4'+n&&r.value===c.value)
}
export function sameLocks(prev,next){
  return prev.widthMm===next.widthMm&&prev.heightMm===next.heightMm&&same(prev.holes,next.holes)&&
    prev.components.filter(c=>c.locked).every(c=>{
      const found=next.components.find(p=>p.ref===c.ref)
      if(!found)return false
      if(c.value!==found.value&&rxLegend(prev,c)&&rxLegend(next,found))
        return same({...c,value:found.value},found)
      return same(pose(c),pose(found))
    })&&['traces','vias'].every(key=>prev[key].filter(t=>t.locked).every(t=>next[key].some(n=>same(n,t))))
}

export function checkStm(board,spec,old){
  const checks=[]
  const check=(...args)=>checks.push(result(...args))
  const ref=s=>board.components.find(c=>c.ref===s)
  const d=byName(spec.mcu,!!(spec.capture||spec.meter),!!spec.hub)
  if(!d||!board.stm32||!ref('U1'))return [bad('mcu','主控型号','缺少可核验的 STM32 芯片。')]
  const pins=ref('U1').pads
  const on=(n,net)=>pins.find(p=>+p.number===n)?.net===net
  if(!stackValid(board,spec))return [bad('stack','铜层与物理叠层','与原始电源要求不符。')]
  const wish=spec.requested
  const model=place(spec)
  const {unit}=costing(board,spec)
  check('mcu','主控与资源',ref('U1').value===d.model&&d.flashKB>=(spec.flashKB??0)&&d.ramKB>=(spec.ramKB??0)&&
      (!wish.mcu||wish.mcu===d.model)&&(!wish.family||wish.family===d.series)&&same(spec.clock,clockFor(d,wish)),
    d.model+'，Flash '+d.flashKB+' KB，SRAM '+d.ramKB+' KB，目标 '+spec.clock.sysMHz+' MHz。')
  check('mapped','器件、引脚与封装',same(board.stm32,model.stm32)&&model.components.length===board.components.length&&
    model.components.every(c=>same(c,{...ref(c.ref),locked:c.locked}))&&same(board.ground?.keepouts,model.ground.keepouts),
    '按封装表逐个核对网络、贴片方向、引脚号和采购型号。')
  const common=[1,9,24,48].every(n=>on(n,'3V3'))&&[8,23,47].every(n=>on(n,'GND'))
  const family=d.series!=='F030'?on(35,'GND')&&on(36,'3V3')&&on(20,'BOOT1'):(on(35,null)||on(35,'PF6'))&&(on(36,null)||on(36,'PF7'))&&!ref('R3')
  const bypass=[[1,'C1'],[24,'C2'],[48,'C4'],[9,'C5'],...(d.series!=='F030'?[[36,'C3']]:[])]
  check('rails','供电与去耦',common&&family&&bypass.every(([n,id])=>{
    const c=ref(id),p=c?.pads.find(q=>q.net==='3V3')
    return p&&pair(pins[n-1],p)<2.4&&c.pads.some(q=>q.net==='GND')
  })&&!!ref('U2')===(spec.inputV===5),spec.hub?.external5V?'J4 独立 5 V 经 D5、U10 和 U2 供主板，J1 只供 USB 桥侧。':spec.usbLink?'J1 USB 供电，U10 限制上电斜率，U2 稳压为 3.3 V。':spec.inputV===5?'J1 输入稳压 5 V，经 AP2112K 输出 3.3 V。':'J1 直接输入稳压 3.3 V，禁止接 5 V。')
  check('boot','下载、启动和复位',on(34,'SWDIO')&&on(37,'SWCLK')&&on(44,'BOOT0')&&on(7,'NRST')&&
    ref('R1')?.value==='10K'&&ref('R2')?.value==='10K'&&ref('C8')?.value==='100nF','SWD 保留 PA13 和 PA14，BOOT0 下拉，SW1 按下复位。')
  const crystal=spec.clock.source==='HSE'
  const clockLines=board.traces.filter(t=>['OSC_IN','OSC_OUT'].includes(t.net))
  check('frequency','时钟源与走线',crystal?on(5,'OSC_IN')&&on(6,'OSC_OUT')&&clockLines.length>=2&&clockLines.every(t=>t.layer==='top')&&
    !board.vias.some(p=>p.net.startsWith('OSC_')):!clockLines.length&&!ref('Y1'),
    crystal?'8 MHz 无源晶体，OSC 两网只走顶层，不换层。负载和起振余量需样板验证。':'使用片内 HSI，未装外部晶体。')
  const accessories=spec.application?spec.accessories:instruments(wish)
  if(accessories||spec.accessories||board.stm32.accessories){
    const a=accessories
    const wired=(key,nets)=>same(ref(key)?.pads.map(p=>p.net),nets)
    const coupled=(u,c)=>ref(c)?.value==='100nF'&&wired(c,['3V3','GND'])&&ref(u)&&pair(ref(u).pads[7],ref(c).pads[0])<2.4
    const bus=on(42,'SCL')&&on(43,'SDA')&&ref('R4')?.value==='4K7'&&ref('R5')?.value==='4K7'&&
      wired('R4',['3V3','SDA'])&&wired('R5',['3V3','SCL'])
    check('aux','板载器件与 I²C 地址',a&&same(a,spec.accessories)&&same(a,board.stm32.accessories)&&bus&&
      (!a.thermometer||wired('U3',['SDA','SCL','ALERT_N','GND','GND','GND','GND','3V3'])&&
        wired('R9',['3V3','ALERT_N'])&&coupled('U3','C13'))&&
      (!a.memory||wired('U4',['GND','GND','GND','GND','SDA','SCL','GND','3V3'])&&coupled('U4','C14')&&
        ref('U4').source.mpn===a.memory&&a.slots>=a.records),
      '板载占用 '+busSummary(board,spec)+
      '，与 J5 共用上拉。'+(a?.records?'预计 '+a.records+' 条，芯片可保存 '+a.slots+' 条。':''))
  }
  check('budget','物料预算',unit<=spec.budgetCny,'单板物料估算 ¥'+unit.toFixed(2)+'，不含 PCB、贴装、运输和下载器。')
  check('outline','板框和安装孔',spec.widthMm===board.widthMm&&spec.heightMm===board.heightMm&&same(board.holes,model.holes)&&
    spec.cornerRadiusMm===board.cornerRadiusMm&&spec.cornerRadiusMm>=0&&spec.cornerRadiusMm<=6,
    '四个 Φ'+mounting(spec).drill+' mm 非金属化安装孔，R0 至 R6 mm 可选。')
  if(old)check('locks','改版锁定',sameLocks(old,board),'核对板框尺寸、孔位、锁定器件、铜线和过孔。')
  return [...checks,...checkMixed(board)]
}
