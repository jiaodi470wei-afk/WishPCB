// 低压数据采集仪。先筛掉不满足接口、电气、容量及预算的组合，再按用户约束试排。
import {isDeepStrictEqual as same} from 'node:util'
import {anchoredLayout,clusterFit,wireLength,clearZones,fabricationZones} from './layout.mjs'
import {instrumentParts,memories,needsBus,cpus,adcDivider,recordBytes,accessories} from './instrument-parts.mjs'
import {kValue} from './threshold.mjs'
import {checkFab} from './fab.mjs'
import {assemblyGraphics} from './eda/artwork.mjs'

const ask=(ok,message)=>{if(!ok)throw new Error(message)}
const part=(b,ref)=>b?.components.find(c=>c.ref===ref)
const round=n=>Math.round(n*1000)/1000
const booleans=['air','temperatureOnly','logging','display','clock','light','fan','wifi','onStrict','offStrict']
const options=['cpu','sensor','inputs','rangeV','fanOnC','fanOffC','fanMa','intervalS','historyHours',
  'memory','widthMm','heightMm','budgetCny','quantity',...booleans]
const controls=['instrument','compact','lockRefs','lockRoutes','unsupported','refine']
const within=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max
const logCount=s=>s.logging?Math.ceil(s.historyHours*3600/s.intervalS-1e-9):0

function normalize(input,base){
  ask(input&&typeof input==='object'&&!Array.isArray(input),'需要仪表需求。')
  if(input.unsupported?.length)throw new Error(input.unsupported.join('。').replace(/。+/g,'。'))
  ask(!base||base.spec.instrument,'现有平台已锁定，请新建独立采集仪。')
  const s={instrument:true,budgetCny:120,quantity:1,air:false,temperatureOnly:false,logging:false,
    display:false,clock:false,light:false,fan:false,wifi:false,inputs:0,...base?.spec}
  for(const [k,v] of Object.entries(input)){
    if(controls.includes(k)){
      if(['instrument','compact','refine'].includes(k))ask(v===true,'需要明确仪表或排版约束。')
      continue
    }
    ask(options.includes(k),'仪表没有对应的功能或参数 '+k+'。')
    if(booleans.includes(k)){
      ask(typeof v==='boolean',k+' 必须是布尔值。')
      ask(!(base?.spec[k]&&!v),'不能删除父版已有功能 '+k+'。')
    }
    s[k]=v
  }
  if(base){
    ask(!input.compact&&s.widthMm===base.spec.widthMm&&s.heightMm===base.spec.heightMm,'板框与安装孔已锁定。')
    ask(s.cpu===base.spec.cpu,'U1 主控已锁定，请新建板子切换平台。')
    ask(!base.spec.sensor||s.sensor===base.spec.sensor,'U2 传感器已锁定。')
    ask(s.inputs>=base.spec.inputs,'不能减少已接线的采集通道。')
    if(!input.memory&&!base.spec.fixedMemory)delete s.memory
  }
  for(const [key,limit] of [['widthMm',120],['heightMm',100]])if(s[key]!==undefined)
    ask(within(s[key],20,limit)&&round(s[key])===s[key],'板框范围 20–120 × 20–100 mm，保留至 0.001 mm。')
  ask(within(s.budgetCny,.01,1e6)&&Number.isInteger(s.quantity)&&within(s.quantity,1,1e6),'请核对板数与单板物料预算。')
  for(const [k,list] of [['cpu',Object.keys(cpus)],['sensor',['DHT20','DS18B20']],['memory',memories.map(m=>m.model)]])
    if(Object.hasOwn(input,k))ask(list.includes(input[k]),'没有匹配的'+({cpu:'主控',sensor:'传感器',memory:'存储器'})[k]+'型号。')
  ask([0,1,2].includes(s.inputs),'目前支持 1 或 2 路共地直流输入。')
  if(s.inputs)ask(within(s.rangeV,.5,5),'请给出每路相同的 0 至 0.5–5 V 直流量程。')
  else ask(s.rangeV===undefined,'请指定采集路数和量程。')
  if(s.fan){
    if(input.fanOnC!==undefined)s.onStrict=input.onStrict??false
    if(input.fanOffC!==undefined)s.offStrict=input.offStrict??false
    if(!base?.spec.fan){
      s.fanOnC??=s.fanOffC===undefined?35:Math.min(60,s.fanOffC+5)
      s.fanOffC??=Math.max(0,s.fanOnC-5)
    }
    s.fanMa??=80
    ask(within(s.fanMa,1,80),'J5 只支持含启动电流在内不超过 80 mA 的两线小风扇。')
    ask(within(s.fanOnC,1,60)&&within(s.fanOffC,0,59)&&s.fanOnC-s.fanOffC>=1,
      '请给出 0–60 ℃ 范围的开、关阈值。开启温度至少高于关闭温度 1 ℃。')
  }else ask(!s.onStrict&&!s.offStrict&&s.fanMa===undefined&&s.fanOnC===undefined&&s.fanOffC===undefined,'风扇参数需要温控功能。')
  if(s.memory||s.historyHours!==undefined){
    ask(input.logging!==false,'存储型号或保存时间与不记录的要求冲突。')
    s.logging=true
  }
  // 隐式的串口刷新速度不应决定 EEPROM 容量。显式的周期需要跨越任意次改版。
  if(!s.logging&&input.intervalS!==undefined)s.liveIntervalSet=true
  if(s.logging){
    if(base&&!base.spec.logging&&input.intervalS===undefined&&!s.liveIntervalSet&&
      s.intervalS===3&&base.parsed?.intent?.intervalS===undefined)s.intervalS=60
    delete s.liveIntervalSet
    s.intervalS??=60;s.historyHours??=24
    s.fixedMemory=!!(input.memory||base?.spec.fixedMemory)
    ask(within(s.historyHours,1/60,87600),'请给出 1 分钟至 10 年的记录时长。')
  }else s.intervalS??=3
  ask(Number.isInteger(s.intervalS)&&within(s.intervalS,3,86400),'记录或串口输出周期为整数秒，支持 3 秒至 1 天。')
  ask(s.sensor||s.air||s.temperatureOnly||s.inputs||s.fan||s.light,'请选择温湿度、温度、直流电压或照度等实际采集对象。')
  ask(!s.air||s.sensor!=='DS18B20','DS18B20 不测湿度，不能满足温湿度要求。')
  return s
}

