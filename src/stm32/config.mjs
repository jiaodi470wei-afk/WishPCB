import {hubPins} from '../hub/resources.mjs'
import {railPins} from '../rail/resources.mjs'
import {capturePins} from '../capture/resources.mjs'
import {surfacePins} from '../console/resources.mjs'
import {drivePins} from '../drive/pins.mjs'
import {usbPort} from '../auto/usb.mjs'
import {chooseLayers} from '../stack.mjs'
import {extraPorts} from '../auto/pwm.mjs'
import {mountingDrills,drillMessage} from './mechanics.mjs'
import {instruments,byEeprom} from './peripherals.mjs'
import {devices,byName,pinsFor} from './catalog.mjs'

const switches=['economy','compact','bare','uart1','uart2','powerLed','statusLed','userKey','i2c','thermometer','eeprom','logging','tidy']
const quantities={adc:4,pwm:4,gpio:12,spi:2}
const parameters=['layerCount','mcu','family','clockMHz','clockMinMHz','clockMaxMHz','oscillator','inputV','flashKB','ramKB','widthMm','heightMm','drillMm','budgetCny','quantity',
  'memoryPart','storageKB','intervalS','historyHours',...switches,...Object.keys(quantities)]
function validate(intent,expanded){
  const limits=expanded?{...quantities,adc:10}:quantities
  if(intent.unsupported?.length)throw new Error(intent.unsupported.join(' '))
  for(const [k,v] of Object.entries(intent)){
    if(![...parameters,'stm32','refine','lockRefs','lockRoutes','unsupported'].includes(k))throw new Error('STM32 无法实现指定参数 '+k)
    if((switches.includes(k)||k==='stm32')&&typeof v!=='boolean')throw new Error('请明确是否需要 '+k)
    if(Object.hasOwn(limits,k)&&(!Number.isInteger(v)||v<0||v>limits[k]))
      throw new Error(k.toUpperCase()+' 目前支持 0 至 '+limits[k]+'，不能只做其中一部分。')
    if(['widthMm','heightMm','budgetCny','quantity','flashKB','ramKB','clockMHz','clockMinMHz','clockMaxMHz','storageKB','intervalS','historyHours'].includes(k)&&
       (!Number.isFinite(v)||v<=0||v>1000000||!['budgetCny','widthMm','heightMm'].includes(k)&&!Number.isInteger(v)))throw new Error('请检查 '+k+' 数值。')
    if(k==='layerCount'&&![2,4,'auto'].includes(v))throw new Error('仅支持双层或四层。')
    if(k==='mcu'&&!byName(v)||k==='family'&&!['F030','F103'].includes(v))throw new Error('仅有 F030C8、F103C8 和 F103CB 三款 LQFP48 器件。')
    if(k==='memoryPart'&&!byEeprom(v))throw new Error('EEPROM 料号不在已校核的 SOIC-8 库中。')
    if(k==='inputV'&&![3.3,5].includes(v))throw new Error('J1 只能接稳压 3.3 V 或稳压 5 V，不能接其他电源。')
    if(k==='drillMm'&&!mountingDrills.includes(v))throw new Error(drillMessage)
    if(k==='oscillator'&&!['hse','hsi'].includes(v))throw new Error('请选择内部 HSI 或板载 HSE。')
  }
}

// Clock tree is a real constraint. Direct HSI is 8 MHz. HSI/2 (4 MHz) and HSE (8 MHz)
// feed the PLL with an integer multiplier. APB1 on F1 must stay at or below 36 MHz.
export function clockFor(d,wish){
  const min=wish.clockMinMHz??8,max=Math.min(wish.clockMaxMHz??d.maxMHz,d.maxMHz)
  if(min>max)return null
  if(wish.clockMHz===undefined&&(wish.clockMinMHz||wish.clockMaxMHz)){
    const ceiling=wish.economy&&!wish.oscillator&&min<=d.hsiMaxMHz?Math.min(max,d.hsiMaxMHz):max
    for(let mhz=ceiling;mhz>=min;mhz--){
      const choice=clockFor(d,{...wish,clockMHz:mhz})
      if(choice)return choice
    }
    return null
  }
  const target=wish.clockMHz??(wish.oscillator==='hsi'?d.hsiMaxMHz:d.maxMHz)
  if(target>max||target<min)return null
  const ext=wish.oscillator?wish.oscillator==='hse':target>d.hsiMaxMHz
  const pll=target!==8, multiplier=pll?target/(ext?8:4):1
  if(pll&&(target<16||!Number.isInteger(multiplier)||multiplier<2||multiplier>16))return null
  return {source:ext?'HSE':'HSI',frequencyMHz:8,pll,multiplier,predivider:!ext&&pll?2:1,
    sysMHz:target,apb1Divider:d.core!=='M0'&&target>36?2:1}
}

