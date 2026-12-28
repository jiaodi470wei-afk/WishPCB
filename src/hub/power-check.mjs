// Make a read-only bench page from the inspected IPC, actual program and BOM.
// The worksheet never opens a port. No estimated currents count as readings.
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {hubProfile} from './firmware.mjs'
import {testCircuits} from './circuit-test.mjs'

const load=f=>readFileSync(new URL('tools/'+f,import.meta.url),'utf8').replaceAll('\r','')
const html=load('power.html'),script=load('power-ui.mjs'),rules=load('power-rules.mjs')
  .replace("import {regulatorHeat} from './limits.mjs'",()=>load('limits.mjs')).replace(/^export /gm,'')
const digest=data=>createHash('sha256').update(data).digest('hex')
export function powerModel(v,files,proof){
  const {id,board:b,spec}=v
  if(!spec?.hub||!proof?.ok||!proof.manufacturing?.ok||proof.id!==id)throw Error('供电检查需要本版原生复验记录。')
  const hashes=proof.manufacturing.hashes
  for(const file of ['test.ipc','bom.tsv']){
    const data=files['native/'+file]
    if(!data||digest(data)!==hashes[file])throw Error('供电检查未匹配 '+file)
  }
  const header=files['firmware/board.h']
  if(!header||digest(header)!==v.files['firmware/board.h'])throw Error('供电检查未匹配本版固件。')
  const profile=hubProfile(spec),{map,stats}=testCircuits(files,profile)
  const probes={}
  const pin=(ref,net)=>{
    const p=map.get(ref)
    if(!p||p.net!==net)throw Error(ref+' 未匹配 '+net)
    probes[ref]={ref,net,at:p.at}
    return ref
  }
  const split=!!profile.external5V
  const core=[
    ...(split?[
      ['工位输入',pin('J4.1','EXT5V'),'J4 右正左负。5.00 V ±2% 限流电源，只供主板。'],
      ['工位回流',pin('J4.2','GND'),'J4.2 与 J1.4 共地。先脱机验线序，接反可经地线短路。'],
      ['二极管后',pin('C25.2','VIN_SAFE'),'D5 阴极接 U10 的 VIN 与 ON，带载检查压降。'],
      ['通信输入',pin('C24.1','VBUS'),'只从 J1.1 进入 USB 通信侧，禁止与 J4.1 并接。'],
      ['桥内稳压',pin('C23.1','USB_V3'),'U9.8 的 V3 只接旁路电容，勿取电。'],
      ['转换器 A',pin('C27.1','3V3'),'连 U8.3 和 U8.6。仅接 J1 时记录该点残压。'],
      ['转换器 B',pin('C28.1','VBUS'),'连 U8.7。仅接 J4 时记录该点残压。'],
      ['桥发送',pin('R13.1','BR_TX'),'从 U9 到 U8 的 B2 输入，参考 VBUS。'],
      ['桥接收',pin('R12.1','BR_RX'),'从 U8 的 B1Y 输出到 U9，参考 VBUS。'],
      ['主控发送',pin('R10.1','TX1'),'从主控到 U8 的 A1 输入，参考 3V3。'],
      ['主控接收',pin('R11.1','RX1'),'从 U8 的 A2Y 输出到主控，参考 3V3。']
    ]:[['总线输入',pin('C25.2','VBUS'),'J1.1 输入，U10 的 VIN 和 ON 同接 VBUS。']]),
    ['开关输出',pin('C9.1','5V'),'查看上电斜率和断电拖尾，和输入波形同步采集。'],
    ['逻辑电源',pin('C10.1','3V3'),'先核对稳态值与跌落，再接仅感测电压的 SWD。'],
    ['复位',pin('J2.5','NRST'),'与 3V3 一同观察，检查启动、跌落与反复复位。'],
    ['测量地',pin('J1.4','GND'),'先断电核对地电位。信号回路尽量短。']
  ]
  const ports=profile.ports.map(e=>{
    const i=e.i+1,jack='J'+(10+i),jumper='J'+(20+i),tag='P'+i
    const title=tag+' · '+e.name
    const ground=pin(jack+'.'+e.wires.length,'GND')
    const read=(number,wire)=>pin(jack+'.'+number,tag+'_'+wire)
    const points=[ground]
    let status,guide,kind,load=null,driver=null
    if(e.type==='uart'){
      const ext=e.wires.includes('REF')
      const r='R'+(60+i)
      const rx=read(2,'RX')
      const contact=pin(r+'.2',tag+'_RX'),input=pin(r+'.1',tag+(ext?'_BIN':'_DOUT'))
      if(ext)points.unshift(read(3,'REF'))
      points.push(rx,contact,input)
      const manual='只听时拔下 '+jumper+'。短接后即使禁发，TX 也可能保持高电平。'
      const gate='撤销发送许可后测 TX 高阻。接收通路在两侧正常供电时保持启用。'
      kind=ext?'external':'direct'
      status=ext?e.voltage:'RX 直连主控'
      guide=(ext?'REF 仅接目标串口逻辑电源。不得连接本板 3V3。核对 '+(e.txHiZ?'收发各一片转换器':'双通道转换器')+' 的两侧电源。':
        '拔 TX 跳帽不能断开 RX。只在本板 3V3 稳定后允许对端驱动，断电前先使对端 TX 高阻。不能联锁时请改用四针 REF 版。')+
        (e.txHiZ?gate:manual)
    }else{
      const pair=e.type==='422'?[read(4,'A'),read(3,'B')]:e.type==='485'?[read(1,'A'),read(2,'B')]:
        e.type==='can'?[read(2,'H'),read(1,'L')]:[read(1,'TX'),read(2,'RX')]
      points.push(...pair)
      kind=e.type
      status=e.type==='232'?'RS-232 电平':e.term?jumper+' · '+(e.terminationOhm??120)+' Ω':'无板载端接'
      guide=e.type==='232'?'TX 接对端 RX，RX 接对端 TX。不可与 TTL 直连。':
        (e.type==='422'?'仅在接收侧 A、B 之间检查端接。发送侧由远端接收器端接。':
          e.type==='can'?'核对 CANH、CANL 和总线两端已有端接。只用于经典 CAN 低压台架。':
          '核对 A、B 极性及总线两端的既有端接。中间节点不要加负载。')+
        (e.term?'断电核对线缆后再决定是否短接。':'')
      if(e.term){
        const ref='R'+(40+i),ohm=e.terminationOhm??120
        const mpn=b.components.find(c=>c.ref===ref)?.source?.mpn
        if(mpn!==(ohm===100?'PS06W2F1000T5E':'RC1206FR-07120RL'))throw Error('端接功率规格与 BOM 不符。')
        load={ref,jumper,ohm,watts:ohm===100?.5:.25,mpn}
        points.push(pin(jumper+'.2',tag+'_TERM'),pin(ref+'.1',tag+'_TERM'),pin(ref+'.2',tag+'_'+e.wires.at(-2)))
      }
      if(e.type==='422'){
        const chip='U'+(10+i)
        const min=e.part==='SN65HVD1470DR'?3.2:3.15
        driver={chip,min}
        points.push(read(1,'Y'),read(2,'Z'),pin(chip+'.13','3V3'),pin(chip+'.14','3V3'),
          pin(chip+'.6','GND'),pin(chip+'.7','GND'),pin(chip+'.9',tag+'_Y'),pin(chip+'.10',tag+'_Z'))
        guide+=' 使用短线和单个 100 Ω 试验负载，检查 '+chip+' 的 Y、Z 两种稳态极性。记录芯片脚差分幅度的较小值。远端幅度另测。'
        if(min===3.2)guide+=' 要求结温至少 0 ℃，芯片供电不低于 3.2 V。'
      }
    }
    return {tag,title,jack,kind,status,guide,points,load,driver,part:e.part,txHiZ:!!e.txHiZ}
  })
  const shapes=[],pads=[]
  for(const c of b.components){
    const {x,y,width,height}=c.body
    shapes.push([x,y,width,height,c.ref])
    for(const pad of c.pads){
      const ref=c.ref+'.'+pad.number,p=map.get(ref)
      if(!p||Math.abs(p.at[0]-pad.x)>.002||Math.abs(p.at[1]+pad.y-b.heightMm)>.002||
        p.net!==(pad.net??'N/C'))throw Error('供电图焊盘与 IPC 不符 '+ref)
      pads.push([p.at[0],p.at[1],pad.diameter||pad.width,pad.diameter||pad.height,pad.drill||0])
    }
  }
  if(pads.length!==stats.pins)throw Error('供电图焊盘数量不符。')
  return {id,...(split?{external5V:true}:{}),profile:profile.key,mcu:profile.mcu,hash:hashes['test.ipc'],w:b.widthMm,h:b.heightMm,
    radius:b.cornerRadiusMm,holes:b.holes.map(p=>[p.x,p.y,p.drill]),shapes,pads,probes,core,ports}
}
export function powerPage(v,files,proof){
  const model=powerModel(v,files,proof)
  const data=JSON.stringify(model).replaceAll('<','\\u003c')
  const template=model.external5V?html
    .replace('禁止带电插拔、双路送电或向掉电的直连口施加信号。','J4 单独供主板，J1 供通信桥，两路共地。禁止并接正端、带电改线或向断电的直连口施加信号。')
    .replace('电流流入 J1 时记正。','J1 与 J4 电流分别记录，流入为正。单供电残压须等储能释放后测量。')
    .replace('<div class="small" id="budget"></div>','<div class="small" id="budget"></div><div class="small" id="heat"></div>')
    .replace('普通总线供电外设筛查采用','主机侧筛查采用')
    .replace('电压范围为本项目台架筛查值。','仅对 J1 使用上述 USB 限值。J4 输入 5.00 V ±2%。3V3 负载与 J4 电流需同一工况。U2 按环境温度加 184 ℃/W × 压差 × 负载电流估算，忽略静态耗流。250 mA 和 100 ℃ 为台架预警值，需实测温升。100 mV 用于无电侧稳态检查。')
    :html
  return Buffer.from(template.replace('/*MODEL*/',()=>data).replace('/*RULES*/',()=>rules).replace('/*APP*/',()=>script))
}