function rank(input,base){
  const s=normalize(input,base)
  const sensors=s.sensor?[s.sensor]:s.air?['DHT20']:s.fan||s.temperatureOnly?['DS18B20','DHT20']:[null]
  const cpulist=s.cpu?[s.cpu]:['rp2040','c3']
  const storage=s.memory?[s.memory]:s.logging?memories.map(m=>m.model):[null]
  const variants=[]
  for(const cpu of cpulist)for(const sensor of sensors)for(const memory of storage){
    const spec={...s,cpu,controller:cpu==='c3'?'xiaoESP32C3':'xiaoRP2040',sensor,memory}
    const kit=instrumentParts(spec,base?.board)
    const count=logCount(spec),capacity=memory?memories.find(m=>m.model===memory).bytes/recordBytes:0
    const problems=[]
    if(spec.wifi&&!cpus[cpu].radio)problems.push('缺少 Wi-Fi')
    if(input.wifi===false&&cpus[cpu].radio)problems.push('要求无无线硬件')
    if(capacity<count)problems.push('需 '+count+' 条，容量只有 '+capacity+' 条')
    if(base?.spec.memory&&memory!==base.spec.memory&&part(base.board,'U3').locked)problems.push('U3 已锁定')
    if(kit.bom.unit>s.budgetCny)problems.push('超出单板预算 ¥'+s.budgetCny)
    // 先满足硬约束。离线优先无射频的主控，纯测温优先独立温度计，之后才比较成本。
    const score=(!s.wifi&&cpu==='c3'?1000:0)+(sensors.length>1&&sensor!=='DS18B20'?100:0)+
      (base?.spec.memory&&memory!==base.spec.memory?20:0)+kit.bom.unit
    const models=[cpus[cpu].model,sensor,memory].filter(Boolean).join(' · ')
    variants.push({spec,kit,score,models,problems,capacity})
  }
  variants.sort((a,b)=>Number(!!a.problems.length)-Number(!!b.problems.length)||a.score-b.score)
  const best=variants[0]
  if(best.problems.length){
    const all=[...new Set(variants.flatMap(c=>c.problems))]
    throw new Error('没有同时满足要求的器件组合。'+all.join('。')+'。')
  }
  const alternatives=variants.slice(1).map(v=>({models:v.models,unit:v.kit.bom.unit,reason:v.problems.join('，')||
    (v.spec.cpu!==best.spec.cpu?'离线优先无天线主控。':v.spec.sensor!==best.spec.sensor?'纯测温优先独立单总线温度计。':
    v.spec.memory===base?.spec.memory?'可保留父版器件。':base?.spec.memory===best.spec.memory?'保持原有存储器，避免无必要的更换。':'满足容量，单价更高。')}))
  return {...best,alternatives}
}

