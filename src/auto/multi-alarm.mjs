// Each comparator has its own memory. 'Either' means the buzzer stops only
// when every active source has crossed its own reset level.
const fields=['metric','direction','trip','release','strict','releaseStrict']
const high=/^(?:高于|大于|超过|>|>=|≥|不少于|不低于)$/
const low=/^(?:低于|小于|<|<=|≤|不高于|不超过)$/
const strict=/^(?:高于|低于|小于|大于|超过|>|<)$/

export function readRules(text,values,put,issues){
  const metrics=new Set(values.map(t=>t.metric))
  if(metrics.size<2)return false
  if(metrics.has('tilt')||!/(?:或|任一|任意|分别|独立)/.test(text)||/(?:同时满足|必须同时|并且|且|全部超)/.test(text)){
    issues.add('请明确各项独立触发、任一声光报警的条件。暂不支持同时满足或混合倾角条件。')
    return true
  }
  const rules=[]
  for(const metric of metrics){
    const group=values.filter(t=>t.metric===metric)
    const trips=group.filter(t=>!t.recover),resets=group.filter(t=>t.recover)
    const trip=trips[0],reset=resets[0]
    if(trips.length!==1||resets.length>1||!high.test(trip.op)&&!low.test(trip.op)){
      issues.add('请为每项报警分别给出方向、触发值与至多一个复位值，并标明单位。')
      return true
    }
    const direction=low.test(trip.op)?'low':'high'
    if(reset&&(direction==='high'?high:low).test(reset.op))issues.add('恢复方向和触发方向不能相同。')
    rules.push({metric,direction,trip:trip.n,strict:strict.test(trip.op),
      ...(reset?{release:reset.n,...(strict.test(reset.op)?{releaseStrict:true}:{})}:{})})
    put(metric==='temperature'?'thermometer':metric,true)
  }
  put('rules',rules)
  return true
}

export function validateRules(rules){
  if(!Array.isArray(rules)||rules.length<2||rules.length>3||
    new Set(rules.map(r=>r?.metric)).size!==rules.length||rules.some(r=>
      !r||!['light','humidity','temperature'].includes(r.metric)||!['low','high'].includes(r.direction)||
      !Number.isFinite(r.trip)||Object.keys(r).some(k=>!fields.includes(k))||
      ['trip','release'].some(k=>k in r&&(!Number.isFinite(r[k])||Math.abs(r[k]*10-Math.round(r[k]*10))>1e-6))||
      ['strict','releaseStrict'].some(k=>k in r&&typeof r[k]!=='boolean')))
    throw new Error('多条件报警需要 2 或 3 个互不重复的温度、湿度或照度规则。')
}

export function updateRules(r,request){
  let intent=request
  if(request.alarmEnabled===false)delete r.rules
  if(request.rules){
    validateRules(request.rules)
    if(fields.some(k=>k in request)||request.alarmEnabled===false)throw new Error('不能同时设置单项和多项报警。')
    for(const k of fields)delete r[k]
  }else if(r.rules&&fields.some(k=>k in request)){
    const index=r.rules.findIndex(v=>v.metric===request.metric)
    if(index<0)throw new Error('改版请指明现有报警量，或重新给出全部独立报警条件。')
    const item={...r.rules[index]}
    intent={...request}
    if(request.release!==undefined)delete item.releaseStrict
    for(const k of fields)if(k in request){item[k]=intent[k];delete intent[k]}
    intent.rules=r.rules.map((v,i)=>i===index?item:v)
    validateRules(intent.rules)
  }
  return intent
}
