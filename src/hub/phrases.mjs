// Compact shorthand used in bench notes. Preserve the distinction between
// device count (an RS-485 bus can have many nodes) and physical port count.
const digits={'单':1,'一':1,'双':2,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10}
export function phrasing(text){
  // With an explicit logic level, “USB 双串口，3.3 V 电平” is unambiguous.
  // Do not infer TTL from “串口” on its own, or from a USB supply voltage.
  if(!/RS|TTL|UART|CAN|232|485|422/.test(text)&&/USB/.test(text)&&/(?:逻辑)?电平(?:是|为)?\d+(?:\.\d+)?V|\d+(?:\.\d+)?V(?:逻辑)?电平/.test(text))
    text=text.replace(/(?:双|2路)串口(?!调试)/,'2路TTL').replace(/(?:单|1路)串口(?!调试)/,'1路TTL')
  return text.replace(/[单一双二两三四五六七八九十](?=路|个|口|台|条)/g,c=>digits[c])
    .replace(/(?<![A-Z\d.])(232|422|485)(?=串口|接口|总线|口|转|、|调试|的|板|收发|各|都|均|适配|分别|小板|设备|模块|接线|报文|通信|通讯|转换|独立|监听|监视|接收|发送|带|每路|每口|一路|速率|波特率|用|加|跟|只听|要|对接|半双工|全双工|\d+(?:个|路|口)|[×*X,。;和与及+]|$)/g,'RS$1')
    .replace(/USB(232|422|485)(?!\d)/g,'USB转RS$1')
    .replace(/(?<=\d)跟(?=\d{4,6})/g,'和')
    .replace(/第1路(?:为|是|用|跑)?(\d{4,6})[,、]?另1路(?:为|是|用|跑)?(\d{4,6})(?!\d)/g,'第1路$1,第2路$2')
    .replace(/(?<!第)1路(?:为|是|用|跑)?(\d{4,6})[,、]?(?:另1路|第2路)(?:为|是|用|跑)?(\d{4,6})(?!\d)/g,'分别为$1和$2')
    .replace(/(RS485|RS422|RS232|TTL|CAN|UART)[、,]?([1-9])(?:路|个口|口)(?=[,、;。]|分别|依次|同时|每|各|直连|都|均|$)/g,'$2路$1')
    .replace(/([1-9])[×*X](?=RS(?:485|422|232)|TTL|UART|CAN)/g,'$1路')
    .replace(/(RS485|RS422|RS232|TTL|CAN|UART),([1-9])路(?:分别|依次)(?:需要|要|是|为|跑)?(?=\d+(?:\.\d+)?V)/g,'$2路$1分别')
    .replace(/(分别|依次)(?:的电平)?(?:要|使用|用|跑|设为|为|是)?((?:\d+(?:\.\d+)?[、,和与及]){1,2}\d+(?:\.\d+)?V)/g,
      (_,word,list)=>word+list.replace(/(\d+(?:\.\d+)?)(?=[、,和与及])/g,'$1V'))
    .replace(/(?:分别|依次)(?:跑|用|使用|需要|要)(?=\d)/g,'分别')
    .replace(/(不需要|不要|不用|无需|不能|不做|非|不)(?:电气)?隔离/g,'无需隔离')
    .replace(/(?:指示)?灯(?:和|与|、)(?:按键|按钮)(?:都|全部|均)?(?:不要|不需要|不用)/g,'不要灯,不要按键')
    .replace(/(?:按键|按钮)(?:和|与|、)(?:指示)?灯(?:都|全部|均)?(?:不要|不需要|不用)/g,'不要灯,不要按键')
    .replace(/(?:按键|按钮)(?:都|全部|均)?(?:不要|不需要|不用)/g,'不要按键')
    .replace(/(?<!活动|状态|指示|收发)灯(?:都|全部|均)?(?:不要|不需要|不用)/g,'不要灯')
    .replace(/(?:每路|每口|分路|各口)(?:都|分别)?(?:需要|带|要|有|配)?(?:单独|独立)?(?:收发)?(?:亮灯|指示灯|灯)/g,'每路活动灯')
    .replace(/(?:带|有|配)?收发灯(?!分开|独立|各|分别)/g,'活动灯')
    .replace(/(?<=^|[,;。])(?:要求|其中)?路([1-9])(?=波特率|速率|为|设为|[:=]|跑|用)/g,'第$1路')
}

// A separate clause such as “第二路跑 9600” overrides the corresponding
// unconfigured link only. Never allow two incompatible explicit values.
export function applySettings(ports,settings,issues){
  for(const {index,rate,format,level} of settings){
    const link=ports[index]
    if(!link){issues.add('找不到端口 P'+(index+1)+'，请逐路给出接口和参数。');continue}
    for(const [key,value] of Object.entries({rate,format,level})){
      if(value==null)continue
      if(link[key]!=null&&link[key]!==value)issues.add('P'+(index+1)+' 有两组不同的参数。')
      else link[key]=value
    }
  }
}
