import {regulatorHeat} from './limits.mjs'
// USB 2.0 host-side screening. All numbers must come from measurements.
export const measurements=[
  ['vbus','总线输入','C25.2','V'],
  ['rail','开关输出','C9.1','V'],
  ['logic','稳压输出','C10.1','V'],
  ['before','配置前稳态','J1 上游','mA'],
  ['declared','bMaxPower 原始值','配置描述符','×2 mA'],
  ['running','配置后最高稳态','J1 上游','mA'],
  ['suspend','实际挂起稳态','J1 上游','mA'],
  ['cut','断电时最低电流','J1 上游','mA']
]
export const observations=[
  ['alone','单板冷启动','断开主机、外设与下载器。先用限流台架电源经 J1 检查，不与电脑同时送电。'],
  ['wave','波形与复位','同步测 C25.2、C9.1、C10.1 和 J2.5，复查爬升、断电拖尾、反向电流和启动状态。'],
  ['peers','目标板接线','断电核对共地、端接和跳帽。直连口两端须保证不向未供电接收端驱动。'],
  ['asleep','主机进入挂起','用主机或总线分析仪确认实际 USB 挂起且 VBUS 仍有电。停心跳、关网页和拔线都不能替代。'],
  ['resume','恢复与许可','核对恢复后通信、目标状态及发送许可。先确认各口均禁止发送，再继续联调。']
]
export function worksheet(ports=[],split=false){
  const fields=measurements.slice(),actions=observations.slice()
  if(split){
    fields[0]=['vbus','USB 输入','C24.1','V']
    fields.splice(1,0,
      ['ext','工位输入','J4.1','V'],
      ['safe','二极管输出','C25.2','V'],
      ['mainCurrent','主板最高稳态','J4 上游','mA'],
      ['mainLoad','稳压器输出电流','3V3 负载','mA'],
      ['ambient','环境温度','U2 周围','℃'],
      ['onlyHost','只接 J1 时主板残压','C27.1','V'],
      ['onlyMain','只接 J4 时总线残压','C28.1','V'])
    actions[0]=['alone','脱机核对线束','拔除下载器、信号线和 USB，断电检查 J4 右正左负。验线束后以 5.00 V ±2% 限流源只接 J4。D5 不保护经共地形成的反接短路。']
    actions[1]=['wave','主板上电与复位','在 J4 供电下同步观察 C25.2、C9.1、C10.1 与 J2.5，比较 C9.1 和 C25.2 关断时电压，核查 U10 内部反向电流、限流状态、压降与温升。']
    actions.push(
      ['oneSide','分别断电','每次断电改线，断开外设和 SWD。仅供 J1、仅供 J4，分别检查无电端稳态残压。用示波器检查 U8 两侧信号和正电源有无回灌，复核缓慢爬升和迟滞区。'],
      ['bothSides','双路联调','先验两路地电位，断电接好 J4 与 J1。分开测主板与主机电流，两路正端不得并接。记录 U2 与 D5 在最大负载下的温升和压降。'],
      ['hostLoss','主机掉电','保持 J4 供电，用可控供电夹具令 VBUS 掉电，确认主板不复位、无反灌，检查心跳超时后许可撤销，恢复时须重新许可。'])
  }
  for(const {tag,load,driver}of ports){
    if(driver){
      fields.push(['vcc'+tag,tag+' 最低供电',driver.chip+'.13 / 14','V'],
                  ['vod'+tag,tag+' 发送 |Y−Z|',driver.chip+'.9 / 10','V'])
      actions.push(['output'+tag,tag+' 试验负载与温升','先断电，在台架上给 Y、Z 接短线和单个 100 Ω 负载，断开真实对端。核对供电脚相对 6、7 脚的最低值。检查两种输出极性、实际线缆远端电压及许可后的空闲温升。'+(driver.min===3.2?'确认芯片结温至少 0 ℃。':'')])
    }
    if(load)fields.push(['rms'+tag,tag+' 端接有效值',load.ref+' · '+load.ohm+' Ω','V'])
  }
  if(ports.some(p=>p.load))actions.push(['heat','端接负载与温升','断电确认各跳帽。接入时用含直流分量的真有效值检查最重工况，核对环境温度、工作电压、脉冲与降额。断开时在对应读数旁选“已断开”。'])
  return {fields,actions}
}
export function screen(values,observed,ports=[],split=false){
  const {fields,actions}=worksheet(ports,split)
  const thermal=[]
  const issues=[],missing=[],review=[],readings={},steps={}
  const valid=/^-?(?:\d+(?:\.\d{1,6})?|\.\d{1,6})$/
  for(const [key,label]of fields){
    const raw=String(values?.[key]??'').trim()
    if(!raw){missing.push(label);continue}
    if(key.startsWith('rms')&&raw==='断开'){readings[key]=raw;continue}
    const n=Number(raw)
    if(!valid.test(raw)||!Number.isFinite(n)||Math.abs(n)>100000||
       (key!=='cut'&&key!=='ambient'&&n<0)||(key==='declared'&&(!Number.isInteger(n)||n<1||n>250))){
      issues.push(label+' 输入无效，请核对单位和读数。')
      continue
    }
    readings[key]=n
  }
  for(const [key,label] of actions){
    const choice=observed?.[key]
    if(choice==='ok')steps[key]='已核对'
    else if(choice==='fail'){steps[key]='异常';issues.push(label+' 记录为异常。')}
    else {missing.push(label);steps[key]='待测'}
  }
  const {vbus,rail,logic,before,declared,running,suspend,cut}=readings
  if(vbus<4.35||vbus>5.25)issues.push('总线输入偏离本台架 4.35 至 5.25 V 筛查范围。')
  if(rail<4.35||rail>5.25)issues.push('开关后 5 V 偏离本台架筛查范围。')
  if(logic<3.15||logic>3.45)issues.push('逻辑电源偏离本台架 3.15 至 3.45 V 筛查范围。')
  if(split){
    const {ext,safe,mainCurrent,mainLoad,ambient,onlyHost,onlyMain}=readings
    if(mainLoad>mainCurrent)issues.push('3V3 负载超过 J4 上游电流，请确认同一工况和是否反供。')
    if(mainLoad===0)review.push('3V3 负载读数为 0，请检查量程与接线。')
    if(ambient<0||ambient>50)issues.push('环境温度超出本次 0 至 50 ℃ 台架估算范围。')
    const {tj}=regulatorHeat(rail,logic,mainLoad,ambient)
    if(tj>=100)issues.push('U2 粗估结温达到 100 ℃ 台架预警线，请停止并复核散热与负载。')
    if(ext<4.9||ext>5.1)issues.push('工位输入偏离 4.90 至 5.10 V，请在 J4 带载测量。')
    if(safe<4.35||safe>5.1||rail>5.1)issues.push('D5 或 U10 后电压偏离 4.35 至 5.10 V 筛查范围。')
    if(safe>=ext||rail>safe)review.push('检查 J4 → D5 → U10 的稳态压降、测量误差及反灌风险。')
    if(onlyHost>=.1||onlyMain>=.1)issues.push('U8 无电侧残压达到 100 mV，先排查回灌、储能及测量时刻。')
    if(mainCurrent===0||mainCurrent>=250)review.push('主板电流为零或达到 250 mA 台架预警线，请核查测量量程与 LDO 耗散、温升和降额。')
    if(mainCurrent>=600)issues.push('主板稳态输入达到 600 mA，停止联调并复核稳压器负载。')
  }
  else if(rail>vbus)review.push('稳态开关输出高于输入，请核对测量同步性和反向供电。')
  if(before>100)issues.push('配置前稳态超过 100 mA。')
  const limit=declared==null?null:declared*2
  if(running>500||limit!=null&&running>limit)issues.push('配置后电流超过描述符声明或 500 mA。')
  if(suspend!=null){
    if(observed?.asleep!=='ok')review.push('挂起状态未确认，挂起读数无效。')
    else if(suspend>2.5)issues.push((split?'通信侧':'整板')+' USB 挂起电流超过 2.5 mA。')
  }
  if(cut<0)review.push('断电时记录到反向电流。核对探头零位、极性与关断波形。')
  if([before,running,suspend].includes(0))review.push('电流读数为 0，请确认量程、仪表分辨率及 VBUS 状态。')
  for(const {tag,load,driver} of ports){
    if(driver){
      const supply=readings['vcc'+tag],vod=readings['vod'+tag]
      if(supply<driver.min||supply>3.45)issues.push(tag+' · '+driver.chip+' 芯片供电应在 '+driver.min+' 至 3.45 V。')
      if(driver.min===3.2&&logic!=null&&logic<3.2)issues.push(tag+' 的 100 Ω 输出测试需要至少 3.2 V，请核对电源与压降。')
      if(vod<2)issues.push(tag+' · 100 Ω 短线负载下发送端差分幅度低于 2 V。')
      if(vod>3.6)review.push(tag+' · 发送幅度异常偏高，核对测量位置、电源与探头。')
    }
    if(load){
      const rms=readings['rms'+tag]
      if(rms==null||rms==='断开')continue
      const {ref,ohm,watts}=load
      const power=rms*rms/(ohm*.99),ratio=power/watts
      const detail=tag+' · '+ref+' 约 '+(power*1000).toFixed(1)+' mW，占额定 '+(ratio*100).toFixed(1)+'%（未降额）。'
      thermal.push({ref,tag,ohm,watts,power,ratio,detail})
      if(ratio>=1)issues.push(ref+' 按阻值下偏 1% 初算已达到额定功率。')
      else if(ratio>=.7)review.push(ref+' 达到本页 70% 预警线，请复核温升和降额。')
      if(!rms)review.push(ref+' 读数为 0，请核对负载与活动状态。')
    }
  }
  return {issues,missing,review,readings,steps,limit,thermal,
    ...(split?{heat:regulatorHeat(rail,logic,readings.mainLoad,readings.ambient)}:{}),
    state:issues.length?'异常，停止联调':review.length?'需要复核':missing.length?'等待实测':'已记录，仍需工程复核'}
}