// 相对位置定义短去耦和功率回路。不同功能区可独立平移，增量时先预占旧版实装位置。
export function instrumentAnchors(s,previous,components=instrumentParts(s).components){
  const {widthMm:w,heightMm:h}=s
  const positions=[]
  for(const offset of [0,3,-2]){
    const x=(s.inputs?36.5:16.5)+Math.max(0,offset)
    const sensorX=(s.inputs&&s.fan?15:s.inputs?21:14)+offset
    const anchor={U1:[x,10.5],C1:[x+14,5.5],R1:[x-5,25],R2:[x-5,31],
      U2:[sensorX,h-6.5],C2:[sensorX-(s.sensor==='DHT20'?1.27:0),h-13.5],R3:[sensorX,h-19.5],
      U3:[x+8,31+offset],C3:[x+17,30+offset],U4:[w-23,h-16],
      J4:[w-4,h-10],J5:[w-4,h-25],C4:[w-12,h-16],C5:[w-11,h-8.4],R5:[w-36,h-24]}
    for(let n=1;n<=s.inputs;n++){
      const y=11+17*(n-1)
      anchor['J1'+n]=[3.7,y];anchor['R'+n+'1']=[14,y-3];anchor['R'+n+'2']=[14,y+3];anchor['C1'+n]=[22.7,y]
    }
    let placed=[...(previous?.components??[])]
    const pending=refs=>components.filter(c=>refs.includes(c.ref)&&!part(previous,c.ref))
    function search(refs,moves){
      const parts=pending(refs)
      if(!parts.length)return true
      for(const [dx,dy,adjust={}] of moves){
        const items=parts.map(c=>{
          const [u,v]=adjust[c.ref]??anchor[c.ref]
          return [c,[u+dx,v+dy]]
        })
        const found=clusterFit(s,placed,items,previous)
        if(!found)continue
        for(const [c,xy] of items)anchor[c.ref]=xy
        placed=found
        return true
      }
      return false
    }
    const sameSpot=[[0,0]]
    let ok=search(['U1','C1'],sameSpot)
    for(let i=1;i<=s.inputs;i++){
      const group=['J1'+i,'R'+i+'1','R'+i+'2','C1'+i]
      // 首次追加 ADC 时，端口向下避让旧模块，滤波电容可单独留在 y=13。
      const shifts=previous&&!previous.components.some(c=>c.ref==='J11')?
        [[0,0],...[14,23,28].map(dy=>[0,dy,{C11:[3.8,13-dy]}])]:
        [[0,0],[0,1.5],[0,-1.5],[0,3]]
      ok=ok&&search(group,shifts)
    }
    ok=ok&&search(['U3','C3'],[[0,0],[3,0],[0,-2.5],[4,-3],[8,-6],[1,6],[11,-12],[4,11],[0,14],[12,-18]])
    ok=ok&&search(['R1','R2'],[[0,0],[-3,0],[2,0],[0,2],[6,10],[0,10],[13,-1],[0,13]])
    const power=[]
    for(const [dx,dy] of [[0,0],[1.5,1.5],[0,2.4],[0,-4],[-5,0],[0,-9]]){
      for(const adjust of [{},{R5:[w-28,h-30]},{R5:[w-36,h-17]},{R5:[w-23,h-33]}])power.push([dx,dy,adjust])
    }
    ok=ok&&search(['U4','J4','J5','C4','C5','R5'],power)
    ok=ok&&search(['U2','C2','R3'],[[0,0],[4,0],[-3,0],[8,0],[12,0],[16,0],[22,0],[6,-3],[30,0]])
    for(const [key,{ref}] of Object.entries(accessories))if(s[key]){
      const slots=[]
      // 同侧优先，也允许在板宽充足时退到内侧第二列。按现有端口排布优化插拔间距。
      for(const x of [w-3.6,w-16.8,w-29.6]){
        const ys=[12.8,28.8,44.8,60.8,76.8]
        for(let y=11;y<=h-11;y+=.5)ys.push(y)
        for(const y of ys)slots.push([0,0,{[ref]:[x,y]}])
      }
      ok=ok&&search([ref],slots)
    }
    if(ok)positions.push(anchor)
  }
  if(!positions.length)throw new Error('现有板框、安装孔或已锁走线周围没有足够净空，请放宽尺寸或新建更大的板。')
  return positions
}
function* sizes(s,compact){
  const ports=Object.keys(accessories).filter(k=>s[k]).length
  const w=(s.inputs?20:0)+(s.fan?70:s.logging?56:ports?50:42)
  const h=Math.max(s.sensor==='DS18B20'?58:s.sensor?52:40,s.inputs===2&&s.sensor?62:0,
    s.fan?Math.max(s.logging?65:60,32+ports*15):ports*16+12)
  const list=[...(compact?[[w-7,h-4],[w-4,h-2],[w,h]]:[]),[Math.ceil(w/5)*5,Math.ceil(h/5)*5],
    [Math.ceil((w+5)/5)*5,Math.ceil((h+5)/5)*5],[75,65],[85,70],[90,78],[100,80],[110,86],[120,100]]
  const seen=new Set()
  for(const [a,b] of list){
    const widthMm=s.widthMm??a,heightMm=s.heightMm??b,key=widthMm+'x'+heightMm
    if((!s.widthMm&&a<w-7)||(!s.heightMm&&b<h-4)||seen.has(key))continue
    seen.add(key);yield {widthMm,heightMm}
  }
}

