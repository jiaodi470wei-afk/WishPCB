const panelName=/带按键的指示灯板|按键灯板|按键指示灯?板|按钮灯板|按键逻辑|开关逻辑|按键练习|按键示教/
const press=/按键|按钮|按一下|按下|按住|轻触|按压|一按就|[一二两三四五六双\d]键/
const light=/灯|(?<!o)led|点亮|发光/i
const electronic=/usb|type-?c|主控|单片机|mcu|开发板|rp2040|xiao|esp32|555|闪灯|闪烁|频闪|秒|定时|天黑|光敏|热敏|温度|光照|i2c|屏|显示|采集|测温|wifi/i
const standalone=/(?:不需要|不带|不要|不用|不使用|无需|无)(?:任何)?(?:主控|单片机|微控制器|mcu|编程|固件|程序|写代码|写程序)/ig
const adding=/加一|加两|再加|追加|增加|加上|新增|添加|加装|增设|补一/
const words={一:1,两:2,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10}
const value=s=>Number(s)||words[s]||0
const number='(\\d+|[一二两三四五六七八九十])'
const indexRe=new RegExp('第'+number+'(?:路|组|通道)','g')
const lampIndex=new RegExp('第'+number+'(?:盏|个|只|颗|枚|粒)(?:红色?|绿色?|黄色?)?(?:led|指示灯|灯)','gi')
const lampRef=/(?<![a-z])(?:led|d)(\d+)(?![\d.]|mA|毫安)/gi
const switchCount=new RegExp(number+'(?:个|只|颗|枚|粒|把)?(?:独立|常开|轻触|机械)?(?:按键|按钮|键)')
const groupCount=new RegExp('(?<!第)'+number+'(?:路|组)(?!电源)')
const ledCount=new RegExp(number+'(?:盏|只|颗|个|枚|粒)(?:红色?|绿色?|黄色?)?(?:led|指示灯|灯)','i')
const colors=t=>[...t.matchAll(/红|黄|绿|red|green|yellow/gi)].map(m=>({红:'red',绿:'green',黄:'yellow'})[m[0]]??m[0].toLowerCase())

export function panelRequest(text,isRevision,prior){
  if(prior?.controller==='panel')return true
  if(isRevision)return false
  if(panelName.test(text)&&!/闪灯|闪烁|555|频闪|每秒/.test(text))return true
  const cleaned=text.replace(standalone,'')
  if(!press.test(cleaned)||!light.test(cleaned)||electronic.test(cleaned))return false
  return /按一下|按[下住]|松开|分别|指示灯板|各自|各控制|每[个颗](?:按键|按钮)?控制|任选|任意|同时|亮[红黄绿]灯|点亮|亮起|[黄绿]灯|纯硬件|一按就|(?:按键|按钮)(?:直接)?控制|(?:^|[^\d.])5(?:\.0+)?(?:v|伏)/i.test(cleaned)||cleaned!==text
}

