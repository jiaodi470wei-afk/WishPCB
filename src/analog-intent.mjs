const light=/ldr|光敏|光控|天黑|黑天|清晨|日落|黄昏|天暗|天亮|白天|夜灯|光线(?:变)?[亮暗]|变暗|变亮|gl5528|暗时|暗处|见光|弱光|强光/i
const thermal=/ntc|mf52|热敏|温度|温控|升温|降温|过温|高温|低温|℃|°c|摄氏度|\d度/i
const standalone=/纯硬件|独立感应|模拟电路|(?:不需要|不带|不要|不用|不使用|不接|无需|无)(?:任何)?(?:单片机|微控制器|主控|MCU|编程|固件|写程序|程序|写代码|开发板)/i
const hard=/lm393|比较器|ntc|mf52|热敏电阻|光敏(?:电阻)?(?:门限|阈值)|(?:触发|门限|阈值|点亮).{0,8}[\d.]k(?:ω|欧姆?)?/i
const active=/usb|type-?c|rp2040|xiao|esp32|按键|按钮|ds18b20|显示|屏|i2c|wifi|wi-fi|联网|温湿度|温度计|气压|姿态|adc|采样|单片机|主控|开发板|固件|程序|定时器/i
const lamp=/(?:红色?|指示)?灯|(?<!o)led|点亮|夜灯|自动亮|亮起|发光|天黑亮|天亮亮|天黑灭|天亮灭|见光灭/i
const ohms=/(-?\d+(?:\.\d+)?)(?:(k|千)(\d*)(?:ω|欧姆?)?|(?:ω|欧姆?))/gi
const degrees=/(-?\d+(?:\.\d+)?)(?:°c|摄氏度|度)(?=led|[^a-z]|$)/gi
const off=/熄(?:灯|灭)?|灭灯?|关灯|关闭|释放|恢复|复位|关断|不亮/
// 先完整识别“不低于”等比较词，避免子串“低于”把分压方向颠倒。
const relation=/不低于|不小于|不少于|不高于|不大于|不超过|低于|小于|高于|大于|超过|≥|≤|>=?|<=?/
const rising=/^(?:不低于|不小于|不少于|高于|大于|超过|≥|>)/
const movement=new RegExp('('+relation.source+'|回?升(?:温|高)?(?:到|至)?|回?降(?:温|低)?(?:到|至)?|冷却(?:到|至)|回落(?:到|至))(?:等于|至|到|为|约|设为|:|=)?$')
const adjacent=/^(?:以上|以下|时|后|就|再|便|则|才|自动|让|红色?|指示|LED|灯|为|开始|立即)*(点亮|亮|开灯|开启|打开|熄灭?|关灯|关闭|释放|灭|不亮|发光)/i
const dark=/(?:天黑|黑天|天暗|黄昏|日落|夜间|黑暗|光线(?:变)?暗|变暗|暗处|暗时|弱光)/
const bright=/(?:天亮|白天|清晨|光线(?:变)?亮|变亮|亮处|强光|见光|亮时)/
const action=/(?:就|就会|也|时|后|自动|红色?|指示|才|立即|灯|会|则|把|的|让|LED)*(点亮|亮|开灯|开启|打开|熄灭?|关闭|关灯|灭|不亮|发光|亮起)/i

export function analogRequest(text,isRevision,prior){
  if(prior?.controller==='lm393')return true
  if(hard.test(text)&&!/(?:总线|sda|scl|i2c).{0,12}上拉/i.test(text))return true
  if(!light.test(text)&&!thermal.test(text))return false
  if(standalone.test(text)&&!/(?:i2c|总线|外部主机)/i.test(text))return true
  if(isRevision)return false
  if(active.test(text))return false
  return (light.test(text)&&lamp.test(text)&&!thermal.test(text))||
    thermal.test(text)&&lamp.test(text)&&(/(?:^|[^\d.])5(?:\.0+)?(?:v|伏)/i.test(text)||[...text.matchAll(degrees)].length>=2)
}