export function instrumentFacts(board,s){
  const at=r=>part(board,r)
  const actual=at('U3')?.value
  const memory=memories.find(m=>m.model===actual)
  const capacity=memory?memory.bytes/recordBytes:0
  const addresses=board.components.filter(c=>c.address).map(c=>c.address)
  // 含短线束和接插件的假设预算，100 kHz 标准模式。装机后需实测上升沿。
  const busPf=needsBus(s)?50+25*addresses.length:0
  const pull=ref=>kValue(at(ref)?.value??'')
  const riseNs=busPf ? .8473*1.01*Math.max(pull('R1'),pull('R2'))*busPf:0
  const railMa=(s.display?35:0)+(s.clock?10:0)+(s.light?10:0)+(s.sensor?5:0)+(s.logging?5:0)+
    (needsBus(s)?2:0)+(s.sensor==='DS18B20'?1:0)+(s.fan?2:0)
  const bypass=[['3V3','U1.3','C1.1'],['GND','U1.2','C1.2']]
  if(s.sensor)bypass.push(['3V3',s.sensor==='DHT20'?'U2.1':'U2.3','C2.1'],['GND',s.sensor==='DHT20'?'U2.3':'U2.1','C2.2'])
  if(s.logging)bypass.push(['3V3','U3.8','C3.1'],['GND','U3.4','C3.2'])
  if(s.fan)bypass.push(['FAN_5V','J4.1','C4.1'],['GND','J4.2','C4.2'],['FAN_5V','J4.1','C5.1'],['GND','J4.2','C5.2'])
  const legs=bypass.map(([net,from,to])=>({net,from,to,mm:wireLength(board,net,from,to)}))
  const dividers=[]
  for(let i=1;i<=s.inputs;i++){
    const top=pull('R'+i+'1'),bottom=pull('R'+i+'2'),k=bottom/(top+bottom)
    const high=s.rangeV*1.05*bottom*1.01/(top*.99+bottom*1.01)
    const tauUs=100*top*k,nominal=s.rangeV*k
    const mm=wireLength(board,'ADC'+i,'U1.'+(i+8),'C1'+i+'.1')
    dividers.push({i,top,bottom,k,tauUs,high,nominal,mm})
  }
  const fanPath=s.fan?wireLength(board,'FAN_NEG','U4.16','J5.2'):0
  return {capacity,count:logCount(s),memory,addresses,busPf,riseNs,railMa,legs,dividers,fanPath}
}