function channelsFor(phrase,issues){
  const list=colors(phrase)
  const units=[...phrase.matchAll(new RegExp(ledCount.source,'gi'))]
  const named=units.length>1&&units.length===list.length&&units.every(m=>colors(m[0]).length===1)
  const names=named?units.flatMap((m,i)=>Array(Math.min(6,value(m[1]))).fill(list[i])):list.length?list:['red']
  const many=/每[个颗路]|各[自按亮控]/.test(phrase)
  const numberOfKeys=value(switchCount.exec(phrase)?.[1])
  const switches=many&&numberOfKeys===1?0:numberOfKeys
  const total=units.reduce((sum,m)=>sum+value(m[1]),0)
  const lamps=many&&total===1?0:total
  const groups=value(groupCount.exec(phrase)?.[1])
  const all=/同时|一起|全部按|全按|都按|串联|与门|双键都/.test(phrase)
  const any=/任[意一]|任选|随便|并联|或门|其中一[个颗]/.test(phrase)
  const on=/常亮|上电亮|电源指示灯/.test(phrase)
  const each=/每[个颗路]|一一|一对一|对应|分别|各自|独立|各[按亮控]/.test(phrase)
  const count=switches||(/双键|两个键/.test(phrase)?2:0)
  if(all&&any||on&&(all||any||press.test(phrase)))issues.add('每一路请只指定一种按法，常亮电源灯要单独描述。')
  if(all||any){
    if(![2,3].includes(count)||groups>1||lamps>1||names.length!==1)issues.add('同时或任选支持 2 或 3 个独立触点控制 1 颗灯，请分路说明。')
    return [names[0]+'/'+(all?'all':'any')+(count||2)]
  }
  const n=Math.max(names.length,groups,lamps,count)
  if(n>6||[groups,lamps,count].some(num=>num&&num!==n)||names.length>1&&names.length!==n)
    issues.add('按键、通道、颜色与灯的数量不一致，最多 6 路。')
  if(!on&&n>1&&!each&&!(names.length===n&&count===n))issues.add('请说明多个按键分别点亮各自的灯，还是同时或任选按下点亮一颗灯。')
  if(!on&&!press.test(phrase)&&!each)issues.add('请明确该灯用独立按键控制还是通电常亮。')
  return Array.from({length:Math.min(n,6)},(_,i)=>(names[i]??names[0])+'/'+(on?'on':'key'))
}

function readChannels(cleaned,prior,issues){
  const channels=[]
  const declared=cleaned.match(/(?:^|[^\d第])(\d+|[一二两三四五六七八九十])路(?:独立)?(?:按键|按钮)(?:指示)?灯板/)
  const body=cleaned.replace(/(?:任[意一]一?(?:个|颗)?(?:按键|按钮|键)?)?(?:松开|松手|放开)(?:任?[意一]一?(?:个|颗)?(?:按键|按钮|键)?)?(?:时|后|就|自动|即|则|都)*(?:灯)?(?:熄灭|灭灯?|熄灯|关闭|不亮)/g,'')
    .replace(/(?:\d+|[一二两三四五六])路按键控制(?:led|指示灯|灯)的?板子?(?=[,。;!\n].*(?:按键|按钮|第))/ig,'')
  const pieces=body.split(/[,。;!?\n]|(?=第(?:\d+|[一二三四五六七八九十])(?:路|通道|组))/).filter(Boolean)
  // 单独写出的总数、按下即亮和松开即灭是对前后分句的约束，不额外创建一路。
  const momentary=/^(?:每(?:个|颗|路)?(?:按键|按钮)?|对应灯)?(?:按下|按住|按压)(?:后|时|就|才|即|对应|灯|点|亮起|指示灯|自动|会|亮)+$/
  const numbered=pieces.filter(p=>switchCount.test(p)&&light.test(p))
  const separate=pieces.some(p=>/每(?:个|颗)(?:按键|按钮)按下对应灯亮|^分别控制$/.test(p))
  const offset=prior?.channels?.length??0
  let pending='',totalKeys
  for(const part of pieces){
    if(momentary.test(part)||part==='分别控制'||channels.length&&/^每[个颗](?:按钮|按键)(?:控制|点亮)(?:一[个盏颗只])?(?:led|指示灯|灯)$/i.test(part))continue
    const p=part.replace(panelName,'').replace(/led控制板/i,'').replace(/(?:每路|各路)?(?:红灯|led|指示灯|灯)?电流(?:上限)?/ig,'')
    if(declared&&panelName.test(part)&&/独立/.test(part)&&!light.test(p))pending+=declared[1]+'路独立'
    if(/^([一二两三四五六]|[1-6])路(?:指示灯|灯)$/.test(p)){pending+=p;continue}
    if(!light.test(p)&&!colors(p).length&&switchCount.test(p)&&numbered.length>1&&!/独立|每路/.test(p)){
      totalKeys=value(switchCount.exec(p)[1])
      continue
    }
    if(!light.test(p)&&!colors(p).length&&!/常亮/.test(p)){
      if(press.test(p)||/分别|同时|任选|任意/.test(p))pending+=p
      continue
    }
    if(/(?:电流|mA|毫安)/i.test(part)&&!press.test(p)&&!colors(p).length&&!/常亮/.test(p))continue
    channels.push(...channelsFor(pending+p+(separate?'分别':''),issues))
    pending=''
  }
  const nums=[...cleaned.matchAll(indexRe)].map(m=>value(m[1]))
  if(!channels.length&&!pending&&pieces.some(part=>momentary.test(part))&&panelName.test(cleaned))channels.push('red/key')
  if(!channels.length&&declared&&/独立/.test(pending)){
    channels.push(...channelsFor(pending,issues))
    pending=''
  }
  if(totalKeys&&channels.reduce((n,c)=>n+(c.endsWith('/on')?0:c.endsWith('/key')?1:Number(c.at(-1))),0)!==totalKeys)
    issues.add('按键总数与逐路要求不一致，请核对。')
  if(pending)issues.add('按键数量或动作缺少对应的指示灯，请补全。')
  if(nums.length&&(nums.length!==channels.length||nums.some((n,i)=>n!==offset+i+1)))issues.add('请按实际通道顺序编号，不要跳号或重复。')
  if(declared&&channels.length!==value(declared[1]))issues.add('通道总数与逐路要求不一致，请核对。')
  if(!channels.length)issues.add('请描述各路按法和灯色，例如“两个按键同时按下点亮绿灯”。')
  return channels
}

