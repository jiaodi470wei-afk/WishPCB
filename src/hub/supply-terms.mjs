// Remove the board's power clauses before interpreting UART reference
// voltages. The word “独立” on a target or a port belongs to domainTerms.
const board='(?:(?:本板|板上)?(?:主控|MCU)(?:(?:及|和|与)(?:其余电路|其他电路|外围电路|外围))?|'+
  '本板(?:逻辑)?|主板|整板|主控板|板上逻辑|板上电路|板上系统|板载逻辑|通信板|调试板|联调板)'
const bridge='(?:USB转(?:串口|TTL|UART)(?:桥|芯片)|USB桥(?:芯片)?|通信桥|通讯桥|串口桥(?:芯片)?|桥接芯片|桥芯片)'
const usb='(?:电脑(?:端)?)?USB(?:-?B)?(?:口|线)?(?:的)?(?:5(?:\\.0+)?V|VBUS)?'
const five='(?<![\\d.])5(?:\\.0+)?V'
const outside='(?:外接|外部|外置|外加|外供|另接)'
const mode='(?:'+outside+'|独立|单独)'
const modifier='(?:直流|稳压|限流|电源|输入|的|DC|专用|'+mode+')'
const source=modifier+'{0,6}'+five+modifier+'{0,6}'
const from='(?:由|从|接|用|使用|采用|取自|来自|输入|供电|电源|改为|改用|改成|换成|切换到|独立于USB|的|:|=){0,5}'
const feed='(?:专供|供给|供电给|供|给|为)'
const switchBack='(?:恢复(?:为|成)?|切换回|切回|改回|改为|换回|换成|改用|回到|重新用)'
const remove='(?:取消|移除|去掉|不要|不用|不再用|不需要|无需)'
const cable='(?:单线|一线|1线|一根线|1根线|一条线|1条线)'
const topology='外接稳压限流 5 V 只供本板逻辑及外围，USB 只供通信桥，两路必须共地。'
const full=(pattern)=>new RegExp(pattern,'g')
const change='('+board+'(?:供电|电源)?)(?:从|由)'
const changeTo='(?:供电|取电)?(?:改用|改为|换成|切换到|改成)'
const fromUsb=full(change+usb+changeTo+'(?='+outside+')')
const toUsb=full(change+outside+source+changeTo+'(?='+usb+')')
const bridgePower=full(usb+'(?:只|仅)?(?:负责)?'+feed+bridge+'(?:供电|提供电源|(?=[,;。]|$))|'+bridge+'(?:只|仅)?(?:由|用|接|从)'+usb+'(?:取电|供电)')
const consumes=full('(?:'+usb+'(?:只|仅)(?:负责|用于|用来|走|作|做)?(?:通信|通讯|数据(?:传输)?|传输数据|传数据)|'+
  usb+'不(?:给|向|为)'+board+'供电|'+board+'不(?:由|从|用)'+usb+'(?:供电|取电))')
const detached='(?:(?:拔掉|拔下|拔出|断开|移除)USB(?:线|连接)?|USB(?:线)?(?:拔掉|拔出|断开|断电|掉电)|拔线)(?:以?后|时)?'
const hold=full(detached+',?'+board+'?(?:必须|需要|要|应|仍然|仍|还|继续|保持|也){0,4}(?:供电|上电|有电|运行|工作|(?:不能|不|不可)(?:掉电|断电))')
const feedsBoard='(?:供|供给|专供|供电给)'+board+'|(?:给|为)'+board+'(?=供电|提供电源|提供5V|(?:和|与|及)(?:通信桥|桥)供电)'
const single=new RegExp(usb+'(?:'+cable+')?(?:供电|取电)|'+usb+'(?:也|还|可以|能|都能)?(?:'+feedsBoard+')|'+
  'USB(?:5V|VBUS)接'+board+'|USB(?:和|与)'+board+'共用(?:5V)?电源|由电脑供电|'+
  switchBack+'(?:'+usb+cable+'|'+cable+'USB)|'+cable+'供电|'+
  '(?:'+board+from+'|(?:供电|电源)'+switchBack+')'+usb+'(?=[,;。]|$)')
const cancel=full(remove+outside+'(?:稳压|限流|直流){0,3}(?:'+five+'(?:电源|供电|输入)?|电源|供电|输入)(?!TTL|UART|电平|参考|目标板)')
const notSignal='(?!TTL|UART|电平|参考|逻辑口|目标板)'
const connected=full('(?:'+board+from+source+'(?:取电|供电)?|'+source+feed+board+'(?:取电|供电)?)'+notSignal)
const alone=new RegExp('^'+from+source+'(?:供电|取电)?$')
const external=new RegExp(mode)
const offboard=new RegExp(outside)
// “调试板外接 5 V TTL” is a signal connection, not a power input.
const powerInput=outside+'(?=直流|稳压|限流|DC|电源|供电|取电|输入|独立供电|[\\d.]+V'+notSignal+')'
const incomplete=new RegExp('(?<!与|和|跟)'+board+from+'(?:'+powerInput+'|(?:独立|单独)(?:电源|供电|取电|输入))|'+outside+'(?:电源|供电|取电)'+feed+board)
const unresolved=new RegExp(outside+'(?:直流|稳压|限流|DC){0,3}(?:供电|电源|[\\d.]+V(?:输入|电源|供电))')
const peer='(?:目标板|被测板|对端|外板|设备端)'
const wrongRail=new RegExp(bridge+'(?:也|必须|还|同样|要求|需要){0,2}'+from+powerInput+'|'+outside+source+'(?:只|仅)?'+feed+bridge+'|'+board+'不供电|'+
  peer+feed+board+'供电|'+board+'(?:供电|电源)?(?:由|用|从|经|接)'+peer+'(?:提供|供电|取电|输入)|'+peer+'经'+board+'(?:供电|取电)|'+
  usb+'(?:只|仅)?'+feed+bridge+'(?:和|与|、|及)'+board+'供电')
