// 普通版 XIAO RP2040 的 UART0 连接一条共地、非隔离、两线半双工总线。
// 仅供低压实验台使用。价格为方案估算，收发器的保护规格不等于整板的保护能力。
export const drivers=[
  {mpn:'MAX3485EBN',maker:'DX',cents:520,idle:false,rate:10000000,
    link:'https://www.dxdz-ic.com/upload/pdf/DX-MAX3485E.pdf'},
  {mpn:'MAX3072EEPA+',maker:'Analog Devices',cents:9600,idle:true,rate:250000,
    link:'https://www.analog.com/media/en/technical-documentation/data-sheets/max3070e-max3079e.pdf'}
]
export const driverFor=s=>drivers.find(d=>d.mpn===s.rsPart)
export const wireKeys=['rsPart','station','stations','baud','framing','termination']
export const stationText=s=>'站号 '+(s.stations?s.stations.length<=8?s.stations.join('、'):s.stations[0]+' 等 '+s.stations.length+' 台':s.station)+' · '+s.baud+' bps · '+s.framing
export const validStation=id=>Number.isInteger(id)&&id>=1&&id<=247
export const stationLoad=s=>1+(s.stations?.length??1)/8
export function validGroup(s){
  return Array.isArray(s.stations)&&s.stations.length>=2&&s.stations.length<=247&&
    s.stations.length===s.quantity&&s.station===s.stations[0]&&s.stations.every(validStation)&&
    new Set(s.stations).size===s.stations.length&&(s.stations.length===2||s.termination!=='end')
}
export const termInfo=s=>s.termination==='none'?'中间节点，不装终端电阻':
  s.termination==='end'?'固定 120 Ω，仅可放在总线物理末端':'J7 默认断开，仅在总线物理末端短接以接入 120 Ω'
export const rsPins=['RS_RX','RS_EN','RS_EN','RS_TX','GND','RS_A','RS_B','3V3']
export const railLimit=s=>s.rs485?150:80
export const reserveMa=75

export function configureWire(s,input,base){
  if(!s.rs485){
    if(s.idleSafe!==undefined||wireKeys.some(k=>s[k]!==undefined))throw Error('站号、串口、终端或收发器要求需要 RS-485。')
    return
  }
  if(s.wifi||s.cpu&&s.cpu!=='rp2040')throw Error('RS-485 使用普通版 XIAO RP2040 的 UART0，目前不能同时选用 Wi-Fi 或 ESP32C3。')
  const prior=base?.spec
  if(prior&&!prior.rs485){
    if(prior.externalAdc)throw Error('父版的 D6、D7 已连接 MCP3204，不能改网。请新建有线版，将 SPI 数据线分配到 D0 和 D9。')
    if(prior.inputs===4&&prior.sensor==='DS18B20')throw Error('父版 D6 已接测温探头，无法改接 UART0。新建有线版会为探头分配 D9。')
  }
  s.cpu='rp2040'
  for(const [key,fallback] of Object.entries({baud:19200,framing:'8E1',station:1,termination:'jumper'}))
    if(s[key]===undefined)s[key]=fallback
  // 只给台数时按从站编号顺排。明确要求单个站号的批量备料保持原号，提示分线使用。
  if(!s.stations&&s.quantity>1&&s.quantity<=247&&!Object.hasOwn(input,'station')){
    if(!validStation(s.station)||s.station+s.quantity-1>247)
      throw Error('连续编号将超过 247，请指定完整的可用站号清单。')
    s.stations=Array.from({length:s.quantity},(_,i)=>s.station+i)
  }
  if(Object.hasOwn(input,'stations')){
    if(Object.hasOwn(input,'station'))throw Error('多站请只给完整的站号列表。')
    if(!Array.isArray(input.stations)||input.stations.length<2||input.stations.length>247||!input.stations.every(validStation))
      throw Error('每台从站需要 1–247 的整数地址。多站至少给两个站号。')
    if(new Set(input.stations).size!==input.stations.length)throw Error('同一总线上站号不能重复。')
    s.stations=[...input.stations]
    s.station=s.stations[0]
    s.quantity=input.quantity??s.stations.length
  }else if(s.stations&&Object.hasOwn(input,'station')){
    if(input.quantity!==1)throw Error('父版有多台从站，请给出完整站号列表，或明确改为 1 台并指定站号。')
    delete s.stations
  }
  if(s.stations){
    if(s.quantity!==s.stations.length)throw Error('板数和站号个数不一致，每台需要一个独立站号。')
    if(s.termination==='end'&&s.stations.length>2)throw Error('总线只有两个物理末端，多台同板请选择跳线端接或外部端接。')
    if(!validGroup(s))throw Error('站号列表和总线配置不匹配。')
  }
  if(!validStation(s.station))throw Error('Modbus 设备站号必须是 1–247 的整数，0 为广播。')
  if(![9600,19200].includes(s.baud))throw Error('仅支持 9600 或 19200 bps。')
  if(!['8E1','8N2'].includes(s.framing))throw Error('支持偶校验 8E1 或无校验双停止位 8N2。')
  if(!['jumper','none','end'].includes(s.termination))throw Error('终端支持跳线选择、固定 120 Ω 或不装。')
  if(prior?.rs485){
    if(s.termination!==prior.termination)throw Error('父版终端接线已锁定。跳线版可断电后调整 J7，其余请新建工程。')
    if(s.rsPart!==prior.rsPart)throw Error('U6 的型号已锁定。')
  }
  if(Object.hasOwn(input,'rsPart')&&!driverFor(s))throw Error('收发器仅支持 MAX3485EBN、MAX3072EEPA+。')
  if(s.idleSafe&&s.rsPart&&!driverFor(s)?.idle)throw Error('指定的收发器没有保证总线空闲时输出高电平，需用 MAX3072EEPA+。')
}

