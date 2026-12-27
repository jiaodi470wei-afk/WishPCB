// 低压数据采集仪。先筛掉不满足接口、电气、容量及预算的组合，再按用户约束试排。
import {isDeepStrictEqual as same} from 'node:util'
import {anchoredLayout,clusterFit,wireLength,clearZones,fabricationZones,clearConverter} from './layout.mjs'
import {instrumentParts,memories,needsBus,cpus,adcDivider,adcCeiling,currentFrontEnd,accessories} from './instrument-parts.mjs'
import {setRanges,rangeFor,frameSize,isCurrent,scaleLabel,taggedFrame,fullScales,pinNumber,oneWirePin,adcPort} from './input-channels.mjs'
import {configureWire,validGroup,stationLoad,drivers,wireKeys,driverFor,stationText,termInfo,railLimit,reserveMa} from './rs485.mjs'
import {kValue} from './threshold.mjs'
import {checkFab} from './fab.mjs'
import {assemblyGraphics,boardGraphics} from './eda/artwork.mjs'

const ask=(ok,message)=>{if(!ok)throw new Error(message)}
const part=(b,ref)=>b?.components.find(c=>c.ref===ref)
const round=n=>Math.round(n*1000)/1000
const booleans=['air','temperatureOnly','logging','display','clock','light','fan','wifi','externalAdc','onStrict','offStrict','rs485','idleSafe']
const options=['cpu','sensor','inputs','rangeV','rangesV','signals','channel','fanOnC','fanOffC','fanMa','intervalS','historyHours',
  'memory','widthMm','heightMm','budgetCny','quantity',...wireKeys,...booleans]
const controls=['instrument','compact','costFirst','lockInputs','lockRefs','lockRoutes','unsupported','refine']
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
      if(['instrument','compact','costFirst','refine'].includes(k))ask(v===true,'需要明确仪表或排版约束。')
      continue
    }
    ask(options.includes(k),'仪表没有对应的功能或参数 '+k+'。')
    if(booleans.includes(k)){
      ask(typeof v==='boolean',k+' 必须是布尔值。')
      ask(!(base?.spec[k]&&!v),'不能删除父版已有功能 '+k+'。')
    }
    if(!['rangeV','rangesV','signals','channel'].includes(k))s[k]=v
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
  configureWire(s,input,base)
  // 只在需要时加独立转换器。已接到片内 ADC 的板不能在原引脚上改布 SPI。
  const requiresConverter=s.inputs>2&&(s.wifi||s.cpu==='c3')
  if(requiresConverter){
    ask(s.externalAdc!==false,'Wi-Fi 或 ESP32C3 主控用片内 ADC 最多两路。三至四路需要外置 MCP3204。')
    s.externalAdc=true
  }
  if(s.externalAdc){
    ask(s.inputs>0,'使用外置 ADC 时请给出采集路数和量程。')
    ask(!base?.spec.inputs||base.spec.externalAdc,'父版已用 D1、D2 连接片内 ADC，无法改接 SPI。请新建带 MCP3204 的版本。')
  }
  setRanges(s,input,base?.spec)
  if(s.inputs>2){
    // 从旧版扩充时原有竖放电容的孔位和焊盘朝向都须保留。
    if(!s.externalAdc&&base?.spec.inputs>0&&base.spec.inputs<3)s.verticalFilters=base.spec.inputs
    if(!s.externalAdc&&s.inputs===4&&base?.spec.sensor==='DS18B20'&&oneWirePin(base.spec)===3)
      throw new Error('D3 已接父版的 DS18B20，第四路需要该引脚。请新建四路版把单总线分配到 D'+(s.rs485?9:6)+'。')
  }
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
  const cpulist=s.cpu?[s.cpu]:s.inputs>2&&!s.externalAdc?['rp2040']:['rp2040','c3']
  const storage=s.memory?[s.memory]:s.logging?memories.map(m=>m.model):[null]
  const variants=[]
  const lineups=s.rs485?(s.rsPart?[driverFor(s)]:drivers):[null]
  for(const cpu of cpulist)for(const sensor of sensors)for(const memory of storage)for(const chip of lineups){
    const spec={...s,...(chip?{rsPart:chip.mpn}:{}),cpu,controller:cpu==='c3'?'xiaoESP32C3':'xiaoRP2040',sensor,memory}
    const kit=instrumentParts(spec,base?.board)
    const count=logCount(spec),capacity=memory?memories.find(m=>m.model===memory).bytes/frameSize(spec):0
    const problems=[]
    if(s.idleSafe&&!chip?.idle)problems.push('未保证总线空闲时接收输出为高')
    if(spec.wifi&&!cpus[cpu].radio)problems.push('缺少 Wi-Fi')
    if(input.wifi===false&&cpus[cpu].radio)problems.push('要求无无线硬件')
    if(base?.spec.memory&&memory!==base.spec.memory&&part(base.board,'U3').locked)problems.push('U3 已锁定')
    const eligible=problems.length===0
    const fitsMemory=capacity>=count,affordable=kit.bom.unit<=s.budgetCny
    if(!fitsMemory)problems.push('需 '+count+' 条，容量只有 '+capacity+' 条')
    if(!affordable)problems.push('超出单板预算 ¥'+s.budgetCny)
    const preference=(!s.wifi&&cpu==='c3'?4:0)+(sensors.length>1&&sensor!=='DS18B20'?2:0)+
      (base?.spec.memory&&memory!==base.spec.memory?1:0)
    const models=[cpus[cpu].model,s.externalAdc?'MCP3204':null,sensor,memory,chip?.mpn].filter(Boolean).join(' · ')
    variants.push({spec,kit,preference,models,problems,capacity,eligible,fitsMemory,affordable})
  }
  const byCost=(a,b)=>a.kit.bom.unit-b.kit.bom.unit
  const byPreference=(a,b)=>a.preference-b.preference
  variants.sort((a,b)=>Number(!!a.problems.length)-Number(!!b.problems.length)||
    (input.costFirst?byCost(a,b)||byPreference(a,b):byPreference(a,b)||byCost(a,b)))
  if(variants[0].problems.length){
    const all=[...new Set(variants.flatMap(c=>c.problems))]
    // 建议也受用户型号、无线、锁定和预算限制。只报告可调整的边界，不暗改原需求。
    const capacity=Math.max(0,...variants.filter(v=>v.eligible&&v.affordable).map(v=>v.capacity))
    if(s.logging&&capacity>0&&logCount(s)>capacity){
      const seconds=Math.ceil(s.historyHours*3600/capacity-1e-9)
      if(seconds<=86400)all.push('按可选的 '+capacity+' 条容量保留 '+s.historyHours+' 小时，记录间隔至少需要 '+seconds+' 秒')
      else all.push('即使一天一条也无法完整保存，请缩短留存时间')
    }
    const price=Math.min(...variants.filter(v=>v.eligible&&v.fitsMemory).map(v=>v.kit.bom.unit))
    if(Number.isFinite(price)&&price>s.budgetCny)all.push('满足器件与容量条件的最低物料估算为 ¥'+price.toFixed(2)+'，仍需试排')
    throw new Error('没有同时满足要求的器件组合。'+all.join('。')+'。')
  }
  return variants
}

