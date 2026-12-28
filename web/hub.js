const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const bus=e=>({uart:'TTL',232:'RS-232',485:'RS-485',422:'RS-422',can:'CAN'})[e.type]+(e.peer?' · '+e.peer:'')
const line=e=>e.type==='can'?e.rate/1000+' kbit/s':e.rate+' '+e.format
const level=e=>!e.level?'':e.level==='ref'?' · 1.8–5 V 参考':' · '+e.level+' V'+(e.targetRef?' 目标板参考':'')
const code=e=>'P'+(e.i+1)
const port=e=>'J'+(11+e.i)
const title=e=>code(e)+' · '+bus(e)+level(e)
const endText=e=>e.terminationOhm==null?'':e.term?' · '+(e.type==='422'?'接收侧':'可选')+e.terminationOhm+' Ω':' · 无板载端接'
const driver=e=>(e.connector==='screw'?' · 螺钉端子 3.5 mm':e.connector==='header'?' · 排针 2.54 mm':'')+(e.cmV?' · 接收器共模 ±'+e.cmV+' V':'')+
  (e.slowEdge||e.edgeNs?' · 输出边沿 ≥ '+Math.max(e.slowEdge?100:0,e.edgeNs??0)+' ns':'')
const logicPath=e=>e.type==='uart'?e.txHiZ?' · 未许可时 TX 高阻，RX 常开':' · TX 需手动拔帽断开':''
const part=e=>e.part==='3V3'?'100 Ω 直连':e.part+(e.txHiZ&&(e.level!==3.3||e.targetRef)?' × 2':'')
const link=e=>'J'+(21+e.i)
const short=e=>title(e)+' · '+line(e)
const tune=(e,k)=>'锁定所有接口和全部走线，把'+(e.peer||code(e))+'的速率改为'+k+'。'
export const shortHub=t=>t.io.map(bus).join(' / ')+' · USB 通信'
export const hubChips=[
  ['多协议通信调试台','研发台架做一块共地的 USB 多协议通信调试板，一根线供电并连接电脑，同时收发经典 CAN 500 kbit/s、半双工 RS-485 115200、RS-232 57600 和一路跟随目标板 1.8/3.3/5 V 参考电源的 TTL 串口 115200。CAN 支持标准帧和扩展帧，上电只听，差分口各有可跳选 120 Ω 终端。每口独立活动灯，按键许可发送，电脑断联 2 秒撤销许可。分口显示时间戳、收发十六进制，能筛选并导出 CSV。单板物料 160 元以内，四角 R3，自动选层，优化布局布线。'],
  ['多路总线自动配速','做一块共地 USB 通信调试板，帮我同时调试一条经典 CAN、两路 RS-485 和目标板的 TTL 串口，能看每口收发记录，按键确认后才允许发送，板框 R3，自动选层。'],
  ['全双工与半双工联调','一块共地 USB 通信调试板，同时收发 RS-422 230400 8N1 和 RS-485 57600 8E1，跳帽终端，独立活动灯，按键许可发送，R3，自动选层。'],
  ['三电平串口调试','USB 转串口调试板，三路分别为 1.8 V TTL 115200、3.3 V TTL 57600、5 V TTL 9600，按输入顺序排列，R3 圆角，自动选层。'],
  ['紧凑四口通信台','研发台架做一块共地的 USB 多协议通信调试板，一根线供电并连接电脑，同时收发经典 CAN 500 kbit/s、半双工 RS-485 115200、RS-232 57600 和一路跟随目标板 1.8/3.3/5 V 参考电源的 TTL 串口 115200。CAN 支持标准帧和扩展帧，上电只听，差分口各有可跳选 120 Ω 终端。每口独立活动灯，按键许可发送，电脑断联 2 秒撤销许可。逻辑串口上电、复位和撤销许可后 TX 自动高阻，接收常开。分口显示时间戳、收发十六进制，能筛选并导出 CSV。板框不超过 100 × 70 mm，尽量紧凑。单板物料 160 元以内，四角 R3，自动选层，优化布局布线。'],
  ['四设备联合调试',"实验室要做一块共地 USB 联调器，PLC 走 RS485、打印机走 RS232、HMI 接全双工 RS422、控制器走经典 CAN。打印机用 19200 8N1，PLC 用 9600 8E1，控制器跑 250k，HMI 用 115200 8N2。按输入顺序从左到右排，四口独立活动灯，按键许可发送，断联 1.5 秒撤销许可，差分口可选 120 Ω 端接。自动选层，板框不超过 110 × 72 mm，四角 R4，四个 3.2 mm 非金属化安装孔，单板预算 90 元，优化布局布线。"],
  ['线缆直连与排针混排',"做一块共地 USB 联调板，半双工 RS-485 9600 8E1、全双工 RS-422 115200 8N2、2.5 V TTL 串口 230400 和经典 CAN 500 kbit/s。485 收发器的共模输入范围至少 ±20 V，422 采用缓边沿收发器。TTL 撤销发送许可时 TX 高阻，接收常开。按键授权发送，电脑断联 1 秒自动撤销，各口独立活动灯，差分口可选 120 Ω 终端。差分口的线缆直接拧紧，TTL 口保留排针。从左到右按输入顺序排列，板框不超过 116 × 80 mm，尽量紧凑，四角 R4，四个 3.2 mm 安装孔，外径 6 mm 绝缘垫圈，单侧预留 0.5 mm。物料控制在 100 元，自动选层，优化布局布线。"],
  ['按收发器条件选型',"做一块共地 USB 联调板，半双工 RS-485 9600 8E1、全双工 RS-422 115200 8N2、2.5 V TTL 串口 230400 和经典 CAN 500 kbit/s。485 收发器的共模输入范围至少 ±20 V，422 采用缓边沿收发器。TTL 撤销发送许可时 TX 高阻，接收常开。按键授权发送，电脑断联 1 秒自动撤销，各口独立活动灯，差分口可选 120 Ω 终端。尽量紧凑，板框不超过 104 × 70 mm，四角 R4，四个 3.2 mm 安装孔，外径 6 mm 绝缘垫圈，单侧预留 0.25 mm。物料控制在 100 元，自动选层，优化布局布线。"],
  ['两块目标板独立供电',"USB 转两路 3.3 V TTL，P1 目标板独立供电，P2 使用目标板参考电源。P1 未许可时 TX 高阻，P2 只用跳帽断开 TX。"],
  ['双仪表工位与分口端接',"给双仪表工位做一块共地的 USB 联调板，按输入顺序从左到右布置半双工 RS-485 38400 8E1、全双工 RS-422 115200、全双工 RS-422 230400 和经典 CAN 500 kbit/s。P1 在总线中间，不装端接。P2 接收端在 100 Ω 双绞线末端。P3 接收端在 120 Ω 双绞线末端。P4 可选 120 Ω 终端。P1 收发器共模输入范围至少 ±20 V，P2 采用缓边沿。四个信号口都用螺钉端子。每口独立活动灯，按键确认后才允许发送，电脑断联 1 秒撤销。板框不超过 118 × 80 mm，尽量紧凑，四角 R4，四个 3.2 mm 安装孔，外径 6 mm 绝缘垫圈，单侧预留 0.5 mm。物料不超过 130 元，自动选层，优化布局布线。"],
  ['主板独立供电的双仪表工位',"给双仪表工位做一块共地的 USB 联调板，按输入顺序从左到右布置半双工 RS-485 38400 8E1、全双工 RS-422 115200、全双工 RS-422 230400 和经典 CAN 500 kbit/s。P1 在总线中间，不装端接。P2 接收端在 100 Ω 双绞线末端。P3 接收端在 120 Ω 双绞线末端。P4 可选 120 Ω 终端。P1 收发器共模输入范围至少 ±20 V，P2 采用缓边沿。四个信号口都用螺钉端子。每口独立活动灯，按键确认后才允许发送，电脑断联 1 秒撤销。板框不超过 118 × 80 mm，尽量紧凑，四角 R4，四个 3.2 mm 安装孔，外径 6 mm 绝缘垫圈，单侧预留 0.5 mm。物料不超过 130 元，自动选层，优化布局布线。电脑 USB 只给通信桥供电，板上逻辑用外接稳压 5 V，拔掉 USB 后主控保持供电。"],
  ['两路逻辑口分别控制 TX',"给实验室做一块共地 USB 联调板，接 1.8 V TTL 串口 115200、3.3 V TTL 串口 57600、半双工 RS-485 38400 8E1 和经典 CAN 500 kbit/s。P1 在撤销许可时 TX 自动高阻，接收常开。P2 只用跳帽断开 TX。差分口的线缆直接拧紧，TTL 口都用排针。按输入顺序从左到右排列，按键许可发送，断联 1 秒撤销许可，每口独立活动灯，差分口可选 120 Ω 终端。尽量紧凑，四角 R4，安装孔 3.2 mm，板框不超过 110 × 78 mm，外径 6 mm 绝缘垫圈，单侧预留 0.5 mm。物料预算 95 元，自动选层，优化布局布线。"],
  ['紧凑两层联调板','USB 通信调试板，要在电脑上一边看 9600 波特的 485，一边看目标板 3V3 串口 115200，收发短帧，逻辑口撤销许可后 TX 自动高阻并保持接收，单板物料 65 元内，板框尽量紧凑，四角 R3，双层板，优化布局布线。']
]
export function hubEdits(t){
  const opts=[]
  const fast=t.io.find(e=>e.type!=='can'&&e.rate>230400)
  for(const e of t.io){
    if(e.type==='can'){
      const rate=e.rate===500000?'250 kbit/s':'500 kbit/s'
      opts.push([(e.peer||code(e))+' 改 '+rate,tune(e,rate)])
    }else if(!fast||fast===e){
      const rate=fast?115200:e.slowEdge||e.edgeNs?(e.rate===115200?57600:115200):e.type==='232'?460800:921600
      opts.push([(e.peer||code(e))+' 改 '+rate,tune(e,rate)])
    }
  }
  if(t.io.some(e=>e.connector==='screw')){
    const pin=t.io.find(e=>e.connector!=='screw')
    if(pin)opts.push([code(pin)+' 换成螺钉端子',code(pin)+' 也改用螺钉端子，保留其他接口位置。'])
  }
  for(const e of t.io.filter(e=>e.type==='422'&&e.terminationOhm)){
    const ohms=e.terminationOhm===100?120:100
    opts.push([code(e)+' 接收端接改为 '+ohms+' Ω',code(e)+' 的端接改成 '+ohms+' Ω，锁定所有接口和全部走线。'])
  }
  const logic=t.io.filter(e=>e.type==='uart')
  for(const e of logic.filter(e=>e.level===3.3&&!e.targetRef))
    opts.push([code(e)+' 目标板独立供电',code(e)+' 目标板独立供电，保留其他接口位置，优化布局布线。'])
  if(logic.length>1)for(const e of logic)opts.push(e.txHiZ?
    [code(e)+' 使用手动跳帽',code(e)+' 只用跳帽断开 TX，保留其他接口位置。']:
    [code(e)+' 未许可时高阻',code(e)+' 改成未许可时 TX 高阻，保留其他接口位置。'])
  if(logic.length)opts.push(logic.every(e=>e.txHiZ)?['恢复跳帽控制','保留所有接口位置，取消发送高阻，优化布局布线。']:['监听时自动高阻','保留所有接口位置，TTL 口上电、复位和撤销许可后 TX 自动高阻，接收保持开启，优化布局布线。'])
  opts.push(t.external5V?['改回 USB 单线','切回 USB 一根线供电，取消外接 5V。']:['主板独立供电','电脑 USB 只给通信桥供电，板上逻辑用外接稳压 5 V。'])
  return [...opts,['修改许可时间','电脑断联 '+(t.idleMs===2000?1:2)+' 秒撤销许可，锁定所有走线。'],
    [t.activity?'取消活动灯':'增加活动灯',(t.activity?'取消':'增加')+'每口独立活动灯，保留所有端口。'],['优化布局','优化布局和布线。']]
}
export function hubParts(t){
  return [['U9','USB 串口','921600'],['U10','缓启动','5 V'],['D4','USB 保护',''],
    ...(t.external5V?[[ 'J4','主板输入','5.00 V'],['D5','肖特基','B240A'],['U8','通信侧转换','TXU0202']]:[]),
    ...t.io.flatMap(e=>[[e.part==='3V3'?port(e):'U'+(11+e.i),title(e)+(e.txHiZ?' · 发送':''),line(e)],
      ...(e.txHiZ&&(e.level!==3.3||e.targetRef)?[['U'+(21+e.i),title(e)+' · 接收',line(e)]]:[])])]
}
export function hubLegend(t,net){
  const m=/^通道 P([1-4])$/.exec(net)
  const e=m&&t?.io[+m[1]-1]
  return e?short(e)+' · '+e.tx+' / '+e.rx+' ↔ '+part(e)+' ↔ '+port(e):''
}
function powerAdvice(t){
  const direct=t.io.filter(e=>e.type==='uart'&&e.level===3.3&&!e.targetRef).map(code)
  const ref=t.io.filter(e=>e.targetRef).map(code)
  return (t.external5V?' J1 只供 USB 通信侧，J4 独立供主板，右正左负。断电核对线束，两路共地，禁止并接正端。':'')+(direct.length?' '+direct.join('、')+' 的 RX 直连主控，TX 跳帽无法切断 RX。断电前先让对端 TX 高阻。两边独立供电时请选择目标板参考。':'')+
    (ref.length?' '+ref.join('、')+' 的 REF 脚只接目标板串口逻辑电源，不能向外供电。请断电接线。':'')
}
export function hubPreview(v,row,item){
  const t=v.hub
  return '<section><h3>通信接口 <small>初选</small></h3>'+t.io.map(e=>item(short(e),part(e)+' · '+e.tx+' / '+e.rx+driver(e)+logicPath(e)+endText(e))).join('')+
    row('电脑通信','USB-B · 921600 8N1')+(t.external5V?row('主板供电','J4 · 5.00 V ±2%'):'')+row('超时禁发',t.idleMs+' ms')+
    (t.supportMm?row('安装支承','Ø'+t.supportMm+' mm · 单侧预留 '+t.supportMarginMm+' mm'):'')+
    '<p>仅共地低压台架。每口独立收发，USB 共享带宽，适合短帧调试。'+powerAdvice(t)+'</p></section>'+
    '<section><h3>资源初选</h3>'+row('主控',v.model)+row('含预留 SRAM',t.ram+' B')+row('叠层',v.layers==='auto'?'实布后比较双层与四层':v.layers+' 层')+
    row('板框',v.width+' × '+v.height+' mm · R'+v.radius)+
    row('单板估价','¥'+v.price.toFixed(2))+'<details class="compare-chips"><summary>比较 '+v.choices.length+' 款主控</summary>'+
    v.choices.map(d=>item(d.model,d.reason||'初选合格 · ¥'+d.unit.toFixed(2))).join('')+'</details></section>'
}
export function hubPanel(d,button,row){
  const t=d.spec.hub,q=d.selection.routing
  const body=[...t.io].sort((a,b)=>a.slot-b.slot).map(e=>{
    const items=d.selection.fronts[e.i]
    const jump=e.term?' · '+link(e)+(e.type==='422'?' 接收端接 ':' 末端接 ')+(e.terminationOhm??120)+' Ω':e.type==='uart'?' · '+link(e)+' 接通 TX':endText(e)
    const timing=e.type==='can'?'采样点 '+e.timing.samplePct+'%':'偏差 '+e.timing.ppm+' ppm'
    return '<div class="stm-port"><strong>'+esc(title(e))+'　'+port(e)+'</strong><p>'+esc(line(e))+' · '+timing+'<br>'+
      esc(part(e))+' · '+e.tx+' / '+e.rx+jump+esc(driver(e))+logicPath(e)+'</p><div>'+button('通道 '+code(e))+button(code(e)+'_DIN','发送')+
      button(code(e)+'_DOUT','接收')+(e.en?button(code(e)+(e.hwSilent?'_S':'_EN'),e.hwSilent?'静默':'使能'):'')+'</div>'+
      '<details class="compare-chips"><summary>查看前端选型</summary>'+items.map(v=>row(v.part+(v.count===2?' × 2':''),v.selected?'选用':v.reason||'可选 · ¥'+v.price)).join('')+'</details></div>'
  }).join('')
  return '<h3>通信调试台 <small>共地 · 默认只听</small></h3>'+row('电脑端','USB-B · 921600 8N1')+
    (t.external5V?row('主板供电','J4 · 5.00 V ±2%'):'')+
    row('发送许可',(t.armKey?'SW2 + 电脑':'电脑')+' · '+t.idleMs+' ms 超时')+
    (t.need?row('每串口接收缓存',t.rxSize+' B'):'')+(q.pairs.length?row('差分对',q.pairs.length+' 组 · 最大线长差 '+q.skew+' mm'):'')+
    (t.supportMm?row('安装支承','Ø'+t.supportMm+' mm · 单侧预留 '+t.supportMarginMm+' mm')+
      row('孔中心距板边',d.spec.mountingInsetMm+' mm · USB 距上边 '+d.spec.usbCenterY+' mm'):'')+
    row('板边从左到右',[...t.io].sort((a,b)=>a.slot-b.slot).map(e=>code(e)+' '+bus(e)).join(' → '))+
    '<p>元件面朝上，USB-B 朝右。点整路联查原理图和 PCB。USB 共享带宽，适合短帧调试。'+
    (t.io.some(e=>e.cmV||e.slowEdge||e.edgeNs)?'共模与边沿仅为收发器筛选条件，全板仍限低压共地。':'')+
    (t.io.some(e=>e.type==='uart')?'所有口共用许可。TTL 的物理断开方式请逐口核对。':'')+powerAdvice(t)+'</p>'+body+
    (d.native?.ok&&d.native.manufacturing?.ok&&!d.invalid?'<button id="makeDesk" type="button" class="firmware-link">离线交付包 · 工程、三维接线与'+(d.imageBuild?'编译固件':'固件源码')+' ↓</button>'+
      '<a class="firmware-link" download href="/api/bench/'+esc(d.id)+'">下载交互接线卡、带宽试算与首板记录页 ↓</a>'+
      '<a class="firmware-link" download href="/api/power/'+esc(d.id)+'">下载上下电检查页 · 测点、挂起电流与 CSV ↓</a>'+
      '<a class="firmware-link" download href="/api/copper/'+esc(d.id)+'">下载铜层与探针页 · 分层查看实际铺铜 ↓</a>'+
      '<a class="firmware-link" target="_blank" rel="noopener" href="/api/fit3d/'+esc(d.id)+'">三维装配预览 · 查器件、安装孔与插头净空 ↗</a>'+
      '<a class="firmware-link" download href="/api/mechanical/'+esc(d.id)+'">下载装配包 · STEP / DXF / 孔位图 / 离线预览 ↓</a>'+
      '<a class="firmware-link" download href="/api/assembly/'+esc(d.id)+'">下载装配方向核对图 · 逐颗查 1 脚 ↓</a>':'')+
    (/^v\d+-[a-f0-9]{12}$/.test(d.id??'')?'<a class="firmware-link" download href="/api/link/'+d.id+'">下载电脑端调试页 · 支持离线示例 ↓</a>':'')
}