// 一次只改一路。先解析目标，再读新颜色，避免把“D2 改成绿灯”误当成全板限流。
function readEdit(text,prior,intent,put,issues,refs){
  const ids=new Set()
  for(const re of [indexRe,lampIndex,lampRef]){
    for(const m of text.matchAll(re)){
      const n=value(m[1])
      if(re===lampRef&&refs.has('D'+n)){
        if(intent.ledMaxMa!==undefined||colors(text).length)issues.add('请分两次进行按位号锁定和灯色、限流调整。')
        continue
      }
      ids.add(n)
    }
  }
  const target=/(?:改成|改为|换成|换为|变成|改用|更换为|换用)(?:一[颗个只盏])?(?:亮|显示|发)?(红|绿|黄)/g
  const changes=[...text.matchAll(target)]
  const old=colors(text.replace(target,''))
  if(changes.length>1||old.length>1)issues.add('请一次只改一颗灯，明确原来的通道和新颜色。')
  if(old.length===1){
    const matches=prior.channels.flatMap((s,i)=>s.startsWith(old[0]+'/')?[i+1]:[])
    if(!ids.size&&matches.length===1)ids.add(matches[0])
    if(!ids.size||[...ids].some(id=>!matches.includes(id)))issues.add('原灯色无法唯一对应，请核对位号或通道序号。')
  }
  if(ids.size){
    const [id]=ids
    if(ids.size!==1||id<1||id>prior.channels.length)issues.add('请单独指定一条已有通道。')
    else put('channelIndex',id)
    if(changes.length===1)put('panelColor',colors(changes[0][1])[0])
    else if(old.length&&intent.ledMaxMa===undefined)issues.add('请给出新的灯色，例如“第二路换成绿灯”。')
    if(/每路|所有灯|全部灯|所有通道|各路/.test(text)&&intent.ledMaxMa!=null)issues.add('单路与全板电流要求请分开修改。')
  }else if(changes.length||old.length||/第|单路|某一路|单个|其中|仅对|只把|只改|仅改|(?<![a-z])(?:sw|r)\d/i.test(text)&&intent.ledMaxMa!=null){
    issues.add('请指明已有的通道或灯位号，例如“只把 D2 的电流上限改成 1 mA”。')
  }
}

