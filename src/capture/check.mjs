import {isDeepStrictEqual as same} from 'node:util'
import {captureFamilies as families} from '../auto/catalog.mjs'
import {usbReport} from '../auto/usb.mjs'
import {checkStm} from '../stm32/check.mjs'
import {parameters,captureSpec,validPose,fields} from './config.mjs'
import {gates,series,bias,damp,tvs,inNet,gateNet,buffered,sampleNet} from './catalog.mjs'

const distance=(a,b)=>a&&b?Math.hypot(a.x-b.x,a.y-b.y):Infinity
const bankNet=/^(?:A|Y|D|IN)\d+$/
export function pathQuality(b){
  const count=b.stm32.capture.channels
  const paths=Array(count).fill(0)
  const vias=b.vias.filter(v=>bankNet.test(v.net)).length
  let clock=0,local=0
  for(const {net,points:p} of b.traces){
    const signal=bankNet.test(net)
    if(!signal&&!net.startsWith('OSC_'))continue
    const len=p.slice(1).reduce((sum,[x,y],i)=>sum+Math.hypot(x-p[i][0],y-p[i][1]),0)
    if(signal){
      paths[Number(net.match(/\d+$/)[0])]+=len
      if(net.startsWith('IN'))local=Math.max(local,len)
    }else clock+=len
  }
  return {probeVias:vias,paths:paths.map(v=>+v.toFixed(2)),longest:+Math.max(...paths).toFixed(2),
    crystal:+clock.toFixed(2),entryLead:+local.toFixed(2)}
}

