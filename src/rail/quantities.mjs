const simple=token=>'零一二三四五六七八九'.indexOf(token)
const digit=t=>t==='双'||t==='两'?2:t==='单'?1:simple(t)
function number(s){
  if(s.length===1&&!/[十百千]/.test(s))return digit(s)
  if(/^[一二三四五六七八九两]?[百千]/.test(s)){
    const [_,a,b,rest]=s.match(/^([一二三四五六七八九两]?)([百千])(.*)$/)
    const low=rest.replace(/^零/,'')
    if(low.length===1&&rest[0]!=='零'&&!/[十百]/.test(low))return s
    const m=low?number(low):0
    return typeof m==='number'?(a?digit(a):1)*(b==='千'?1000:100)+m:s
  }
  if(/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(s)){
    const [l,r]=s.split('十')
    return (l?digit(l):1)*10+(r?digit(r):0)
  }
  return s
}
export const canon=text=>text.normalize('NFKC').toUpperCase().replace(/(?<=\d)\s+(?=\d)/g,'、').replace(/\s/g,'')
  .replace(/[Μµ]/g,'U').replace(/毫伏特?/g,'MV').replace(/微伏特?/g,'UV').replace(/伏特?/g,'V')
  .replace(/毫安(?:培)?时/g,'MAH').replace(/微安(?:培)?/g,'UA').replace(/毫安(?:培)?/g,'MA').replace(/安培|(?<=[\d一二三四五六七八九十两百千])安(?!装|全)/g,'A')
  .replace(/毫瓦(?!时)/g,'MW').replace(/瓦(?!时)/g,'W')
  .replace(/毫秒/g,'MS').replace(/赫兹?/g,'HZ').replace(/毫米/g,'MM').replace(/厘米/g,'CM')
  .replace(/([零一二三四五六七八九])点([零一二三四五六七八九]+)(?=[MU]?[VA]|秒)/g,
    (_,a,b)=>digit(a)+'.'+[...b].map(digit).join(''))
  .replace(/[零一二三四五六七八九十百千两]+(?=[MU]?[VA]|MS|HZ|元框?|毫秒|次|帧|秒)/g,number)
  .replace(/[零一二三四五六七八九十两双单]+(?=个?通道|路|秒|组|套|块板|MS|V|A|层|次)/g,number)
  .replace(/(?<![\d.])(\d)V(\d)(?![\d.A]|MA|路|通道|次)/g,'$1.$2V')
  .replace(/个?通道|条(?:电源轨|电源|支路)/g,'路')

const unit=(v,f)=>Math.round(+v*f*1e6)/1e6
const val=String.raw`(\d+(?:\.\d+)?)`
const change='(?:改成|改到|改为|调成|调到|设成|设为|设置为|调整为|等于|保持在|达到|为|要|:|=|到|记录|保存|保留|留存|留|采集|回看|持续|各|的)*'
const upper='(?:不得超过|不超过|最多|至多|不能超过|不高于|不大于|不超|上限|最大|控制在|小于等于|≤|<=)*'
const time=n=>n==='MS'?1:1000

