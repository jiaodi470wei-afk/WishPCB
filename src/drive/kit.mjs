export function driveTips(s){
  const d=s.drive
  return [
    ['USB 通信','J1 使用 USB-B 线连接电脑，U9 串口为 115200 8N1。J1 只供逻辑，J14 只供动力，两侧共地。先模拟计数，再接电机。'],
    ['J14 动力','从元件面看，沿下边从左至右为 +'+d.motorV+' V 和 GND。外接稳压限流电源并加短路保护。每轴额定 '+d.ratedMa+' mA，堵转 '+d.stallMa+' mA。Q1 防反接，D5 只钳位瞬态，C45 负极带朝上。'],
    ['接线端子','进线口朝板外，螺钉朝上。J15 左 A1 右 A2。'+(d.axes===2?'J16 左 B2 右 B1，与 A 轴镜像。':'B 通道已禁用。')+'电机两端均为桥输出，禁止接地。先断电，固定空载电机，核对正转方向。'],
    ['正交反馈','J11 自上向下'+(d.axes===2?'、J12 自右向左':'')+'为 GND、相 A、相 B、3V3。只接同地 3.3 V 兼容开集输出。先手转验证正向每圈增加 '+d.cpr+' 计数。按实际编码器负载核算 3V3 电流，严禁反供和 5 V 推挽。'],
    ['J13 停机','只接短线常闭干接点。触点打开经 U14 清除 U12，驱动禁用。重接不会自动运行。未做功能安全认证，不能替代外部急停或机械制动。'],
    ['联调','默认固件只读。限流空载检查合格后，按 firmware/BUILD.md 单独编译联调版。保持零速心跳，闭合 J13，松开后再按 SW2。断联 '+d.timeoutMs+' ms 或有输出但 '+d.feedbackMs+' ms 无有效方向反馈会撤销许可。'],
    ['验证边界','未上实物。样板需测 HSI 误差、瞬态、压降、回灌、温升、关断延时、干扰和稳定性。控制参数是调试初值。计数静默不保证机械静止。']
  ]
}

export function drivePort(board,s,ref,label,net,n){
  const d=s.drive
  const row=(signal,number,job,guide)=>[ref,label,n,net,signal,number,job,guide]
  if(/^H[12][AB]$/.test(net)){
    const [pin,route]=Object.entries(board.stm32.pinout).find(([,p])=>p.net==='E'+net.slice(1))
    return row(pin,route.number,route.role,'开集输入，4.7 kΩ 拉至 3.3 V，经 1 kΩ / 1 nF 到 E'+net.slice(1))
  }
  if(/^M[AB][12]$/.test(net)){
    const pins=board.components.find(c=>c.ref==='U11').pads.filter(p=>p.net===net)
    return row('U11.'+pins[0].name,pins.map(p=>p.number).join(' + '),'电桥输出','浮动负载，禁止将任一输出接地。正向为 '+net.slice(1,2)+'1 相对 '+net.slice(1,2)+'2 为正。')
  }
  if(ref==='J13')return row(n===1?'R44':'U14',2,n===1?'常闭环路送出':'常闭环路返回','只接无源常闭触点，禁止输入外部电压')
  if(net==='VM_IN')return row('Q1.D',3,'动力输入','外接限流稳压 +'+d.motorV+' V，USB 不供电机')
  if(/^J1[12]$/.test(ref)&&net==='3V3')return row('U2.VOUT',5,'逻辑参考','核对 USB 和稳压器电流预算，禁止反供')
}
