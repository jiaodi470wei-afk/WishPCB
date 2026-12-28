import {ids,signals,monitorFor,stores} from './catalog.mjs'
import {railText} from './config.mjs'
import {combinations,pathDrop,priorities} from './resources.mjs'
import {pathQuality} from './check.mjs'

const hex=n=>'0x'+n.toString(16).toUpperCase()
export function meterPort(s,ref,label,net,index){
  if(ref==='J10')return [ref,label,index,net,'','','共地参考','两脚同网。先断电确认电脑与被测系统等电位，选一脚接参考地，禁止用作负载回流。']
  const e=s.meter.io.find(a=>ids(a.i).port===ref)
  if(!e)return
  const id=ids(e.i),input=index===2
  return [ref,label,index,net,id.monitor+'.'+(input?'IN+':'IN−'),monitorFor(e).pins.length+(input?0:-1),
    id.shunt+'.'+index+(input?' 电源侧':' 负载侧'),railText(e)+'。'+(input?'右侧 IN+ 接限流电源正极。':'左侧 OUT+ 接负载正极。')+'此处不接负极。']
}

export function meterFiles(b,t,csv){
  const q=pathQuality(b)
  const rows=[['通道','标称电压 V','最大电流 mA','端子 2 电源+','端子 1 负载+','分流电阻','分流 mΩ','监测器','型号','测量总线','时钟','数据','地址','配置寄存器',
    '分流码 nV','母线码 µV','估计步进 µA','分流最大压降 mV','估算铜压降 mV','分流和铜线估算压降 mV','分流最大热耗 mW','失调等效电流 mA','故障灯','驱动脚','欠压 mV','告警 mA']]
  const audit=[['通道','测量料号','分流料号','阻值 mΩ','电阻额定 W','公差 %','温漂 ppm/°C','差分量程 µV','最大分流压降 mV','电流步进 µA','母线码 µV','失调等效 mA','分流和铜线估算压降 mV','两项估价 CNY','结果']]
  for(const e of t.io){
    const {i}=e,id=ids(i),port=id.port
    rows.push([i+1,e.mV/1000,e.mA,port+'.2 '+signals(i).input,port+'.1 '+signals(i).out,id.shunt,e.mOhm,id.monitor,e.part,
      e.bus+1,...t.buses.find(d=>d.bus===e.bus).pins,hex(e.address),hex(e.config),e.rawNv,e.busUv,e.stepUa,e.maxMv,
      q.pairs[i].copperMv,pathDrop(e,q.pairs[i].mm),e.heatMw,e.offsetMa,t.faultLeds?id.led:'',t.ledPins[i],e.mV*t.underPct/100,e.mA*t.overPct/100])
    for(const {channel:d,reasons} of combinations(e,t))
      audit.push([i+1,d.part,d.shunt,d.mOhm,d.watts,d.tolerance??1,d.ppm,d.fsUv,d.maxMv,d.stepUa,d.busUv,d.offsetMa,pathDrop(d,q.pairs[i].mm),d.unit,reasons.length?
        '排除 / '+reasons.join('、'):d.part===e.part&&d.shunt===e.shunt?'选用':'可用备选'])
  }
  return {'channel-map.csv':csv(rows),'measurement-options.csv':csv(audit)}
}