export function addWireParts(s,{add,dip,pair,connector,cap,resistor,source,extra}){
  const d=driverFor(s)
  add('U6','transceiver',d.mpn,'PDIP-8-P2.54-W7.62',10.5,10.6,
    dip(['RO','/RE','DE','DI','GND','A','B','VCC'],rsPins),d.cents,
    '3.3 V 半双工收发器，/RE 与 DE 同接 D8。'+(d.idle?'接收输入开路、短接或空闲时输出高电平。':'仅保证开路失效保护，空闲偏置由主站提供。'),
    source(d.maker,d.mpn,'DIP-8，排距 7.62 mm，凹口朝上，1 脚在左上',d.link))
  cap('C7','3V3','U6 的 100 nF 高频去耦，靠近 8 脚和 5 脚。',true)
  resistor('R8',10,'RS_EN','GND','方向脚下拉，主控复位时保持收听，避免占用总线。',true)
  resistor('R9',10,'3V3','RS_RX','接收输出高阻时保持 UART RX 空闲。此电阻不提供差分总线偏置。')
  connector('J6','RS485',['RS_B','RS_A','GND'],'1 为 B 反相，2 为 A 同相，3 为信号地。不得接供电。')
  if(s.termination!=='none'){
    const first=s.termination==='end'?'RS_A':'TERM_A'
    for(const ref of ['R50','R51'])add(ref,'resistor','240R','Axial-P7.62',9.6,2.8,pair(7.62,first,'RS_B'),6,
      '两只 240 Ω ±1% 并联形成 120 Ω。'+termInfo(s)+'。',
      source('YAGEO','MFR-12FRF52-240R','金属膜 1/6 W ±1%，轴向预弯 7.62 mm',
        'https://yageogroup.com/content/Resource%20Library/Datasheet/YAGEO-MFR_DATASHEET.pdf'))
    if(s.termination==='jumper'){
      connector('J7','TERM',['RS_A','TERM_A'],'2.54 mm 终端跳线。'+termInfo(s)+'。')
      extra('J7 跳帽','2.54 mm 短路帽，默认不短接，断电后操作',1,12)
    }
  }
}
