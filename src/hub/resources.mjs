import {electricalParams} from './electrical.mjs'
import {alternatives,label,balanced,ids,jumper,lines,net} from './catalog.mjs'

const pinMap={
  2:['PA2','PA3',1],3:['PB10','PB11',4],4:['PA0','PA1',4],
  can:['PA12','PA11',4]
}
export const backend={
  F030:{serial:[2],can:false},F103:{serial:[2,3],can:true},F072:{serial:[4,2,3],can:true}
}
export function uartTime(clock,rate){
  const div=Math.round(clock/rate)
  const ppm=Math.round((clock/div/rate-1)*1e6)
  if(div<16||div>65535||Math.abs(ppm)>15000)throw Error(rate+' baud 分频误差超限。')
  return {div,ppm,clock}
}
// Sample near 87.5%, down to 75% when needed. Phase segment 2 >= 2 tq.
// BTR uses a minus-one encoding for BRP, TS1, TS2 and SJW.
export function canTime(clock,rate){
  const all=[]
  for(let bs1=1;bs1<=16;bs1++)for(let bs2=2;bs2<=8;bs2++){
    const tq=1+bs1+bs2,brp=clock/rate/tq
    const sample=(1+bs1)/tq
    if(!Number.isInteger(brp)||brp<1||brp>1024||sample<.75||sample>.9||tq<8)continue
    const sjw=Math.min(2,bs2)
    const btr=((sjw-1)<<24)|((bs2-1)<<20)|((bs1-1)<<16)|(brp-1)
    all.push({clock,tq,brp,bs1,bs2,sjw,btr,samplePct:Math.round(sample*1000)/10})
  }
  const t=all.sort((a,b)=>Math.abs(87.5-a.samplePct)-Math.abs(87.5-b.samplePct)||b.tq-a.tq)[0]
  if(!t)throw Error('CAN 位时序无解，无法精确分频到 '+rate+' bit/s。')
  return t
}
const ceilPow2=n=>2**Math.ceil(Math.log2(n))
export function allocate(r,d,pose){
  if(d.family!=='st')throw Error('本应用需要独立 USB 通信串口与外部接口，当前固件不支持此架构。')
  const hw=backend[d.series]
  if(!hw)throw Error('未验证该系列的异步收发与 CAN 驱动。')
  const need=r.links.filter(e=>e.type!=='can').length,hasCan=need<r.links.length
  if(need>hw.serial.length)throw Error('电脑占用 USART1，另需 '+need+' 路串口，只余 '+hw.serial.length+' 路。')
  if(hasCan&&!hw.can)throw Error('缺少经典 CAN 控制器。')
  const flash=Math.max(24,r.flashKB)
  if(d.flashKB<flash)throw Error('Flash 至少 '+flash+' KiB。')
  const sys=d.maxMHz*1000000,pclk=d.series==='F103'?sys/2:sys
  const pc=uartTime(sys,921600)
  // Interrupt rings absorb host stalls. Reserve stack and command parser separately.
  const rxSize=ceilPow2(r.bufferBytes)
  const ram=3560+2048+need*(rxSize+224)+(hasCan?32*24:0)
  if(d.ramKB*1024<Math.max(r.ramKB*1024,ram))throw Error('缓存与运行预留需 '+Math.max(r.ramKB*1024,ram)+' B SRAM。')
  const peripherals=[...hw.serial]
  if(pose.assign===1)peripherals.reverse()
  if(pose.assign===2)peripherals.push(peripherals.shift())
  if(pose.assign>=3){
    if(peripherals.length!==3||pose.assign>5)throw Error('当前串口数量无法使用此引脚排列。')
    // The remaining three permutations of the independent F072 UARTs.
    const [a,b,c]=peripherals
    peripherals.splice(0,3,...[[a,c,b],[b,a,c],[c,a,b]][pose.assign-3])
  }
  const io=r.links.map(({type,rate,level,format,peer},i)=>{
    const e={type,rate,i,...(level?{level}:{}),...(format?{format}:{})}
    if(peer)e.peer=peer
    if(r.links[i].targetRef)e.targetRef=true
    if(r.links[i].terminationOhm!=null)e.terminationOhm=r.links[i].terminationOhm
    if(r.links[i].connector)e.connector=r.links[i].connector
    Object.assign(e,electricalParams(r.links[i]))
    if(type==='uart'&&(r.links[i].txHiZ??r.txHiZ))e.txHiZ=true
    const choices=alternatives(e,r.silent)
    const choice=choices.find(c=>!c.reason)
    if(!choice)throw Error(label[type]+' 无匹配收发器。')
    const controller=type==='can'?'can':peripherals.shift()
    const [tx,rx,af]=pinMap[controller]
    const hwSilent=type==='can'&&choice.part==='TCAN330DR'
    const term=balanced(e)&&(e.terminationOhm!=null?e.terminationOhm>0:r.termination)
    return {...e,part:choice.part,term,hwSilent,controller,tx,rx,af:d.series==='F103'?0:af,
      timing:controller==='can'?canTime(pclk,rate):uartTime(pclk,rate)}
  })
  // Slot order is independent of the logical port numbers. Move a CAN port to
  // the PA11/PA12 side and minimise crossover between UART bundles.
  const order=[4,2,3,'can']
  const arranged=[...io]
  if(!r.ordered&&pose.sort)arranged.sort((a,b)=>order.indexOf(a.controller)-order.indexOf(b.controller))
  const pins=['PA4','PA5','PA6','PA7','PB0','PB1','PB12','PB13','PB14','PB15']
  // Reserve pins at either end of the MCU for the outermost cells.
  const take=()=>{
    if(!pins.length)throw Error('缺少空闲的指示灯或方向控制引脚。')
    return pins.shift()
  }
  const run=r.indicator?'PA8':null,key=r.armKey?'PB15':null
  if(key)pins.pop()
  const count=io.filter(e=>e.hwSilent||e.txHiZ||!['uart','can'].includes(e.type)).length+(r.activity?io.length:0)
  if(pose.fan) pins.splice(3,pins.length-count>0?Math.min(pins.length-count,3):0)
  for(const [slot,e] of arranged.entries()){
    e.slot=slot
    const enabled=e.hwSilent||e.txHiZ||!['uart','can'].includes(e.type)
    if(enabled)e.en=take()
    if(r.activity)e.led=take()
    if(pose.fan===1&&e.led&&e.en)[e.led,e.en]=[e.en,e.led]
    if(pose.fan>=2){
      if(e.en)e.en=(pose.fan===2?['PA4','PA5','PA6','PB14']:['PA5','PA7','PB1','PB13'])[slot]
      if(e.led)e.led=pose.fan>=5?['PB7','PB6','PB5','PB4'][slot]:pose.fan===4?['PA4','PA6','PB0','PB12'][slot]:['PB9','PB8','PB7','PB6'][slot]
    }
  }
  return {io,pc,key,run,ram,rxSize,need,hasCan}
}

export function hubPins(s,bind,port){
  const t=s.hub
  if(t.external5V)port('J4','EXT 5V',['EXT5V','GND'])
  if(t.key)bind(t.key,'ARM_N','GPIO_IN')
  if(t.run)bind(t.run,'RUN_N','GPIO')
  for(const e of t.io){
    const name=e.type==='can'?'CAN':'USART'+e.controller
    bind(e.tx,net(e,'DIN'),name+'_TX')
    bind(e.rx,net(e,'DOUT'),name+'_RX')
    if(e.en)bind(e.en,net(e,e.hwSilent?'S':'EN'),'GPIO')
    if(e.led)bind(e.led,net(e,'LED'),'GPIO')
    const id=ids(e.i)
    port(id.j,'P'+(e.i+1)+' '+label[e.type],lines(e))
    if(jumper(e))port(id.link,e.type==='uart'?'TX LINK':(e.terminationOhm??120)+'R',jumper(e))
  }
}