// 相对位置定义短去耦和功率回路。不同功能区可独立平移，增量时先预占旧版实装位置。
export function instrumentAnchors(s,previous,components=instrumentParts(s).components){
  const {widthMm:w,heightMm:h}=s
  const positions=[]
  for(const offset of [0,3,-2]){
    const ext=s.externalAdc,wide=s.inputs>2||ext
    const x=part(previous,'U1')?.x??((ext?60.5:wide?51:s.inputs?36.5:16.5)+Math.max(0,offset))
    const sensorX=(ext&&s.sensor==='DS18B20'?55:wide?32:s.inputs&&s.fan?15:s.inputs?21:14)+offset
    const anchor={U1:[x,10.5],C1:[x+14,5.5],R1:[x-5,25],R2:[x-5,31],
      U2:[sensorX,h-6.5],C2:[sensorX-(s.sensor==='DHT20'?1.27:0),h-13.5],R3:[sensorX,h-19.5],
      U3:[x+8,31+offset],C3:[x+17,30+offset],U4:[w-23,h-16],
      J4:[w-4,h-10],J5:[w-4,h-25],C4:[w-12,h-16],C5:[w-11,h-8.4],R5:[w-36,h-24]}
    if(ext){
      const [ax,ay]=part(previous,'U5')?[part(previous,'U5').x,part(previous,'U5').y]:[36.2,23.5+offset]
      const pullX=x+(s.rs485?-2.5:2.5)
      Object.assign(anchor,{R1:[pullX,25],R2:[pullX,31],R3:[x-1.5,37],U3:[x+15.5,31+offset],C3:[x+24.5,30+offset],
        U5:[ax,ay],C6:[ax+9.5,ay-5.08],R6:[ax+7,ay+13.6],R7:[x+16.4,18.12]})
    }
    for(let n=1;n<=s.inputs;n++){
      const y=11+(wide?12.5:17)*(n-1)+(s.verticalFilters===2&&n>2?4.5:0)
      anchor['J1'+n]=[3.7,y];anchor['R'+n+'1']=[14,y-3];anchor['R'+n+'2']=[14,y+3]
      // 横放四颗电容，信号端朝 U1，纵向按 D0、D1、D2、D3 的脚序排列。
      anchor['C1'+n]=ext?[24.8,anchor.U5[1]-12.2+(n-1)*5.5]:wide?[x-15.8,3.6+5.8*(pinNumber(n)-8)-(s.verticalFilters&&n===4 ? .6 : 0)]:[22.7,y]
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
    if(ext)ok=ok&&search(['U5','C6','R6','R7'],sameSpot)
    for(let i=1;i<=s.inputs;i++){
      const group=['J1'+i,'R'+i+'1','R'+i+'2','C1'+i]
      // 首次追加 ADC 时，端口向下避让旧模块，滤波电容可单独留在 y=13。
      const shifts=wide?[[0,0],[0,.5],[0,-.5],[-1,0]]:previous&&!previous.components.some(c=>c.ref==='J11')?
        [[0,0],...[14,23,28].map(dy=>[0,dy,{C11:[3.8,13-dy]}])]:
        [[0,0],[0,1.5],[0,-1.5],[0,3]]
      if(wide&&previous){
        const name='C1'+i,[u,v]=anchor[name]
        // 在不移动旧铜线的前提下，滤波电容可以独立于端子与分压器微调。
        for(const [dx,dy] of [[-2,2],[-1.5,2.5],[1,3],[-3,3],[0,5],[2,4],[-4,5],[4,4],[-1,7]]){
          shifts.push([0,0,{[name]:[u+dx,v+dy]}])
        }
        // 在已布线的有线 SPI 板上扩充输入。滤波器尽量靠近 ADC，端口组可另向下平移。
        if(ext&&s.rs485)for(let down=0;down<=9;down++)for(let dy=0;dy<=9;dy+=.5)
          for(const dx of [0,.5,-.5])shifts.push([0,down,{[name]:[u+dx,v+dy-down]}])
        if(s.verticalFilters&&i>s.verticalFilters){
          // 旧板两个竖直滤波器之间和 U1 下方是独立的可用带。先试与原器件对齐的间隙，
          // 再以 0.5 mm 步进搜索邻近位置。相同端子位置也要允许多种滤波走线。
          const cpu=part(previous,'U1'),a=part(previous,'C11'),b=part(previous,'C12')
          const cap=components.find(c=>c.ref===name)
          const below=round(cpu.body.y+cpu.body.height+1.7+cap.body.height/2)
          const next=round(a.body.x+a.body.width+1.8+cap.body.width/2)
          const gap=b?(a.y+b.y)/2:v
          const rows=offset===0?[below,gap]:offset>0?[gap,below]:[gap-1,gap+1,below+1]
          if(i===4){
            const alternate=[]
            for(const yy of rows)for(let step=0;step<=20;step++){
              const xx=round((yy>=below?next:u)-step*.5)
              alternate.push([0,0,{[name]:[xx,yy]}])
            }
            shifts.unshift(...alternate)
          }
          for(const [dx,dy] of [[-1,0],[1,0],[-2,-.25],[-3,0],[-5,0],[0,-.5],[0,1.2]]){
            shifts.push([0,0,{[name]:[u+dx,v+dy]}])
          }
        }
      }
      ok=ok&&search(group,shifts)
    }
    ok=ok&&search(['U3','C3'],[[0,0],[3,0],[0,-2.5],[4,-3],[8,-6],[1,6],[11,-12],[4,11],[0,14],[12,-18]])
    ok=ok&&search(['R1','R2'],[[0,0],[-3,0],[2,0],[0,2],[6,10],[0,10],[13,-1],[0,13]])
    // 让收发器的 B、A、GND 与板边端子同序。优先安排短直线，跳线与阻值区朝板内。
    if(s.rs485){
      const group=['U6','C7','R8','R9','J6','R50','R51','J7']
      const ux=w-24,uy=15.5+offset
      Object.assign(anchor,{
        U6:[ux,uy],C7:[ux+9,uy],J6:[w-3.6,uy+1.27],R8:[ux-12,uy+3],R9:[ux-12,uy-3],
        R50:[ux+9.9,uy+9],R51:[ux+9.9,uy+14.5],J7:[ux+1.5,uy+11.75]})
      const shifts=[]
      for(const y of [0,1,-1,3,-3,6,10,14,18,22,26,30,34,38,42,46,50,54,58]){
        for(const tune of [{},{R8:[ux-12,uy-2.2],R9:[ux-12,uy-7.5]},{R8:[ux-5,uy+10.5],R9:[ux-12,uy+1]},
          {R8:[ux-5,uy+10.5],R9:[ux-2.5,uy-9.5]}])shifts.push([0,y,tune])
      }
      ok=ok&&search(group,shifts)
    }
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
  const w=(s.externalAdc?45:s.inputs>2?35:s.inputs?20:0)+(s.rs485?75:s.fan?70:s.logging?56:ports?50:42)
  const h=Math.max(s.rs485?Math.max(s.fan?76:52,ports*16+37):0,s.externalAdc?s.sensor?80:s.inputs===4?60:55:0,s.sensor==='DS18B20'?58:s.sensor?52:40,s.inputs===2&&s.sensor?62:0,s.inputs>2?Math.max(s.inputs===4?56:44,s.sensor?74:0):0,
    s.fan?Math.max(s.logging?65:60,32+ports*15):ports*16+12)
  // 紧凑模式分别缩短两轴。宽度起点为主控与旁路所占的横向空间，给输入和功率区留量。
  // 只产生有限的候选，器件、走线和装配净空仍需逐项验证。
  const minW=39+(s.externalAdc?45:s.inputs>2?35:s.inputs?20:0)+(s.rs485?23:s.fan?16:0)
  const narrow=compact?[...new Set([minW,Math.ceil((minW+w)/2),w-7,w-4,w])].filter(x=>x>=minW):[]
  const short=[12,7,4,2,0].map(delta=>h-delta).filter(y=>y>=(s.fan?40:s.sensor?36:26))
  const list=[...narrow.flatMap(x=>short.map(y=>[x,y])),[Math.ceil(w/5)*5,Math.ceil(h/5)*5],
    [Math.min(120,Math.ceil((w+5)/5)*5),Math.ceil((h+5)/5)*5],
    ...(s.rs485?[[Math.ceil(w/5)*5,90],[115,85],[120,90],[120,95]]:[]),[75,65],[85,70],[90,78],[100,80],[110,86],[120,100]]
  const seen=new Set()
  for(const [a,b] of list){
    const widthMm=s.widthMm??a,heightMm=s.heightMm??b,key=widthMm+'x'+heightMm
    if(widthMm>120||heightMm>100)continue
    if(!compact&&((!s.widthMm&&a<w-7)||(!s.heightMm&&b<h-4))||seen.has(key))continue
    seen.add(key);yield {widthMm,heightMm}
  }
}

export function instrumentFacts(board,s){
  const at=r=>part(board,r)
  const actual=at('U3')?.value
  const memory=memories.find(m=>m.model===actual)
  const capacity=memory?memory.bytes/frameSize(s):0
  const addresses=board.components.filter(c=>c.address).map(c=>c.address)
  // 含短线束和接插件的假设预算，100 kHz 标准模式。装机后需实测上升沿。
  const busPf=needsBus(s)?50+25*addresses.length:0
  const pull=ref=>kValue(at(ref)?.value??'')
  const riseNs=busPf ? .8473*1.01*Math.max(pull('R1'),pull('R2'))*busPf:0
  const railMa=(s.rs485?reserveMa:0)+(s.display?35:0)+(s.clock?10:0)+(s.light?10:0)+(s.sensor?5:0)+(s.logging?5:0)+
    (s.externalAdc?2:0)+(needsBus(s)?2:0)+(s.sensor==='DS18B20'?1:0)+(s.fan?2:0)
  const bypass=[['3V3','U1.3','C1.1'],['GND','U1.2','C1.2']]
  if(s.rs485)bypass.push(['3V3','U6.8','C7.1'],['GND','U6.5','C7.2'])
  if(s.externalAdc)bypass.push(['3V3','U5.14','C6.1'],['3V3','U5.13','C6.1'],['GND','U5.12','C6.2'])
  if(s.sensor)bypass.push(['3V3',s.sensor==='DHT20'?'U2.1':'U2.3','C2.1'],['GND',s.sensor==='DHT20'?'U2.3':'U2.1','C2.2'])
  if(s.logging)bypass.push(['3V3','U3.8','C3.1'],['GND','U3.4','C3.2'])
  if(s.fan)bypass.push(['FAN_5V','J4.1','C4.1'],['GND','J4.2','C4.2'],['FAN_5V','J4.1','C5.1'],['GND','J4.2','C5.2'])
  const legs=bypass.map(([net,from,to])=>({net,from,to,mm:wireLength(board,net,from,to)}))
  const dividers=[]
  for(let i=1;i<=s.inputs;i++){
    const scale=rangeFor(s,i)
    if(isCurrent(scale)){
      const seriesK=pull('R'+i+'1'),value=at('R'+i+'2')?.value??''
      const ohms=/^\d+R$/.test(value)?parseInt(value,10):NaN
      const high=.022*ohms*1.01
      const mm=wireLength(board,'ADC'+i,adcPort(s,i),'C1'+i+'.1')
      const shuntMm=wireLength(board,'IN'+i,'J1'+i+'.1','R'+i+'2.1')
      dividers.push({i,currentMa:scale,seriesK,ohms,high,nominal:.02*ohms,powerMw:high*22,
        tauUs:100*(seriesK+ohms/1000),mm,shuntMm})
      continue
    }
    const top=pull('R'+i+'1'),bottom=pull('R'+i+'2'),k=bottom/(top+bottom)
    const rangeV=rangeFor(s,i),high=rangeV*1.05*bottom*1.01/(top*.99+bottom*1.01)
    const tauUs=100*top*k,nominal=rangeV*k
    const mm=wireLength(board,'ADC'+i,adcPort(s,i),'C1'+i+'.1')
    dividers.push({i,rangeV,top,bottom,k,tauUs,high,nominal,mm})
  }
  const fanPath=s.fan?wireLength(board,'FAN_NEG','U4.16','J5.2'):0
  const spi=s.externalAdc?{
    clk:wireLength(board,'SPI_CLK','U1.10','U5.11'),
    mosi:wireLength(board,'SPI_MOSI',s.rs485?'U1.8':'U1.14','U5.9'),
    miso:wireLength(board,'SPI_MISO',s.rs485?'U1.5':'U1.7','U5.10'),
    cs:wireLength(board,'SPI_CS','U1.9','U5.8')
  }:null
  const line=s.rs485?{
    a:wireLength(board,'RS_A','U6.6','J6.2'),b:wireLength(board,'RS_B','U6.7','J6.1'),
    tx:wireLength(board,'RS_TX','U1.14','U6.4'),rx:wireLength(board,'RS_RX','U1.7','U6.1'),
    de:wireLength(board,'RS_EN','U1.6','U6.3'),enable:wireLength(board,'RS_EN','U6.2','U6.3')
  }:null
  if(line&&s.termination!=='none'){
    const jumper=s.termination==='jumper'
    const a=ref=>jumper?wireLength(board,'RS_A','J6.2','J7.1')+wireLength(board,'TERM_A','J7.2',ref+'.1'):
      wireLength(board,'RS_A','J6.2',ref+'.1')
    line.termA=Math.max(a('R50'),a('R51'))
    line.termB=Math.max(...['R50','R51'].map(ref=>wireLength(board,'RS_B','J6.1',ref+'.2')))
  }
  return {capacity,count:logCount(s),memory,addresses,busPf,riseNs,railMa,legs,dividers,fanPath,spi,...(line?{line}:{})}
}

function electrical(board,s){
  const checks=[],check=(id,label,ok,detail)=>checks.push({id,label,ok:!!ok,detail})
  const at=r=>part(board,r)
  const pins=(ref,row)=>same(at(ref)?.pads.map(p=>p.net),row)
  const f=instrumentFacts(board,s)
  const {addresses,capacity,count,memory}=f
  const ctrl=at('U1'),cpu=cpus[s.cpu]
  const net=n=>ctrl?.pads.find(p=>p.number===String(n))?.net
  const core=net(1)===null&&net(2)==='GND'&&net(3)==='3V3'&&net(4)===(s.fan?'FAN_EN':null)&&
    net(12)===(needsBus(s)?'SDA':null)&&net(13)===(needsBus(s)?'SCL':null)
  const io=core&&(s.rs485?
    s.cpu==='rp2040'&&net(14)==='RS_TX'&&net(7)==='RS_RX'&&net(6)==='RS_EN'&&
    net(9)===(s.externalAdc?'SPI_CS':s.inputs?'ADC1':null)&&net(10)===(s.externalAdc?'SPI_CLK':s.inputs>1?'ADC2':null)&&
    net(8)===(s.externalAdc?'SPI_MOSI':s.inputs>2?'ADC3':null)&&
    net(11)===(s.inputs===4&&!s.externalAdc?'ADC4':s.sensor==='DS18B20'?'DQ':null)&&
    net(5)===(s.externalAdc?'SPI_MISO':s.inputs===4&&s.sensor==='DS18B20'?'DQ':null):
    net(5)===null&&net(6)===null&&
    (s.externalAdc?
      net(7)==='SPI_MISO'&&net(8)===null&&net(9)==='SPI_CS'&&net(10)==='SPI_CLK'&&
        net(11)===(s.sensor==='DS18B20'?'DQ':null)&&net(14)==='SPI_MOSI':
      net(7)===null&&net(8)===(s.inputs>2?'ADC3':null)&&net(9)===(s.inputs?'ADC1':null)&&net(10)===(s.inputs>1?'ADC2':null)&&
      net(11)===(s.inputs===4?'ADC4':s.sensor==='DS18B20'?'DQ':null)&&
      net(14)===(s.sensor==='DS18B20'&&s.inputs===4?'DQ':null)&&(s.inputs<=2||s.cpu==='rp2040')))
  check('cpu','主控、电源与引脚分配',io&&ctrl.value===cpu.model&&(!s.wifi||cpu.radio)&&f.railMa<=railLimit(s),
    cpu.model+' 由 USB-C 供电，5V 脚悬空。3.3 V 外设预留 '+f.railMa+' mA，设计预算 '+railLimit(s)+' mA。')
  if(s.externalAdc){
    const u=at('U5'),spi=f.spi
    const map=Array.from({length:4},(_,i)=>i<s.inputs?'ADC'+(i+1):null)
    const ok=pins('U5',[...map,null,null,'GND','SPI_CS','SPI_MOSI','SPI_MISO','SPI_CLK','GND','3V3','3V3'])&&
      u.value==='MCP3204'&&pins('R6',['3V3','SPI_CS'])&&at('R6').value==='10K'&&
      pins('R7',['3V3','SPI_MISO'])&&at('R7').value==='10K'&&pins('C6',['3V3','GND'])&&at('C6').value==='1uF'&&f.legs.filter(p=>p.from.startsWith('U5.')).every(p=>p.mm<10)
    check('converter','外置 ADC、基准与片选',ok,'U5 为 12 位 MCP3204，VDD 和 VREF 共用 3.3 V。C6 为 1 µF，R6 和 R7 分别上拉片选与 MISO。')
    const split=board.traces.every(t=>t.net.startsWith('SPI_')?t.points.every(([x])=>x>u.x):
      /^(ADC|IN)[1-4]$/.test(t.net)?t.points.every(([x])=>x<u.x):true)
    check('serial','SPI 连接与模拟区走线',split&&clearConverter(board)&&spi.clk<42&&Object.values(spi).every(mm=>mm<65),
      'SPI 时钟 '+spi.clk.toFixed(1)+' mm，最长信号 '+Math.max(...Object.values(spi)).toFixed(1)+' mm。模拟输入与数字线分侧，U5 和 C6 引脚之间不穿线。')
  }
  if(s.rs485){
    const {a,b,enable,tx,rx,de}=f.line
    const ok=pins('U6',['RS_RX','RS_EN','RS_EN','RS_TX','GND','RS_A','RS_B','3V3'])&&
      pins('J6',['RS_B','RS_A','GND'])&&pins('R8',['RS_EN','GND'])&&pins('R9',['3V3','RS_RX'])&&
      at('R8').value==='10K'&&at('R9').value==='10K'&&pins('C7',['3V3','GND'])&&at('C7').value==='100nF'&&
      driverFor(s)?.mpn===at('U6').value&&(!s.idleSafe||driverFor(s).idle)
    check('rs485','收发器与默认接收方向',ok&&enable<=5&&Math.max(a,b)<=24&&Math.abs(a-b)<=5&&Math.max(tx,rx,de)<=95,
      'U6 到 J6 的 A / B 分别为 '+a.toFixed(1)+' / '+b.toFixed(1)+' mm，DE 与 /RE 互连 '+enable.toFixed(1)+' mm。复位默认接收。')
    const bridge=s.termination==='jumper'
    const term=s.termination!=='none'
    const load=['R50','R51'].every(k=>term?pins(k,[bridge?'TERM_A':'RS_A','RS_B'])&&at(k).value==='240R':!at(k))
    const protocol=Number.isInteger(s.station)&&s.station>=1&&s.station<=247&&[19200,9600].includes(s.baud)&&['8E1','8N2'].includes(s.framing)
    check('termination','端接方式和差分负载',load&&(bridge?pins('J7',['RS_A','TERM_A']):!at('J7'))&&
      ['jumper','end','none'].includes(s.termination)&&(!term||Math.max(f.line.termA,f.line.termB)<=40),termInfo(s)+'。'+
      (term?'J6 至端接电阻两侧最长路径 '+Math.max(f.line.termA,f.line.termB).toFixed(1)+' mm。每只 240 Ω 电阻按 3.6 V 和 −1% 核算，耗散上限 54.55 mW。':''))
    check('protocol','Modbus RTU 通信配置',protocol,stationText(s)+'。只读输入寄存器，禁止控制写入。')
    if(s.stations)check('stations','站号与接收器负载',validGroup(s)&&stationLoad(s)<=32,
      '共 '+s.quantity+' 台，站号互不重复。每个从站按 1/8 UL、主站按 1 UL 估算，总计 '+stationLoad(s)+' UL。未计偏置和其他设备，需实测。')
  }
  if(needsBus(s)){
    const pullups=['R1','R2'].every((r,i)=>pins(r,['3V3',i?'SCL':'SDA'])&&at(r).value==='4K7')
    check('bus','I²C 地址及上拉',pullups&&new Set(addresses).size===addresses.length&&f.riseNs<=1000,
      addresses.join('、')+'。100 kHz、4.7 kΩ ±1% 单组上拉，按 '+f.busPf+' pF 估算上升沿 '+f.riseNs.toFixed(0)+' ns。')
  }
  if(s.sensor){
    const digital=s.sensor==='DHT20'
    const ok=digital?pins('U2',['3V3','SDA','GND','SCL'])&&at('U2').address==='0x38':
      !s.air&&pins('U2',['GND','DQ','3V3'])&&pins('R3',['3V3','DQ'])&&at('R3').value==='4K7'
    const sep=Math.min(...[ctrl,at('U4'),at('U6')].filter(Boolean).map(c=>Math.hypot(c.x-at('U2').x,c.y-at('U2').y)))
    check('sensor','测温接口与热源间距',ok&&sep>=24,s.sensor+' 距最近主控或驱动中心 '+sep.toFixed(1)+' mm。装机后需复测自热偏差。')
  }
  if(s.logging)check('log','存储接线、写页与留存容量',pins('U3',['GND','GND','GND','GND','SDA','SCL','GND','3V3'])&&
    at('U3').address==='0x50'&&memory?.model===s.memory&&capacity>=count&&memory.page%frameSize(s)===0,
    s.memory+' 以 '+frameSize(s)+' 字节对齐写入，'+s.intervalS+' 秒/条，需 '+count+' 条，可存 '+capacity+' 条。')
  if(s.fan){
    const supply=board.components.filter(c=>c.pads.some(p=>p.net==='FAN_5V')).map(c=>c.ref).sort()
    const ok=same(supply,['C4','C5','J4','J5','U4'])&&pins('U4',['FAN_EN',...Array(7).fill('GND'),'FAN_5V',...Array(6).fill(null),'FAN_NEG'])&&
      pins('J4',['FAN_5V','GND'])&&pins('J5',['FAN_5V','FAN_NEG'])&&pins('R5',['FAN_EN','GND'])&&at('R5').value==='10K'&&
      board.traces.filter(t=>['FAN_5V','FAN_NEG'].includes(t.net)).every(t=>t.width>=.5)
    check('fan','两线风扇电源、钳位与回差',ok&&within(s.fanMa,1,80)&&s.fanOnC-s.fanOffC>=1&&s.sensor&&f.fanPath<22,
      '外供限流 5 V，共地，含启动 ≤ '+s.fanMa+' mA。钳位 COM 接外供正极，O1 至 J5.2 为 '+f.fanPath.toFixed(1)+' mm。'+(s.onStrict?'>':'≥')+s.fanOnC+' ℃ 开、'+(s.offStrict?'<':'≤')+s.fanOffC+' ℃ 关。')
  }
  for(const d of f.dividers){
    const n=d.i
    if(d.currentMa){
      const want=currentFrontEnd(s.cpu,s.externalAdc)
      const ok=pins('J1'+n,['IN'+n,'GND'])&&at('J1'+n).currentMa===d.currentMa&&
        pins('R'+n+'2',['IN'+n,'GND'])&&pins('R'+n+'1',['IN'+n,'ADC'+n])&&pins('C1'+n,['ADC'+n,'GND'])&&
        d.ohms===want.ohms&&d.seriesK===want.seriesK&&at('C1'+n).value==='100nF'&&
        d.high<=adcCeiling(s)&&d.powerMw<=1000/12&&d.mm<24&&d.shuntMm<24
      check('adc'+n,'第 '+n+' 路电流采样与滤波',ok,scaleLabel(d.currentMa)+'，'+d.ohms+' Ω 跨输入与地。'+
        '按 22 mA、阻值 +1% 核算，压降 '+d.high.toFixed(3)+' V，功耗 '+d.powerMw.toFixed(1)+' mW。'+
        '仅接低压有源信号，禁止接电压源。')
      continue
    }
    const want=adcDivider(s.cpu,d.rangeV,s.externalAdc)
    const ok=pins('J1'+n,['IN'+n,'GND'])&&pins('R'+n+'1',['IN'+n,'ADC'+n])&&pins('R'+n+'2',['ADC'+n,'GND'])&&
      pins('C1'+n,['ADC'+n,'GND'])&&at('C1'+n).value==='100nF'&&d.top===want.top&&d.bottom===want.bottom&&d.high<=adcCeiling(s)&&d.tauUs<=1200&&d.mm<24
    check('adc'+n,'第 '+n+' 路分压与 ADC 滤波',ok,'量程 0–'+d.rangeV+' V，'+d.top+' kΩ / '+d.bottom+' kΩ，输入 +5%、电阻 ±1% 时上界 '+
      d.high.toFixed(3)+' V，限值 '+adcCeiling(s)+' V。RC 时间常数 '+d.tauUs.toFixed(0)+' µs，滤波电容至 ADC '+d.mm.toFixed(1)+' mm。')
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
      c.address===item.address&&c.rangeV===item.rangeV&&c.currentMa===item.currentMa&&c.pads.length===item.pads.length&&c.pads.every((p,i)=>same(item.pads[i],{...p,x:round(item.x+p.x),y:round(item.y+p.y)}))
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
    return c.pads.every((pad,i)=>same(p.pads[i],(c.ref==='U1'||c.ref==='U5'&&Number(pad.number)<=4)&&pad.net===null?{...pad,net:p.pads[i]?.net}:pad))
  })&&before.traces.every(t=>board.traces.some(p=>same(p,t)))
  check('locks','父版走线与定位',size&&holds,'保持安装孔、已有元件位置、已分配引脚和全部旧铜线。')
  check('zones','安装孔禁铺与净空',same(board.ground,fabricationZones(board))&&clearZones(board),'双层铜线与焊盘避开安装孔。')
  return [...checks,...checkFab(board)]
}

// 不同型号的 24LC-I/P 接线、封装和丝印相同。容量及预算仍先对每种料号分别核算。
function placementKey({spec,kit}){
  const memory=kit.components.find(c=>c.ref==='U3')
  return JSON.stringify([spec.cpu,spec.sensor,memory?.footprint,memory?.body,memory?.pads])
}
function tryPlacement({spec:wish,kit},before,compact){
  const {components}=kit
  for(const c of components){
    const old=part(before,c.ref)
    ask(!old?.locked||old.value===c.value,c.ref+' 的型号已锁定，不能替换。')
  }
  const trials=[]
  const sizesToTry=[...sizes(wish,compact)]
  if(compact)sizesToTry.sort((a,b)=>area(a)-area(b))
  for(const size of sizesToTry){
    const spec={...wish,...size}
    try{
      const board=anchoredLayout(spec,components,instrumentAnchors(spec,before,components),before,b=>electrical(b,spec))
      const checks=checkInstrument(board,spec,before)
      for(const c of checks)ask(c.ok,c.label+'未通过。'+c.detail)
      const ink=assemblyGraphics(board)
      const missing=board.components.filter(c=>!ink.get(c.ref)?.label)
      ask(!missing.length,'位号丝印空间不足 '+missing.map(c=>c.ref).join('、'))
      if(spec.rs485){
        const labels=boardGraphics(board,ink).labels
        const names=new Set(labels.map(p=>p.value))
        for(const mark of ['RS485','A+','B-',...(spec.termination==='jumper'?['120R']:[])])
          ask(names.has(mark),'没有足够空间放置总线标识 '+mark)
        for(const c of board.components.filter(c=>c.kind==='header')){
          const caption=labels.find(p=>p.value===c.value)
          const pinNames=c.pads.every(p=>labels.some(t=>t.value===p.net&&t.y===p.y&&Math.abs(t.x-c.x)<4))
          ask(caption&&pinNames,'没有足够空间放置 '+c.ref+' 的模块名和针序。')
        }
      }
      trials.push({...size,ok:true})
      return {spec,board,checks,trials}
    }catch(e){trials.push({...size,ok:false,reason:e.message})}
  }
  return {trials,failure:'试排 '+trials.length+' 个板框未能布通。'+(trials.at(-1)?.reason??'请检查板框限制。')}
}

const area=s=>s.widthMm*s.heightMm
function choose(input,base,profile){
  const variants=rank(input,base)
  const layouts=new Map()
  let best,fit
  for(const v of variants){
    if(v.problems.length)continue
    const key=placementKey(v)
    if(layouts.has(key))continue
    const result=tryPlacement({...v,spec:{...v.spec,...profile}},base?.board,input.compact)
    layouts.set(key,{variant:v,result})
    if(!result.board)continue
    if(!best||area(result.spec)<area(fit.spec)){best=v;fit=result}
    // 常规设计取首个可落板的优选组合。紧凑设计比较所有不同布局的最小可行板框。
    if(!input.compact||v.spec.widthMm&&v.spec.heightMm)break
  }
  if(!best){
    const failures=[...new Set(Array.from(layouts.values(),({result})=>result.failure))]
    throw new Error('已试排 '+layouts.size+' 种器件布局。'+failures.join(' '))
  }
  const attempts=Array.from(layouts.values(),({variant:v,result:r})=>({
    models:v.models,selected:v===best,unit:v.kit.bom.unit,trials:r.trials
  }))
  const alternatives=variants.filter(v=>v!==best).map(v=>{
    const other=layouts.get(placementKey(v))
    let reason=v.problems.join('，')
    if(!reason&&other?.result.failure)reason=other.result.failure
    if(!reason&&other?.result.board&&area(other.result.spec)>area(fit.spec)){
      const {widthMm,heightMm}=other.result.spec
      reason='同一布局试排到 '+widthMm+' × '+heightMm+' mm，面积更大。'
    }
    if(!reason&&input.costFirst&&v.kit.bom.unit>best.kit.bom.unit)reason='单板物料估算更高。'
    if(!reason&&v.spec.rsPart!==best.spec.rsPart)reason='已选收发器满足要求，物料估算较低。'
    if(!reason)reason=v.spec.cpu!==best.spec.cpu?'优先无需无线的主控。':
      v.spec.sensor!==best.spec.sensor?'纯测温优先独立单总线温度计。':
      base?.spec.memory===best.spec.memory?'保持原有存储器，避免无必要的更换。':'满足容量，单价更高。'
    return {models:v.models,unit:v.kit.bom.unit,reason}
  })
  return {...best,...fit,alternatives,attempts}
}

export function instrumentPlan(input,base,changes=[],profile={}){
  const {spec:s,kit,board,checks,trials,alternatives,capacity,attempts}=choose(input,base,profile)
  const before=base?.board
  const {components,bom,choices,extras}=kit
  ask(!base||!same(s,base.spec)||changes.length||input.refine,'这项需求已满足，没有生成重复版本。')
  if(!before)changes.push('生成 '+s.widthMm+' × '+s.heightMm+' mm 双层通孔采集板，USB-C 朝上')
  else{
    const added=components.filter(c=>!part(before,c.ref))
    if(added.length)changes.push('新增 '+added.map(c=>c.ref+' '+c.value).join('、'))
    for(const c of components){
      const old=part(before,c.ref)
      if(old&&old.value!==c.value)changes.push(c.ref+' 从 '+old.value+' 改为 '+c.value+'，保留原封装与铜线')
    }
    for(const [key,name] of [['intervalS','周期（秒）'],['historyHours','留存（小时）'],['fanOnC','开启温度（℃）'],['fanOffC','关闭温度（℃）']])
      if(base.spec[key]!==s[key])changes.push(name+' 设为 '+s[key])
    for(const i of s.lockedRanges??[])if(!base.spec.lockedRanges?.includes(i))changes.push('锁定第 '+i+' 路量程及'+(isCurrent(rangeFor(s,i))?'采样电阻':'分压器'))
    if(!s.signals&&!s.rangesV&&!base.spec.rangesV&&base.spec.rangeV!==s.rangeV)changes.push('量程（V） 设为 '+s.rangeV)
    if(s.signals||s.rangesV||base.spec.rangesV)for(let i=1;i<=s.inputs;i++){
      if(rangeFor(s,i)!==rangeFor(base.spec,i)||i>base.spec.inputs)
        changes.push('第 '+i+' 路量程设为 '+scaleLabel(rangeFor(s,i)))
    }
    if(frameSize(s)!==frameSize(base.spec)&&base.spec.logging)changes.push('日志帧长度已变化。先导出历史，更换全 FF 的存储器后再运行。')
    else if(base.spec.logging&&(taggedFrame(s)||taggedFrame(base.spec))&&!same(fullScales(s),fullScales(base.spec)))
      changes.push('日志的通道或单位标记已变化。先导出历史，再换全 FF 存储器，旧记录不会按新量程解释。')
    changes.push('保留 '+before.components.length+' 个器件位置和 '+before.traces.length+' 条原有铜线')
  }
  const blocks=[s.sensor==='DHT20'?'温湿度':s.sensor?'测温':'',s.inputs?s.inputs+(s.signals?s.signals.every(isCurrent)?' 路电流采集':' 路电压电流采集':' 路直流采集'):'',s.light?'照度':'',
    s.fan?'温控风扇':'',s.logging?'记录仪':'',s.display?'OLED':'',s.clock?'时钟':''].filter(Boolean)
  const title=(s.wifi?'无线 · ':s.rs485?'RS-485 · ':'')+blocks.join(' · ')
  if(s.rs485&&base){
    if(!base.spec.rs485)changes.push('启用 UART0 与 RS-485 采集从站，'+termInfo(s))
    if(!base.spec.rs485||!same(s.stations,base.spec.stations)||stationText(s)!==stationText(base.spec))changes.push('Modbus RTU '+stationText(s))
  }
  const sizing={compact:!!input.compact,fixedWidth:!!(base||input.widthMm),fixedHeight:!!(base||input.heightMm),trials,
    ...(attempts.length>1?{attempts}:{}),...(input.costFirst?{costFirst:true}:{})}
  const reason='比较 '+(alternatives.length+1)+' 种组合，选用 '+cpus[s.cpu].model+'。'+
    (attempts.length>1?'实际试排 '+attempts.length+' 种器件布局，'+(input.compact?'在可布通的候选中优先较小板框。':'跳过无法满足板框或布线要求的方案。'):'')+
    (input.costFirst?'在同等条件下优先较低的单板物料估算。':'')+
    (s.wifi?'Wi-Fi 需要 C3 和外接天线。':s.cpu==='rp2040'?'离线使用，无需天线。':'使用 C3，默认关闭无线。')+
    (s.rs485?'采用 '+s.rsPart+'，D6 发、D7 收，D8 控制方向。'+termInfo(s)+'。'+(driverFor(s).idle?'接收器具备空闲保护。':'总线空闲偏置由主站提供。')+stationText(s)+'。':'')+
    (s.sensor==='DHT20'?'采用板载 I²C 温湿度计。':s.sensor?'采用板载单总线温度计。':'')+
    (s.logging?'按 '+s.intervalS+' 秒/条、'+s.historyHours+' 小时计算，需 '+logCount(s)+' 条，'+s.memory+' 可存 '+capacity+' 条。':'')+
    (s.externalAdc?(s.cpu==='c3'&&s.inputs>2?'片内 ADC1 只能接两路，':'')+'选用 12 位 MCP3204，SPI 逐路采集。D1 片选，D2 时钟，'+(s.rs485?'D0 发，D9 收。':'D6 发，D7 收。'):s.inputs>2?'三、四路仅采用普通版 XIAO RP2040，按 D1、D2、D0'+(s.inputs===4?'、D3':'')+' 的顺序采样。'+
      (s.sensor==='DS18B20'&&s.inputs===4?'单总线使用 D'+oneWirePin(s)+'。':''):'')+
    (s.signals?'电流端选取 '+(s.cpu==='c3'&&!s.externalAdc?100:120)+' Ω 采样电阻和串联滤波电阻。'+(s.signals.every(isCurrent)?'':'电压端按量程单独分压。'):s.inputs?'依据量程及 ADC 电压窗口选择分压器。':'')+(s.fan?
      '两线风扇另接限流 5 V 电源，与主控共地。含启动电流须 ≤ '+s.fanMa+' mA，'+
      (s.onStrict?'超过':'达到')+s.fanOnC+' ℃ 开，'+(s.offStrict?'低于':'降至')+s.fanOffC+' ℃ 关。':'')
  return {spec:s,title,selection:{reason,choices,alternatives,sizing,extras},checks,board,bom,changes,
    delta:base?round(bom.unit-base.bom.unit):0,removed:null}
}
