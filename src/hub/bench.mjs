import {readFileSync} from 'node:fs'
import {screw,socketName} from './connection.mjs'
import {fillOhms} from './termination.mjs'
import {localPolicy} from './ttl-policy.mjs'
import {pinMap} from './pin-map.mjs'
import {hubProfile} from './firmware.mjs'
import {ids,jumper,usesReference} from './catalog.mjs'
import {conditions,qualified,limitsNote} from './electrical.mjs'
import {hubTips} from './kit.mjs'

const load=name=>readFileSync(new URL('tools/'+name,import.meta.url),'utf8').replaceAll('\r','')
export function accessories(s){
  const {io}=s.hub
  const jump=['J3',...io.filter(jumper).map(e=>ids(e.i).link)]
  return [
    ['数据线','USB-B 数据线',1,'J1','核对主机端类型，不能用纯充电线',''],
    ...(s.hub.external5V?[
      ['主板电源','限流稳压源，负载端 5.00 V ±2%',1,'J4','共地，J4 正极与 USB 正极不可并接。脱机核验极性。',''],
      ['线端胶壳','JST XHP-2，2.50 mm',1,'J4','按板上编号和插合方向核对线束','https://www.lcsc.com/product-detail/C144401.html'],
      ['压接端子','JST SXH-001T-P0.6',2,'J4','按端子规格选择线径和压接工具。断电导通检查后再插合。','https://www.lcsc.com/product-detail/C140573.html']
    ]:[]),
    ['下载器','支持 3.3 V 目标的 SWD 下载器及转接线',1,'J2','仅采样目标参考电压，勿送电',''],
    ['跳线帽','单排 2 位，间距 2.54 mm',jump.length,jump.join(' / '),'含 BOOT 备用帽，上电先全部断开','https://www.lcsc.com/product-detail/C100114.html'],
    ...io.map(e=>screw(e)?['信号线','螺钉端子用导线，按端口针序',1,ids(e.i).j,
      (usesReference(e)?'由目标板提供逻辑参考电源。':'')+'停电接线，核对针序、线径与压接，检查是否有散股。','']:['信号线','2.54 mm 单排 '+(e.type==='422'?5:usesReference(e)?4:3)+' 位母端线束',1,ids(e.i).j,
      usesReference(e)?'另需由目标板提供逻辑参考电源':'核对对端信号极性与共地','']),
    ['紧固件','与 '+s.drillMm+' mm 安装孔适配的绝缘支撑柱、螺钉',4,'H1 至 H4','核对实际孔径及铜皮避让，不含外壳'+(s.hub.supportMm?'。绝缘支承 Ø'+s.hub.supportMm+' mm，单侧预留 '+s.hub.supportMarginMm+' mm。':''),'']
  ]
}
export function benchData(v){
  const s=v.spec,p=hubProfile(s)
  const tips=hubTips(s)
  const ports=p.ports.map(e=>{
    const ref=ids(e.i)
    const lead='P'+(e.i+1)+' · '
    const detail=tips.find(([k])=>k.startsWith(lead))[1]
    const contact=v.board.components.find(c=>c.ref===ref.j)
    return {...e,plug:socketName(s.hub.io[e.i]),mpn:contact.source.mpn,jack:ref.j,jumper:jumper(e)?ref.link:'',desc:detail.slice(detail.indexOf('。')+1)}
  })
  const tasks=[
    ['断电复查','逐项核对 BOM、器件方向、USB 外壳、SWD、各接头 1 脚和焊桥。测量 VBUS、5V、3V3 与地之间有无异常短路。所有跳帽先留空。'],
    ...(p.external5V?[
      ['核对极性','USB-B 向右，J4 右正左负。彻底断开电脑、信号线与 SWD，脱机核对线束和地电位。D5 不限流，不能保护经共地形成的反接短路。'],
      ['首次上电','先用 5.00 V ±2% 稳压限流源只接 J4。记录 D5 后、U10 后和 3V3 的电压、NRST、静态电流与温升。断电改线，仅接 USB 时主板应保持掉电。'],
      ['分供电','J1 只供通信侧，两侧共地。两路正端严禁并接。使用 power.html 记录两路单供、双供和异步掉电，检查 U8 两侧残压及反向电流。']
    ]:[['首次上电','先用具备限流和测量能力的独立台架电源经 J1 检查，保持电脑断开。核对上电波形、3V3、NRST、各口默认禁发、静态电流与温升。切换电源前断电。']]),
    ['固件与复位','核对主控和固件配置码，J3 断开。J2 依次为参考电压 / SWDIO / SWCLK / GND / NRST。核对下载器不向板上送电。仅写空白样板，复位后验证时钟、串口误差与默认状态。'],
    ['电脑端','用具备保护与电流测量的 USB 数据口接 J1。核对配置描述符、枚举、供电和掉电，打开 firmware/link.html，核对本板配置码 '+p.key+'。接入真实数据前退出离线示例。'],
    ['许可机制',p.keyPin?'未按 SW2、按后超出 5 秒、配置不符时均应拒发。按一次并在 5 秒内点允许发送。再次按下应撤销。':'无 SW2，检查上电禁发，错误配置拒发，由电脑手动许可。'],
    ...ports.map(e=>['P'+(e.i+1)+' '+e.name+' · '+e.jack,({
      can:'只听时用两台已知 CAN 节点建立有应答的低压台架。检查位时序、标准与扩展帧。许可后再验证应答和发送失败计数。禁止接入实车。',
      485:'对照已知半双工节点，核对 A/B 极性、空闲电平、接收与发送。示波器检查 DE 在起始位前上升，直到末位发完才拉低。',
      422:'分别验证收发差分对。同对端双向传送并核对 Y/Z 空闲极性与接收端端接。许可后会使能发送驱动，测量持续负载和发热。',
      232:'先核对电荷泵正负电压与 TX 禁发状态。只连已知 RS-232 对端，交叉接线验证双向数据。禁止接逻辑电平串口。',
      uart:'先断开 '+e.jumper+' 检查接收。'+(!usesReference(e)?'仅连 3.3 V CMOS。':'核对 REF、两侧实际电平和上电顺序。')+
        (e.txHiZ?'双方断电后短接 TX，目标板的 RX 保持断开。用 47 kΩ 分别将 TX 弱拉至逻辑电源和地，检查上电、复位、撤销和断联后能随外接偏置。检查接收通路。去掉测试电阻再接收发回环。':
        '双方断电后短接 TX，再发短帧回读。拔帽时确认发送线物理隔离。')
    })[e.type]+' 核对 '+e.speed+'。']),
    ...ports.filter(qualified).map(e=>['P'+(e.i+1)+' 收发器核对',e.part+'。'+conditions(e)+limitsNote+' 在额定低压台架上记录端接、线长和实测边沿。禁止用额定上限做整板加压试验。']),
    ...ports.filter(e=>e.type==='422').map(e=>['P'+(e.i+1)+' 发送负载',e.part+'。核对许可后带远端负载的空闲电平和持续温升。用短线 100 Ω 试验负载核对发送端 Y、Z 两种极性的差分幅度均不低于 2 V。'+(e.part==='SN65HVD1470DR'?'芯片脚最低供电须达到 3.2 V，结温至少 0 ℃。':'')+'板上端接只用于接收。使用 power.html 记录实测结果。']),
    ['断联保护','观察实际使能引脚。在保持板上供电的条件下中止心跳，测 '+p.idleMs+' ms 超时和重新连接后禁发。不要把正常断开时的立即撤销当作超时测试。'],
    ['并发与温升','先逐口对照已知数据，再逐步叠加。测峰值和稳态电流、温升、逻辑电平、错误及丢包计数。超出 USB 声明或器件预算时立即停止，记录本板可用边界。']
  ]
  return {id:v.id,profile:{...p,ports},width:s.widthMm,height:s.heightMm,layer:s.layerCount,radius:s.cornerRadiusMm,
    components:v.board.components.length,accessories:accessories(s),tasks}
}
const csv=table=>'\ufeff'+table.map(a=>a.map(cell=>'"'+String(cell).replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n'
export function benchFiles(v){
  const model=benchData(v)
  const policy=localPolicy(v.spec.hub)
  if(policy)model.policy=policy
  model.map=pinMap(v.board,model.profile.ports)
  const base=load('bench.html')
  const html=(model.profile.external5V?base.replace('J1 接 USB-B 数据线并供电。','J1 仅供通信侧。J4 右正左负，5.00 V ±2%，两路共地。').replace('运行电流和 3V3 负载请取同一稳定工况。','USB 电流只测 J1，另测 J4 和 3V3。请同时完成 power.html 检查。'):base).replace('/*MODEL*/',()=>JSON.stringify(model).replaceAll('<','\\u003c'))
    .replace('/*PINSTYLE*/',()=>load('pin-map.css'))
    .replace('/*PINUI*/',()=>fillOhms(v.spec.hub,load('pin-map.mjs')))
    .replace('/*CALC*/',()=>['limits.mjs','throughput.mjs'].map(f=>load(f).replace(/^export /gm,'')).join('\n'))
    .replace('/*UI*/',()=>fillOhms(v.spec.hub,load('bench-ui.mjs')).replace('/*TTL_IDLE*/',policy||(v.spec.hub.txHiZ?
      'TTL 门控发送，上电及撤销许可后 TX 高阻，RX 保持启用。跳帽是附加物理断点。':
      'TTL 跳帽短接时，TX 空闲仍然为高。')))
  return {'bench.html':Buffer.from(html),
    'accessories.csv':Buffer.from(csv([['外部辅件','规格建议','每套数量','位置','说明（不计入 PCB 贴装物料估价）','候选链接'],...model.accessories])),
    'first-article.csv':Buffer.from(csv([['工程','配置码','首板项目','核对方法','实测结果','结论'],...model.tasks.map(([k,v])=>[model.id,model.profile.key,k,v,'','待测'])]))}
}
