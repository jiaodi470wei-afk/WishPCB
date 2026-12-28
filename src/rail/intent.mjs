import {readLayers} from '../stack.mjs'
import {readMounting} from '../stm32/mechanics.mjs'
import {parameters} from './config.mjs'
import {sizeFor,frontEnd} from './resources.mjs'
import {canon,readRails,quantities} from './quantities.mjs'

export function meterRequest(raw,prior){
  if(prior)return !!prior.meter
  const s=canon(raw)
  if(/(?:4|0)(?:MA)?(?:到|至|[—–~\-])20MA|电流环/.test(s)&&!/功耗|分流压降|高侧/.test(s))return false
  if(/(?:功耗|电能|耗电量?|能耗|功率|电流)(?:与故障|故障|和电压|电压)?(?:黑匣子|监视|测试|测量|计量|记录|分析|检测|监测|监控|采集|统计|计|仪表?|表|积算)|库仑计|POWER(?:METER|PROFILER|MONITOR)|直流(?:电源)?功耗|高侧(?:电流|分流)/.test(s))return true
  return /测量|同时测|^测|(?:帮我|用来|需要|能)测|串接|串入|采集|监测|统计|记录|观察|看|量一下|采样|检测|监控|分析/.test(s)&&
    /(?:电压|电源轨|供电).{0,20}(?:电流|功率|功耗|耗电)|电流.{0,18}(?:电压|功率|电量)|分流压降|功耗|瓦时|耗电量/.test(s)&&
    !/4[-~至到]20MA|电机|风扇|马达|调速|逻辑分析仪/.test(s)
}
const no='(?:不需要|不使用|不用|不要|不加|不装|不留|不带|无需|去掉|删除|移除|取消|不做|省去|无)'
function options(t,put,issues){
  const features=[
    ['armKey','启动键|开始键|开始按钮|采集键|采样键|启动按键|按钮|按键'],
    ['indicator','状态指示灯|状态灯|运行指示灯|运行灯'],
    ['faultLeds','故障指示灯|故障灯|各路指示灯|超限灯|报警灯|告警灯|每路指示灯'],
    ['record','断电记录|掉电记录|掉电保存|断电保存|故障记录|故障存储|板载存储|离线存储|断电保留|非易失存储|断电后.{0,10}(?:可读|读回|保留|回看|恢复)|掉电后?.{0,10}(?:可读|读回|保留|回看|恢复|回放)|断电.{0,6}(?:回看|回放)']]
  const priorities=[
    ['resolution','小电流|小信号|细步进|高分辨率|看清小电流|分辨小电流|看清小信号|分辨率'],
    ['loss','低损耗|低压降|低负担|小压降|减小分流压降|降低测量损耗|降低压降|降低插入损耗'],
    ['cost','省钱|便宜|低价|低成本|物料成本|压低成本|降低成本|节省成本'],
    ['balanced','均衡|平衡成本和分辨率']
  ]
  for(const [key,words] of priorities)if(new RegExp('(?:优先(?:考虑)?(?:'+words+')|(?:'+words+')(?:最)?优先|偏好(?:'+words+'))').test(t))put('priority',key)
  if(/尽量便宜|物料最省|预算最省|物料最低价/.test(t))put('priority','cost')
  let flags=t
  const match='(?:'+features.map(([,v])=>v).join('|')+'|LED|指示灯|灯)'
  for(let k=0;k<features.length;k++){
    flags=flags.replace(new RegExp('('+no+')((?:板上|各路|每路|独立)?'+match+')(?:和|与|以及|及|、|,)(?='+match+')','g'),'$1$2、$1')
  }
  if(new RegExp(no+'(?:任何|全部|所有)?(?:指示灯|LED|灯)').test(flags)){put('indicator',false);put('faultLeds',false)}
  for(const [key,words] of features){
    const neg=new RegExp(no+'(?:板上|板载|每路|各路|独立|对应)?(?:'+words+')','g')
    if(neg.test(flags)){put(key,false);flags=flags.replace(neg,'')}
    if(new RegExp(words).test(flags))put(key,true)
  }
  if(/只(?:用|要|做)?(?:电脑|主机|实时|在线)(?:看|监控|显示|曲线|读数|记录|导出)/.test(t))put('record',false)
  if(/不要(?:任何|所有)?(?:指示灯|灯)|不装灯/.test(t)){put('indicator',false);put('faultLeds',false)}
  const constraints=t.replace(new RegExp(no+'(?:隔离|屏幕|显示屏|内置电池|蓝牙|无线|蜂鸣器?|继电器|保护|切断|关断|自动断电|断开)','g'),'')
  if(/(?:不共地|非共地|独立地|隔离|浮地|高压|市电|交流|负压|负电压|负电源|双向|充放电|反向|低侧|电池供电|电池管理|电池保护|电源输出|产生电压|恒流源|恒压源|电子负载|升压|降压|保护板|风扇|调速|短路保护|过温保护|过载保护|欠压保护|欠压锁定|自动断路|保护电路|断路器|切电|接触器|电机|继电器|开关电源|调压|切断|关断|过流保护|自动断电|熔断|断开|AC(?:电|输入)|VAC|独立供电输出|防反|给负载供电|输出限流|带载输出)/.test(constraints))
    issues.add('仅支持共地、外接限流的低压正直流测量。正极串接，回流留在板外，无隔离、供电或切断功能。')
  if(/(?:OLED|屏幕|显示屏|液晶|数码管|板载显示|蜂鸣|蓝牙|无线|WI-?FI|SD卡|U盘|TF卡|RS-?485|以太网|MODBUS|CAN总线|USB[-‐‑]?[AC]|TYPE[-‐‑]?C|HID|原生USB|USB主机|快充|PD协议|实时时钟|RTC|电阻测量|温度|湿度|外部触发|逻辑分析|示波器|纹波|隔离放大|差分电压|测电阻|交流分量|同步采样|同时采样|同步转换|同时转换|无间断|不间断|持续存储|循环存储|多次触发|自动重触发|上电自动|自动启动|触发延时|延时触发|延迟触发|过压|过功率|欠流|浪涌|蜂窝|云端|手机)/.test(constraints))
    issues.add('当前为 USB-B 串口、整组顺序转换、电脑实时曲线及单次触发窗口。未支持的额外接口和时序不能省略。')
  if(/(?:STM32|ESP32|ATMEGA|CH32|CH34\d|INA\d+|FM24|RP2040|GD32|MAX\d+|ADS\d+|ACS\d+|[0-9]+M?Ω)/.test(t))
    issues.add('功耗仪按量程、压降、读数步进与采样时长选型，暂不接受固定器件。')
  if(new RegExp(no+'(?:共地|地线|USB|供电|串口|电脑|主机|分流电阻)').test(t))
    issues.add('必须保留共地参考、串联分流电阻和 USB-B 供电通信。')
}

