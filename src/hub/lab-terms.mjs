// User-facing endpoint names and physical restrictions from bench notes.
// Keep these separate from component choice. A PLC or a printer on its own
// never denotes a protocol, a UART voltage, or the number of transceivers.
export function beforeCounts(s){
  // “485、232、422，三路都…” describes the set, not three 422 ports.
  return s.replace(/[,、]([2-4]路(?:都|均))/g,(match,total,at)=>
    [...s.slice(0,at).matchAll(/(?:RS)?(?:485|422|232)(?!\d)|TTL|UART|CAN/g)].length>1?';'+total:match)
}
export function interfaceTerms(s){
  const explicitUart=/(?:TTL|UART)/.test(s)
  return s.replace(/USBTO(?=(?:(?:GALVANICALLY)?ISOLATED|隔离)?(?:CAN|RS(?:485|232|422)|UART|TTL))/g,'USB转')
    .replace(/USB(?:接口|口)(?=转|接|连|到)/g,'USB')
    .replace(/(?:普通|传统)串口(?:[,、])?(?:为|是|采用|走)?(?=RS(?:485|422|232)|TTL|UART)/g,'')
    .replace(/(?:普通|传统)串口[,、]?(?:用|为|是|采用)?(\d+(?:\.\d+)?V)(?!供电|电源)/g,explicitUart?',电平$1':'TTL$1')
    .replace(/(\d+(?:\.\d+)?V)(?:的)?普通串口/g,'$1TTL')
    .replace(/(TTL|UART)[,;、]?1路(\d+(?:\.\d+)?V)[,、]?(?:另|另外)?1路(\d+(?:\.\d+)?V)(?:[,、]?(?:另|另外)?1路(\d+(?:\.\d+)?V))?/g,
      (_,name,a,b,c)=>name+'分别'+[a,b,c].filter(Boolean).join('和'))
    .replace(/第(\d+)个(?:端口|接口|口|通道)/g,'第$1口')
    .replace(/(?:\.(?=\d+LAYERS?)|(?<=LAYERS?)\.|(?<=[0-9])\.(?=UPTO|MAX))/g,',')
    .replace(/(\d+)-?LAYERS?(?:PCB)?/g,'$1层')
    .replace(/(?:UPTO|MAX(?:IMUM)?)(?=\d+(?:MM|CM)?[X*×]\d)/g,'不超过')
    .replace(/(?<!NO|NON-?)(?:GALVANICALLY)?ISOLAT(?:ED|ION)/g,'隔离')
    .replace(/(?:HALF-?DUPLEX|半双工的)/g,'半双工')
    .replace(/(?:FULL-?DUPLEX|全双工的)/g,'全双工')
    .replace(/(?:THREE-?STATE|TRI-?STATE|HI(?:GH)?-?Z)(?![A-Z])/g,'高阻')
    .replace(/(?:TX|发送(?:引脚|管脚|脚|端|线|口|输出)?)(?:要求|需要|必须|保持|要|应|须|为|默认|处于|进入|要处于|是|自动|呈|变成|立即|马上|立刻){0,3}(?:悬空|浮空|高阻态|不驱动(?:对端|目标板?|总线)?|不再驱动|不能驱动(?:对端|目标板?|总线)?|不许驱动|不得驱动|停止驱动)/g,'TX高阻')
    .replace(/(?:不得|不能|不许|不再|停止|禁止)驱动(?:目标板?|对端)?(?:的)?(?:TX|发送脚|发送端)/g,'TX高阻')
    .replace(/(不接|不装|不需要|不用|无需|不要|去掉|取消|无)(?:任何|全部|所有)?(?:差分|总线)?端接(?:电阻)?/g,'$1终端电阻')
    .replace(/(?:都要|都需|都需要|各有|均需)(?:有|带)?独立(?:指示灯|指示|灯)(?!控制)/g,'每口活动灯')
    .replace(/(?:收发|通信|通讯)灯(?=各自|每口|独立|[,;。]|$)/g,'活动灯')
    .replace(/(?:要有|需要|要)?各自的活动灯/g,'独立活动灯')
    .replace(/(?:端接|终端)(?:电阻)?(?:可以|要|可|支持|用|能)?跳帽(?:接入|切换|选通|选择|跳选)?/g,'跳帽终端')
    .replace(/(不要|不装|不需要|不用|不留|无需|取消|去掉|移除|无)跳帽(?:120Ω)?端接/g,'$1跳帽终端')
}

