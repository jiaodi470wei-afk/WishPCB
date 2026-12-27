import {clockFor} from '../stm32/config.mjs'
import {allocate,analogCount} from './resources.mjs'
import {mountingDrills,cornerInset,mounting} from '../stm32/mechanics.mjs'

export const fields={
  idleMs:['通信超时 ms',100,30000],noteBase:['首个音符编号',0,127],pulseMs:['脉冲时长 ms',50,60000],
  windowLowMv:['电压窗口下限 mV',0,3300],windowHighMv:['电压窗口上限 mV',0,3300],
  knobs:['旋钮数',0,10],analogInputs:['外接模拟输入数',0,10],analogOutputs:['电压设定输出数',0,4],
  contacts:['常开干接点输入数',0,8],logicOutputs:['逻辑输出数',0,8],keys:['通道按键数',0,12],
  indicators:['状态灯数',0,12],scenes:['场景键数',0,4],holdMs:['保存长按时间 ms',500,5000],
  midiChannel:['MIDI 通道',1,16],pitchMm:['中心间距 mm',15,32],budgetCny:['物料预算 元',.01,10000],
  widthMm:['板宽 mm',54,285],heightMm:['板高 mm',36,150],quantity:['数量',1,10000],
  flashKB:['程序空间 KB',0,128],ramKB:['工作内存 KB',0,20],reportMs:['定时上报 ms',20,10000]
}
export const flags=['din','pickup','master','crossfade','tidy']
export function parameters(intent,base,readback=false){
  if(intent.unsupported?.length)throw Error(intent.unsupported.join(' '))
  if(base&&!base.spec.surface)throw Error('请从本类多功能面板或工装父版改版。')
  if(intent.auto!==true||intent.surface!==true||'refine'in intent&&typeof intent.refine!=='boolean')throw Error('需要明确操作或测试功能。')
  const r={knobs:0,analogInputs:0,analogOutputs:0,keys:0,contacts:0,indicators:0,logicOutputs:0,
    keyMode:'toggle',scenes:0,master:false,crossfade:false,pickup:false,host:'serial',din:false,holdMs:1500,reportMs:100,
    midiChannel:1,flashKB:0,ramKB:0,quantity:1,layerCount:'auto',tidy:true,budgetCny:250,drillMm:2.7,
    ...base?.spec.requirements}
  for(const [k,v] of Object.entries(intent)){
    if(['auto','surface','refine','lockRefs','lockRoutes','unsupported'].includes(k))continue
    if(!Object.hasOwn(fields,k)&&![...flags,'drillMm','keyMode','host','layerCount','independent'].includes(k))throw Error('操作与测试板尚未支持 '+k+'。')
    r[k]=v
  }
  if(intent.refine)r.tidy=true
  for(const k of flags)if(typeof r[k]!=='boolean')throw Error('请确认是否需要 '+k+'。')
  if(!['none','serial','midi'].includes(r.host))throw Error('主机接口可选电脑串口、音乐软件控制或独立使用。')
  if(!['auto',2,4].includes(r.layerCount))throw Error('请选择双层、四层或自动比较叠层。')
  if(!mountingDrills.includes(r.drillMm))throw Error('需要支持的四角等径安装孔。')
  for(const [k,[label,min,max]]of Object.entries(fields)){
    const n=r[k]
    if(n===undefined)continue
    if(!Number.isFinite(n)||!Number.isInteger(n)&&k!=='budgetCny'||n<min||n>max)throw Error(label+' 应在 '+min+' 至 '+max+' 之间。')
  }
  const music=r.host==='midi'||r.din
  if('independent'in r&&typeof r.independent!=='boolean')throw Error('请说明逻辑输出是否由电脑独立控制。')
  if(r.independent&&(!r.logicOutputs||r.host!=='serial'||r.scenes||r.windowLowMv!==undefined))
    throw Error('独立控制需电脑串口和逻辑输出，不能同时用窗口或场景控制这些输出。')
  if(r.idleMs!==undefined){
    if(r.host!=='serial'||r.din||r.knobs||r.scenes||r.keys||r.windowLowMv!==undefined||
      !r.logicOutputs&&!r.analogOutputs||r.logicOutputs&&r.contacts&&!r.independent)
      throw Error('通信超时清零限电脑直接控制的模拟或逻辑输出，不能混用本地设定来源。')
    if(r.reportMs*3>r.idleMs)throw Error('上报周期应不高于通信超时时长的三分之一，以留出心跳和重试时间。')
  }
  if(!['toggle','momentary','radio','first','pulse'].includes(r.keyMode)||!r.keys&&r.keyMode!=='toggle'&&!(music&&r.contacts&&r.noteBase!==undefined))
    throw Error('按键动作需要实际按键，支持切换、跟随、互斥、先按锁定和定时脉冲。')
  if(r.keyMode==='pulse'&&r.pulseMs===undefined||r.keyMode!=='pulse'&&r.pulseMs!==undefined)
    throw Error('脉冲模式需要明确时长，不能与其他按键行为并用。')
  if(['radio','first'].includes(r.keyMode)&&r.keys<2)throw Error('互斥或先按锁定至少需要两枚按键。')
  if(r.noteBase!==undefined&&(!music||!r.keys&&!r.contacts||r.keyMode!=='momentary'||r.noteBase+r.keys+r.contacts>128))
    throw Error('音符模式需音乐控制接口，按下触发、松开停止，连续音符编号需在 0 至 127 内。')
  if(r.keyMode!=='toggle'&&r.scenes)throw Error('脉冲、跟随或互斥状态不应由场景覆盖，请使用独立切换按键。')
  if(r.windowLowMv!==undefined||r.windowHighMv!==undefined){
    if(!(r.windowLowMv<r.windowHighMv)||r.keys||r.contacts||music||r.scenes||!r.analogInputs||
       Math.max(r.indicators,r.logicOutputs)!==r.analogInputs)
      throw Error('电压窗口需给出递增上下限和独立的输入通道，每路有对应的灯或逻辑输出，不能混用按键、触点、音乐通道或场景。')
  }
  if(r.knobs&&r.pitchMm<18)throw Error('旋钮之间至少需要 18 mm 操作空间。')
  if(analogCount(r)>10)throw Error('旋钮和外接电压合计需要 '+analogCount(r)+' 路，当前单板最多支持 10 路独立模拟输入。')
  if(r.crossfade||r.master){
    if(r.host!=='midi'||r.knobs<=Number(r.master)+Number(r.crossfade))throw Error('总量和交叉淡化需各自占用一个独立旋钮，并保留音乐软件控制通道。')
  }
  if(!r.knobs&&r.pickup)throw Error('接管需要板载旋钮。')
  if(!readback&&!r.scenes&&intent.holdMs!==undefined)throw Error('请指定需要保存的场景数。')
  if(!readback&&r.host!=='midi'&&!r.din&&intent.midiChannel!==undefined)throw Error('没有音乐控制接口可设置发送通道。')
  if(!readback&&r.host!=='serial'&&intent.reportMs!==undefined)throw Error('周期上报仅用于电脑串口。')
  if(!analogCount(r)&&!r.keys&&!r.contacts&&!r.indicators&&!r.analogOutputs&&!r.logicOutputs)throw Error('需要至少一种输入或输出。')
  if(!r.knobs&&!r.keys&&!r.contacts&&!r.analogInputs&&r.host==='none')throw Error('独立工作需要设定来源。')
  if(!r.knobs&&!r.keys&&r.scenes&&!r.logicOutputs&&!r.analogOutputs&&!r.indicators)throw Error('场景需要可保存的设定值。')
  if(r.host==='none'&&!r.din&&!r.indicators&&!r.analogOutputs&&!r.logicOutputs)throw Error('独立工作需提供本地反馈或输出。')
  if(r.host==='none'&&r.windowLowMv===undefined&&Math.max(r.indicators,r.logicOutputs)>r.keys+r.contacts)throw Error('独立工作每路数字输出或状态灯需要一枚按键或一个触点来源。')
  if(r.host==='none'&&r.analogOutputs>analogCount(r))throw Error('独立工作每个电压输出都需要一个旋钮或输入。')
  if(r.host==='none'&&r.pickup&&!r.scenes)throw Error('独立工作需要场景回调才有接管目标。')
  if(base){
    if(['widthMm','heightMm','drillMm'].some(k=>intent[k]!==undefined&&intent[k]!==base.spec[k]))throw Error('改版保留板框和孔位，新建工程可调整尺寸。')
    if(r.layerCount!=='auto'&&r.layerCount!==base.spec.layerCount)throw Error('改版保留叠层，变更层数请新建工程。')
    if(r.host!==base.spec.requirements.host&&[r.host,base.spec.requirements.host].includes('none'))throw Error('改版保留 J1，改变供电接口请新建工程。')
  }
  return r
}

