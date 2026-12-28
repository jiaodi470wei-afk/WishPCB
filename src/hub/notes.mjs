// Interpret common lab notes only when the physical interface is named or
// a logic-level UART is unambiguous. The planner still checks supported rates,
// levels, resource usage and voltage domains. No part numbers are inferred here.
export function labNotes(text){
  if(/USB/.test(text)&&!/RS(?:485|232|422)|TTL|UART|CAN/.test(text)){
    if(/(?:逻辑)?电平(?:是|为|[:=])?\d+(?:\.\d+)?V|\d+(?:\.\d+)?V(?:逻辑)?电平/.test(text))
      text=text.replace(/(USB(?:转|接|到|连接)(?:\d+路|双|单)?)(?:逻辑)?串口(?!调试)/,'$1TTL')
    // The stated voltages are signal levels, not the USB supply.
    text=text.replace(/([1-9]路)串口(?:分别|依次)(?:对接|匹配|使用|接|为|是)((?:\d+(?:\.\d+)?V[,、和及与]){1,2}\d+(?:\.\d+)?V)(?:的)?(?:逻辑)?(?:电平|调试口|信号)/g,'$1TTL分别$2')
  }
  text=text.replace(/(?<![A-Z\d.])(232|422|485)(?=A[/、]B|通讯口|仪器|串行|波特|[单双]?向|配置|兼容|上|是|为|设|跑|连|均|也|能|线|对端|采集器|终端|一起|速率|一组|那路|这路|各口|各路|通道|:)/g,'RS$1')
    .replace(/([1-9])(?:个|路|支|条)(?:低压|共地|独立|的|外接){1,5}(?=RS(?:485|232|422)|TTL|CAN|UART)/g,'$1路')
    .replace(/(TTL|UART)(\d+(?:\.\d+)?V)(?:逻辑电平|逻辑|电平)?的?串口/g,'$1$2')
    .replace(/(?<!TTL|UART|[\d.])(\d+(?:\.\d+)?V)(?:逻辑电平|逻辑|电平)?的?(?:TTL(?:串口)?|UART|逻辑串口|串口(?!调试))/g,'$1TTL')
    .replace(/(?:一|1)个(?:跑|用|是|要|为)?(\d{4,6})(?:、|,)?(?:另)?(?:一|1)个(?:跑|用|是|要|为)?(\d{4,6})(?!\d)/g,'分别为$1和$2')
    .replace(/([,;。])1路(\d{4,6})[、,]?(8[NEO][12])?[,;]2路(\d{4,6})[、,]?(8[NEO][12])?(?=[,;。]|$)/g,'$1第1路$2$3,第2路$4$5')
    .replace(/(?:波特率)?(?:两边|双方|两口|两个口|2个口|两路|2路|2条接口|2个接口)(?:都|均)(?:为|是|用|要|设为)?(?=\d{4,6})/g,'均为')
    .replace(/(TTL|UART)(?:口)?[,;]?(?:电平和波特率|逻辑电平和速率)(?:分别|依次)(?:为|是)?/g,'$1分别')
    .replace(/(1|2|3)路(?:\1路)(?=RS(?:485|232|422)|TTL|UART|CAN)/g,'$1路')
  // Move a rate written before the port to its usual trailing position.
  // Do not cross a separator, another rate, or a quantity. In particular,
  // "RS485 9600、RS232" must never transfer 9600 to the following port.
  return text.replace(/(^|[连转接看加到用为、,;。和及与+]|[1-9](?:个|路|条|口))((?:独立|经典|半双工|全双工)?)(?:速率|波特率|位速率)?(?:为|是)?((?:\d+(?:\.\d+)?[KM]|\d{4,6})(?:BIT\/S|BPS|BAUD|波特(?:率)?)?)(?:的)?((?:\d+(?:\.\d+)?V)?(?:经典|半双工|全双工)?)(RS(?:485|232|422)|TTL|UART|CAN)(?!FD|XL)/g,
    (_,lead,mode,value,detail,type)=>lead+mode+detail+type+value)
}

// Recognise physical interfaces inside a short natural description. Supply
// voltages and a bare "串口" are deliberately not used as the physical layer.
export function benchWords(text){
  return text
    .replace(/(\d+(?:\.\d+)?V)(?:的)?(?:调试|下载|控制台|逻辑|日志)串口/g,'$1TTL')
    .replace(/(?<!TTL|UART)(?:参考|逻辑)?电平跟随(?:目标板?|对端|外部)(?:供电|电源|电平)?的?(?:逻辑)?串口/g,'TTL外部参考')
    .replace(/串口[,;]?串口(?:逻辑)?(?:电平)?(?=跟随(?:目标|对端|外部))/g,'TTL')
    .replace(/(?<!TTL|UART|RS232|RS485|RS422)(?:逻辑)?串口(?=(?:的?电平)?跟随(?:目标|对端|外部))/g,'TTL')
    .replace(/(TTL|UART)(?:逻辑)?串口电平跟随/g,'$1跟随')
    .replace(/(?:板子?|外形|板框|尺寸|长边|短边|宽度?|高度?)不超(?!过)(?=\d)/g,m=>m+'过')
    .replace(/(?:从左往右|自左向右|按(?:我说的|所列|列出|给出|前述|上面)的?顺序)/g,'从左到右')
    .replace(/(另(?:外)?1)条(?=(?:是|为|用|跑)?\d{4,6})/g,'$1路')
    .replace(/(RS485|RS422|RS232|TTL|UART)[,、]?(?:1条|1路)(?:是|为|用|跑)?(\d{4,6})[,、]?另(?:外)?1路(?:是|为|用|跑)?(\d{4,6})/g,'$1分别为$2和$3')
}
// A repeated protocol in a permission clause or an introductory heading
// is not another physical socket. Keep its constraints in the original text.
export function portWords(text){
  const first=text.replace(/(?:抓|看|观察|查看|调试|监听|接收|收发)CAN(?:和|及|与|、)(?:各路)?串口(?:的)?(?:数据|消息|记录|报文)?(?=[,;。].*(?:\d+路|经典)?CAN)/g,',')
  return first.replace(/(TTL|UART)(?:口)?(?=(?:默认|监听|上电|复位|断联|失联|许可|撤销|时|后|自动|发送端?|TX|要|保持|未|无|的|为){0,12}(?:高阻|三态|释放输出))/g,
    (m,kind,index,full)=>{
      const prefix=full.slice(0,index)
      if(!/TTL|UART/.test(prefix)||/(?:\d+(?:路|个|口)|另加|新增|增加|加|和|及|、|\+)$/.test(prefix))return m
      return ''
    })
}

// An explicit character format always wins over a default, and unsupported
// parity/stop-bit combinations must reach the validation step intact.
export function frameWords(text){
  return text.replace(/(?:一|1)(?:个|位)?停止位/g,'1停止位')
    .replace(/(?:两|二|2)(?:个|位)?停止位/g,'2停止位')
    .replace(/(?:八|8)(?:个|位)?数据位[,、]?(?=奇校验|偶校验|无校验|不校验|[12]停止位)/g,'')
    .replace(/(奇校验|偶校验|无校验|不校验)[,、]?([12])停止位/g,
      (_,parity,stop)=>'8'+({奇校验:'O',偶校验:'E'}[parity]??'N')+stop)
    .replace(/([12])停止位[,、]?(奇校验|偶校验|无校验|不校验)/g,
      (_,stop,parity)=>'8'+({奇校验:'O',偶校验:'E'}[parity]??'N')+stop)
    .replace(/(?<![\d.])([12])停止位/g,'8N$1')
}