const linkName='(?:RS(?:485|422|232)|CAN|TTL|UART)'
// A short marking is printed next to the protocol. The unambiguous P number
// remains the physical identity even if two roles share the same abbreviation.
const roleTags={PLC:'PLC',HMI:'HMI',打印机:'PRN',扫码枪:'SCAN',条码枪:'SCAN',串口屏:'LCD',触摸屏:'TOUCH',
  控制器:'CTRL',读头:'HEAD',主机板:'HOST',显示器:'DISP',驱动器:'DRV',仪表:'MTR',电子秤:'SCL',
  定位模块:'GNSS',导航模块:'NAV',无线模块:'RF',工控机:'IPC'}
export const peerNames=Object.keys(roleTags)
export const numbered='[甲乙丙丁ABC](?:端|设备|模块|机|口)'
const named='(?:'+Object.keys(roleTags).join('|')+'|'+numbered+')'
export const peerTag=e=>Object.hasOwn(roleTags,e?.peer)?roleTags[e.peer]:undefined
export const peerLabel=e=>e?.peer?' · '+e.peer:''
const portType=token=>token==='CAN'?'can':token.startsWith('RS')?token.slice(2):'uart'
const endpointNumber=String.raw`(?:\d{4,6}|\d+(?:\.\d+)?[KM](?!M)|8[ENO][12])`
const group='('+named+'(?:[和与及、]'+named+'){1,3})'
const splitNames=list=>list.split(/[和与及、]/)
const groupedSetting=new RegExp(group+'(?:的)?(?:波特率|速率|串口)?(?:都|均|一起|统一|全部)?(?:改到|改成|改为|提到|改用|调整到|用|跑|为|是|使用|设为|设成|设置为|:|=)('+endpointNumber+'(?:[,、]?8[ENO][12])?)(?=[,;。、和与及]|$)','g')
function expandNames(text){
  // Make explicit per-device clauses before considering a global serial rate.
  return text.replace(groupedSetting,(_,list,value)=>splitNames(list).map(k=>k+'跑'+value).join(','))
    .replace(new RegExp(group+'各(?:接|用|走)?1(?:路|个)('+linkName+')','g'),
      (_,list,type)=>splitNames(list).map(k=>k+'接'+type).join(','))
    .replace(new RegExp('('+named+')(?:各)?1(?:路|个)(?='+linkName+')','g'),'$1接')
}
export function namedRevision(text,old,issues,bound=new Set()){
  if(!old)return text
  const action='(?:的)?(?:波特率|速率|串口|口|端口|接口|跑|接|走|改|用|变|提速|降速|调|设|换|保留|锁定|锁住|位置|保持|不动|不变|固定|发送|接收|[0-9]|[、和与及,;。]|$)'
  const pattern=new RegExp('(^|[,;。、]|把|让|将|给|对|锁定|保留|固定|锁住|换掉|去掉|删除|移除|和|与|及)('+named+')(?:的?(?:RS)?(485|232|422|CAN|TTL|UART))?(?='+action+')','g')
  return expandNames(text).replace(pattern,(full,sep,name,bus,at,whole)=>{
    const index=old.links.findIndex(e=>e.peer===name)
    if(index<0){
      if(bus||/给|去掉|换掉|把|将|锁|保留|固定|删除|移除/.test(sep)||old.links.some(e=>e.peer))
        issues.add('父版没有名为 '+name+' 的端口，请使用实际的 P 编号。')
      return full
    }
    if(bus&&old.links[index].type!==portType(/^\d/.test(bus)?'RS'+bus:bus))
      issues.add(name+' 的接口类型与父版不符，请检查设备名和 P 编号。')
    bound.add(index)
    const following=whole.slice(at+full.length)
    return sep+'P'+(index+1)+(/^\d/.test(following)?'跑':'')
  })
}
const relation='(?:的|是|走|通过|要用|使用|采用|用|为|接|接入|:|=)'
const namedSetting=new RegExp('(^|[,;。、])('+named+')(?:这边|那边|端|口)?(?:的)?(?:速率|波特率|串口)?(?:为|是|用|跑|要|设为|使用|设成|都是|均为|:|=)?(?=(?:\\d{4,6}|\\d+(?:\\.\\d+)?[KM](?!M)|8[ENO][12]))','g')
export function byEndpoint(text,prior,issues,bindings,aliases){
  if(prior||!new RegExp(named).test(text))return text
  text=expandNames(text)
    .replace(new RegExp('[和与及](?='+named+'(?:串口|波特率|速率)?(?:用|跑|为|设为|设成)?'+endpointNumber+')','g'),',')
    .replace(new RegExp('([,;。、])('+named+')(?:的)('+linkName+'|485|422|232)[、,]?(?=(?:用|跑|为|设为|设成)?'+endpointNumber+')','g'),
      (full,sep,name,protocol,at,whole)=>{
        const prev=whole.slice(0,at)
        const earlier=prev.match(new RegExp(name+relation+'(?:1路|1个|一对|1对)?(?:经典|半双工|全双工)?('+linkName+')'))
        if(!earlier)return full
        if(portType(earlier[1])!==portType(/^\d/.test(protocol)?'RS'+protocol:protocol))
          issues.add(name+' 的速率与先前给出的接口类型不一致。')
        return sep+name
      })
  const ports=[...text.matchAll(new RegExp(linkName,'g'))]
  const matches=new Map()
  let repeated=false
  for(const [i,p] of ports.entries()){
    const before=text.slice(0,p.index),after=text.slice(p.index+p[0].length)
    if(/(?:[2-9](?:路|条|个|口)|双)(?:独立|半双工|全双工|经典)?$/.test(before))repeated=true
    const left=before.match(new RegExp('('+named+')'+relation+'(?:1路|1个|一对|1对)?(?:经典|半双工|全双工)?$'))
    const right=after.match(new RegExp('^(?:接口)?(?:的|接|连到|连接|用于|给|到)('+named+')'))
    for(const m of [left,right])if(m){
      const a=matches.get(m[1])??new Set()
      a.add(i+1);matches.set(m[1],a)
    }
  }
  if(!repeated&&bindings)for(const [name,indexes] of matches){
    if(indexes.size!==1){
      issues.add(name+' 被分配到多个端口，请区分对端设备或使用端口号。')
      continue
    }
    const index=[...indexes][0]-1
    aliases?.set(name,index)
    if(!Object.hasOwn(roleTags,name))continue
    if(bindings.has(index)&&bindings.get(index).peer!==name)
      issues.add('同一接口出现两个设备名，请分别说明各设备接哪个端口。')
    bindings.set(index,{peer:name,type:portType(ports[index][0])})
  }
  return text.replace(namedSetting,(full,sep,device)=>{
    const found=matches.get(device)
    if(!found){
      issues.add('没有找到 '+device+' 对应的接口，请按 P 编号指定。')
      return full
    }
    if(repeated||found.size!==1){
      issues.add(device+' 对应多个可能的接口，请按 P1、P2 等端口号分别写速率。')
      return full
    }
    return sep+'P'+[...found][0]+'跑'
  })
}