function lightDirection(text,put,issues,isRevision){
  let count=0
  for(const match of text.matchAll(new RegExp(dark.source+'|'+bright.source,'g'))){
    const tail=text.slice(match.index+match[0].length).split(/[,。;!?\n]|天黑|天亮|白天|变暗|变亮/)[0]
    const event=tail.match(action)?.[1]
    if(!event)continue
    const low=dark.test(match[0])!==off.test(event)
    put('trigger',low?'dark':'bright')
    count++
  }
  const targets=[...text.matchAll(ohms)]
  for(const m of targets){
    const op=text.slice(0,m.index).match(new RegExp('('+relation.source+')(?:等于)?$'))?.[1]
    const right=text.slice(m.index+m[0].length)
    const event=right.match(adjacent)?.[1]
    if(!event)continue
    if(off.test(event)){
      issues.add('光敏板支持一个带单位的亮灯阻值，熄灭门限由回差网络选定。')
      continue
    }
    if(op||/^以[上下]/.test(right)){
      const darkOn=op?rising.test(op):right.startsWith('以上')
      put('trigger',darkOn?'dark':'bright')
      count++
    }
  }
  if(/夜灯/.test(text))put('trigger','dark')
  if(!count){
    if(/夜灯|暗光亮|暗亮|弱光亮/.test(text))put('trigger','dark')
    else if(/见光亮|光亮时亮/.test(text))put('trigger','bright')
    else if(!isRevision||/(?:方向|改成|改为).{0,3}(?:天亮|天黑|变暗|变亮)/.test(text))
      issues.add('请明确光照变化时的动作，例如“天黑亮灯、天亮熄灭”。')
  }
  if(/(?:阈值|门限|阻值|触发).{0,8}(?:兆欧|MΩ|[零一二两三四五六七八九十百]+(?:千|万|欧))/i.test(text)||/\dmω/i.test(text))issues.add('请用数字填写触发阻值，例如 15 kΩ。')
  for(const [token,value,k,tenths] of targets){
    if((tenths&&value.includes('.'))||/兆|mω/i.test(token))issues.add('请用 kΩ 表示一个光敏触发电阻值。')
    else put('tripKOhm',Number(value+(tenths?'.'+tenths:''))/(k?1:1000))
  }
  if(/(?:释放|熄灭|关灯)(?:门限|阈值|阻值)|\d(?:k|千)(?:ω|欧姆?)?(?:时)?(?:熄灭|关灯|灭)/i.test(text)||
      /(?:阈值|门限|触发电阻|阻值).{0,6}\d/.test(text)&&!targets.length)
    issues.add('光敏板支持一个带单位的亮灯阻值，熄灭门限由回差网络选定。')
}