export function candidates(intent,base,profile,expanded=false){
  validate(intent,expanded)
  if(base&&!base.spec.stm32)throw new Error('请单独新建 STM32 工程。')
  if(base&&intent.drillMm!==undefined&&intent.drillMm!==base.board.holes[0].drill)
    throw new Error('安装孔已锁定。更换孔径需要新建设计。')
  const required={...base?.spec?.requested}
  if(intent.clockMinMHz||intent.clockMaxMHz)delete required.clockMHz
  if(intent.clockMHz){delete required.clockMinMHz;delete required.clockMaxMHz}
  if(intent.mcu)delete required.family
  if(intent.family)delete required.mcu
  if((intent.intervalS||intent.historyHours)&&intent.logging!==false)required.logging=true
  if(intent.logging===false){delete required.intervalS;delete required.historyHours}
  if(intent.eeprom===false){delete required.storageKB;delete required.memoryPart}
  if(intent.storageKB&&!intent.memoryPart)delete required.memoryPart
  if(intent.memoryPart&&!intent.storageKB)delete required.storageKB
  for(const k of parameters)if(k in intent)required[k]=intent[k]
  if(intent.refine)required.tidy=true
  const tiny=required.bare,eco=required.economy
  const defaults={inputV:5,uart1:!tiny&&(!required.uart2||base?.spec.uart1===true),uart2:false,userKey:false,statusLed:!tiny,powerLed:false,
    i2c:false,spi:0,adc:0,pwm:0,gpio:tiny?0:(required.adc??0)+(required.pwm??0)+(required.spi?4:0)>6?4:8,budgetCny:60,quantity:1}
  const req={...defaults,...required}
  if(required.layerCount){req.layerCount=chooseLayers(req);req.tidy??=true}
  const accessories=instruments(required)
  if(accessories){req.accessories=accessories;req.i2c=true}
  const cx=req.compact||tiny||eco
  const minW=Math.max(accessories?56:54,Math.ceil((req.uart2?16.65:8.5)+(req.spi?24.25:8.5)+Math.max(0,req.gpio-4)*2.54))
  const minH=Math.max(accessories?.memory?44:40,req.uart1&&req.pwm?Math.ceil(37.05+req.pwm*2.54):0)
  const w=req.widthMm??base?.spec.widthMm??Math.max(minW,cx?56:64)
  const h=req.heightMm??base?.spec.heightMm??Math.max(minH,cx?44:48)
  if(base&&(w!==base.board.widthMm||h!==base.board.heightMm))throw new Error('改版不能更改已锁定的外形尺寸，请另建工程。')
  if(w<minW||h<minH||w>110||h>90||+w.toFixed(3)!==w||+h.toFixed(3)!==h)
    throw new Error('本组合至少需要 '+minW+' × '+minH+' mm 的排针和调试空间，上限 110 × 90 mm。')
  const rows=devices.map(d=>{
    const reasons=[]
    if(req.mcu&&req.mcu!==d.model||req.family&&req.family!==d.series)reasons.push('型号不符')
    if(req.flashKB>d.flashKB)reasons.push('Flash 只有 '+d.flashKB+' KB')
    if(req.ramKB>d.ramKB)reasons.push('SRAM 只有 '+d.ramKB+' KB')
    const clock=clockFor(d,req)
    if(!clock)reasons.push(req.clockMHz?'指定时钟无法生成 '+req.clockMHz+' MHz':'无法满足主频范围和时钟源')
    const spec={...req,...profile,requested:required,controller:'stm32',stm32:true,mcu:d.model,clock,widthMm:w,heightMm:h}
    return {d,spec,reasons}
  })
  const preferred=base&&!intent.economy?base.spec.mcu:eco||req.clockMHz||req.clockMinMHz||req.clockMaxMHz||req.flashKB||req.ramKB?null:devices[1].model
  const choices=rows.filter(r=>!r.reasons.length).sort((a,b)=>Number(b.d.model===preferred)-Number(a.d.model===preferred)||a.d.price-b.d.price)
  if(!choices.length)throw new Error('没有符合全部约束的 STM32。'+rows.map(r=>r.d.model+' '+r.reasons.join('、')).join('，')+'。')
  return {choices,rows}
}


