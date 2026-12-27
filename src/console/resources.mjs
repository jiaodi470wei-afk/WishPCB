// Each logical endpoint consumes a physical pin. ADC and serial routes
// occupy real alternate functions before the digital assignment starts.
const analog=['PA0','PA1','PA2','PA3','PA4','PA5','PA6','PA7','PB0','PB1']
const digital=['PB5','PB8','PB9','PA12','PA11','PA8','PB15','PB14','PB13','PB12','PB11','PB10']
const range=n=>Array.from({length:n},(_,i)=>i)
export const netName=(type,i)=>({key:'KEY',light:'STAT',pick:'WAIT',recall:'BANK',scene:'SAVE',contact:'SENSE',logic:'BIT'}[type])+(i+1)
export const counts=r=>({key:r.keys,light:r.indicators,pick:r.pickup?r.knobs:0,recall:r.scenes,scene:r.scenes,contact:r.contacts,logic:r.logicOutputs})
export const analogCount=r=>r.knobs+r.analogInputs

// Reserve inputs and indicators in channel groups. Banked signals on one
// strip share the nearest IC; outgoing discrete logic stays on the MCU.
// Unused expander pins remain inputs with the built-in bias enabled.
function endpoints(r){
  const out=[]
  const n=counts(r)
  for(let i=0;i<Math.max(...Object.values(n));i++)for(const [type,count]of Object.entries(n)){
    if(i<count)out.push({type,index:i,net:netName(type,i),input:['contact','key','recall'].includes(type)})
  }
  return out
}
export function allocate(d,r,pose={}){
  if(!d||d.family!=='st')throw Error('本组串口、模拟量和按键扫描固件尚未适配此架构')
  if(d.flashKB<r.flashKB||d.ramKB<r.ramKB)throw Error('程序或工作内存小于需求')
  const pins=[]
  const use=(pin,net,role)=>pins.push({pin,net,role})
  const online=r.host!=='none'
  const secondary=r.din&&online
  const tx=r.din?(secondary?d.series==='F103'?'PB10':'PA2':'PA9'):null
  const instrument=r.din?(secondary?d.series==='F103'?3:2:1):0
  if(tx)use(tx,'EXT_TX','USART'+instrument+'_TX')
  const adc=analog.filter(p=>p!==tx)
  if(analogCount(r)>adc.length)throw Error('第二路发送占用 '+tx+'，保留下载口只剩 '+adc.length+' 路直连模拟输入')
  const routes=adc.slice(0,analogCount(r))
  if(pose.reverse)routes.reverse()
  for(const [i,pin]of routes.entries())use(pin,'AIN'+i,'ADC_IN'+analog.indexOf(pin))
  const io=endpoints(r)
  const free=[...digital.filter(p=>p!==tx),...adc.slice(routes.length),
    ...(!online&&!tx?['PA9']:[]),...(!online?['PA10']:[])]
  const panel=Math.max(r.keys,r.indicators)
  const nearby=panel>6&&r.keys+r.indicators>=14&&panel*(r.pitchMm??(r.knobs?20:15))>=115
  const i2c=!!(r.scenes||r.analogOutputs||io.length>free.length+2||nearby)
  if(i2c){
    use('PB6','SCL','I2C1_SCL')
    use('PB7','SDA','I2C1_SDA')
  }else free.push('PB6','PB7')
  // Cost of escaping the header row matters too. Do not fan a very wide
  // control bank from a single QFP. Keep the local switch scan grouped.
  const expanders=Math.max(nearby?1:0,Math.ceil((io.length-free.length)/16))
  if(expanders>2)throw Error('数字端点 '+io.length+' 超出 '+free.length+' 个直连引脚与两片扩展器的容量')
  if(r.logicOutputs>free.length)throw Error('逻辑输出需使用独立直连引脚')
  // Interleave the two groups of eight bits in connector order. All
  // bindings are exported to the firmware and tested against the pads.
  const banks=range(expanders).map(i=>({ref:'U'+(11+i),address:0x20+i,signals:Array(16).fill(null)}))
  const bankFor=e=>Math.min(expanders-1,Math.floor(e.index/4))
  function add(e,b){
    const strips=Math.max(r.knobs,r.keys,r.indicators)
    const center=expanders===1?Math.floor(strips/2):b===banks[0]?2:6
    const left=e.index<center
    const distance=left?center-e.index-1:e.index-center
    const slots=r.pickup?{key:[6,4],light:[2,0],pick:[3,1]}:{key:[4,5,6,7],light:[3,2,1,0]}
    let bit=slots[e.type]?.[distance]??-1
    if(bit>=0&&!left){
      if(r.pickup&&distance===1&&['pick','light'].includes(e.type))bit=1-bit
      bit=15-bit
    }
    if(bit<0||b.signals[bit]){
      const side=range(8).map(i=>left?i:15-i)
      bit=side.find(i=>!b.signals[i])??b.signals.indexOf(null)
    }
    if(bit<0)return false
    b.signals[bit]=e.net
    Object.assign(e,{bank:b.ref,bit})
    return true
  }
  if(expanders){
    for(const e of io.filter(e=>['key','light','pick','contact'].includes(e.type))){
      add(e,banks[bankFor(e)])||banks.some(b=>add(e,b))
    }
    // Move additional scene switches in pairs only if running out of GPIO.
    for(const e of io.filter(e=>!e.bank&&e.type!=='logic')){
      if(io.filter(t=>!t.bank).length<=free.length)break
      banks.some(b=>add(e,b))
    }
  }
  if(pose.ordered){
    // Interchange only functionally equivalent GPIO within the same
    // bank and side. Put the outermost LED at the top, switches below.
    for(const bank of banks)for(const right of [false,true]){
      const group=io.filter(e=>e.bank===bank.ref&&(e.bit>=8)===right)
      const center=expanders===1?Math.floor(Math.max(r.knobs,r.keys,r.indicators)/2):bank===banks[0]?2:6
      const bySide=(a,b)=>(right?1:-1)*(b.index-a.index)
      const lamps=group.filter(e=>['light','pick'].includes(e.type)).sort((a,b)=>{
        if(a.index!==b.index)return bySide(a,b)
        const near=right&&a.index===center
        return (a.type==='light'?1:-1)*(near?-1:1)*(right?1:-1)
      })
      const keys=group.filter(e=>e.type==='key').sort(bySide)
      const ordered=[...lamps,...keys]
      const slots=ordered.map(e=>e.bit).sort((a,b)=>right?b-a:a-b)
      for(const [i,e]of ordered.entries()){
        e.bit=slots[i]
        bank.signals[e.bit]=e.net
      }
    }
  }
  const rank={recall:0,scene:0,key:1,light:1,pick:1,contact:2,logic:3}
  const direct=io.filter(e=>!e.bank).sort((a,b)=>rank[a.type]-rank[b.type]||a.index-b.index)
  // A second assignment uses physical package-edge order. PC13..15
  // are input-only candidates on this board (no LSE fitted). Never use
  // their limited supply switch for a lamp, powered load or logic output.
  if(pose.edge){
    const recall=direct.filter(e=>e.type==='recall').slice(0,3).reverse()
    for(const [i,e]of recall.entries())e.pin='PC'+(13+i)
    const top=['PB9','PB8','PB7','PB6','PB5','PA12','PA11']
    const lower=[...analog,'PB10','PB11','PB12','PB13','PB14','PB15','PA8','PA9','PA10','PA11','PA12']
    const choose=(e,order)=>{
      const pin=order.find(p=>free.includes(p))??free[0]
      if(!pin)throw Error('对应封装边无空闲引脚')
      e.pin=pin
      free.splice(free.indexOf(pin),1)
    }
    const upper=direct.filter(a=>!a.pin&&rank[a.type]===0)
    for(const e of upper.sort((a,b)=>Number(b.input)-Number(a.input)||b.index-a.index))choose(e,top)
    const strips=Math.max(r.indicators,r.keys,r.knobs)
    const terminals=r.contacts+r.logicOutputs+r.analogInputs+r.analogOutputs
    const location=e=>{
      if(e.type==='logic')return 8*(e.index+terminals-r.logicOutputs-(terminals-1)/2)
      if(e.type==='contact')return 8*(e.index+r.analogInputs-(terminals-1)/2)
      return (e.index-(strips-1)/2)*(r.pitchMm??(r.knobs?20:15))+
        (e.type==='key'?-2.5:e.type==='pick'?2:0)
    }
    const byPosition=direct.filter(e=>!e.pin).sort((a,b)=>location(a)-location(b))
    const unused=lower.filter(pin=>free.includes(pin))
    const gap=Math.max(0,unused.length-byPosition.length)
    const offset=Math.min(gap,Math.max(0,Math.floor(gap/2)+(byPosition.length&&location(byPosition[0])>0?2:-1)))
    for(const e of byPosition)choose(e,unused.slice(offset))
  }
  for(const e of direct){
    e.pin??=free.shift()
    if(!e.pin||e.pin.startsWith('PC')&&!e.input)throw Error('数字端口分配失败')
    use(e.pin,e.net,e.input?'GPIO_IN':'GPIO_OUT')
  }
  const devices=[...banks.map(({ref,address})=>({ref,address})),
    ...(r.scenes?[{ref:'U4',address:0x50}]:[]),...(r.analogOutputs?[{ref:'U15',address:0x60}]:[])]
  return {pins,io,banks,i2c,devices,instrument,adc:routes.length,direct:direct.length,free:free.length}
}

export function surfacePins(s,bind,port){
  const t=s.surface
  for(const {pin,net,role}of t.pins)bind(pin,net,role)
  if(t.din)port('J11','MIDI OUT',[null,'GND',null,'MIDI_4','MIDI_5','GND','GND'])
  for(const [count,ref,name,net]of [
    [t.analogInputs,20,'VIN','VI'],[t.contacts,30,'DRY','DRY'],
    [t.analogOutputs,40,'VOUT','VO'],[t.logicOutputs,50,'OUT','DO']
  ])for(let i=0;i<count;i++)port('J'+(ref+i),name+(i+1),[net+(i+1),'GND'])
}
