import {humidityPart} from './auto/climate.mjs'
import {instrumentFacts} from './instrument.mjs'
import { modules } from './catalog.mjs'
import {panelMetrics} from './panel.mjs'
import {thresholdMetrics} from './threshold.mjs'
import {timerMetrics} from './timer.mjs'
import {wireLength} from './layout.mjs'

// 从最终器件值、网络和实际折线路径独立回算单板指标，便于改版前后逐项对照。
export function measures(v) {
  const {board,spec,bom}=v
  const parts=board.components, routes=board.traces
  const byRef=ref=>parts.find(c=>c.ref===ref)
  const devices=parts.filter(c=>Object.hasOwn(modules,c.value))
  const entries={}
  const add=(name,label,unit,value,digits=0)=>{
    if(!Number.isFinite(value))throw new RangeError('无法计算 '+label)
    entries[name]={label,unit,value:+value.toFixed(digits),digits}
  }
  const distance=routes.reduce((s,t)=>s+t.points.slice(1).reduce((n,p,i)=>
    n+Math.hypot(p[0]-t.points[i][0],p[1]-t.points[i][1]),0),0)
  add('price','单板物料','元',bom.unit,2)
  add('budget','预算余量','元',spec.budgetCny-bom.unit,2)
  const timer=spec.controller==='tlc555'
  const analog=spec.controller==='lm393'
  const panel=spec.controller==='panel'
  if(spec.stm32||board.core){
    const {device,clock}=board.stm32??board.core
    add('flash','片上 Flash','KB',device.flashKB)
    add('ram','片上 SRAM','KB',device.ramKB)
    add('clock','目标系统主频','MHz',clock.sysMHz)
    add('supply','J1 输入电压','V',spec.inputV,1)
    add('uart','独立串口','路',spec.hub?1+spec.hub.need:Number(spec.uart1)+Number(spec.uart2)+Number(!!spec.uart3))
    if(spec.hub){
      const t=spec.hub
      add('links','对外通信端口','路',t.io.length)
      add('hostRate','电脑串口','baud',spec.baud)
      add('linkTimeout','断联禁发','ms',t.idleMs)
      add('ramRequired','运行含预留','B',t.ram)
      if(t.need)add('rxSize','每串口缓存','B',t.rxSize)
      for(const e of t.io){
        const p='P'+(e.i+1)
        add(p+'Rate',p+' 速率','bit/s',e.rate)
        if(e.type==='can')add(p+'Sample',p+' 采样点','%',e.timing.samplePct,1)
        else add(p+'Div',p+' 分频误差','ppm',e.timing.ppm)
        if(e.term)add(p+'Resistor',p+' 跳选终端','Ω',120)
      }
    }
    for(const k of ['adc','pwm','gpio'])add(k,k.toUpperCase()+' 引出','路',spec[k])
    if(spec.i2c)add('i2cPull','I²C 上拉','kΩ',4.7,1)
    if(board.core){
      add('logicV','逻辑电压','V',spec.logicV,1)
      add('nativeNvm','片内 EEPROM','B',device.nvm)
      if(spec.adc)add('adcBits','片内 ADC','位',device.bits)
      if(spec.statusLed)add('ledSink','状态灯电流上界','mA',spec.logicV*1.05/2.2/.99,2)
    }else if(spec.statusLed)add('ledSink','PC13 低电平电流上界','mA',3.6/2.2/.99,2)
    if(spec.auto){
      if(spec.stm32&&spec.adc)add('adcBits','片内 ADC','位',12)
      if(spec.parameters)add('parameterBytes','校准参数区','B',spec.parameters.bytes)
      if(spec.expander)add('pwmFrequency','PWM 标称频率','Hz',spec.expander.actualHz,2)
      if(spec.sampleSeconds)add('sampleSeconds','采样输出周期','秒',spec.sampleSeconds)
      const sense=humidityPart(spec)
      if(sense){
        add('typicalRh','室温典型湿度误差 ±','%RH',sense.rh,1)
        add('typicalTemperature','室温典型温度误差 ±','°C',sense.temp,1)
      }
      if(spec.alarm){
        const unit={light:'lx',humidity:'%RH',temperature:'°C'}[spec.alarm.metric]
        add('trip','报警阈值',unit,spec.alarm.trip,1)
        add('release','恢复阈值',unit,spec.alarm.release,1)
      }
    }
    const a=spec.accessories
    if(a?.memory)add('eepromKB','EEPROM 容量','KB',a.capacityKB)
    if(a?.records){
      add('intervalS','记录周期','秒',a.intervalS)
      add('historyHours','保留时长','小时',a.historyHours)
      add('records','所需记录','条',a.records)
      add('spareRecords','余量','条',a.slots-a.records)
    }
    add('vias','过孔','个',board.vias.length)
    add('surface','顶层贴片焊盘','个',parts.flatMap(c=>c.pads).filter(p=>p.smd).length)
  }else if(spec.instrument){
    const f=instrumentFacts(board,spec)
    add('intervalS','串口与记录周期','秒',spec.intervalS)
    add('rail','3.3 V 外设预留','mA',f.railMa)
    if(spec.rs485){
      if(spec.stations)add('stationCount','独立从站地址','个',spec.stations.length)
      else add('station','Modbus 从站地址','',spec.station)
      add('baud','UART0 波特率','bps',spec.baud)
      add('stopBits','串口停止位','位',spec.framing==='8N2'?2:1)
      add('rsA','A 同相线至 J6','mm',f.line.a,2)
      add('rsB','B 反相线至 J6','mm',f.line.b,2)
      add('rsDelta','A 与 B 走线长度差','mm',Math.abs(f.line.a-f.line.b),2)
      if(spec.termination!=='none')add('rsTerm','端接最长铜线','mm',Math.max(f.line.termA,f.line.termB),2)
    }
    if(f.busPf){
      add('busCap','总线电容估计','pF',f.busPf)
      add('rise','I²C 上升时间','ns',f.riseNs,1)
    }
    if(spec.logging){
      add('logHours','要求留存','小时',spec.historyHours,2)
      add('logRecords','要求记录数','条',f.count)
      add('capacity','可存记录数','条',f.capacity)
      add('headroom','容量余量','条',f.capacity-f.count)
      add('maxHours','满存储时长','小时',f.capacity*spec.intervalS/3600,2)
      if(spec.inputs>2)add('recordBytes','每条记录','字节',32)
      add('pageBytes','写页长度','字节',f.memory.page)
    }
    if(spec.fan){
      add('fanOnC','风扇开启','℃',spec.fanOnC,1)
      add('fanOffC','风扇关闭','℃',spec.fanOffC,1)
      add('bandC','温控回差','℃',spec.fanOnC-spec.fanOffC,1)
      add('fanMa','含启动电流上限','mA',spec.fanMa,1)
      add('fanPath','开关至风扇负极','mm',f.fanPath,2)
    }
    if(f.spi){
      add('clockTrace','SPI 时钟铜长','mm',f.spi.clk,2)
      add('spiTrace','最长 SPI 信号','mm',Math.max(...Object.values(f.spi)),2)
    }
    if(spec.inputs&&!spec.rangesV&&!spec.signals)add('rangeV','直流量程上限','V',spec.rangeV,2)
    for(const d of f.dividers){
      const prefix='ADC'+d.i+' '
      if(d.currentMa){
        add('currentMin'+d.i,prefix+'量程下限','mA',Number(d.currentMa[0]),0)
        add('currentMax'+d.i,prefix+'量程上限','mA',20,0)
        add('shunt'+d.i,prefix+'采样电阻','Ω',d.ohms,0)
        add('burden'+d.i,prefix+'满量程压降','V',d.nominal,3)
        add('power'+d.i,prefix+'22 mA 时最大耗散','mW',d.powerMw,2)
      }else{
        if(spec.inputs>2||spec.rangesV||spec.signals)add('inputRange'+d.i,prefix+'量程上限','V',d.rangeV,3)
        add('ratio'+d.i,prefix+'标称分压比','',d.k,4)
      }
      add('adc'+d.i,prefix+'最坏输入','V',d.high,3)
      add('tau'+d.i,prefix+'RC 时间常数','µs',d.tauUs,1)
      add('adcLength'+d.i,prefix+'至滤波电容','mm',d.mm,2)
    }
    add('bypass','最长电源旁路线','mm',Math.max(...f.legs.map(d=>d.mm)),2)
  }else if(panel){
    const m=panelMetrics(board,spec)
    add('channels','指示通道','路',m.rows.length)
    add('switches','按键','颗',m.switches.length)
    add('states','按键组合','种',2**m.switches.length)
    add('supplyMax','全亮稳态上界','mA',m.peakMa,3)
    for(const {id,limit,r,ma,upper} of m.rows){
      add('limit'+id,'D'+id+' 约束','mA',limit,2)
      add('ohms'+id,'R'+id+' 阻值','Ω',r*1000)
      add('ma'+id,'D'+id+' 估算','mA',ma,3)
      add('upper'+id,'D'+id+' 上界','mA',upper,3)
    }
  }else if(analog){
    const m=thresholdMetrics(board,spec)
    add('targetTrip','目标亮灯',m.unit,spec.tripC??spec.tripKOhm,2)
    add('trip','标称亮灯',m.unit,m.actual,2)
    if(m.ntc)add('targetRelease','目标熄灯',m.unit,spec.releaseC,2)
    add('release','标称熄灯',m.unit,m.back,2)
    add('onMin','亮灯估计下限',m.unit,m.est.onMin,2)
    add('onMax','亮灯估计上限',m.unit,m.est.onMax,2)
    add('offMin','熄灯估计下限',m.unit,m.est.offMin,2)
    add('offMax','熄灯估计上限',m.unit,m.est.offMax,2)
    add('band','标称回差','mV',m.bandMv,1)
    add('onRef','亮灯前 REF','V',m.onV,3)
    add('offRef','熄灯前 REF','V',m.offV,3)
    add('onResistance','亮灯时 R2','kΩ',m.atOn,3)
    add('offResistance','熄灯时 R2','kΩ',m.atOff,3)
    add('sensorPower','R2 功耗上界','mW',m.sensorMw,3)
    add('ohms','R1 阻值','Ω',m.led)
    add('maxMa','LED 约束','mA',spec.ledMaxMa,2)
    add('nominalMa','LED 估计值','mA',m.nominalMa,3)
    add('worstMa','LED 电流上界','mA',m.worstMa,3)
    add('sinkMa','总灌电流上界','mA',m.sinkMa,3)
    add('power','R1 最大耗散','mW',m.powerMw,2)
    add('decouple','去耦电源路径','mm',wireLength(board,'5V','U1.8','C1.1'),2)
    add('distance','灯与传感间距','mm',Math.hypot(byRef('D1').x-byRef('R2').x,byRef('D1').y-byRef('R2').y),2)
  }else if(timer){
    const m=timerMetrics(board)
    add('targetHz','目标频率','Hz',spec.blinkHz,3)
    add('nominalHz','标称频率','Hz',m.hz,3)
    add('lowHz','RC 估计下限','Hz',m.hzMin,3)
    add('highHz','RC 估计上限','Hz',m.hzMax,3)
    add('onMs','每次亮灯','ms',m.onMs,1)
    add('offMs','每次熄灭','ms',m.offMs,1)
    add('duty','亮灯比例','%',m.lit*100,1)
    add('ra','R2 充电','kΩ',m.ra/1000,2)
    add('rb','R3 充放电','kΩ',m.rb/1000,2)
    add('ct','C1 定时','µF',m.uf,2)
    add('ohms','R1 阻值','Ω',m.led)
    add('maxMa','LED 约束','mA',spec.ledMaxMa,2)
    add('nominalMa','LED 估计值','mA',m.nominalMa,3)
    add('worstMa','LED 电流上界','mA',m.worstMa,3)
    add('power','R1 最大耗散','mW',m.powerMw,2)
  }else if(spec.led){
    const ohms=Number(byRef('R1')?.value?.replace(/R$/,''))
    add('ohms','R1 阻值','Ω',ohms)
    add('maxMa','LED 约束','mA',spec.ledMaxMa??4,2)
    add('nominalMa','LED 典型值','mA',(3.3-2)*1000/ohms,3)
    add('worstMa','LED 容差上界','mA',(3.3*1.05-1.8)*1000/(.95*ohms),3)
    add('power','R1 最大耗散','mW',(3.3*1.05-1.8)**2*1000/(.95*ohms),2)
  }
  if(spec.alarmC!=null){
    add('alarmC','高温提示阈值','℃',spec.alarmC,2)
    add('clearC','熄灭阈值','℃',spec.alarmC-1,2)
  }
  if(spec.ambient){
    if(board.artwork){
      const adc=byRef('U1').pads.find(p=>p.net==='LIGHT_ADC')
      add('inputLength','ADC 至 C1 铜线','mm',wireLength(board,'LIGHT_ADC','U1.'+adc.number,'C1.1'),2)
    }
    const kOhms=ref=>Number(byRef(ref)?.value?.replace('K','.'))
    const [r3,r4]=[kOhms('R3'),kOhms('R4')]
    const nf=Number(byRef('C1')?.value?.replace(/nF$/,''))
    add('adcHigh','ADC 电压上界','V',3.465*1.01*r4/(.99*r3+1.01*r4),3)
    add('tau','10 kΩ 光敏时 RC','µs',(10+r3)*r4/(10+r3+r4)*nf,1)
    if(spec.led)add('distance','灯与光敏间距','mm',Math.hypot(byRef('D1').x-byRef('R2').x,byRef('D1').y-byRef('R2').y),2)
  }
  if(!spec.instrument&&!board.core&&devices.length){
    add('busCap','总线电容','pF',50+25*devices.length)
    add('rise','I²C 上升时间','ns',.8473*4.7*entries.busCap.value)
  }
  if(!spec.stm32&&!spec.auto&&!spec.instrument&&!timer&&!analog&&!panel)add('rail','外设电流预留','mA',devices.reduce((s,c)=>s+modules[c.value].ma,0)+
    (spec.led?(spec.ledMaxMa??4):0)+(spec.ambient?1:0)+(spec.button?1:0)+(spec.thermometer?3:0),2)
  add('parts','载板器件','件',parts.length)
  add('pads','通孔焊盘','个',parts.reduce((s,c)=>s+c.pads.filter(p=>!p.smd).length,0))
  add('length','铜线总长','mm',distance,2)
  add('traces','走线','条',routes.length)
  add('lockedParts','锁定器件','件',parts.filter(c=>c.locked??c.ref!=='J2').length)
  add('lockedLines','锁定走线','条',routes.filter(t=>t.locked??t.id.startsWith('J1-')).length)
  add('batch','整批物料','元',bom.batch,2)
  return entries
}

export function comparison(v,parent) {
  const current=measures(v), before=parent?measures(parent):{}
  const rows=[...new Set([...Object.keys(current),...Object.keys(before)])].map(id=>{
    const {label,unit,digits}=current[id]??before[id]
    const to=current[id]?.value??null, from=before[id]?.value??null
    return {id,label,unit,digits,from,to,changed:!!parent&&from!==to}
  })
  return {
    id:v.id,parent:v.parent??null,compared:!!parent,
    note:'按样例物料价、元件容差、上拉和电容假设估算。完整条件见 report.md。实物未测。',
    rows:rows.sort((a,b)=>Number(b.changed)-Number(a.changed))
  }
}