export function checkCapture(b,s,old){
  const fail=detail=>[{id:'constraints',label:'数字时序约束',ok:false,detail}]
  try{
    const r=parameters({auto:true,capture:true,...s.requirements})
    const d=families.find(c=>c.model===s.mcu)
    if(!d||!validPose(s.placement))return fail('主控或摆放参数无记录。')
    const expected=captureSpec(r,d,s.layerCount,{cornerRadiusMm:s.cornerRadiusMm},s.placement,{spec:s})
    if(!same(s,expected)||![2,4].includes(s.layerCount)||![s.layerCount,'auto'].includes(r.layerCount)||
      ['widthMm','heightMm'].some(k=>s[k]>fields[k][2]||r[k]&&r[k]!==s[k]||!Number.isInteger(s[k])))
      return fail('速率、通道、电平、叠层或机械参数与输入不一致。')
  }catch(e){return fail(e.message)}
  const result=checkStm(b,s,old)
  if(result.some(c=>!c.ok))return result
  const t=s.capture
  const add=(id,label,ok,detail)=>result.push({id,label,ok:!!ok,detail})
  const part=ref=>b.components.find(c=>c.ref===ref)
  const pin=(ref,n)=>part(ref)?.pads[n-1]
  const wires=(ref,...nets)=>same(part(ref)?.pads.map(p=>p.net),nets)
  const passive=(ref,value,...nets)=>wires(ref,...nets)&&part(ref).value===value
  const m=b.stm32,p=m.pinout
  const ok=t.io.every(({i,pin:k})=>p[k].number===10+i&&p[k].role==='GPIO_IN'&&pin('U1',10+i).net===sampleNet(i))
  add('capture','并行采样与内存',ok&&t.frame===t.pre+t.post+1&&t.guard>=1024&&t.ring+2048<=m.device.ramKB*1024&&
    t.ticks*t.sampleHz===s.clock.sysMHz*1e6&&t.channel===3&&t.register==='GPIOA_IDR',
    'TIM3 更新请求触发 DMA1 通道 3，读取 PA0 至 PA'+(t.channels-1)+' 所在端口，低字节入环。'+
    t.sampleHz+' S/s，单帧 '+t.frame+' 点，环形区 '+t.ring+' B，另留 2048 B。')
  const boardInputs=t.io.every(({ref,i,low})=>{
    const g=t.banks.find(a=>i>=a.start&&i<a.start+a.count)
    const gate=gates[g.type],k=i-g.start,n=gate.lanes
    const a=n===1?2:n===2?1+2*k:2+k
    const y=n===1?4:n===2?6-2*k:18-k
    return low===!!gate.low&&(low||!(t.hysteresis||t.decode.i2c)||gate.schmitt)&&
      wires(ref,inNet(i),'GND')&&wires(tvs(i),inNet(i),'GND')&&distance(pin(ref,1),pin(tvs(i),1))<=4.6&&
      passive(series(i),'330R',gateNet(i),inNet(i))&&passive(bias(i),'47K',gateNet(i),'GND')&&
      pin(g.ref,a)?.net===gateNet(i)&&pin(g.ref,y)?.net===buffered(i)&&passive(damp(i),'33R',sampleNet(i),buffered(i))
  })
  if(m.device.series==='F303'){
    add('f3','F303 封装与有效 SRAM',t.bytes<=40960&&m.device.ccmKB===8&&t.idAddress==='0x48000010'&&
      p.PF0.net==='OSC_IN'&&p.PF1.net==='OSC_OUT'&&p.PB2.role==='GPIO_IN'&&s.clock.apb1Divider===2&&
      passive('C5','10nF','GND','3V3')&&passive('C6','1uF','GND','3V3')&&passive('R3','10K','BOOT1','GND'),
      '只计 40 KiB 总线 SRAM。CCM 不计入 DMA。PB2 保留兼容下拉，VDDA 用 10 nF 和 1 µF。')
  }
  const supply=t.banks.every(g=>{
    const n=gates[g.type].lanes
    const k=n===8?20:5,u=g.ref
    const power=pin(u,k),cap=part(g.cap)
    return power.net==='3V3'&&pin(u,n===1?3:n===2?2:10).net==='GND'&&cap.value==='100nF'&&
      distance(power,cap.pads.find(p=>p.net==='3V3'))<2.4&&cap.pads.some(p=>p.net==='GND')&&
      (n!==8||pin(u,1).net===(g.type==='wide'?'3V3':'GND')&&pin(u,19).net==='GND'&&
        part(u).pads.slice(1+g.count,9).every(p=>p.net==='GND'))
  })
  add('receiver','通道顺序、保护与电平转换',boardInputs&&supply,
    t.lowChannels+' 路低阈值快沿，'+(t.channels-t.lowChannels)+' 路常规电平。每路共地、独立双向 TVS、330 Ω 串阻、47 kΩ 下拉和 33 Ω 源端电阻。')
  const q=pathQuality(b)
  add('paths','探头至采样口',q.paths.every(v=>v>0)&&(!s.tidy||q.crystal<22)&&!b.vias.some(v=>/^IN\d+$/.test(v.net)),
    '采样网共 '+q.probeVias+' 个过孔，最远通道铜长 '+q.longest+' mm，晶振两网总长 '+q.crystal+' mm。')
  add('operate','自检与本地控制',(!t.testHz||p.PA8.net==='TEST'&&p.PA8.role==='TIM1_CH1'&&
    passive('R9','330R','TEST','CAL')&&wires('J12','CAL','GND'))&&
    (!t.armKey||p.PB13.net==='ARM_N'&&wires('SW2','ARM_N','GND')&&passive('R8','10K','3V3','ARM_N'))&&
    (!t.indicator||p.PB12.net==='RUN_N'&&wires('D1','RUN_N','LED_A')&&passive('R6','2K2','3V3','LED_A')),
    [t.testHz?'J12 输出 '+t.testHz+' Hz 3.3 V 方波，仅供空闲探头回接':'无校验输出',t.armKey?'SW2 采集':'主机启动',t.indicator?'D1 低电平亮':'主机显示状态'].join('，')+'。')
  const usb=usbReport(b)
  add('usb','主机与 USB 布线',usb.good&&s.baud===115200,'USB-B 供电及分帧串口传输，USB 数据对 '+usb.n+' / '+usb.p+' mm，定时采样结束后发送。')
  return result
}
