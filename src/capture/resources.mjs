import {gates,seq,inNet,sampleNet,jack} from './catalog.mjs'
import {pinsFor} from '../stm32/catalog.mjs'

// Four-wire SPI, two-wire I²C, one or two UART streams, quadrature
// encoder and generic pulse metrology can coexist. Protocol interpretation
// is done on the host. The device always captures the complete port.
export const protocols=['spi','i2c','uart','ab','pulse','bus']
export const titleFor=t=>t.channels+' 路'+(t.lowChannels&&t.lowChannels<t.channels?'混合电平':'')+
  (t.protocols.length===1?({ab:'正交编码器记录仪',pulse:'脉宽记录仪',bus:'并行时序记录仪'})[t.protocols[0]]??'逻辑分析仪':'逻辑分析仪')

const min={i2c:2,spi:4,uart:1,ab:2,pulse:1}
export const suggestedCount=list=>!list?.length||list.includes('bus')?8:
  Math.min(8,list.reduce((sum,k)=>sum+(k==='uart'?2:min[k]),0))
export function protocolMap(r){
  const {bindings={},lowChannels:low}=r
  const table={},free=new Set(seq(r.channels,i=>i))
  if(!bindings||Object.getPrototypeOf(bindings)!==Object.prototype)throw Error('请用通道表指定被测端。')
  const valid=(key,group)=>Array.isArray(group)&&Object.hasOwn(min,key)&&r.protocols.includes(key)&&
    (group.length===min[key]||key==='uart'&&group.length===2)&&group.every((i,j)=>free.has(i)&&(!j||i===group[j-1]+1))&&
    (key==='uart'||group.every(i=>(i<low)===(group[0]<low)))&&(key!=='i2c'||group[0]>=low)
  const assign=(key,a)=>{
    if(!valid(key,a))throw Error('分配的探头数量、信号域或通道顺序不符合 '+key.toUpperCase()+' 要求。')
    for(const i of a)free.delete(i)
    table[key]=a
  }
  for(const [key,a]of Object.entries(bindings))assign(key,a)
  const keys=Object.keys(min).filter(k=>r.protocols.includes(k)&&!table[k])
  // Fit constrained interfaces first, backtracking when the remaining split
  // would strand two halves of a synchronous bus on different input types.
  function next(k){
    if(k===keys.length)return true
    const key=keys[k],n=min[key]
    for(const i of [...free].sort((a,b)=>a-b)){
      const a=seq(n,j=>i+j)
      if(!valid(key,a))continue
      assign(key,a)
      if(next(k+1))return true
      delete table[key]
      for(const v of a)free.add(v)
    }
    return false
  }
  if(!next(0))throw Error(r.protocols.includes('i2c')&&r.channels-low<2?'I²C 需要两路 3.3 / 5 V 施密特输入，当前不支持低压慢边沿。':
    '没有足够的同电平连续探头，请增加路数或减少并发协议。')
  if(table.uart&&free.size&&!bindings.uart){
    const i=Math.min(...free)
    table.uart.push(i)
    free.delete(i)
  }
  if(table.pulse&&!bindings.pulse)table.pulse.push(...[...free].sort((a,b)=>a-b))
  return table
}

// Compare routable contiguous groups. We don't mix two input domains
// inside a fixed threshold bank. A PW20 has to occupy the entire receiver
// strip to leave space for the fan-out. Unused inputs always get tied down.
export function receiverOptions(r){
  const low=r.lowChannels,slow=r.hysteresis||r.protocols.includes('i2c')
  const a=[]
  function step(start,parts,unit){
    if(start===r.channels){
      a.push({parts,unit:+unit.toFixed(2)})
      return
    }
    for(const [type,g] of Object.entries(gates)){
      const remaining=(start<low?low:r.channels)-start
      if((start<low)!==!!g.low||start>=low&&slow&&!g.schmitt)continue
      if(g.lanes===8?(start!==0||remaining!==r.channels||remaining<5):g.lanes>remaining)continue
      const count=Math.min(remaining,g.lanes)
      const block={ref:'U'+(20+start),cap:'C'+(40+start),type,start,count,mpn:g.source.mpn}
      step(start+count,[...parts,block],unit+g.price+.08)
    }
  }
  step(0,[],0)
  return a.sort((a,b)=>a.unit-b.unit||a.parts.length-b.parts.length)
}

export function captureBudget(r){
  const frame=r.pre+1+r.post
  // At least 1024 slots for waiting on DMA and servicing a trigger.
  // A separate 2 KiB allowance covers data, command state and stack.
  const ring=Math.ceil((frame+1024)/256)*256
  return {frame,ring,guard:ring-frame,bytes:ring+2048}
}

export function allocate(r,d,option){
  const b=captureBudget(r)
  if(d.ramKB*1024<b.bytes||d.ramKB<r.ramKB)throw Error('SRAM '+d.ramKB+' KB 不足，环形采样和运行预留至少需 '+Math.max(b.bytes,1024*r.ramKB)+' B。')
  if(d.flashKB<r.flashKB)throw Error('Flash 低于 '+r.flashKB+' KB。')
  if(d.family!=='st'||!['F030','F103','F303'].includes(d.series))throw Error('无已校核的端口并行 DMA 采样后端。')
  const clock=d.maxMHz*1000000
  const ticks=clock/r.sampleHz
  if(!Number.isInteger(ticks)||ticks>65536)throw Error(d.maxMHz+' MHz 定时器不能精确产生指定采样率。')
  if(ticks<(d.series==='F030'?48:36))throw Error('留给 DMA 和触发扫描的时钟不足，'+d.series+' 本实现限 '+(d.series==='F030'?1:2)+' MS/s。')
  if(r.testHz&&(clock/24)%(r.testHz*2)!==0)throw Error('无法精确产生指定的对称自检方波。')
  const io=seq(r.channels,i=>({i,ref:jack(i),pin:'PA'+i,net:sampleNet(i),low:i<r.lowChannels}))
  if(!io.every(e=>pinsFor(d).includes(e.pin)))throw Error('无法一次读取全部采样引脚。')
  const options=receiverOptions(r)
  if(!Number.isInteger(option)||!options[option])throw Error('没有满足电平域和边沿要求的输入阵列。')
  return {...b,ticks,io,decode:protocolMap(r),banks:options[option].parts,peripheral:'TIM3_UP',channel:3,
    register:'GPIOA_IDR',idAddress:d.series!=='F103'?'0x48000010':'0x40010808'}
}

export function capturePins(spec,bind,port){
  const t=spec.capture
  for(const e of t.io){
    bind(e.pin,e.net,'GPIO_IN')
    port(e.ref,'CH'+e.i,[inNet(e.i),'GND'])
  }
  if(t.testHz){
    bind('PA8','TEST','TIM1_CH1')
    port('J12','CAL',['CAL','GND'])
  }
  if(t.armKey)bind('PB13','ARM_N','GPIO_IN')
  if(t.indicator)bind('PB12','RUN_N','GPIO_OUT')
}