export function quantities(text,put,issues){
  // Remove quantities with other meanings before reading rail ranges.
  // In particular a 0.1 mA step must not become a fifth current range.
  let s=text.replace(/上1次|最近1次|最后1次/g,'上次')
  const take=(reg,fn)=>{s=s.replace(new RegExp(reg,'g'),(...m)=>{fn(...m);return '|'})}
  take(val+'(MM|CM)?[X×*乘✕]'+val+'(MM|CM)',(_,x,a,y,b)=>{put('widthMm',unit(x,(a??b)==='CM'?10:1));put('heightMm',unit(y,b==='CM'?10:1))})
  take('(板宽|宽度|板高|高度)'+change+val+'(MM|CM)',(_,k,n,u)=>put(k.includes('宽')?'widthMm':'heightMm',unit(n,u==='CM'?10:1)))
  take('(?:预算|单板成本|物料费|成本)'+change+upper+'[¥￥]?'+val+'(?:元|块钱|CNY|RMB)?',(_,n)=>put('budgetCny',+n))
  take(val+'(?:元|块钱|CNY|RMB)',(_,n)=>put('budgetCny',+n))
  take('(\\d+)(?:片板|套|块板|PCS)',(_,n)=>put('quantity',+n))
  take('(FLASH|闪存|SRAM|RAM|内存)(?:至少|不少于|不小于|为|≥|>=|:|=)*(\\d+)KI?B',(_,k,n)=>put(/FLASH|闪存/.test(k)?'flashKB':'ramKB',+n))
  const copper='(?:分流(?:电阻|器)?(?:加|和|与|\\+)(?:板上|板内)?铜(?:线|箔)|板上铜线和分流)(?:的|合计|总|合计的|估算|预算)*(?:压降|电压降)'
  const shunt='(?:分流(?:电阻|器)?|采样电阻|取样电阻)(?:上?的?)?(?:压降|电压降)'
  const fraction='(?:各路|每路|该路|对应|各自|所测)*(?:(?:供电|电源|标称|额定|输入|标称输入|额定输入)电压|标称值|额定值)?的?'
  take(copper+change+upper+fraction+val+'%',(_,n)=>put('pathPct',+n))
  take(shunt+change+upper+fraction+val+'%',(_,n)=>put('dropPct',+n))
  take('(?:分流电阻|采样电阻|取样电阻|分流器|分流)(?:的|每路|单颗|满载|满量程|最大|最高)*(?:热耗|发热功率|耗散功率|发热|功耗|功率损耗|损耗)'+change+upper+val+'(MW|W)(?!H)',
    (_,n,u)=>put('maxShuntMw',unit(n,u==='W'?1000:1)))
  take(copper+change+upper+val+'(MV|V)',(_,n,u)=>put('pathMv',unit(n,u==='V'?1000:1)))
  take('(?:输入)?失调(?:电压)?(?:折算|折合|等效)(?:为)?(?:电流)?'+change+upper+val+'(UA|MA)',(_,n,u)=>put('offsetUa',unit(n,u==='MA'?1000:1)))
  take('(?:分流(?:电阻|器)?|采样电阻|取样电阻|满量程)?(?:上?的?)?(?:压降|电压降)'+change+upper+val+'(MV|V)',(_,n,u)=>put('dropMv',unit(n,u==='V'?1000:1)))
  const step='(?:读数|显示|采样|最小)?(?:步进|分辨率|分辨力|刻度)'
  const scale=(n,u)=>{
    const x=/^U/.test(u)?1:/^M/.test(u)?1e3:1e6
    put(u.endsWith('A')?'stepUa':'busStepUv',unit(n,x))
  }
  take('(?:电流|电压)?'+step+change+upper+val+'(UA|MA|A|UV|MV|V)(?!H)',(_,n,u)=>scale(n,u))
  take(val+'(UA|MA|UV|MV)(?:的)?(?:电流|电压)?'+step,(_,n,u)=>scale(n,u))
  take('(?:每秒(?:钟)?(?:整组|全路|全部|各路|每路|各|合计)?(?:采集|更新|刷新|采样|记录|读|输出|上传|回传|扫)?|每路每秒)'+change+val+'(?:次|组|点|帧|遍|个点)',(_,n)=>put('rate',+n))
  take(val+'(?:HZ|(?:次|组|帧|点|SA?|SPS)/(?:秒|S)|SPS)',(_,n)=>put('rate',+n))
  take('每'+val+'(MS|秒|S)(?:全部|整组|各路|每路|全路)?(?:采集|更新|刷新|采样|记录|上传|读)(?:1次|一次|一帧)?',(_,n,u)=>put('rate',1000/unit(n,time(u))))
  const win=(k,n,u)=>{put('record',true);put(k,unit(n,time(u)))}
  take('(?:触发|异常|故障)?前后各'+change+val+'(MS|秒|S)',(_,n,u)=>{win('preMs',n,u);win('postMs',n,u)})
  take('(?:触发|故障|异常|掉压|过流|事件)?前'+change+val+'(MS|秒|S)?(?:和|与|、|,|及|并)?(?:触发|故障|异常|事件)?后'+change+val+'(MS|秒|S)',(_,n,u,m,v)=>{win('preMs',n,u??v);win('postMs',m,v)})
  take('(?:触发|故障|异常|掉压|过流|事件)?(前|后)'+change+val+'(MS|秒|S)(?![A-Z])',(_,k,n,u)=>win(k==='前'?'preMs':'postMs',n,u))
  take('(?:电压|欠压|低压|标称电压|掉压|掉到|跌到|降至|低于)(?:报警|告警|阈值|触发|降至|掉到|跌到|低于|小于|低过|额定|标称|电压|值|的|为|设为|改为|改成|:|=|<)*'+val+'%(?:以下)?',(_,n)=>put('underPct',+n))
  take('(?:过流|电流|量程)(?:报警|告警|阈值|触发|到达|达到|为|额定|标称|电流|满量程|量程|的|设为|改为|改成|:|=|≥|>=)*'+val+'%(?:以上)?',(_,n)=>put('overPct',+n))
  if(/(?:精度|准确度|误差|准确率|不小于[^,。]{0,6}步进|精确到|全链路压降|总压降|整板压降|含端子|插入压降)/.test(text))
    issues.add('可约束电流和电压的读数步进、分流电阻压降。整机精度与含接线的压降需首板校准。')
  if(/\d+(?:\.\d+)?(?:[KMG]?HZ|SPS|MS|秒|S(?![A-Z])|分钟|毫秒|小时|天|%|个?点|次|帧|组|位|[KMG]I?B|MΩ|OHM|U[AV]|[KMG]?W(?!H)|MM|CM)|压降|分辨率|步进|[<>≤≥]/.test(s))
    issues.add('存在未匹配的单位或限值。请分别写每秒整组次数、触发前后时间、分流压降和读数步进。')
  return s
}