const target=/(?:目标板|被测板|对端|外板|设备端|外设|P[1-4]|J1[1-4]|REF|参考电源)/
const unsupportedPower=/充电|混电|混供|电源混接|双电源切换|自动(?:切换|择优|选源|选电)|电源(?:切换|选择|互备|并联|并接|冗余|合并|备份|主备)|主备电源|无缝(?:切换|供电)|备用电源|OR-?ING|理想二极管|不间断供电|电源MUX|压差|压降|地(?:线)?(?:分开|隔开|不相连|不连接|独立)|分地|非共地|浮地|交流5V|5V交流/
const parallel=/(?:USB|外部|外接)[^,;。]{0,14}(?:与|和|或|\+|、)(?:USB|外接|外部)[^,;。]{0,12}(?:共同|同时|互为备用|并联|并接|任选|轮流|一起|都能|均可|都可|混合|混接|切换|二选一)/
const offline=new RegExp('(?:'+detached+'|脱机|离线|断联后|掉线后)[^。;]{0,28}(?:记录|保存|存储|保留数据|缓存报文|保持发送许可|(?:继续|自动|仍然|仍能|独立)(?:收发|接收|发送|采集)|采集数据|写入|(?:供电|运行|工作)(?:至少)?[0-9一二三四五六七八九十两]+(?:分钟|小时|天))')
const noVbus=new RegExp('(?:'+usb+'|VBUS|'+bridge+')(?:完全|绝对)?(?:不供电|不取电|只接D|只接数据线|不能供电|不需要供电|不给电|不带电)|不接VBUS|'+
  '(?:不要|不用|禁止|不允许)'+usb+feed+bridge+'|'+usb+'不'+feed+bridge)

export function supplyTerms(raw,issues,{isRevision,prior}={}){
  const previous=prior?.requirements?.external5V??prior?.hub?.external5V
  let independent=false,shared=false,separate=false
  // In an explicit “从 A 改为 B” edit A is the old rail, not a second requirement.
  const only=raw.replace(fromUsb,'$1用').replace(toUsb,'$1改为')
    .replace(/(?:无需|不用|不要|不需要|不支持|不做|不要求|不)(?:电源)?(?:自动切换|充电|混电|混供|并联|离线记录)/g,',')
  if(wrongRail.test(only)||unsupportedPower.test(only)||parallel.test(only))issues.add(topology)
  if(offline.test(only)||noVbus.test(only))
    issues.add('USB 仍需给通信桥供电。断开后只能维持主板上电，不能离线记录或继续发送。')
  const split=()=>{separate=true;return ','}
  // Both boards feed the bridge from USB. Only “USB 只供桥” implies a second supply.
  let text=only.replace(bridgePower,clause=>/只|仅/.test(clause)?split():',')
    .replace(consumes,split).replace(hold,split)
    .replace(cancel,()=>{shared=true;return ','})
  // Leave USB clauses intact for domainTerms to catch requests to power a target.
  shared||=single.test(text)
  text=text.split(/([,;。])/).map(chunk=>{
    const take=(part,index,line)=>{
      if(!external.test(part)&&!(separate&&/稳压|供电|取电/.test(part)))return part
      if(target.test(line.slice(0,index)))return part
      if(/(?:不要|不让|不用|无需|不能|不应|不)$/.test(line.slice(0,index))){
        issues.add(topology)
        return part
      }
      independent=true
      return ','
    }
    if(alone.test(chunk)&&offboard.test(chunk)&&/稳压|限流|供电|取电|输入|电源/.test(chunk))
      return take(chunk,0,chunk)
    return chunk.replace(connected,take)
  }).join('')
  if(incomplete.test(text)||text.split(/[,;。]/).some(part=>unresolved.test(part)&&!target.test(part)))
    issues.add('请明确本板电源的来源和电压。'+topology)
  if(shared&&(independent||separate))issues.add('整板由 USB 供电与主板用外接电源的要求冲突。')
  if(separate&&!independent&&!previous)issues.add('USB 只供通信桥时，请明确主板外接稳压限流 5 V。')
  return {text,...(independent?{external5V:true}:shared&&isRevision?{external5V:false}:{})}
}