// Width is governed by the largest of four independent rows. A mixed
// measurement fixture earns its own connector strip, not a hidden pin bank.
export function envelope(r,a){
  const pitch=r.pitchMm??(r.knobs?20:15)
  const strips=Math.max(r.knobs,r.keys,r.indicators)
  const terminals=r.contacts+r.analogInputs+r.analogOutputs+r.logicOutputs
  const panels=!!strips
  const feedback=!!(r.indicators||r.pickup)
  const rack=!!a.banks.length
  const midi=r.host==='midi',online=r.host!=='none'
  const head=online?(midi?40:36):32
  const left=r.scenes?(r.din?39:18)+14*(r.scenes-1)+4:r.din?32:18
  const right=online?45:24
  const width=Math.ceil(Math.max(22+Math.max(strips-1,0)*pitch,14+terminals*8+(r.analogOutputs?12:0),
    left+right+30+(r.scenes?10:0),rack?52*a.banks.length+16:0))
  const controls=(r.knobs?28:0)+(feedback||rack?(rack?15:10):0)+(r.keys?13:0)
  const height=head+controls+(terminals?22:0)+(panels||terminals?6:3)
  return {pitch,strips,terminals,head,controls,left,right,width,height}
}
export function options(r,base){
  if(base)return [base.spec.placement]
  const poses=[{offset:0,reverse:false}]
  if(r.tidy)poses.push({offset:4,reverse:false},{offset:-4,reverse:false})
  if(r.tidy&&r.pickup&&r.keys>=4&&r.indicators)poses.push({offset:0,reverse:false,ordered:true})
  if(r.tidy&&(r.scenes||r.logicOutputs||r.contacts||r.keys))poses.push({offset:0,reverse:false,edge:true,...(r.pickup&&r.keys>=4&&r.indicators?{ordered:true}:{})})
  return poses
}
export function surfaceSpec(r,d,layers,profile,placement,base){
  const a=allocate(d,r,placement)
  const size=envelope(r,a)
  const widthMm=base?.spec.widthMm??r.widthMm??size.width
  const heightMm=base?.spec.heightMm??r.heightMm??size.height
  if(widthMm<size.width||heightMm<size.height)throw Error('操作和接线空间至少需要 '+size.width+' × '+size.height+' mm。')
  if(widthMm>fields.widthMm[2]||heightMm>fields.heightMm[2])throw Error('控件或端子间距超出可布置范围。')
  const online=r.host!=='none'
  const requested=online||r.din?{oscillator:'hse',clockMHz:24}:{oscillator:'hsi',clockMHz:24}
  const clock=clockFor(d,requested)
  const surface={...r,...a,size}
  const ordinary=cornerInset(r.drillMm,0)
  const needed=cornerInset(r.drillMm,profile.cornerRadiusMm??2)
  const inset=base?mounting(base.spec).inset:needed
  if(inset<needed||!Number.isFinite(inset)||inset*8!==Math.round(inset*8)||inset>cornerInset(r.drillMm,6))
    throw Error('所需圆角与安装孔装配空间冲突。改版须保留原孔位，新建工程可自动内移安装孔。')
  return {auto:true,stm32:true,controller:'stm32',application:true,usbLink:online,mcu:d.model,
    requested,clock,logicV:3.3,inputV:5,rail:'3V3',baud:r.host==='midi'?31250:115200,
    uart1:online,uart2:false,i2c:a.i2c,spi:0,adc:a.adc,pwm:0,gpio:0,
    buzzer:false,userKey:false,statusLed:false,powerLed:false,light:false,humidity:false,alarm:null,
    widthMm,heightMm,drillMm:r.drillMm,flashKB:r.flashKB,ramKB:r.ramKB,
    budgetCny:r.budgetCny,quantity:r.quantity,layerCount:layers,...profile,tidy:r.tidy,surface,placement,requirements:r,
    ...(inset===ordinary?{}:{mountingInsetMm:inset})}
}
export function titleFor(t){
  if(t.windowLowMv!==undefined)return t.analogInputs+' 路电压窗口判定工装'
  if(t.independent)return '电脑独立控制 · '+(t.analogInputs||t.analogOutputs?'混合信号工装':'数字输入输出卡')
  if(t.noteBase!==undefined)return (t.keys+t.contacts)+(t.contacts&&!t.keys?' 路脚踏触发器':' 键音符触发器')
  if(t.keyMode==='first')return t.keys+' 路抢答器'
  if(t.keyMode==='radio')return t.keys+' 路互斥选择器'
  if(t.keyMode==='pulse')return t.keys+' 路脉冲发生面板'
  if(t.host==='midi'||t.din)return (t.knobs-Number(t.master)-Number(t.crossfade)||t.keys||t.contacts||t.adc)+' 路音乐控制台'
  if(t.analogOutputs)return t.analogOutputs+' 路电压设定'+(t.analogInputs?'与回读工装':'面板')
  if(t.contacts)return t.contacts+' 路触点测试工装'
  if(t.analogInputs)return t.analogInputs+' 路电压监测工装'
  if(t.knobs)return t.knobs+' 路参数调节台'
  if(t.keys)return t.keys+' 键操作面板'
  return '可编程信号输出板'
}
