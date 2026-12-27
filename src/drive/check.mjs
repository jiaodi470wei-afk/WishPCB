import {isDeepStrictEqual as same} from 'node:util'
import {families} from '../auto/catalog.mjs'
import {usbReport} from '../auto/usb.mjs'
import {terminalClearance} from './silk.mjs'
import {checkStm} from '../stm32/check.mjs'
import {bridgeOptions,deviceFit,driveSpec,parameters} from './config.mjs'

export function checkDrive(board,spec,old){
  const fail=detail=>[{id:'constraints',label:'运动控制约束',ok:false,detail}]
  const chip=families.find(d=>d.model===spec.mcu)
  const d=spec.drive
  try{
    const r=parameters({auto:true,drive:true,...spec.requirements})
    const driver=bridgeOptions(r).find(p=>p.model===d.driver&&p.eligible)
    const mode=deviceFit(chip,r)
    if(mode||!driver)return fail(mode||'当前驱动不满足每路额定或堵转电流。')
    const expected=driveSpec(r,chip,driver,spec.layerCount,{cornerRadiusMm:spec.cornerRadiusMm},spec.placement)
    // A previous two-axis assembly can keep its wider outline after a revision.
    if(!r.widthMm)expected.widthMm=spec.widthMm
    if(!r.heightMm)expected.heightMm=spec.heightMm
    if(!same(spec,expected)||![2,4].includes(spec.layerCount)||![spec.layerCount,'auto'].includes(r.layerCount)||
      spec.widthMm<76||spec.heightMm<68||spec.widthMm>104||spec.heightMm>90)
      return fail('原始需求、输入电源、片内时钟、调制参数、时序或层数不一致。')
  }catch(e){return fail(e.message)}
  const checks=checkStm(board,spec,old)
  if(checks.some(r=>!r.ok))return checks
  const add=(id,label,ok,detail)=>checks.push({id,label,ok:!!ok,detail})
  const ref=id=>board.components.find(c=>c.ref===id)
  const wires=(id,...nets)=>same(ref(id)?.pads.map(p=>p.net),nets)
  const tb=d.driver==='TB6612FNG',dual=d.axes===2
  const pair=usbReport(board)
  add('usb','电脑控制与逻辑电源',pair.good&&wires('U9','USB_P','USB_N','GND',null,'3V3','RX1','TX1','3V3'),
    'USB-B 只接逻辑与串口。D+ '+pair.p+' mm，D− '+pair.n+' mm，顶层无孔。115200 8N1，枚举和供电需实测。')
  const functions=Object.values(board.stm32.pinout)
  const timer=(net,t,n)=>functions.some(p=>p.net===net&&p.role==='TIM'+t+'_CH'+n)
  const active=dual?['A','B']:['A']
  add('drive-timers','独立计数与调制',new Set([d.pwmTimer,...d.encoderTimers]).size===1+d.axes&&
    (d.top+1)*d.pwmHz===spec.clock.sysMHz*1000000&&active.every((axis,i)=>{
      const n=i+1
      return timer('E'+n+'A',d.encoderTimers[i],1)&&timer('E'+n+'B',d.encoderTimers[i],2)&&
        (tb?timer('PWM_'+axis,d.pwmTimer,i?4:1):
          timer('D'+axis+'1',d.pwmTimer,i?4:1)&&timer('D'+axis+'2',d.pwmTimer,i?3:d.pwmTimer===1?4:2))
    }),'TIM'+d.encoderTimers.join('、TIM')+' 正交计数。TIM'+d.pwmTimer+' 输出 '+d.pwmHz+' Hz，ARR = '+d.top+'。')
  add('feedback','反馈输入和速率',active.every((axis,i)=>wires('J'+(11+i),'GND','H'+(i+1)+'A','H'+(i+1)+'B','3V3')&&
    ['A','B'].every((ab,j)=>{
      const k=i*2+j,s=i+1+ab
      return wires('R'+(30+k),'3V3','H'+s)&&wires('R'+(34+k),'H'+s,'E'+s)&&wires('C'+(60+k),'E'+s,'GND')
    }))&&d.maxEdgesPerS<=10000,d.ppr+' PPR × 4 = '+d.cpr+' 计数/转，'+d.maxRpm+' rpm 时每轴 '+d.maxEdgesPerS+
    ' 次/秒。每相 4.7 kΩ 上拉、1 kΩ 串联和 1 nF 滤波。仅接 3.3 V 兼容开集电极。')
  add('interlock','断环清除与手动再确认',
    wires('U12','ARM_CLK','3V3',null,'GND','DRIVE_GO','CLEAR_N','3V3','3V3')&&
    wires('U13','VM_LED','GND','LOOP_SRC','PERMIT')&&wires('U14',null,'STOP_IN','GND','CLEAR_N','3V3')&&
    wires('J13','LOOP_O','STOP_IN')&&wires('R42','STOP_IN','GND')&&wires('C48','STOP_IN','GND')&&
    wires('R40','GND','ARM_CLK')&&wires('R41','PERMIT','GND')&&wires('R43','GND','DRIVE_GO')&&
    wires('R44','LOOP_SRC','LOOP_O')&&wires('R46','VM','SENSE_M')&&wires('R47','SENSE_M','VM_LED')&&
    ref('U11').pads[tb?18:0].net==='DRIVE_GO'&&['DRIVE_GO','PERMIT','ARM_CLK'].every(net=>{
      const p=board.stm32.pinout
      return ['PA3','PA4','PA5'].some(name=>p[name]?.net===net&&ref('U1').pads[p[name].number-1].net===net&&
        p[name].role===(net==='DRIVE_GO'?'GPIO_IN':'GPIO_OUT'))
    }),
    '动力取样和 MCU 许可串入常闭回路。U14 整形，U12 异步清零。重合不产生时钟沿，需归零并再次按键。非安全认证回路。')
  add('motor-supply','独立动力入口和储能',wires('J14','VM_IN','GND')&&wires('Q1','GND','VM','VM_IN')&&
    wires('D5','VM','GND')&&wires('C45','VM','GND')&&wires('C40','VM','GND')&&wires('C41','VM','GND')&&
    (tb?wires('C42','VM','GND')&&wires('C43','GND','3V3')&&wires('C44','3V3','GND'):
      wires('C43','GND','VINT')&&wires('C42','VM','PUMP')&&wires('C44','VM','GND')),
    'J14 外接稳压限流 '+d.motorV+' V，USB 与动力共地。每轴 '+d.ratedMa+' mA 额定、'+d.stallMa+
    ' mA 堵转，合计峰值 '+d.stallMa*d.axes+' mA。Q1 防反接，D5 瞬态钳位，C45 储能。')
  const trouble=terminalClearance(board)
  add('terminal-silk','端子丝印与焊盘',!trouble,trouble||'固定接线标注避开焊盘。光绘导出后再逐笔核对阻焊开窗。')
  const outputs=['MA1','MA2',...(dual?['MB1','MB2']:[])]
  const power=['VM_IN','VM',...outputs],tracks=n=>board.traces.filter(t=>t.net===n)
  const large=(net,width)=>tracks(net).some(t=>t.width>=width)
  const returns=tb?[3,4,9,10]:[3,6,13]
  add('motor-copper','电机铜线与功率地',power.every(n=>tracks(n).length&&tracks(n).every(t=>t.layer==='top'&&
    t.width>=(n==='VM_IN'?1:.4)))&&!board.vias.some(v=>power.includes(v.net))&&
    outputs.every(n=>large(n,.8))&&large('VM',1)&&
    tracks('VM').some(t=>t.edge.includes('U11.')&&t.edge.includes('C45.1')&&t.width>=.8)&&
    returns.every(n=>board.vias.some(v=>v.edge==='GND|U11.'+n&&v.net==='GND'&&
      Math.hypot(v.x-ref('U11').pads[n-1].x,v.y-ref('U11').pads[n-1].y)<2.2))&&
    wires('J15','MA1','MA2')&&(!dual||wires('J16','MB2','MB1')),
    '入口 1.0 mm，输出主段 0.8 mm，引脚扇出 ≥0.4 mm。动力和电机线限顶层无过孔，功率回流就近落地。线温和压降需验证。')
  return checks
}