// Accept enumerated pairs, repeated identical rails or a voltage list with
// an explicit common limit. Never guess a missing current from a USB rating.
function values(s,issues){
  const volts=[],amps=[]
  for(const m of s.matchAll(/([+−±-]?\d+(?:\.\d+)?)(MV|V|MA|A)(?!H|C|PP|DCOUT)/g)){
    const [,n,u]=m
    if(/[−±-]/.test(n))issues.add('仅支持正直流电源轨，不支持负电源或双极测量。')
    const amount=unit(n,u.startsWith('M')?1:1000)
    if(u.endsWith('V'))volts.push(amount)
    else amps.push(amount)
  }
  return {volts,amps}
}
function expand(s,count,issues){
  const {volts,amps}=values(s,issues)
  if(!volts.length&&!amps.length)return []
  const n=count??Math.max(volts.length,amps.length)
  if(!Number.isInteger(n)||n<1||n>8){
    issues.add('支持 1 至 8 路共地功耗测量。')
    return []
  }
  if(![1,n].includes(volts.length)||![1,n].includes(amps.length)||
    amps.length===1&&volts.length>1&&!/每路|每条|各(?:路|自)?(?:均|都|最大|上限|为|是|\d)|均为|都是|相同|统一|全部/.test(s)){
    issues.add('请给每一路配对标称电压与最大电流。共用一个上限请写“每路”。')
    return []
  }
  return Array.from({length:n},(_,i)=>({mV:volts[i]??volts[0],mA:amps[i]??amps[0]}))
}
export function readRails(raw,old,put,issues){
  const s=raw.replace(/(?:任意?|每|某|各|哪|这|同)1路/g,'每路')
    .replace(/USB(?:-B)?(?:接口)?(?:的)?5V(?:供电|取电)?|5V(?:的)?USB(?:-B)?(?:接口)?(?:供电|取电)?/g,'USB')
  if(/(?:^|[^\d.])\d+(?:\.\d+)?(?:~|至|到|[-–—])\d+(?:\.\d+)?M?[VA]|M?[VA](?:~|到|至|[-–—])\d+(?:\.\d+)?M?[VA]/.test(s))
    issues.add('请写各路标称电压和最大电流，不用电压区间代替。')
  const labeled=[...s.matchAll(/(?:第(\d+)路|CH(\d+)(?!\d))/g)]
  if(labeled.length){
    const rails=old?structuredClone(old.rails):[]
    const used=new Set()
    const extra=values(s.slice(0,labeled[0].index),issues)
    if(extra.amps.length||extra.volts.length)issues.add('请在通道序号后写该路电压、电流。')
    for(const [j,m] of labeled.entries()){
      const i=Number(m[1]??m[2])-1
      if(i<0||i>=8||used.has(i)){issues.add('通道号从 1 开始，到 8 结束，每路只写一次。');continue}
      used.add(i)
      const tail=s.slice(m.index+m[0].length,labeled[j+1]?.index)
      const {volts,amps}=values(tail,issues)
      if(!volts.length&&!amps.length||volts.length>1||amps.length>1||!rails[i]&&!(volts.length&&amps.length))
        issues.add('每个通道只写一个目标量程，例如“第 2 路改为 3.3 V / 500 mA”。')
      else rails[i]={mV:volts[0]??rails[i]?.mV,mA:amps[0]??rails[i]?.mA}
    }
    if(!Array.from(rails).every(Boolean))issues.add('通道编号请连续填写。')
    const total=s.slice(0,labeled[0].index).match(/(\d+)路/)
    if(total&&+total[1]!==rails.length)issues.add('总路数与通道表不一致。')
    put('rails',rails)
    return
  }
  const markers=[...s.matchAll(/(?<![\d.第])(\d+)路/g)]
  if(markers.length>1){
    // “六路功耗监测，三路 …，三路 …” starts with a total rather than
    // a third, unpaired group. The sum still has to match exactly.
    const first=markers[0],segment=s.slice(first.index+first[0].length,markers[1].index)
    const head=values(segment,issues)
    if(markers.length>2&&!head.amps.length&&!head.volts.length){
      if(+first[1]!==markers.slice(1).reduce((n,m)=>n+Number(m[1]),0))issues.add('总路数与各组数量之和不一致。')
      markers.shift()
    }
    const rows=markers.flatMap((m,i)=>expand(s.slice(m.index+m[0].length,markers[i+1]?.index),+m[1],issues))
    if(rows.length!==markers.reduce((a,m)=>a+Number(m[1]),0))issues.add('多组电压请分别写明路数与各路量程。')
    put('rails',rows)
    return
  }
  const count=markers[0]?+markers[0][1]:undefined
  const rows=expand(s,count,issues)
  if(old){
    if(/增加|追加|新增|加上|再加|扩充/.test(s)&&rows.length){
      put('rails',[...old.rails,...rows])
      return
    }
    if(!rows.length&&count&&/缩(?:减|到)|删减|只保留|减至|减到/.test(s)&&count<=old.channels){
      put('rails',old.rails.slice(0,count))
      return
    }
    if(!rows.length&&count!==undefined&&count!==old.channels)issues.add('请明确新增通道量程或要保留的前几路。')
    if(rows.length&&rows.length!==old.channels&&!count)issues.add('改版请写通道号或完整目标通道表。')
  }
  if(rows.length)put('rails',rows)
}
