// 在量程、位数和 I²C 地址之前处理串口参数，避免把通信参数当成采集通道或物料数量。
const protocol=/(?:rs[-_‑–—]?485|(?<!\d)485(?:总线|从站|主站|从机|主机|串口|接口|通讯|通信|采集|节点|模块|温湿度|协议|数据|读取|测温|变送|口)|(?:加|带|用|通过|走|接入|接|支持|启用|增加|新增|安装)(?:一[组路个])?485(?![0-9.元伏个套片天路秒分]|ma|v|mm)|modbus|双绞线.{0,12}(?:站号|轮询)|MAX(?:3485|3072))/i
export function wireRequest(text){return protocol.test(text)}

// 原有语法忽略空格，但“站号 7 9600 8E1”中的数值必须分开。
export function normalizeInput(value,prior){
  let text=value.normalize('NFKC').trim()
  const tight=text.replace(/[^\S\n]/g,'')
  if(!prior?.rs485&&!wireRequest(tight))return tight
  return text.replace(/(?<=\d)[^\S\n]+(?=[+-]?\d)/g,',').replace(/[^\S\n]/g,'')
}

function asNumber(n){
  const digit=d=>'零一二三四五六七八九'.indexOf(d.replace('两','二'))
  if(/^[一二两三四五六七八九]?十[一二三四五六七八九]?$/.test(n)){
    const [tens,ones]=n.split('十')
    return String((tens?digit(tens):1)*10+(ones?digit(ones):0))
  }
  return n.length===1&&digit(n)>=0?String(digit(n)):n
}

// 将明确的组网改版还原为完整、有序的站号清单，交给与新板相同的数量/端接检查。
function reviseNodes(raw,prior,issues){
  if(!prior?.rs485)return raw
  const existing=prior.stations??[prior.station]
  function updated(members){
    if(!members.length){issues.add('请至少保留一台从站。');return ','}
    return ','+members.length+'台,站号'+members.join('、')+','
  }
  const change=raw.replace(/(?:增加|追加|新增|加装|再加|多加|加上|添)(?:(\d+|一)(?:台|块|套)(?:从站|站点|节点)?[,、]?)?(?:站号(?:分别)?(?:为|是|:|=)?|从站地址(?:为|是|:|=)?)(\d+(?:[、,和与及]\d{1,3}(?![\d.a-z]|路|个|位|数据|线|台|天|秒|分|伏|欧|Ω|[-至到~–—]))*)(?![.\d到至~–—-])/gi,
    (_,qty,numbers)=>{
      const extra=numbers.split(/[、,和与及]/).map(Number)
      if(qty&&extra.length!==Number(asNumber(qty)))issues.add('新增台数与新增站号个数不一致。')
      return updated([...existing,...extra])
    }).replace(/(?:去掉|撤下|移除|删除|减掉)(?:站号(?:为)?(\d+)(?:的从站)?|(\d+)号(?:从站|站点|节点|站))(?![.\d到至~–—-])/g,
    (_,a,b)=>{
      const drop=Number(a??b)
      if(!existing.includes(drop))issues.add('要移除的站号不在父版清单。')
      return updated(existing.filter(n=>n!==drop))
    })
  if(/(?:再加|增加|追加|新增|加装|多加|加上|减掉|删除|去掉|移除|添)(?:(?:\d+|一)(?:台|套)(?:从站|节点)?|站号)/.test(change))
    issues.add('增减从站请列出明确站号，如「再加一台，站号 19」或「移除 12 号站」。')
  return change
}