function electrical(board,s){
  const checks=[],check=(id,label,ok,detail)=>checks.push({id,label,ok:!!ok,detail})
  const at=r=>part(board,r)
  const pins=(ref,row)=>same(at(ref)?.pads.map(p=>p.net),row)
  const f=instrumentFacts(board,s)
  const {addresses,capacity,count,memory}=f
  const ctrl=at('U1'),cpu=cpus[s.cpu]
  const net=n=>ctrl?.pads.find(p=>p.number===String(n))?.net
  const io=net(1)===null&&net(2)==='GND'&&net(3)==='3V3'&&net(4)===(s.fan?'FAN_EN':null)&&
    net(9)===(s.inputs?'ADC1':null)&&net(10)===(s.inputs>1?'ADC2':null)&&net(11)===(s.sensor==='DS18B20'?'DQ':null)&&
    net(12)===(needsBus(s)?'SDA':null)&&net(13)===(needsBus(s)?'SCL':null)&&[5,6,7,8,14].every(p=>net(p)===null)
  check('cpu','主控、电源与引脚分配',io&&ctrl.value===cpu.model&&(!s.wifi||cpu.radio)&&f.railMa<=80,
    cpu.model+' 由 USB-C 供电，5V 脚悬空。3.3 V 外设预留 '+f.railMa+' mA，设计预算 80 mA。')
  if(needsBus(s)){
    const pullups=['R1','R2'].every((r,i)=>pins(r,['3V3',i?'SCL':'SDA'])&&at(r).value==='4K7')
    check('bus','I²C 地址及上拉',pullups&&new Set(addresses).size===addresses.length&&f.riseNs<=1000,
      addresses.join('、')+'。100 kHz、4.7 kΩ ±1% 单组上拉，按 '+f.busPf+' pF 估算上升沿 '+f.riseNs.toFixed(0)+' ns。')
  }
  if(s.sensor){
    const digital=s.sensor==='DHT20'
    const ok=digital?pins('U2',['3V3','SDA','GND','SCL'])&&at('U2').address==='0x38':
      !s.air&&pins('U2',['GND','DQ','3V3'])&&pins('R3',['3V3','DQ'])&&at('R3').value==='4K7'
    const sep=Math.min(...[ctrl,at('U4')].filter(Boolean).map(c=>Math.hypot(c.x-at('U2').x,c.y-at('U2').y)))
    check('sensor','测温接口与热源间距',ok&&sep>=24,s.sensor+' 距最近主控或驱动中心 '+sep.toFixed(1)+' mm。装机后需复测自热偏差。')
  }
  if(s.logging)check('log','存储接线、写页与留存容量',pins('U3',['GND','GND','GND','GND','SDA','SCL','GND','3V3'])&&
    at('U3').address==='0x50'&&memory?.model===s.memory&&capacity>=count&&memory.page%recordBytes===0,
    s.memory+' 以 16 字节对齐写入，'+s.intervalS+' 秒/条，需 '+count+' 条，可存 '+capacity+' 条。')
  if(s.fan){
    const supply=board.components.filter(c=>c.pads.some(p=>p.net==='FAN_5V')).map(c=>c.ref).sort()
    const ok=same(supply,['C4','C5','J4','J5','U4'])&&pins('U4',['FAN_EN',...Array(7).fill('GND'),'FAN_5V',...Array(6).fill(null),'FAN_NEG'])&&
      pins('J4',['FAN_5V','GND'])&&pins('J5',['FAN_5V','FAN_NEG'])&&pins('R5',['FAN_EN','GND'])&&at('R5').value==='10K'&&
      board.traces.filter(t=>['FAN_5V','FAN_NEG'].includes(t.net)).every(t=>t.width>=.5)
    check('fan','两线风扇电源、钳位与回差',ok&&within(s.fanMa,1,80)&&s.fanOnC-s.fanOffC>=1&&s.sensor&&f.fanPath<22,
      '外供限流 5 V，共地，含启动 ≤ '+s.fanMa+' mA。钳位 COM 接外供正极，O1 至 J5.2 为 '+f.fanPath.toFixed(1)+' mm。'+(s.onStrict?'>':'≥')+s.fanOnC+' ℃ 开、'+(s.offStrict?'<':'≤')+s.fanOffC+' ℃ 关。')
  }
  for(const d of f.dividers){
    const n=d.i,want=adcDivider(s.cpu,s.rangeV)
    const ok=pins('J1'+n,['IN'+n,'GND'])&&pins('R'+n+'1',['IN'+n,'ADC'+n])&&pins('R'+n+'2',['ADC'+n,'GND'])&&
      pins('C1'+n,['ADC'+n,'GND'])&&d.top===want.top&&d.bottom===want.bottom&&d.high<=cpu.ceiling&&d.tauUs<=1200&&d.mm<24
    check('adc'+n,'第 '+n+' 路分压与 ADC 滤波',ok,d.top+' kΩ / '+d.bottom+' kΩ，输入 +5%、电阻 ±1% 时上界 '+
      d.high.toFixed(3)+' V，限值 '+cpu.ceiling+' V。RC 时间常数 '+d.tauUs.toFixed(0)+' µs，滤波电容至 ADC '+d.mm.toFixed(1)+' mm。')
  }
  check('bypass','电源旁路实际铜线',f.legs.every(p=>p.mm<=(p.from==='U3.4'?18:15)),
    f.legs.map(l=>l.from+'–'+l.to+' '+l.mm.toFixed(1)+' mm').join('，')+'。')
  return checks
}