export function assignPins(spec){
  const d=byName(spec.mcu,!!(spec.capture||spec.meter),!!spec.hub)
  const names=pinsFor(d)
  const map={},ports=[]
  const bind=(pin,net,role=net)=>{
    if(!names.includes(pin)||map[pin])throw new Error('引脚冲突或封装缺脚 '+pin+' / '+net)
    map[pin]={net,role,number:names.indexOf(pin)+1}
    return net
  }
  for(const pin of names){
    if(/^(VDD|VBAT)/.test(pin))bind(pin,'3V3',pin)
    if(/^VSS/.test(pin))bind(pin,'GND',pin)
  }
  for(const pin of ['NRST','BOOT0'])bind(pin,pin)
  if(d.series==='F103')bind('PB2','BOOT1')
  if(['F303','F072'].includes(d.series))bind('PB2','BOOT1','GPIO_IN') // shared PCB strap, not the nBOOT1 option bit
  if(spec.clock.source==='HSE'){
    bind(names[4],'OSC_IN')
    bind(names[5],'OSC_OUT')
  }
  const port=(ref,label,signals)=>ports.push({ref,label,signals})
  if(spec.usbLink)ports.push(structuredClone(usbPort))
  else port('J1','POWER',[spec.inputV===5?'5V':'3V3','GND'])
  port('J2','SWD',['3V3',bind('PA13','SWDIO'),bind('PA14','SWCLK'),'GND','NRST'])
  port('J3','BOOT',['3V3','BOOT0'])
  if(spec.usbLink){
    bind('PA10','RX1','USART1_RX')
    bind('PA9','TX1','USART1_TX')
  }else if(spec.uart1)port('J4','USART1',['GND',bind('PA10','RX1','USART1_RX'),bind('PA9','TX1','USART1_TX')])
  if(spec.hub){
    hubPins(spec,bind,port)
    return {map,ports}
  }
  if(spec.meter){
    railPins(spec,bind,port)
    return {map,ports}
  }
  if(spec.capture){
    capturePins(spec,bind,port)
    return {map,ports}
  }
  if(spec.surface){
    surfacePins(spec,bind,port)
    return {map,ports}
  }
  if(spec.uart2)port('J9','USART2',[bind('PA2','TX2','USART2_TX'),bind('PA3','RX2','USART2_RX'),'GND'])
  if(spec.uart3){
    if(d.series!=='F103')throw new Error('USART3 需要 F103。')
    port('J13','USART3',[bind('PB10','TX3','USART3_TX'),bind('PB11','RX3','USART3_RX'),'GND'])
  }
  if(spec.i2c)port('J5','I2C1',['3V3',bind('PB7','SDA','I2C1_SDA'),bind('PB6','SCL','I2C1_SCL'),'GND'])
  if(spec.spi){
    const pins=spec.spi===1?['PA4','PA5','PA6','PA7']:['PB12','PB13','PB14','PB15']
    port('J6','SPI'+spec.spi,['GND',...['CS','SCK','MISO','MOSI'].map((n,i)=>bind(pins[i],n,i?'SPI'+spec.spi+'_'+n:'GPIO_CS')),'3V3'])
  }
  if(spec.statusLed)bind('PC13','LED_N')
  if(spec.userKey)bind('PB5','KEY_N')
  if(spec.drive)drivePins(spec,bind)
  if(spec.application&&spec.buzzer)bind(spec.uart3?'PA12':'PB10','BEEP')
  if(spec.expander)bind(spec.uart3?['PA12','PB5','PB12','PB13','PA11'].find(p=>!map[p]):'PB11','OE_N')
  function allocate(n,options,which,net){
    const free=options.filter(pin=>!map[pin])
    if(free.length<n)throw new Error(which+' 与其他外设引脚冲突，请减少数量或更换 SPI 接口。')
    return free.slice(0,n).map(net)
  }
  // Independent ADC channels share one ADC. Prefer channels on the left and lower edge.
  if(spec.adc)port('J7','ADC',['GND',...allocate(spec.adc,['PA0','PA1','PA2','PA3','PA4','PA5','PB0','PB1','PA6','PA7'],'ADC',
    (p,i)=>{
      const net=bind(p,'AIN'+i,'ADC_IN'+(+p.slice(2)+(p[1]==='B'?8:0)))
      return spec.usbLink?'IN'+i:net
    })])
  if(spec.expander)extraPorts(spec,port)
  else if(spec.pwm){
    const timers={PA8:'TIM1_CH1',PA6:'TIM3_CH1',PA7:'TIM3_CH2',PB0:'TIM3_CH3',PB1:'TIM3_CH4',PA9:'TIM1_CH2',PA10:'TIM1_CH3',
      PA11:'TIM1_CH4',PB8:d.series==='F103'?'TIM4_CH3':'TIM16_CH1',PB9:d.series==='F103'?'TIM4_CH4':'TIM17_CH1'}
    const order=(spec.pinStrategy==='perimeter'||spec.pinStrategy!=='timer'&&(spec.spi===1||spec.gpio>8||!spec.uart1))?['PA11','PA10','PA9','PA8','PB1','PB0','PA7','PA6','PB8','PB9']:Object.keys(timers)
    port('J8','PWM',[...allocate(spec.pwm,order,'PWM',(p,i)=>bind(p,'PWM'+(i+1),timers[p])),'GND'])
  }
  if(spec.gpio){
    const options=['PA4','PA5','PA6','PA7','PB0','PB1','PB10','PB11','PB9','PB8','PB5','PA0','PA1',
      'PA2','PA3','PB6','PB7','PA8','PB12','PB13','PB14','PB15','PA11','PA12','PA9','PA10',
      ...(d.series==='F030'?['PF6','PF7','PB2','PB3','PB4','PA15']:[])]
    const space=spec.widthMm-(spec.uart2?16.65:8.5)-(spec.spi?24.25:8.5)
    const count=Math.min(spec.gpio,8,Math.floor(space/2.54))
    // Keep the second bank beside the north edge of the MCU and expose the
    // south bank in package order. The same pin cannot serve two headers.
    const north=spec.pinStrategy==='timer'?['PA15','PB4','PB3','PA12','PA11','PA10','PA9','PB7','PB6','PB8','PB9']:['PB9','PB8','PB7','PB6','PB5','PB4','PB3','PA15','PF7','PF6','PA12','PA11','PA10','PA9']
    const spare=options.filter(p=>!map[p])
    // Only reclaim JTAG pads if all ordinary pins are in use. The generated F103
    // startup disables JTAG-DP while keeping SW-DP and the J2 debugger available.
    if(d.series==='F103'&&spec.gpio>spare.length){
      const extra=['PB4','PA15','PB3'].slice(0,spec.gpio-spare.length)
      options.push(...extra)
      spare.push(...extra)
    }
    const upper=[...north.filter(p=>spare.includes(p)),...spare.filter(p=>!north.includes(p)).reverse()]
    // A failed escape from the top-right quadrant can use the east end of J11.
    // Only swap unused GPIOs. Never move SWD, UART, timers or analog inputs.
    const last=spec.gpio-count-1
    const blocked=spec.pinStrategy?.startsWith('north:')?upper.indexOf(spec.pinStrategy.slice(6)):-1
    if(last>=0&&blocked>last)[upper[last],upper[blocked]]=[upper[blocked],upper[last]]
    const top=allocate(spec.gpio-count,upper,'GPIO',p=>bind(p,p,'GPIO'))
    const dense=top.length||spec.spi===1||spec.pinStrategy==='perimeter'
    const south=dense?[...options].sort((a,b)=>names.indexOf(a)-names.indexOf(b)):options
    const pins=allocate(count,south,'GPIO',p=>bind(p,p,'GPIO'))
    port('J10','GPIO A',[...pins,'GND'])
    if(top.length)port('J11','GPIO B',[...top,'GND'])
  }
  return {map,ports}
}