// 站号清单按原顺序装配。避免将末尾的“、9600 bps”或“，4 路输入”计入站号。
function nodeList(text,add,issues){
  const ids=[]
  const capture=list=>{
    if(ids.length)issues.add('请只提供一组站号。')
    else ids.push(...list)
    return ','
  }
  const range=(first,last)=>{
    const a=Number(first),b=Number(last)
    if(!Number.isInteger(a)||!Number.isInteger(b)||a<1||b>247||a>=b){
      issues.add('请用从小到大的 1–247 整数表示站号范围。')
      return ','
    }
    return capture(Array.from({length:b-a+1},(_,i)=>a+i))
  }
  const qty=text.match(/(?<![\d.])(\d+)(?:台|块|套|个(?:节点|从站))/)
  let t=text.replace(/(?:站号|设备地址|节点地址|从站地址)(?:范围)?(?:分别)?(?:改为|改成|调整为|设为|设置为|为|是|[:=])?(?:从)?(\d+)(?:-|—|–|~|至|到)(\d+)(?![.\d]|路|套|块|台|小时|秒|伏|v|ma)/gi,(_,a,b)=>range(a,b))
    .replace(/(?:站号|从站地址|设备地址|节点地址)(?:分别|依次|列表)?(?:改成|改为|设为|为|是|[:=])?(\d+(?:[、,和与及]\d{1,3}(?![\d.a-z×*~–—-]|至|到|路|通道|台|套|块|分钟|小时|天|秒|元|伏|欧|Ω|个|位|数据|停止|线|层|毫米|毫安|波特))+)/gi,(_,s)=>capture(s.split(/[、,和与及]/).map(Number)))
    .replace(/(?:起始站号(?:为|是|:|=)?(\d+)|站号从(\d+)(?:开始|起)(?:连续|顺序)?(?:编号)?)/g,(_,a,b)=>{
      if(!qty){issues.add('请明确本次连续编号的台数。');return ','}
      const first=Number(a??b)
      return range(first,first+Number(qty[1])-1)
    })
  if(ids.length){
    add('stations',ids)
    if(qty)add('quantity',Number(qty[1]))
    t=t.replace(/(\d+)个(?:节点|从站)/g,'$1台')
  }
  return t
}

