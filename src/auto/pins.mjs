import {rowFit} from './arrange.mjs'
import {extraPorts} from './pwm.mjs'
import {byMicro} from './catalog.mjs'

// Find a complete bipartite matching. In particular, demanding more ADC later
// may force a previously selected PWM off a multifunction pin. Prefer unused
// pads, then try alternating paths, with a deterministic order for replay.
function match(tasks){
  const assigned=new Map()
  function place(task,seen){
    for(const p of task.options)if(!assigned.has(p)){assigned.set(p,task);return true}
    for(const p of task.options){
      if(seen.has(p))continue
      seen.add(p)
      if(place(assigned.get(p),seen)){assigned.set(p,task);return true}
    }
    return false
  }
  for(const t of tasks.sort((a,b)=>a.options.length-b.options.length)){
    if(!place(t,new Set()))throw new Error('引脚复用冲突，无法同时分配 '+t.label+'，已保留烧录与复位。')
  }
  return assigned
}

export function pinPlan(s){
  const d=byMicro(s.mcu),map={},ports=[],tasks=[]
  const rail=s.rail
  function bind(p,net,role=net){
    if(!d.pins.includes(p)||map[p])throw new Error('引脚缺失或占用 '+p+' / '+net)
    map[p]={net,number:d.pins.indexOf(p)+1,role}
    return net
  }
  for(const [p,n] of Object.entries(d.fixed))bind(p,n==='VCC'?rail:n,n)
  const port=(ref,label,signals)=>ports.push({ref,label,signals})
  port('J1','POWER',[s.inputV===5?'5V':'3V3','GND'])
  if(d.family==='avr')port('J2','AVR ISP',['MISO',rail,'SCK','MOSI','NRST','GND'])
  else port('J2','WCH SWIO',[rail,'SWIO','GND','NRST'])
  if(s.uart1)port('J4','UART',[bind(d.uart[0],'TX1','USART_TX'),bind(d.uart[1],'RX1','USART_RX'),'GND'])
  if(s.i2c){
    const signals=[bind(d.bus[0],'SDA','I2C_SDA'),bind(d.bus[1],'SCL','I2C_SCL')]
    if(rowFit(s))signals.reverse()
    port('J5','I2C',[rail,...signals,'GND'])
  }
  const side=rowFit(s)
  // The firmware drives CS as a GPIO and keeps it pulled high. SCK, MISO
  // and MOSI stay on hardware SPI1. Do not evict a routed LED from PC0.
  const softCs=s.spi&&side&&s.statusLed
  if(s.spi){
    const nets=['CS','SCK','MISO','MOSI']
    for(const [i,p] of d.spi.entries())if((i||!softCs)&&map[p]?.net!==nets[i])bind(p,nets[i],i?'SPI_'+nets[i]:'GPIO_CS')
    port('J6','SPI',['GND',...nets,rail])
  }
  const free=p=>!(p in map)
  const optional=(label,options,role,net)=>tasks.push({label,options:options.filter(free),role,net})
  const ordered=(items,strategy)=>s.pinStrategy===strategy?[...items].reverse():items
  function prefer(items,pins){
    return side?[...new Set([...pins.filter(pin=>items.includes(pin)),...items])]:items
  }
  const analog=ordered(prefer(d.analog,['PD3','PD2','PC4','PD4']),'adc')
  const pwm=ordered(prefer(Object.keys(d.timers),['PD3','PD2','PC4','PD4','PA1','PC3']),'pwm')
  const other=ordered(prefer(d.outputs,['PD3','PD2','PC7','PC6','PC5','PC4']),'io')
  if(s.adc>analog.filter(free).length)throw new Error('当前接口组合还可用 '+analog.filter(free).length+' 路 ADC，要求 '+s.adc+' 路')
  if(!s.expander&&s.pwm>pwm.filter(free).length)throw new Error('当前接口组合还可用 '+pwm.filter(free).length+' 路 PWM，要求 '+s.pwm+' 路')
  for(let i=0;i<s.adc;i++)optional('ADC'+(i+1),analog,p=>'ADC_IN'+d.analog.indexOf(p),'AIN'+i)
  if(s.expander)optional('扩展使能',other,()=>'OE_N','OE_N')
  else for(let i=0;i<s.pwm;i++)optional('PWM'+(i+1),pwm,p=>d.timers[p],'PWM'+(i+1))
  for(const [key,net] of [['statusLed','LED_N'],['userKey','KEY_N'],['buzzer','BEEP']])
    if(s[key]){
      const pins=rowFit(s)?{BEEP:['PD0','PA2','PA1'],LED_N:['PC0','PA2','PA1'],KEY_N:['PC3','PD0','PC4']}[net]:[]
      optional(net,[...new Set([...pins,...other])],()=>net,net)
    }
  if(softCs)optional('SPI 片选',prefer(other,['PC4','PD3','PD2','PD4']),()=>'GPIO_CS','CS')
  for(let i=0;i<s.gpio;i++)optional('GPIO'+(i+1),other,()=>'GPIO',null)
  const matches=match(tasks)
  for(const [pin,t] of matches)bind(pin,t.net??pin,t.role(pin))
  const seq=(n,net,start)=>Array.from({length:n},(_,i)=>net+(i+start))
  if(s.adc)port('J7','ADC',['GND',...seq(s.adc,'AIN',0)])
  if(s.expander)extraPorts(s,port)
  else if(s.pwm)port('J8','PWM',[...seq(s.pwm,'PWM',1),'GND'])
  if(s.gpio){
    // Keep the lower bank in package order, and expose a second bank for long rows.
    const list=d.pins.filter(p=>map[p]?.role==='GPIO')
    const split=Math.min(list.length,s.bankSize)
    if(split)port('J10','GPIO A',[...list.slice(0,split),'GND'])
    if(list.length>split)port('J11','GPIO B',[...list.slice(split),'GND'])
  }
  return {map,ports}
}
