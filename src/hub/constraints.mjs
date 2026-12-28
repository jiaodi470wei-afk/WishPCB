// Bind explicit electrical constraints and editing verbs to their subject.
// An unresolved safety or scope condition must never turn into a default.
const buses=/RS(?:485|422|232)|CAN|UART|TTL|P\d+|J1\d|第\d+(?:路|口)/g
const kind=s=>s==='CAN'?'can':s==='TTL'||s==='UART'?'uart':s.replace(/^RS/,'')
const terminal='(?:端接|终接|终端)(?:电阻|跳帽)?'
const noTerm='(?:不需要|不应|不得|不能|不允许|无须|不必|不要|禁止|无需|取消|去除|移除|去掉|不加|不放|不焊|不设|不安装|不装|不用|不接|不提供|不配|不带|不留|没有|禁用|无)'
const negate=new RegExp(noTerm+'(?:再|有|任何|所有|全部|每个|各口|板上|板载|加装|安装|保留|使用|设置|接入|装|焊|配|放|带|加|跳帽|可选|120Ω|的){0,7}'+terminal,'g')
const negativeTail=new RegExp('(?:板载)?(?:120Ω)?'+terminal+'(?:均|都|全部|一律)?(?:要|应|须)?(?:拆掉|去掉|取消|移除|去除|禁用|不要|不加|不设|不焊|不装|不接|不用|不需要|不要接入)(?=$|、)','g')
const terminationMove=new RegExp('^((?:去掉|取消|不装|不需要|不要|移除|禁用))((?:RS(?:485|422|232)|经典CAN|CAN|P[1-4]|J1[1-4])(?:[和与、及]P[1-4]){0,3})(?:的|这)?(?:[1-4两二]个)?(?:板载)?'+terminal+'$')
const timing='请明确串口速率和帧格式。本板支持 8N1、8N2、8E1 和 8O1。'
const removal='要删除接口，请写明完整端口号，例如“移除 P2”。不能把删除发送线、接收功能或端接当作删除整个口。'
const del='(?:删除|删掉|删去|移除|去掉|取消|撤掉|不要|不再需要|不再要|不需要|无需|不用)'
const identifier='(?:(P[1-9]|第[1-9](?:路|口))(?:的)?)?'
const single=new RegExp('^(?:请|只|再|请帮我)?'+del+'(全部|所有|[1-9]路)?'+identifier+
  '(?:经典)?(RS(?:485|422|232)|CAN|TTL|UART)?(?:总线)?(?:串口|端口|接口|口)?$')
const multi=/^(?:(?:请)?(?:把|将|让|给))?(P[1-9](?:[、和与及]P[1-9]){1,3})(?:口)?(?:的)?(?:速率|波特率|帧格式|字符格式)?(?:都|均|统一|一起|同时)?(?:改为|改成|改到|设为|设成|用|为|采用)(\d{4,6}(?:、?8[NEO][12])?|8[NEO][12])$/
const repeated=new RegExp('^(?:请|只)?'+del+'(P[1-9](?:[、和与及]P[1-9]){1,3})(?:口|接口|端口)?$')
const backwards=new RegExp('^(P[1-9])(?:口)?'+del+'((?:经典)?(?:RS(?:485|422|232)|CAN|UART|TTL)?(?:接口|口)?)$')