export function edgeOrder(text,issues){
  const positions=[...text.matchAll(new RegExp('(左侧|左边|最左|居左|中间|居中|右边|右侧|最右|居右)(?:为|是|给|放|留|装|要|接|安排|用|设置|有|走|:|各|\\d+路|\\d+个|独立|经典|半双工|全双工|外部参考|参考电平|[\\d.]+V){0,7}'+linkName,'g'))]
  if(!positions.length)return false
  const ranks=positions.map(m=>/左/.test(m[1])?0:/右/.test(m[1])?2:1)
  if(ranks.at(0)!==0||ranks.at(-1)!==2||ranks.some((n,i)=>i&&n<ranks[i-1])||
      positions.length!==[...text.matchAll(new RegExp(linkName,'g'))].length){
    issues.add('板边位置约束不完整，请从左到右依次写出各接口。')
    return false
  }
  return true
}

// A separate voltage clause can describe a single UART or explicitly all
// UARTs. Never let an unrelated 5 V supply or an unknown port set the level.
export function detachedLevel(clause,levels){
  const m=clause.match(/^(?:([1-4])(?:个口|个接口|路|口))?(全部|全都|统一|都是|均为|都为|都用|均用|都|均)?(?:逻辑电平|电平)?(?:设为|用|是|为)?(\d+(?:\.\d+)?)V(?:的)?(?:逻辑口|逻辑|逻辑电平|电平)?(?:[,、]\d{4,6}(?:[,、]?8[ENO][12])?)?$/)
  if(m)levels.push({value:+m[3],all:!!m[2],count:m[1]?+m[1]:null})
}