export function readWire(text,add,issues,prior){
  const requested=wireRequest(text)
  if(!requested&&!prior?.rs485){
    if(/站号|从站地址|波特率|串口校验|[78][neom][12](?!\d)/i.test(text))issues.add('请说明通信接口和协议。支持 RS-485 Modbus RTU 采集从站。')
    return text
  }
  if(requested)add('rs485',true)
  const only='支持一组共地非隔离、两线半双工 RS-485，使用 Modbus RTU 从站，仅读取本机采集数据（功能码 04）。'
  let t=text.replace(/(?:站号|地址|设备号|从站号|站址)(?:分别|依次|列表)?(?:改成|改为|为|设为|是|[:=]|从)?[一二两三四五六七八九十]{1,3}(?:[、,和与及至到][一二两三四五六七八九十]{1,3})*(?![一二两三四五六七八九十百])/g,
    m=>m.replace(/[一二两三四五六七八九十]+/g,asNumber))
    .replace(/非隔离|无需隔离|不要求隔离|不需要隔离|不带隔离|非隔离式/g,'')
  if(/隔离|防浪涌|抗浪涌|浪涌保护|防雷|工业级|长距离|远距离|公里|\d+(?:\.\d+)?(?:米|km\b|m(?![a-z]))|24(?:v|伏)|[四4]线(?:制)?(?:rs|485|总线|通信|串口|modbus)|全双工|rs-?422|rs-?232|ttl|双(?:路)?(?:串口|总线|rs|485)|[2-9两三四多]路(?:rs|485|modbus)|总线供电|485(?:口|端子|接口)?供电|中继器|光耦|自动换向芯片|自带偏置|板载偏置/i.test(t))
    issues.add(only+' 限短线、低压实验台。')
  if(/(?:rs[-_]?485|485|modbus(?:rtu)?)(?:主机|主控站|master)|(?:modbus)?master模式|modbus[-_/]?(?:tcp|ascii)|tcp|ascii|udp|rtu转|透传|网关|主从一体|主机模式|主站模式|(?:做|作|当|为|上|实现|设计|成)(?:一个|一块)?(?:rs[-_]?485)?(?:modbus)?(?:rtu)?主站|主站(?:板|控制器|采集仪)|(?:读取|轮询|查询)(?:远端|外部|其他|多个|多台|[0-9一二两三四]+[个台])?(?:从站|仪表|电表|传感器寄存器)|(?:保存|记录|留存|保留|采集)[0-9一两三四五六七八九十多]+(?:台|个|组)从站|采集(?:远端|外部|其他|多个|多台|[0-9一二两三四]+[个台])(?:从站|仪表|电表)|(?:下发|写入(?!EEPROM|存储|日志|历史|24LC)|可写|读写|写寄存器|写线圈|保持寄存器|读线圈|远程开关|远程调|远程控制|主动上报|上报数据|广播控制)|(?:功能码|fc)(?!0?4(?!\d))\d/i.test(t)||
    /主站/.test(t)&&!/(?:供|由|让|被|给|接受|响应|等待|接入|接到|电脑|外部|上位机|连接)(?:到)?(?:modbus)?(?:rtu)?主站|主站(?:提供|已有|带有|负责|轮询本|读取本|偏置)/i.test(t))
    issues.add(only)
  if(/(?:去掉|更换|不要|不用|取消|删除|移除|不带|无需)(?:rs[-_]?485|485总线|modbus|从站|收发器)|(?:串口|uart)(?:协议|透传|输出|指令)|(?:[34三四]线|两线制电流环)(?:式)?(?:rs[-_]?485|485协议)|(?:max|sn|sp|adm|is[lL])\d+/i.test(t.replace(/MAX(?:3485EBN|3072EEPA\+)(?![A-Z0-9])/gi,'')))issues.add(only+' 可指定 MAX3485EBN 或 MAX3072EEPA+。')
  t=t.replace(/MAX(?:3485EBN|3072EEPA\+)(?![A-Z0-9])/gi,m=>add('rsPart',m.toUpperCase()))
    .replace(/(?:由)?主站(?:提供|已有|带有)(?:总线)?(?:空闲)?偏置/g,'')
    .replace(/(?:不需要|无需|不要求)(?:总线)?空闲(?:高电平|保护|失效保护)/g,'')
    .replace(/(?:总线)?(?:空闲(?:时)?(?:也要|必须|保持|保证|接收|输出|为)*(?:高电平|失效保护|保护|安全|高)|失效安全|真失效保护|无外部偏置|没有偏置|无偏置|truefail-?safe)/gi,()=>add('idleSafe',true))
  if(/空闲|偏置不足|(?:没有|无|不带|不用)(?:主站|外接)?偏置/.test(t))issues.add('请明确是否要求总线空闲保护。')
  t=t.replace(/(\d+|[一二两三四五六七八九十]{1,3})个(?=(?:rs[-_‑–—]?)?(?:485)?(?:modbus(?:rtu)?)?(?:采集)?(?:从站|节点|从机|站点))/gi,'$1台')
    .replace(/[一二两三四五六七八九十]{1,3}(?=台|块|套)/g,n=>n==='一'?n:asNumber(n))
    .replace(/(改为|改成|缩为|只保留|只剩)一台/g,(_,verb)=>verb+'1台')
    .replace(/(?<!i2c|寄存器|设备|从站|节点)地址(?!0x)(?=(?:范围|分别|依次|列表|设置为|为|是|:|=|改为|改成)*\d)/gi,'站号')
    .replace(/(?<![\d.])(\d+(?:-|—|–|~|至|到)\d+)号(?:从站|站点|节点|站)?/g,'站号$1')
    .replace(/(?:从站|节点)(\d{1,3})(?=[,、。]|$)/g,'站号$1')
  t=nodeList(reviseNodes(t,prior,issues),add,issues)
  if(/(?:站号|从站地址|设备地址|节点地址|站址|站地址|slaveid|modbusid|从站id)(?:为|改为|:|=)?(?:0x|[+-]?\d+(?:[.~至到–—-]|或者|或)\d+)/i.test(t.replace(/([+-]?\d+)\.0+(?=,|。|$)/g,'$1')))issues.add('站号只支持单个 1–247 之间的十进制整数。')
  t=t.replace(/(?:设备号|站点编号|modbus(?:rtu)?id|(?<![a-z])id|从站(?:地址|编号|号|id)|设备(?:地址|编号|id)|节点(?:地址|编号|号)|站号|站址|站地址|slaveid|modbus(?:rtu)?地址|(?<!i2c|寄存器)地址(?!0x))(?:调到|改成|改为|改到|设成|设为|调整为|设置为|设置成|是|为|用|[:=#])?([+-]?\d+(?:\.\d+)?)/gi,(_,n)=>add('station',Number(n)))
    .replace(/(?<![\d.])(\d+)号(?:从站|站点|节点|站)/g,(_,n)=>add('station',Number(n)))
    .replace(/(?:波特率|串口速率|通信速率|通讯速率)(?:调到|改为|改成|改到|调整为|设置为|设成|设为|是|为|用|[:=])?([+-]?\d+(?:\.\d+)?)(k)?(?:bps|波特|baud|bit\/s)?/gi,(_,n,k)=>add('baud',Number(n)*(k?1000:1)))
    .replace(/(?<![\d.])([+-]?\d+(?:\.\d+)?)(k)?(?:bps|波特(?:率)?|baud|bit\/s)/gi,(_,n,k)=>add('baud',Number(n)*(k?1000:1)))
    .replace(/(?<![\d.])(\d{4,6})(?![\d.]|元|秒|分|小时|天|块|片|个|张|套|路|毫|m|v|s|[×*x]|欧|Ω)/gi,(m,n,i,s)=>/[a-z\d]$/i.test(s.slice(0,i).replace(/(?:rs[-_]?485|modbus(?:rtu)?|rtu)$/i,''))?m:add('baud',Number(n)))
  if(/(?:站号|设备地址|从站地址|站址|波特率|速率|节点编号|站点编号|设备号)(?!不变|保持|轮询|读取|查询|区分|访问|依次|分别|顺序|接入)|(?:站号|地址|速率)范围|(?:轮询|波特)频率|千波特/.test(t))issues.add('请提供单个十进制站号和波特率。')
  t=t.replace(/([5-9])[-,]?([NEOMS])[-,]?([0123])/gi,(_,a,b,c)=>add('framing',a+b.toUpperCase()+c))
    .replace(/无奇偶校验|无校验|不校验|不做校验/g,()=>add('framing','8N2'))
    .replace(/(?<!奇)偶(?:数)?校验/g,()=>add('framing','8E1'))
    .replace(/(?:8|八)(?:个)?(?:位数据|数据位)/g,'')
    .replace(/([12一两二双单])(?:个|位)?停止位/g,(_,digit)=>add('framing',/[1一单]/.test(digit)?'8E1':'8N2'))
  if(/校验|停止位|数据位|[5-9][a-z]\d/i.test(t.replace(/DS18B20|ESP32-?C3|I2C|MCP3204|24LC\d+/gi,'')))issues.add('串口格式支持 8E1 或 8N2。')
  t=t.replace(/(?<![\d.])(?:120(?:Ω|欧姆?|r))(?![a-z])/gi,'匹配阻值')
    .replace(/(?:不装|不加|不要|不用|不带|没有|无|无需|不焊|不接|不做|免装)(?:匹配阻值)?(?:终端|端接)(?:匹配阻值)?(?:匹配)?(?:电阻|电阻器|阻值|跳线)?|中间(?:节点|站点|站)/g,()=>add('termination','none'))
    .replace(/(?:匹配阻值)?(?:跳线|跳帽|可选|可切换|可配置|可插拔|可开关)(?:选择|控制|式|启用|使能|接入|的)*(?:匹配阻值)?(?:终端|端接)(?:匹配阻值)?(?:电阻)?|(?:匹配阻值)?(?:终端|端接)(?:匹配阻值)?(?:电阻)?(?:用|采用|使用|通过|带|加|用一个|做成)?(?:跳线|跳帽|可选|可切换|可配置|可插拔|可开关)/g,()=>add('termination','jumper'))
    .replace(/(?:固定|焊死|常接|永久|直接接入)(?:匹配阻值)?(?:终端|端接)(?:匹配阻值)?(?:电阻)?|(?:匹配阻值)?(?:终端|端接)(?:电阻)?(?:用|为|使用|采用|做成)?(?:固定|焊死|常接|永久)(?:匹配阻值)?/g,()=>add('termination','end'))
    .replace(/(?:匹配阻值)(?:终端|端接)(?:电阻)?|(?:终端|端接)(?:电阻)?(?:为|用|采用|:)?匹配阻值/g,()=>add('termination','jumper'))
  if(/匹配阻值|[0-9](?:Ω|欧姆?)|(?:终端|端接)(?:电阻)?(?:用|为|:)?\d|终端偏置|终端电阻常闭|跳帽|跳线/.test(t))issues.add('支持跳线选择 120 Ω、固定 120 Ω 或不装终端。')
  return t.replace(/(?:[二两2]线(?:制)?|半双工|差分)*(?:rs[-_‑–—]?485|485(?=总线|从站|接口|通讯|通信|采集|节点|主站|主机|从机|口|测温|温湿度|协议|模块)|modbus(?:[-_/]?rtu)?)(?:[二两2]线(?:制)?|半双工|差分|串口|总线|通讯|通信|协议|接口)*/gi,',')
    .replace(/rtu(?:协议)?|[二两2]线(?:制)?半双工|(?:功能码|fc)0?4(?!\d)/gi,',')
}