export function clauses(text,issues,revision){
  const formatted=text
    .replace(/([5-9])[-_](N|E|O|M|S)[-_]([12])/g,'$1$2$3')
    .replace(/([0-9]+(?:\.[0-9]+)?)兆(?:波特|BAUD|BPS|BIT\/S)/g,'$1MBAUD')
    .replace(/(?:IO|I\/O|GPIO|逻辑口)(?:的)?(?:口)?(?:电压|电平)(?=(?:为|是|设为)?[\d.]+V)/g,'电平')
    .replace(/(\d+)套(?:独立的?|不同的?)?(?=(?:经典)?CAN|RS(?:485|232|422))/g,'$1路')
    .replace(/(\d+)(?:OHMS?|R)(?=端接|终接|终端|电阻|双绞线|跳帽|[,;。、]|$)/g,'$1Ω')
  if(/(?:[5-79五六七九]个?位数据|[五六七九]个?数据位|[5-79]BIT数据|[零一二三四五六七八九十]兆波特|[0-9]兆(?!字节))/.test(formatted))
    issues.add(timing)
  if(/(?:不能|禁止|不可|不许|不得|不允许)(?:与|和|跟)?(?:USB|主机|电脑|计算机|PC|总线|目标板)?(?:侧|端)?共地|(?:地线|GND|地)(?:之间)?(?:不得|不能|不要|禁止|不允许|不可|必须|需要|要|需)?(?:相连|相接|互连|短接|连通|分开|分离|隔开|断开|保持独立)/.test(
    formatted.replace(/(?:地线|GND|地)(?:必须|要|需|需要)?(?:相连|相接|互连|短接|连通)/g,'')))
    issues.add('板上 USB、主控和信号端口共地。不能满足电源地或信号地分离的要求。')
  if(/(?:给|为|向)(?:对端|外设|目标板|设备|传感器)(?:提供|输出|供给)?(?:电源|供电|送电|[0-9.]+V)|(?:额外|对外|向外|向外设|提供|需要|带)?输出(?:一路|一组|1路|1组)?[0-9.]+V(?:电源|供电)|(?:USB|主板|调试板)(?:为|向|给)外设/.test(formatted))
    issues.add('不能使用调试板给外部设备供电。')
  if(/(?:ESD|静电|瞬态)(?:防护|保护要求)|专用防护|系统级防护|防浪涌/.test(formatted))
    issues.add('仅 USB 与 CAN 配有专用 ESD 器件，其他端口及系统防护等级尚未验证。')
  if(/(?:永远|永久|始终|全程|物理|硬件)(?:禁止|不能|不许|不得|绝不|不允许|不)(?:发|驱动)|(?:永久|永远)(?:监听|只听|只读)|只(?:接收|收|监听|听)(?:不|禁止)(?:发|驱动)/.test(formatted))
    issues.add('调试板支持上电禁发及许可撤销，不能承诺永久只收或物理断开发送路径。')
  if(/开漏|开集电极|单线(?:制)?半双工|反相(?:逻辑|串口|电平|TTL|UART)|(?:TTL|UART|串口)(?:使用|采用|要|需)?反相/.test(formatted))
    issues.add('TTL 仅支持独立 TX 和 RX 的非反相推挽串口。')
  if(/(?:TX|RX|发射脚|发送脚|接收脚|发送端|接收端|TTL|UART)(?:口|脚|端|引脚|的)?(?:必须|需|要|只能|只可|只能是|仅|要求)?(?:为)?(?:输出|输入)(?:电压|电平)?(?:是|为|必须是|只能是|只能为|仅为|只用|只接|到)?[0-9.]+V/.test(formatted))
    issues.add('不能独立设置 TX 与 RX 电压。请在 TTL 口写明共同电平或采用目标板参考。')
  return formatted.split(/([,;。])/).map(raw=>{
    let s=raw.replace(terminationMove,'$2不装终端电阻').replace(negativeTail,'不装终端电阻').replace(negate,'不装终端电阻')
    if(/^(?:整板|全板|全部|所有|各口|每口|所有差分口)?(?:统一|都|均)?(?:可选|跳帽|板载)?(?:终接|端接|终端)(?:电阻)?(?:改为|设为|为|用|选|可选)?120Ω(?:电阻)?$/.test(s))s='120Ω终端电阻'
    s=s.replace(/((?:未许可|未获许可|未授权|失联|复位|刚上电|确认前|按键前)(?:时|后|状态下)?)(?:禁止|不允许|不能|不得)发送/g,'$1不发送')
    if(/(?:不能|不允许|禁止|不得|拒绝)(?:支持|使用|输入|输出|接入)?[0-9.]+V|(?:自带|板载|本板输出|板上产生)(?:[0-9.]+V)?(?:V?REF|参考)/.test(s))
      issues.add('请正向指定每个逻辑口的电平。参考电源须由对端提供。')
    if(/(?:发送端|发送侧|发射端|发射侧|输出端|TX端?|Y[\/、]?Z).{0,9}(?:[0-9]Ω|终端电阻|端接电阻)|(?:固定|直焊|焊死|永久接入).{0,6}(?:[0-9]Ω|终端电阻|端接电阻)/.test(s))
      issues.add('仅支持跳帽选择端接。RS-422 只在接收侧提供端接。')
    if(/(?:[0-9]Ω|端接|终端电阻|终接)/.test(s)&&/(?:不准|禁止|不得|不许|没有|无需|不能|不想|不要|不接|不装|不加|不需要)(?!终端电阻)/.test(s.replaceAll('不装终端电阻','')))
      issues.add('无法确定端接是否装配，请按口写明不装端接或可选阻值。')
    if(/^(?:未许可|未授权|失联|上电|复位|撤销许可|没有许可|按键确认前|未按键)/.test(s)===false&&
      /(?:禁止|不允许|不得|不能)(?:主动)?(?:发帧|发送|发数据)/.test(s))
      issues.add('请区分上电禁发与永久禁止发送，后者超出本板能力。')
    if(revision&&/P[0-9]+.*(?:不需要|不要|无需)CAN-?FD/.test(s))issues.add('当前只支持经典 CAN，请明确保留或移除该端口。')
    s=s.replace(/(?:不需要|不要|无需|不用)(?:支持)?CAN-?FD/g,'')
    if(!revision)return s
    const group=s.match(multi),remove=s.match(repeated)
    if(group||remove){
      const names=(group??remove)[1].split(/[、和与及]/)
      if(new Set(names).size!==names.length)issues.add('同一端口重复列出。')
      return names.map(id=>group?id+'改为'+group[2]:'移除'+id).join(',')
    }
    return s.replace(backwards,'移除$1$2')
  }).join('')
}