export function checkInstrument(board,s,before){
  const checks=[]
  const check=(id,label,ok,detail)=>checks.push({id,label,ok:!!ok,detail})
  const {components,bom}=instrumentParts(s)
  const shape=components.length===board.components.length&&components.every(c=>{
    const item=part(board,c.ref)
    return item&&c.kind===item.kind&&item.footprint===c.footprint&&item.value===c.value&&same(c.source,item.source)&&
      c.address===item.address&&c.pads.length===item.pads.length&&c.pads.every((p,i)=>same(item.pads[i],{...p,x:round(item.x+p.x),y:round(item.y+p.y)}))
  })
  check('parts','器件、封装与引脚映射',shape,'按选定型号核对每个网络、焊盘方向、钻孔与备料型号。')
  try{checks.push(...electrical(board,s))}catch(e){check('electrical','电气复核',false,e.message)}
  check('cost','单板物料预算',bom.unit<=s.budgetCny,'含主控母座和所选外设，估算 ¥'+bom.unit.toFixed(2)+'，上限 ¥'+s.budgetCny+'。不含外部电源、风扇、加工或运输。')
  const size=board.widthMm===s.widthMm&&board.heightMm===s.heightMm&&board.holes.length===4&&board.holes.every((p,i)=>
    p.id==='H'+(i+1)&&p.drill===2.7&&p.x===round(i%2?s.widthMm-3:3)&&p.y===round(i<2?3:s.heightMm-3))
  const holds=!before||same(board.holes,before.holes)&&before.components.every(c=>{
    const p=part(board,c.ref)
    if(!p||p.x!==c.x||p.y!==c.y||p.footprint!==c.footprint||c.locked&&(!p.locked||p.value!==c.value))return false
    // 模块闲置引脚允许分配给新增功能，任何已使用焊盘均不得改网。
    return c.pads.every((pad,i)=>same(p.pads[i],c.ref==='U1'&&pad.net===null?{...pad,net:p.pads[i]?.net}:pad))
  })&&before.traces.every(t=>board.traces.some(p=>same(p,t)))
  check('locks','父版走线与定位',size&&holds,'保持安装孔、已有元件位置、已分配引脚和全部旧铜线。')
  check('zones','安装孔禁铺与净空',same(board.ground,fabricationZones(board))&&clearZones(board),'双层铜线与焊盘避开安装孔。')
  return [...checks,...checkFab(board)]
}