export function parsePanel(text,{put,intent,issues,refs,isRevision,prior,readNumbers,readLocks,unsupportedFeature}){
  const cleaned=text.replace(standalone,'').replace(/(?:不需要|不要|不用|无需|不带|无)(?:usb-?c|usb|type-?c)/ig,'')
    .replace(/一按就亮/g,'按下灯亮').replace(/按下亮、松开/g,'按下亮,松开')
  const other=cleaned.replace(/(?:绿|黄)色?(?:led|指示灯)/ig,'')
  if(unsupportedFeature.test(other)||electronic.test(cleaned)||/电池|锂电|传感器|模块|外接|驱动器|输出口|负载|保护|蓝|白灯|紫灯|变色|双色|灯带|灯珠阵列|发光按键|带灯按键|调光|亮度|蜂鸣|马达|继电器|电机|电位器|旋转|驱动芯片|充电|稳压器|升压|降压|自锁|常闭|切换|复用|互锁|翻转|松开亮|按下(?:后|时|就|自动|红灯|绿灯|黄灯|灯|熄){0,4}(?:灭|不亮)|熄灭后|延时|长按|再按|按一次|再次按|双击|消抖|记忆|锁存|抢答|闪光|交替|轮流|安全|三极管|组合键|共享按键|共用|交流|市电|pwm|rgb|调色|四脚|贴片|3v3|[0-9](?:w|瓦|a|安培|hz)|[a-z]{2,}\d{2,}/i.test(cleaned.replace(/B3F-6020|PCB(?=\d)|LED(?=\d+(?:mA|毫安))/ig,'')))
    issues.add('按键板只支持稳压 5 V 输入、两脚常开轻触按键和低电流红黄绿灯，不支持锁存、定时、其他负载或主控。')
  if(/(?:^|[^\d])0(?:颗|个|路|键|粒|枚|盏)|零(?:颗|个|路|键|粒|枚|盏)/.test(text))issues.add('每组按键和指示灯的数量需大于零。')
  for(const m of text.matchAll(/(-?\d+(?:\.\d+)?)(?:v|伏)/gi))if(Number(m[1])!==5)issues.add('按键板使用 J1 两针稳压 5 V 输入。')
  if(/(?:至少|不低于|整板|总电流|供电电流|恒流|精确|平均电流).{0,6}\d+(?:\.\d+)?(?:mA|毫安)/i.test(text))
    issues.add('电流参数仅指每颗灯的上限，不代表亮度或整板供电。')
  if(/删除|取消|去掉|移除|解锁|不要.{0,4}(?:按键|红灯|绿灯|黄灯|电阻)|去除|移位|挪动|偏移|移动|左移|右移|孔径|间距|孔距|线宽|板厚|铜厚|单面|单层|四层|异形|圆形|引脚数|\d(?:kΩ|k欧|欧姆|Ω)/i.test(cleaned))
    issues.add('现有板框、安装孔、开关接线和布线保留。暂不支持改工艺或直接移除、挪动器件。')
  for(const clause of text.split(/[,。;!?\n]+/).filter(Boolean)){
    readLocks(clause,refs,issues,put,isRevision)
    readNumbers(clause,put)
  }
  if(refs.size)intent.lockRefs=[...refs].sort()
  if(!isRevision)put('controller','panel')
  if(isRevision&&!adding.test(cleaned)){
    readEdit(cleaned,prior,intent,put,issues,refs)
    if(/串联|并联|同时|任选|任意|增加|改接|接成|改按法|常亮|改用按键|改成.{0,3}键/.test(cleaned))issues.add('已有通道的接线固定，请追加独立通道或新建设计。')
    if(!Object.keys(intent).length)issues.add('可追加一路，按位号锁定，或更改单路灯色、电流上限、预算及数量。')
  }else{
    if(isRevision&&(/(?:不要|不用|请勿|不必|别|不)(?:再)?(?:增加|追加|加|添加|新增)/.test(cleaned)||
       [...cleaned.matchAll(lampRef)].some(m=>!refs.has('D'+m[1]))||/改为|改成|换为|换成/.test(cleaned)&&/已有|原有|原来|第/.test(cleaned)))
      issues.add('追加时请只说明新增通道，改动原灯请分开进行。')
    const channels=readChannels(cleaned,prior,issues)
    if(channels.length)put('channels',channels)
  }
  if(issues.size)intent.unsupported=[...issues]
  return intent
}