// Defer all deletions until every P number has been resolved against the
// original array. Never re-index an unrelated port halfway through a request.
export function collectRemoval(line,prior,removed,issues){
  const match=line.match(single)
  if(!match||!match[2]&&!match[3])return false
  const [,count,tag,signal]=match
  if(count&&tag){issues.add(removal);return true}
  const peers=prior.links.flatMap((e,i)=>!signal||kind(signal)===e.type?[i]:[])
  let targets=peers
  if(tag){
    if(/^第/.test(tag)&&signal&&peers.length>1){issues.add('同类接口有多个，请按父版 P 编号删除。');return true}
    const i=Number(tag.match(/\d+/)[0])-1
    targets=peers.filter(n=>n===i)
  }
  if(!targets.length||!tag&&targets.length>1&&!count||count&&/路/.test(count)&&parseInt(count)!==targets.length)
    issues.add('无法唯一确定要删除的接口。请使用父版 P 编号，或明确写出全部同类口。')
  else for(const i of targets){
    if(removed.has(i))issues.add('同一端口被重复删除。')
    removed.add(i)
  }
  return true
}
export const badRemoval=removal
export const removalVerb=new RegExp(del)

export function validateModes(text,links,issues,out){
  if(!links?.length)return
  if(out.termination===true&&!links.some(e=>/^(?:485|422|can)$/.test(e.type)))
    issues.add('板上没有 485、422 或经典 CAN，无法配置差分端接。')
  for(const m of text.matchAll(/(\d+)个(?:独立的?)?(?:物理|实际|信号)(?:接口|端口|口)/g)){
    if(+m[1]!==links.length)issues.add('明确的信号端口总数与实际接口数不一致。')
  }
  const resolve=label=>{
    if(/^第|^P|^J1/.test(label)){
      const i=Number(label.replace(/^J1/,'').match(/\d+/)?.[0])-1
      return links[i]?.type
    }
    return kind(label)
  }
  const kinds=[...new Set(links.map(e=>e.type).filter(k=>k!=='can'))]
  let preceding
  for(const clause of text.split(/([,;。])/)){
    const list=[...clause.matchAll(buses)]
    for(const m of clause.matchAll(/(?:半|全)双工|(?:[二两四]|(?<![PJ\d])[24])(?:根)?线(?:制|式)?(?!缆)|(?:HALF|FULL)-?DUPLEX/g)){
      const at=m.index,end=at+m[0].length
      const left=list.filter(t=>t.index<at).at(-1),right=list.find(t=>t.index>=end)
      // Prefixes such as “485 9600、全双工 422” belong to the new bus.
      const next=right&&/^(?:的|式|模式|接口|通信|双工|差分|半双工|全双工){0,3}$/.test(clause.slice(end,right.index))
      const label=next?right[0]:left?.[0]??(list.length===1?right?.[0]:null)
      const type=label?resolve(label):kinds.length===1?kinds[0]:preceding
      if(!type){
        issues.add('无法确定双工方向或线制属于哪个信号口，请按 P 编号或制式说明。')
        continue
      }
      const half=/半|HALF/.test(m[0]),full=/全|FULL/.test(m[0])
      if(type==='485'&&(full||/[4四]/.test(m[0]))||type==='422'&&(half||/[2二两]/.test(m[0])))
        issues.add('RS-485 只支持两线半双工，RS-422 只支持两对差分线全双工。')
      if(half&&['232','uart'].includes(type))
        issues.add('RS-232 与 TTL 使用分开的 TX、RX，不能按半双工单线实现。')
    }
    if(list.length)preceding=resolve(list.at(-1)[0])
    if(/^[;。]$/.test(clause))preceding=undefined
  }
}