export function meterTips(s){
  const t=s.meter
  return [
    ['使用范围','仅用于共地正直流台架，各路接带限流的外部电源，标称 0.8–15 V、最大 2 A 且不超过各路设计值。没有隔离、反接保护或自动断路。禁止市电、带电改线或把两路电源并联。'],
    ['先核对参考地','J1、J2 和 J10 共地，包含电脑地与 USB 外壳。确认参考地可相连且等电位，再断电将 J10 任一脚接系统参考地。负载负极直接回外部电源，不经本板。'],
    ['只串正极','元件面朝上，螺钉端子在下方。每组右侧 IN+ 接电源正极，左侧 OUT+ 接负载正极。两端都是正极，严禁跨接正负极。电压取分流电阻负载侧相对板地的电压。'],
    ...t.io.map(e=>['CH'+(e.i+1)+' / '+ids(e.i).port,railText(e)+'。'+e.part+'，总线 '+(e.bus+1)+' 地址 '+hex(e.address)+'。'+
      ids(e.i).shunt+' 为 '+e.mOhm+' mΩ，满载标称分流压降 '+e.dropMv+' mV。'+(t.faultLeds?ids(e.i).led+' 为故障灯。':'')]),
    ['上电与校准','先空载给仪表供电，核对逻辑电源、晶振与芯片应答。由低限流起，逐路用已知负载测零点、增益、取样对称性、端子温升和真实负载电压。测量芯片偏置、焊接、温漂、接线和共地电位均会影响结果。'],
    ['分辨率与误差','channel-map.csv 的步进按转换档位计算，失调折算采用数据表条件。分流电阻按各料号初始公差和相对 25 °C 变化 45 °C 估算。铜损另按 20 °C、35 µm 铜和 2 mm 顶层线宽估算，不含焊盘、接线及接触电阻。不能据此承诺精度。'],
    ['本地与电脑','USB-B 打印机数据线连接 CH340 串口，115200 8N1。用桌面版 Edge 或 Chrome 打开 firmware/rail.html。'+
      (t.armKey?'短按 SW2 '+(t.record?'布防':'启动直播')+'，再按停止。':'用电脑启动。')+(t.indicator?'D1 在采样和存储期间点亮。':'')],
    ['采样时序','每秒更新 '+t.rate+' 组。按通道顺序启动差分和母线转换，不保证同步。短脉冲可能漏检，越限仅提示，不能替代硬件保护。'],
    ['判据','负载侧电压低于标称 '+t.underPct+'% 或电流达到量程 '+t.overPct+'%。监测前应接好全部通道，空置通道可能误触发。'],
    ...(t.record?[['记录窗口','布防后先填满 '+t.pre+' 帧，再匹配一次事件，保留触发点和后续 '+t.post+' 帧。保存时暂停扫描，收到 SAVED 后再断电。上一次完整窗口用同版程序读回。'],
      ['存储器','U4 为专用 '+t.memory+'，0x50。布防会写入，使用前备份。断电前后均须符合器件斜率要求。两槽校验只能降低写入中断风险，须实测掉电恢复。']]:[]),
    ['采购与装配','见 measurement-options.csv、assembly-check.csv 及物料表。核对 U1、USB 接口、分流元件、端子和各 IC 的封装方向。芯片料号相近时也不可按外形替换。']
  ]
}

export function meterReport(board,t){
  const q=pathQuality(board)
  return ['','## 高侧取样审查','',
    '本轮采用“'+priorities[t.priority]+'”。分流估算上限与铜线压降分别计算。'+(t.pathMv?'两项之和预算 '+t.pathMv+' mV。':'')+
      (t.offsetUa?'手册条件下失调折算上限 '+t.offsetUa+' µA。':''),'',
    ...(t.dropPct||t.pathPct||t.maxShuntMw?[
      (t.dropPct?'每路分流上限为标称电压的 '+t.dropPct+'%。':'')+
      (t.pathPct?'计入铜线后每路上限为标称电压的 '+t.pathPct+'%。':'')+
      (t.maxShuntMw?'每路分流发热预算 '+t.maxShuntMw+' mW。':''),'',
      ...t.io.map(e=>'- CH'+(e.i+1)+'　'+
        (t.dropPct?'分流允许 '+Number((e.mV*t.dropPct/100).toFixed(6))+' mV。':'')+
        (t.pathPct?'两项合计允许 '+Number((e.mV*t.pathPct/100).toFixed(6))+' mV。':'')+
        (t.maxShuntMw?'分流热耗估算 '+e.heatMw+' mW。':'')),'']:[]),
    '| 通道 | 量程 | 分流 | 电流步进 | 最大分流压降 | 铜压降 | 两项合计 | 失调折算 |','|---|---|---|---|---|---|---|---|',
    ...t.io.map(e=>'| CH'+(e.i+1)+' | '+railText(e)+' | '+e.mOhm+' mΩ | '+e.stepUa+' µA | '+e.maxMv+' mV | '+q.pairs[e.i].copperMv+' mV | '+pathDrop(e,q.pairs[e.i].mm)+' mV | '+e.offsetMa+' mA |'),
    '','失调仅按手册规定条件的输入失调折算，实际误差另受共模电位、输入偏流、分流电阻公差、铜箔与焊接影响。电压或电流精度需校准后评估。','',
    '板内 '+q.forceTracks+' 条 2 mm 直连载流线，测量网不换层。通道地址采用 GND 与 VS 硬连线，每个总线至多四路。各个监测器的旁路电容单独布置。','',
    ...(t.record?['窗口各占 '+t.slotBytes+' B。'+stores.map(a=>a.source.mpn+' 可存 '+a.bytes+' B，'+(a.bytes>=2*t.slotBytes?'满足':'不满足')+'双槽要求').join('。')+'。']:[])]
}