export function instrumentPlan(input,base,changes=[]){
  const {spec:wish,kit,alternatives,capacity}=rank(input,base)
  const before=base?.board
  const {components,bom,choices,extras}=kit
  for(const c of components){
    const old=part(before,c.ref)
    ask(!old?.locked||old.value===c.value,c.ref+' 的型号已锁定，不能替换。')
  }
  let board,spec,checks
  const trials=[]
  for(const size of sizes(wish,input.compact)){
    spec={...wish,...size}
    try{
      const candidate=anchoredLayout(spec,components,instrumentAnchors(spec,before,components),before,b=>electrical(b,spec))
      const found=checkInstrument(candidate,spec,before)
      for(const c of found)ask(c.ok,c.label+'未通过。'+c.detail)
      const ink=assemblyGraphics(candidate)
      const missing=candidate.components.filter(c=>!ink.get(c.ref)?.label)
      ask(!missing.length,'位号丝印空间不足 '+missing.map(c=>c.ref).join('、'))
      board=candidate;checks=found
      trials.push({...size,ok:true});break
    }catch(e){trials.push({...size,ok:false,reason:e.message})}
  }
  ask(board,'试排 '+trials.length+' 个板框未能布通。'+(trials.at(-1)?.reason??'请检查板框限制。'))
  const s=spec
  ask(!base||!same(s,base.spec)||changes.length||input.refine,'这项需求已满足，没有生成重复版本。')
  if(!before)changes.push('生成 '+s.widthMm+' × '+s.heightMm+' mm 双层通孔采集板，USB-C 朝上')
  else{
    const added=components.filter(c=>!part(before,c.ref))
    if(added.length)changes.push('新增 '+added.map(c=>c.ref+' '+c.value).join('、'))
    for(const c of components){
      const old=part(before,c.ref)
      if(old&&old.value!==c.value)changes.push(c.ref+' 从 '+old.value+' 改为 '+c.value+'，保留原封装与铜线')
    }
    for(const [key,name] of [['intervalS','周期（秒）'],['historyHours','留存（小时）'],['fanOnC','开启温度（℃）'],['fanOffC','关闭温度（℃）'],['rangeV','量程（V）']])
      if(base.spec[key]!==s[key])changes.push(name+' 设为 '+s[key])
    changes.push('保留 '+before.components.length+' 个器件位置和 '+before.traces.length+' 条原有铜线')
  }
  const blocks=[s.sensor==='DHT20'?'温湿度':s.sensor?'测温':'',s.inputs?s.inputs+' 路直流采集':'',s.light?'照度':'',
    s.fan?'温控风扇':'',s.logging?'记录仪':'',s.display?'OLED':'',s.clock?'时钟':''].filter(Boolean)
  const title=(s.wifi?'无线 · ':'')+blocks.join(' · ')
  const sizing={compact:!!input.compact,fixedWidth:!!wish.widthMm,fixedHeight:!!wish.heightMm,trials}
  const reason='比较 '+(alternatives.length+1)+' 种组合，选用 '+cpus[s.cpu].model+'。'+
    (s.wifi?'Wi-Fi 需要 C3 和外接天线。':s.cpu==='rp2040'?'离线使用，无需天线。':'按指定平台或预算使用 C3，默认关闭无线。')+
    (s.sensor==='DHT20'?'采用板载 I²C 温湿度计。':s.sensor?'采用板载单总线温度计。':'')+
    (s.logging?'按 '+s.intervalS+' 秒/条、'+s.historyHours+' 小时计算，需 '+logCount(s)+' 条，'+s.memory+' 可存 '+capacity+' 条。':'')+
    (s.inputs?'依据量程及 ADC 电压窗口选择分压器。':'')+(s.fan?
      '两线风扇另接限流 5 V 电源，与主控共地。含启动电流须 ≤ '+s.fanMa+' mA，'+
      (s.onStrict?'超过':'达到')+s.fanOnC+' ℃ 开，'+(s.offStrict?'低于':'降至')+s.fanOffC+' ℃ 关。':'')
  return {spec,title,selection:{reason,choices,alternatives,sizing,extras},checks,board,bom,changes,
    delta:base?round(bom.unit-base.bom.unit):0,removed:null}
}