export function explicitGating(text,links,issues){
  const count=links?.filter(e=>e.type==='uart').length??0
  if(!count)return
  if(/(?:TX|发送端?|发送脚)(?:不能|不准|不要|不允许|不得)(?:浮空|悬空)|(?:TX|发送端?)(?:永远|始终|全程|一直)(?:保持)?(?:高电平|强驱动|驱动)/.test(text))
    issues.add('静态电平受目标侧供电、复位与跳帽状态影响，不能保证 TX 在所有情况下持续驱动。')
  const floating=/高阻|三态|悬空|浮空|不驱动|切断驱动/
  if(floating.test(text)){
    if(/(?:每帧|每包|每个字节|停止发送|发送停止|发完|空闲|发送结束|传输完成|发完数据)(?:一帧|数据|后|时|就|要|立刻|立即|自动|变成|让|保持|TX|发送端?){0,6}(?:高阻|三态|悬空|浮空)/.test(text))
      issues.add('TTL 仅在未许可和撤销许可时自动释放发送线，不能按每帧切换。')
    if(/(?:永远|一直|全程|永久|始终)(?:保持|都|处于|让|要|TX|发送端?)*(?:高阻|三态|悬空|浮空)|纯监听|永远不发|永不允许发送/.test(text))
      issues.add('当前电路支持上电只听及撤销许可后释放发送线，不保证永久只收。')
    if(/(?:RX|接收(?:脚|端)?)(?:在|未许可|没授权|未授权|时|上电|默认|必须|保持|要|也|为|处于|自动|应|需)*(?:高阻|三态|悬空|浮空)/.test(text))
      issues.add('高阻控制面向逻辑发送脚，接收端保持工作。')
    if(count>1&&/(?:P\d+|第\d+(?:路|口)|只有|仅|单独)(?:那路|的|口|逻辑|串口|TTL|UART|在|未许可|没授权|未授权|默认|上电|发射端|发送端?|TX|时|要|保持|自动)*(?:高阻|三态|悬空|浮空)|常驱动/.test(text))
      issues.add('逐口配置请另写完整条件，例如“P1 未许可时 TX 高阻，P2 只用跳帽断开 TX”。')
  }
}

