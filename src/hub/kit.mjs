import {screw,socketName,usesBlocks} from './connection.mjs'
import {conditions,qualified,limitsNote} from './electrical.mjs'
import {termText} from './termination.mjs'
import {peerLabel,peerTag} from './lab-terms.mjs'
import {usesReference,label,rateText,levelText,alternatives,lines,ids,jumper,splitRx} from './catalog.mjs'
import {pathQuality} from './check.mjs'

const pins=e=>lines(e).map(s=>s.replace(/^P\d+_/,''))
const name=e=>'P'+(e.i+1)
const chip=e=>e.part==='3V3'?'3.3 V 串联电阻直连':e.part+(splitRx(e)?' × 2':'')
const mode=e=>e.type==='can'?'bxCAN':'USART'+e.controller
function wiring(e){
  const link=ids(e.i).link
  const base={
    can:'按 L 对 CANL、H 对 CANH 接线。只用经典 CAN。'+(e.hwSilent?'上电 S 拉高，控制器同时只听。':'本版没有独立静默脚，控制器上电只听。')+'获准后会参与应答。',
    485:'A 为同相线，B 为反相线。对端命名可能相反，以电气极性为准。DE 和 /RE 共控，默认接收。',
    422:'Y+、Z− 发至对端 RX+、RX−。B−、A+ 分别接对端 TX−、TX+。接收常开，发送默认禁用。',
    232:'TX 接对端 RX，RX 接对端 TX。仅接双极性 RS-232，不能直接接 TTL。/FORCEOFF 默认低，接收保持开启。',
    uart:'TX 接对端 RX，RX 接对端 TX。'+(!usesReference(e)?'限 3.3 V CMOS 逻辑。':
      'REF 接目标板 '+(e.level==='ref'?'1.8 至 5 V':e.level+' V')+' 逻辑电源，只供转换器'+(e.txHiZ?'的目标板侧':' B 侧')+'，不能从本板取电。')+
      (e.txHiZ?'发送由 '+e.en+' 控制，OE 下拉。复位和未许可时 TX 高阻，RX 常开。短接 '+link+' 后仍需许可，拔帽可断开 TX。':
      '拔除 '+link+' 可物理断开发送，短接后 TX 空闲时仍为高。')
  }[e.type]
  return (e.connector?socketName(e)+'。':'')+(e.peer?e.peer+'（'+peerTag(e)+'）。':'')+base+conditions(e)+(e.term?link+' 短接加 '+(e.terminationOhm??120)+' Ω'+(e.type==='422'?'，仅对接收端有效。':'，仅总线末端使用。'):e.terminationOhm===0?'无板载端接，无端接跳帽。':'')
}
export function hubTips(s){
  const t=s.hub
  const ends=[...t.io].sort((a,b)=>a.slot-b.slot)
  return [
    ...(usesBlocks(t)?[['接线端子',t.io.filter(screw).map(e=>name(e)+' · '+ids(e.i).j+' '+pins(e).join(' / ')).join('，')+'。从元件面看，进线侧朝下板边，螺钉一侧靠板内。按左至右接线，断电操作。另核实拧线工具、剥线与机壳空间。']]:[]),
    ...(t.io.some(qualified)?[['收发器选型',t.io.filter(qualified).map(e=>name(e)+' '+conditions(e)).join(' ')+limitsNote]]:[]),
    ...(t.external5V?[
      ['分供电','J1 仅供 USB 通信侧。U9.8 的 V3 只接 100 nF。主控由 J4 经 D5、U10 和 U2 供电，U8 直通收发信号。共地无隔离，严禁并接正端。D5 无法防止反接时经 USB 地线形成短路。'],
      ['上下电','分别验证只接 J4、只接 J1、两路同时上电和异步掉电。检查 U8 无电侧、SWD 与各信号口的反向电流。保持 J4 供电时主板可在 USB 断电后继续运行，不保存离线记录。']
    ]:[]),
    ['USB 链路','J1 用带数据线的 USB-B 线连接电脑，CH340N 占用 USART1。烧录仍用 J2。核对 D4 及 U9 方向，实测枚举、串口、掉电、满载供电电压和温升。'],
    ['接线顺序','仅用于短线共地低压研发台架。先核对地电位，断电接地再接信号。不要接汽车、工业现场、非共地或带浪涌线路。本板无隔离。元件面朝上、USB 朝右，底边从左至右为 '+ends.map(e=>name(e)+peerLabel(e)+' '+ids(e.i).j).join('、')+'。'],
    ...ends.map(e=>[name(e)+' · '+label[e.type]+' · '+rateText(e),ids(e.i).j+' 从 1 脚起 '+pins(e).join(' / ')+'。'+wiring(e)]),
    ...(t.io.some(e=>e.term)?[['端接',t.io.some(e=>e.terminationOhm!=null)?'所有跳帽出厂先留空。核对线路两端已有端接。RS-422 仅接收侧可选端接，按接收线阻抗核对每口阻值。断电再插帽。':'所有跳帽出厂先留空。两端各 120 Ω 的无源总线断电后，预期线间等效约 60 Ω。检查已有端接后再插帽。RS-422 仅终接接收侧，发送侧在远端终接。']]:[]),
    ['查看数据','用支持 Web Serial 的桌面 Chrome / Edge 打开 firmware/link.html。选择本板串口后监听，按端口和十六进制筛选。导出的 CSV 为当前筛选结果，离线示例带 DEMO 标记。'],
    ['发送许可','上电只听。'+(t.key?'连接后按 SW2，5 秒内点「允许发送」。再次按下撤销。':'本版无 SW2，电脑确认后允许发送。')+
      '许可对所有口生效。电脑超过 '+t.idleMs+' ms 未送心跳时程序撤销许可。'+(t.run?'D1 慢闪为只听，常亮为已许可。':'')+
      (t.activity?'D11 起为各口事件指示。':'')],
    ['流量约束','USB 桥 921600 8N1，理论上限 92160 字节/秒，含协议开销。用短帧低占空比调试，每串口 '+t.rxSize+' 字节接收缓存。时间戳为相对开机毫秒。监视错误和丢包，不保证持续满速。'],
    ['首板验证','先保持所有外部跳帽开路。核对各口禁发状态，再分别接已知对端做短帧收发和断连测试。测量上电复位、许可前后输出、共模、电平与波特率，核对驱动器使能宽度和器件发热。']
  ]
}
export function hubPort(s,ref,title,net,index){
  if(ref==='J4'&&s.hub.external5V)return [ref,title,index,net,'','',index===1?'主板供电输入':'公共地',
    index===1?'USB 朝右时在右侧。仅接限流稳压 5.00 V ±2%，不可并接 VBUS':'在左侧，与 USB 地相连。脱机核对线序和地电位']
  const e=s.hub.io.find(p=>[ids(p.i).j,ids(p.i).link].includes(ref))
  if(!e)return
  if(ref===ids(e.i).link)return [ref,title,index,net,'','','跳帽',e.term?'末端可接入 '+(e.terminationOhm??120)+' Ω':'打开切断 TX，接收不受影响']
  const sig=pins(e)[index-1]
  const mcu=sig==='TX'||sig==='Y'||sig==='Z'?e.tx:sig==='RX'?e.rx:''
  const note=sig==='GND'?'先核对电位，再共地':wiring(e)
  return [ref,title,index,net,mcu,'',sig==='GND'?'信号地':sig==='REF'?'目标侧输入':label[e.type]+' '+sig,note]
}
export function hubReport(b,t){
  const q=pathQuality(b)
  return [...(t.external5V?['','## 工位电源','',
    'J4.1 为主板 5.00 V ±2% 输入，D5 后为 VIN_SAFE，U10 输出 5V 是网名，实际电压须扣除串联压降。J1 只供 USB 通信侧。两侧共地，电源正端严禁并联。','',
    '完成离线极性检查后，使用 power.html 分别记录 J1、J4 和两路共存时的读数。未通过实测前禁止接入实际系统。']:[]),'','## 端口分配','',
    '| 端口 | 外设 | 元件 | TX / RX | 控制 | 速率与时钟 |','|---|---|---|---|---|---|',
    ...t.io.map(e=>'| '+[name(e)+peerLabel(e)+' '+label[e.type]+' '+levelText(e),mode(e),chip(e),e.tx+' / '+e.rx,e.en??'—',
      rateText(e)+' · '+(e.type==='can'?'采样点 '+e.timing.samplePct+'%':e.timing.ppm+' ppm')].join(' | ')+' |'),'',
    ...t.io.filter(e=>e.terminationOhm!=null).map(e=>'- '+name(e)+' '+termText(e)+(e.term?'，'+ids(e.i).link+' 默认断开。':'。')),
    ...t.io.filter(qualified).map(e=>'- '+name(e)+' '+e.part+'。'+conditions(e)),
    ...(t.io.some(qualified)?['- '+limitsNote,'']:[]),
    ...q.pairs.map(a=>'- '+a.nets.join(' / ')+' 为 '+a.mm.join(' / ')+' mm，中心线累计差 '+a.skew+' mm。'),
    ...(q.pairs.length?['- 分支计入总长。线长差不是差分阻抗或传播延迟实测值。']:[]),
    ...(q.pump?['- 电荷泵单网最长 '+q.pump+' mm，全部在顶层。']:[]),'',
    'channel-map.csv 给出机械位置、主控脚位与跳帽。transceiver-options.csv 记录端口器件的筛选原因。']
}
export function hubFiles(b,t,csv){
  const pin=n=>n?n+' / U1.'+b.stm32.pinout[n].number:''
  const channels=t.io.map(e=>{
    const g=ids(e.i),p=e.timing
    return [name(e),e.slot+1,g.j,pins(e).join(' / '),label[e.type],levelText(e),rateText(e),chip(e),mode(e),
      pin(e.tx),pin(e.rx),pin(e.en),pin(e.led),e.af?'AF'+e.af:'默认映射',p.clock,p.div??p.brp,p.ppm??'',p.bs1??'',p.bs2??'',p.sjw??'',p.samplePct??'',
      jumper(e)?g.link+' '+(e.term?(e.terminationOhm??120)+' Ω':'TX'):'',wiring(e)]
  })
  const options=t.io.flatMap(e=>alternatives(e,t.silent).map(c=>[name(e),label[e.type],c.part+(c.count===2?' × 2':''),c.speed,c.price,
    c.part===e.part?'选用':c.reason?'排除':'备选',c.reason||(c.part===e.part?conditions(e)||'满足约束，按估价择优':'成本排序靠后')]))
  return {'channel-map.csv':csv([['逻辑端口','从左第几口',usesBlocks(t)?'接口':'排针','从1脚起','协议','电平','速率','接口方案','外设','发送','接收','使能','活动灯','复用','外设频率 Hz','分频','波特率误差 ppm','BS1','BS2','SJW','采样点 %','跳帽','接线'],...channels]),
    'transceiver-options.csv':csv([['端口','类型','候选器件','设计采用速率上限 bit/s',t.io.some(e=>e.txHiZ)?'本口收发器合计 元':'单价估算 元','状态','依据'],...options])}
}
