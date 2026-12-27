// Remove PWM-specific numbers before the CPU clock, light and ADC parsers.
// The P-port command sets a duty ratio, never a per-channel frequency.
export function readPwm(text,put,issues,prior){
  if(!/PWM|脉宽调制|PCA9685/.test(text)&&!prior?.pwm)return text
  let s=text.replace(/脉宽调制/g,'PWM')
  const part=/PCA9685(?:PW(?:,118)?)?(?![A-Z0-9])/
  if(part.test(s)){
    if(/(?:禁止|排除|不要|不用|无需)(?:外置|外接)?PCA9685/.test(s))put('pca9685',false)
    else{
      put('pca9685',true)
      if(!s.includes('PWM')&&!prior?.pwm)s=s.replace(/(\d+)(?:路|通道)/g,'$1路PWM')
      if(!s.includes('PWM')&&!prior?.pwm)put('pwm',16)
    }
    s=s.replace(part,' ')
  }
  if(/(?:仅|只用|必须用)?(?:片内|原生|自带|内部|定时器|硬件直出)(?:的|定时器|直接|输出|\d+路)*PWM|PWM(?:必须|使用|只用)?(?:直出|片内|主控直出|原生)|不用扩展芯片|禁止扩展/.test(s))put('nativePwm',true)
  if(/(?:独立|不同|不相同|单独|分别)(?:的|控制|设置|调整|调节|改变|可调|输出|PWM)*频率|频率(?:各自|分别|独立|不同|不相同|不一样|可调)|变频|调频|互补|死区|相位|同步触发|控制舵机|脉冲宽度|精确频率/.test(s))
    issues.add('扩展 PWM 只能逐路设置占空比，周期固定并共用，不能用作多频或互补驱动。')
  if(/(?:串口|UART|USART)(?:指令|命令|来|能|可以|可|发送|进行|独立|逐路|分别|单独|来回)*(?:控制|调节|调光|调整|调占空比|设置|设定|配置|修改|下发|调亮度)|(?:控制|设置|调整|改变|修改|调节)(?:每路|各路|PWM|输出|的)*占空比|(?:通过|用|从)(?:电脑|PC)?(?:串口|UART|USART).{0,8}(?:亮度|占空比|PWM)|(?:PWM|占空比|亮度).{0,8}(?:串口|UART|USART)(?:指令|命令|调节|控制)|(?:占空比|亮度)(?:独立|分别|单独)?可调/.test(s))
    put('serialPwm',true)
  if(/(?:采样|输入|测量|开关电源|通信|时钟|串口|ADC|I2C|SPI)(?:周期|速率|速度|频率|为|至少|=|:)*\d+(?:\.\d+)?K?HZ/.test(s.replace(/PWM输出/g,'')))
    issues.add('Hz 只解释为 PWM 公共频率，不能替代采样率或总线时钟。')
  s=s.replace(/(?<![\d.])(\d+(?:\.\d+)?)(KHZ|HZ|千赫兹?|赫兹)/g,(_,v,u)=>put('pwmHz',+v*(/^K|千/.test(u)?1000:1)))
    .replace(/(\d+)(?:位|-?BITS?)(?=(?:的|独立|硬件|分辨率|精度|可调|输出|\d+路)*PWM)/g,(_,n)=>put('pwmBits',+n))
    .replace(/(PWM|占空比)(?:的|输出|至少|需要|分辨率|为|=|:|精度|达到|采用)*(\d+)(?:位|-?BITS?)(?!ADC)/g,(_,name,n)=>{put('pwmBits',+n);return name})
    .replace(/(?:^|[,。、;])(?:分辨率|要求|每路|至少|采用)*(\d+)(?:位|-?BITS?)(?=[,。、;]|$)/g,(_,n)=>{
      if(/ADC/.test(s))issues.add('请区分 PWM 与 ADC 的位数。')
      return put('pwmBits',+n)
    })
    .replace(/(?:独立|单独|调节|调光|调整|控制|调|改变|设置|修改|设定|调节每路|设置每路|调节各路|调节每一路)(?:各路|每路|LED|的|输出|灯光)*亮度/g,'')
    .replace(/(?:每路|各路|独立)?亮度(?:独立|分别|单独)?可调/g,'')
    .replace(/(?:的|独立|分别|单独|可控|可调|原生|数字|硬件|扩展|自带|片内|支持|输出)+(?=PWM)/g,'')
    .replace(/(PWM)(?:的)?(?:控制|输出)?(?:通道|数量)?(?:增加到|扩到|扩展到|变成|变为|调整为|改成|改为|改到|要|需要|设为)(\d+)(?:通道|路)/g,'$2路$1')
  if(prior?.pwm&&/频率|分辨率|占空比|(?:位|BITS?)PWM|K?HZ|赫兹/.test(text)&&!/更换为\d+路|[\d零一二两三四五六七八九十](?:通道|路|个)(?:独立)?PWM|PWM\d+(?:路|通道)|(?:去掉|取消|移除|不要|增加|减少)PWM/.test(s))
    s=s.replace(/PWM/g,' ')
  return s
}