export function hardLimits(text,issues){
  if(/(?:P\d+|第\d+(?:路|口)|每(?:个)?(?:接口|路|口)|各(?:个)?(?:接口|路|口))的?(?:单独|独立|分别|分开)(?:发送许可|授权|使能|解锁)|(?:分别|独立|分开|单独)(?:给|对)?(?:每个|各个|各|每)(?:接口|路|口)(?:发送许可|授权|解锁)/.test(text))
    issues.add('各路收发独立，按键和电脑发送许可由所有口共用，不能逐口授权。')
  if(/(?:[2-9]|\d{2,})台(?:使用|采用|走|接|支持|用|通过)RS485/.test(text)&&!/\d+路(?:独立)?RS485/.test(text))
    issues.add('多台设备可以共用 485 总线，请明确需要几路独立 RS-485。')
  if(/(?:独立|多个|分别|不同的?|[2-9]个?)(?:串口号|COM(?:口|端口|号)|USB设备)|每(?:个)?(?:接口|路|口)(?:一个|独立|单独|1个)(?:COM|串口号)|(?:CDC|USB转多串口芯片)/.test(text))
    issues.add('电脑端只有一个串口，通过配套工具按端口号分流，不能枚举多个独立 COM 口。')
  if(/无需|不要|不需要|不用/.test(text))
    text=text.replace(/(?:无需|不要|不需要|不用)(?:使用|用|装)?(?:螺丝端子|螺钉端子|接线端子|凤凰端子|端子排|排母|DB-?9|RJ-?45|直角排针|弯针)/g,',')
  if(/(?:不能|不许|禁止|不要|不装|去掉|无需)(?:有|带|用|留|靠|依靠|设置|使用)?(?:任何|全部|所有|一个|1个)?(?:跳线帽|跳帽|跳线)(?!终端|端接|断开|控制)|(?:无|不要|不需要)(?:BOOT|启动|TX|发送)(?:跳线帽|跳帽)/.test(text))
    issues.add('板上必须保留启动跳帽。逻辑发送也有物理断点。')
  if(/(?:未授权|没授权|失联|撤销许可)(?:时|后)?(?:的)?(?:TX|发送端?)(?:必须|要|应)?(?:常驱动|一直驱动|强驱动)/.test(text)&&/高阻|三态/.test(text))
    issues.add('发送高阻与保持强驱动互相矛盾。')
  if(/(?:时|端|脚|口|要|需|保持|自动|立刻|必须|TX)(?:悬空|浮空)/.test(text)&&!/TX高阻/.test(text))
    issues.add('请明确是未许可时释放逻辑 TX，还是要保持端口永久断开。')
  const mixed=new RegExp('(?:全双工(?:模式)?(?:的|式|接口|通信|通讯)?RS485|半双工(?:模式)?(?:的|式|接口|通信|通讯)?RS422|RS485(?:这路|接口|工作在|接成|要|为|是|支持|使用|采用|配置成|按|需|必须|用|口|总线|[,、:]){0,5}全双工(?!RS422)|RS422(?:这路|接口|工作在|接成|要|为|是|支持|使用|采用|配置成|按|需|必须|用|口|总线|[,、:]){0,5}半双工(?!RS485))')
  if(mixed.test(text))issues.add('这里的 485 是两线半双工，422 是四线全双工。请核对方向和线制。')
  if(/(?:不要|不用|不带|不装|不留|不需要|禁止|取消|移除|删掉|去掉|无需|无)(?:任何|全部|所有|板上|物理)?(?:的)?(?:跳帽|跳线帽|跳线)(?!终端|端接)|(?:终端|端接)(?:电阻)?(?:必须|要求|需要|要|用)?(?:焊死|常接|固定接入|固定不变|固定焊接)|(?:常接|永久接入|焊死|固定接入)(?:的)?120Ω/.test(text))
    issues.add('当前保留启动跳帽与逻辑发送跳帽，只能取消差分终端。固定端接与全板无跳帽尚不支持。')
  if(/螺丝端子|螺钉端子|栅栏端子|接线端子|凤凰端子|可插拔端子|弹簧端子|端子排|端子台|接线柱|香蕉头|DB[-_]?9|RJ[-_]?45|JST[-_]?XH|排母|牛角座|航空插头|BNC|SMA接口|SCREWTERMINAL/.test(text))
    issues.add('信号口支持 2.54 mm 单排直针和 3.5 mm 螺钉端子。请核对其他接头类型。')
  if(/(?<!不)(?:要|需|必须|固定|保留|请|用|接|改为|选择|换成)?(?:90度|直角|弯脚|弯式|侧插|卧式)(?:的)?(?:排针|插针|排母|接头|连接器)|(?:排针|插针|接头)(?:要|做成|使用|改成|用|是|为)?(?:直角|弯脚|卧式|侧插)/.test(text))
    issues.add('排针只支持直插，不支持侧插或卧式。')
  if(/(?<![.\d])\d+(?:\.\d+)?MM(?:针距|间距|排针)|(?:针距|排针间距)(?:为|是|用|:)?\d/.test(text.replaceAll('2.54MM','')))
    issues.add('排针间距为 2.54 mm，其他间距尚未验证。')
}