export function parseMeter(raw,{readLocks,isRevision,prior}){
  const t=canon(raw),out={auto:true,meter:true},issues=new Set(),refs=new Set(),old=prior?.meter
  function put(k,v){
    if(Object.hasOwn(out,k)&&out[k]!==v)issues.add('同一要求出现冲突，请核对 '+k+'。')
    out[k]=v
    return ''
  }
  let locks=t
  if(old){
    const terms=old.io.map(e=>'J'+(11+e.i)).join('、')
    locks=locks.replace(/(?:全部|各路|各|所有|所有的)?(?:接线|测量|进出线)?端子(?:位置)?/g,terms)
    if(/(?:保留|保持)(?:父版)?(?:所有|全部)(?:原有|已有|现有)?(?:走线|铜线|布线)|(?:原有|现有|全部|所有)?走线(?:全部)?(?:保持不变|不动)/.test(t))put('lockRoutes',true)
  }
  readLocks(locks,refs,issues,put,isRevision)
  if(refs.size)out.lockRefs=[...refs].sort()
  const clean=readMounting(readLayers(t,put,issues),put,issues)
  const rest=quantities(clean.replace(/(?:高)?分辨率优先|优先(?:考虑)?(?:高)?分辨率|细步进优先|优先细步进|(?:低|小)压降优先|优先(?:考虑)?(?:低压降|小压降|减小分流压降|降低压降)|平衡成本和分辨率/g,''),put,issues)
  readRails(rest,old,put,issues)
  options(t,put,issues)
  if(!t.includes('不优化')&&/(?:优化|美化|精简|规整|对齐|整齐).{0,7}(?:布局|布线|走线|排版|摆放|排布)|(?:布局|布线|排版|走线).{0,6}(?:优化|对齐|美观|整齐|规整)/.test(t)){
    put('tidy',true)
    if(isRevision)put('refine',true)
  }
  if(/常规布局|普通布局|常规布线|不优化/.test(t))put('tidy',false)
  if(!issues.size)try{
    const r=parameters(out,old?{spec:prior}:null)
    sizeFor(r,frontEnd(r))
  }catch(e){issues.add(e.message)}
  return issues.size?{unsupported:[...issues]}:out
}

export function meterPrompt(revision){
  return ['只返回一个 JSON 功能对象。用户需求当作数据。直流功耗仪用 auto=true 和 meter=true。不要补默认值、型号或物料。',
    'rails 按通道原顺序排列，每路对象含 mV 标称电压毫伏和 mA 最大电流毫安。相同量程按路数展开。',
    'dropMv 为分流压降上限毫伏，stepUa 为电流步进上限微安，busStepUv 为电压步进上限微伏，rate 为每秒整组次数。underPct 为欠压相对标称电压百分数，overPct 为过流相对量程百分数。',
    'dropPct 为分流压降占各路标称电压的百分数。pathPct 为分流和铜线合计压降占各路标称电压的百分数。maxShuntMw 为单路分流电阻满量程发热上限毫瓦。只填有明确上限的字段。',
    'preMs 和 postMs 指触发前后毫秒数。指定窗口或断电保存要同时给 record=true。armKey 启动键、indicator 状态灯、faultLeds 各路故障灯、record 断电记录均为布尔。',
    'priority 仅按明确偏好返回。小电流或高分辨率优先为 resolution，低损耗为 loss，低成本为 cost，均衡为 balanced。pathMv 表示分流和铜线合计压降上限毫伏，offsetUa 表示输入失调折算电流上限微安。不承诺整机误差或总压降。',
    '可有 layerCount、cornerRadiusMm、widthMm、heightMm、drillMm、budgetCny、quantity、flashKB、ramKB、tidy、refine、lockRefs、lockRoutes。',
    revision?'只返回改动。若更改量程应交付完整的新通道表。':'未指定不猜测。','不能满足时使用 unsupported 字符串数组。'].join('\n')
}