function temperatureDirection(text,put,issues,isRevision,prior){
  let gap
  text=text.replace(/(?:回差|迟滞|温差)(?:为|是|等于|改成|改为|设为|=|:)?(-?\d+(?:\.\d+)?)(?:°c|摄氏度|度)/gi,(_,n)=>{
    if(gap!==undefined)issues.add('请只给出一个回差温度。')
    gap=Number(n)
    return ''
  })
  const ts=[...text.matchAll(degrees)]
  if(ts.length>2)issues.add('支持一个亮灯温度和一个熄灯温度。')
  let trip,back,direction,fromRelease
  for(const [i,m] of ts.entries()){
    const left=text.slice(i?ts[i-1].index+ts[i-1][0].length:0,m.index).split(/[,。;!?\n]/).at(-1)
    const right=text.slice(m.index+m[0].length,ts[i+1]?.index).split(/[,。;!?\n]/)[0]
    const actionNear=right.match(adjacent)?.[1]
    const release=actionNear?off.test(actionNear):/释放|熄灯|熄灭|关灯|复位|回落|恢复|关断/.test(left)
    const op=left.match(movement)?.[1]
    const trend=op?(rising.test(op)||op.includes('升')?'hot':'cold'):undefined
    const suffix=right.startsWith('以下')?'cold':right.startsWith('以上')?'hot':undefined
    if(trend&&suffix&&trend!==suffix)issues.add('温度条件前后的方向不一致，请确认升温还是降温触发。')
    const explicit=trend??suffix
    if(release){
      back=Number(m[1])
      put('releaseC',back)
      if(explicit)fromRelease=explicit==='cold'?'hot':'cold'
    }else{
      trip=Number(m[1])
      put('tripC',trip)
      if(explicit)direction=explicit
    }
  }
  if(trip!=null&&back!=null)put('trigger',trip>back?'hot':'cold')
  if(!direction&&/低温|降温(?:时)?亮/.test(text))direction='cold'
  if(!direction&&/高温|超温|过温|升温(?:时)?亮/.test(text))direction='hot'
  if(fromRelease&&fromRelease!==(direction??(trip!=null&&back!=null?(trip>back?'hot':'cold'):prior?.trigger??fromRelease)))
    issues.add('亮灯和熄灭需要相反的温度变化方向，请核对条件。')
  if(!isRevision&&trip==null&&back!=null)issues.add('请同时说明亮灯温度。')
  if(direction)put('trigger',direction)
  else if(!isRevision&&!(trip!=null&&back!=null))issues.add('请说明高温亮灯或低温亮灯，或同时写出亮灯和熄灯温度。')
  if(gap!==undefined){
    const mode=direction??(trip!=null&&back!=null?(trip>back?'hot':'cold'):prior?.trigger)
    const target=trip??prior?.tripC
    if(!mode||target==null||gap<2||gap>8)issues.add('回差需要 2–8 ℃，请说明亮灯温度和方向。')
    else put('releaseC',+(target+(mode==='hot'?-gap:gap)).toFixed(6))
  }
  if(!ts.length&&/(?:温度|门限|阈值|熄灯|亮灯).{0,6}\d|华氏|°f/i.test(text))
    issues.add('温度门限请写明 °C 或度。')
  for(const m of text.matchAll(ohms))if(Number(m[1])*(m[2]?1000:1)!==10000||m[3])issues.add('当前热敏电阻支持 25 ℃ 时 10 kΩ，B25/50 为 3950 K。')
  if(/(?:b值?|β)(?:为|=|:)?\d{3,}/i.test(text)&&!/(?:b值?|β)(?:为|=|:)?3950(?!\d)/i.test(text))
    issues.add('热敏电阻的 B25/50 需要为 3950 K。')
}

export function parseAnalog(text,{put,intent,issues,refs,isRevision,prior,readNumbers,readLocks,unsupportedFeature}){
  const cleaned=text.replace(/(?:光控|光敏|温控|日夜|光感|感应|自动)开关(?:板|电路|灯)?/g,'').replace(new RegExp(standalone.source,'ig'),'').replace(/(?:不要|无需|不用|不带|没有|无)(?:usb-?c|usb|type-?c)/ig,'')
  if(!isRevision||/lm393/i.test(text))put('controller','lm393')
  if(!isRevision||lamp.test(text))put('led',true)
  const temp=thermal.test(text),photo=light.test(text)
  if(photo&&temp)issues.add('独立板目前一次只能选一种传感器。')
  const isThermal=prior?.trigger==='hot'||prior?.trigger==='cold'
  if(prior?.controller==='lm393'&&((photo&&isThermal)||(temp&&!isThermal)))issues.add('传感器和接线已锁定，请新建不同类型的感应板。')
  if(!isRevision&&!photo&&!temp)issues.add('请说明光敏或热敏触发方向。')
  if(/光电开关|机械开关|开关|双色|三色|双灯|声控|触摸|触控|磁控|手动|输出端|外接负载|太阳能|光耦|风机|散热器|水泵|灯泡|灯珠阵列|电磁|呼吸灯|倒计时|防水|照明|大功率|灯带|流明|继电器|蜂鸣|调光|调节亮度|可调|渐变|双路|双通道|pwm|频闪|闪烁|交替|闪灯|电位器|延时|定时|保持.{0,4}秒|(?:\d{2,}|[02-9两二三四五六七八九十])(?:路|个|颗|只|枚|盏)(?:独立|单独|红色?)?(?:led|指示灯|光敏|热敏|红灯|灯)|(?:绿|蓝|黄|白)色?(?:灯|led)|\d(?:w|瓦|a|安培|hz|赫兹)|安全|保护|恒温|控制负载|调速|精度|精确|误差|严格|校准到|±|量程|分辨率/i.test(cleaned)||unsupportedFeature.test(cleaned))
    issues.add('独立感应板仅作单路低电流红灯提示，不支持照明、调光、外部负载、精密测量或保护控制。')
  if(/lux|\dlx|勒克斯|照度值|照度阈值/i.test(text))issues.add('光敏电阻需要在实际光照下校准，不能直接指定 lux。请填写触发阻值。')
  if(/(?:不需要|不要|不用|去掉|删除|不带|取消|移除|更换|换掉)(?:原来的?)?(?:红灯|led|指示灯|lm393|比较器|光敏|热敏|传感器|ntc|回差|迟滞)/i.test(cleaned))
    issues.add('感应器件、反馈和红灯已固定，不能直接删除或替换。')
  if(active.test(cleaned)||/tlc555|ne555|运放|运算放大器|三极管|场效应管|晶体管|可控硅|mos(?:管|fet|驱动)|tl431|稳压二极管|ptc|pt100|(?:gl(?!5528)|lm(?!393p?(?!\d))|ds|mpu|bh|sht|aht|bmp|bme|ssd)\d{2,}|lm393(?!p(?![a-z]))[a-z0-9]|3v3|交流|市电|稳压模块|升压|降压|充电|电池/i.test(cleaned))
    issues.add('感应板使用 LM393P，通过 J1 两脚接入稳压 5 V，暂不含主控、USB 或其他外设。')
  for(const m of text.matchAll(/(-?\d+(?:\.\d+)?)(?:v|伏)/gi))if(Number(m[1])!==5)issues.add('感应板需要稳压 5 V 输入。')
  if(/\d(?:ma|毫安)/i.test(text)&&(!/红灯|指示灯|led/i.test(text)||/总电流|输入电流|输出电流|整板|供电电流|待机电流|电源电流|(?:至少|不低于|不小于|不少于|≥|>)[\d.]+(?:ma|毫安)/i.test(text)))
    issues.add('电流参数仅支持红色指示灯的电流上限。')
  if(/(?:移动|移除|去掉|偏移|挪动|调整|取消|改动).{0,6}(?:孔|电源口|接口)|(?:安装孔|孔位|电源口|接口).{0,8}(?:移动|偏移|左移|右移|挪动|改到|去掉)/.test(cleaned))
    issues.add('安装孔与两针输入接口位置固定。')
  if(/线宽|宽的走线|铜厚|走线宽|铜箔厚|孔径|孔距|铜皮厚|过孔|板厚|(?:三|四|六|[346])层|单层|单面|覆铜厚度|壳体|异形|圆形|开槽|埋孔/.test(cleaned))issues.add('暂不支持自定义叠层、孔位工艺或线宽。')
  if(/(?:回差|迟滞|滞后|温差|延迟).{0,6}\d/.test(text)&&!/(?:回差|迟滞|温差).{0,5}\d(?:°c|摄氏度|度)/i.test(text))
    issues.add('请用两个温度分别指定亮灯和熄灯条件。')
  const source=text.replace(/(?:25(?:°c|摄氏度|度)(?:时|下|的)?(?:阻值|电阻)?(?:为|是|=|:)?10k(?:ω|欧姆?)?)/ig,'').replace(/(?:B(?:25\/50)?(?:值)?(?:为|=|:)?3950k?(?!\d)|(?<![\d.])3950k(?![ω欧\d]))/ig,'')
  if(temp||isThermal)temperatureDirection(source,put,issues,isRevision,prior)
  else if(photo||prior?.controller==='lm393'||new RegExp(ohms.source,'i').test(source))lightDirection(source,put,issues,isRevision)
  for(const c of text.split(/[,。;!?\n]+/).filter(Boolean)){
    readLocks(c,refs,issues,put,isRevision)
    readNumbers(c,put)
  }
  if(refs.size)intent.lockRefs=[...refs].sort()
  if(isRevision&&Object.keys(intent).length===0&&!issues.size)issues.add('请说明新的亮灯门限、电流上限、预算或要锁定的位号。')
  if(issues.size)intent.unsupported=[...issues]
  return intent
}
