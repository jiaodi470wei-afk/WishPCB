// 反相施密特触发器。以下阻值均用 kΩ，只有 LED 限流电阻以 Ω 计。
// OUT 为开集电极，关断时 R8 和 R7 串联为 REF 提供上拉。
const e24=[10,11,12,13,15,16,18,20,22,24,27,30,33,36,39,43,47,51,56,62,68,75,82,91]
const standard=[1,10,100,1000,10000].flatMap(k=>e24.map(v=>v*k/1000))
const range=(a,b)=>standard.filter(v=>v>=a&&v<=b)
const upper=range(3.3,120),lower=range(2.2,39),feedback=range(47,1500)
const dividers=[10,6.8,15,4.7,22,8.2]
const ledPool=range(1.8,12).map(k=>Math.round(k*1000))
const worstLed=r=>5250/(.99*r)
export const kLabel=k=>k>=1000?(k/1000+'M').replace('.','M').replace(/M(\d+)M$/,'M$1'):String(k).includes('.')?String(k).replace('.','K'):k+'K'
export const kValue=s=>s.includes('M')?Number(s.replace('M','.'))*1000:Number(s.replace('K','.'))
export const thermal=trigger=>trigger==='hot'||trigger==='cold'
export const shunt=trigger=>trigger==='dark'||trigger==='cold'
export const directions={dark:'天黑亮灯',bright:'见光亮灯',hot:'高温亮灯',cold:'低温亮灯'}
const resistance=(c,r25=10,b=3950)=>r25*Math.exp(b*(1/(273.15+c)-1/298.15))
const temperature=(r,r25=10,b=3950)=>1/(1/298.15+Math.log(r/r25)/b)-273.15
const fraction=(parallel,r,r3=10,r4=10)=>parallel?1/(1+r3/r4+r3/r):r4/(r+r3+r4)
const inverse=(parallel,f,r3=10,r4=10)=>parallel?r3/(1/f-1-r3/r4):r4/f-r3-r4

function reference(r5,r6,r7,r8=10,supply=5,low=.13,leak=0){
  const on=(1/r5+(1-leak*r8/supply)/(r7+r8))/(1/r5+1/r6+1/(r7+r8))
  const off=(1/r5+low/supply/r7)/(1/r5+1/r6+1/r7)
  return {on,off}
}

function limits(spec,leg){
  const ntc=thermal(spec.trigger),parallel=shunt(spec.trigger)
  const trip=ntc?spec.tripC:spec.tripKOhm
  const release=ntc?spec.releaseC:trip*(parallel?.78:1.25)
  const f=fraction(parallel,ntc?resistance(trip):trip,leg,leg)
  return {ntc,parallel,trip,release,f,leg}
}

function evaluate({ntc,parallel,trip,release,leg},on,off){
  const atOn=inverse(parallel,on,leg,leg),atOff=inverse(parallel,off,leg,leg)
  const actual=ntc?temperature(atOn):atOn,back=ntc?temperature(atOff):atOff
  const error=Math.abs(actual-trip)/(ntc?1:trip)
  const deviation=Math.abs(back-release)/(ntc?1:release)
  const bandMv=(on-off)*5000
  const ok=Number.isFinite(actual)&&Number.isFinite(back)&&atOn>0&&atOff>0&&
    error<=(ntc?.5:.05)&&deviation<=(ntc?.75:.10)&&bandMv>=32&&bandMv<=400
  return {actual,back,error,deviation,bandMv,atOn,atOff,ok}
}

export function chooseThreshold(spec,previous){
  const old=Object.fromEntries((previous?.components??[]).map(c=>[c.ref,c]))
  const fits=(ref,value)=>!old[ref]?.locked||old[ref].value===value
  const led=ledPool.find(r=>worstLed(r)<=spec.ledMaxMa&&fits('R1',r+'R'))
  if(!led)throw new Error('锁定的 R1 无法满足 LED 电流上限')
  const pool=[]
  const allowed=(ref,values)=>values.filter(k=>fits(ref,kLabel(k)))
  const top=allowed('R5',upper),bottom=allowed('R6',lower),loop=allowed('R7',feedback)
  for(const leg of allowed('R3',allowed('R4',dividers))){
    const goal=limits(spec,leg)
    for(const r5 of top)for(const r6 of bottom){
      const z=1/(1/r5+1/r6)
      if(z<2.2||z>12||z/r5>=goal.f+.01)continue
      for(const r7 of loop){
        const {on,off}=reference(r5,r6,r7)
        if(Math.abs(on-goal.f)>.012)continue
        const result=evaluate(goal,on,off)
        if(!result.ok)continue
        const edits=[r5,r6,r7].filter((k,i)=>old['R'+(i+5)]&&old['R'+(i+5)].value!==kLabel(k)).length
        const score=(result.error*2+result.deviation)*(goal.ntc?1:10)+z*.005+edits*.09+
          Math.abs(Math.log(10/leg))*.08+(old.R3&&old.R3.value!==kLabel(leg)?1.5:0)
        pool.push({leg,r5,r6,r7,led,...result,score})
      }
    }
  }
  if(!pool.length)throw new Error('没有同时满足触发、释放、回差和锁定条件的 E24 电阻组合。请调整阈值或新建未锁定的方案。')
  pool.sort((a,b)=>a.score-b.score)
  return {choices:pool,...pool[0]}
}

// 固定误差源方向取包络，不将开关两次各自的极值相减冒充同一块板的回差。
// 偏置用 525 nA/脚，REF 有两个输入。R10 和传感分压的源电阻上界计入输入误差。
// VOL 及漏电仅作情景参数。忽略温漂、光照光谱、NTC 自热和 B 模型偏差。
function envelope({ntc,parallel,leg},r5,r6,r7){
  const ext=[.99,1.01]
  let onMin=Infinity,onMax=-Infinity,offMin=Infinity,offMax=-Infinity,minBandMv=Infinity
  for(const a of ext)for(const b of ext)for(const c of ext)for(const d of ext)
  for(const supply of [4.75,5.25]){
    const high=reference(r5*a,r6*b,r7*c,10*d,supply,.7,0)
    const low=reference(r5*a,r6*b,r7*c,10*d,supply,0,.001)
    const z=1/(1/(r5*a)+1/(r6*b))
    const offset=.009+.000525*(2*z+1.01*(1+leg))
    minBandMv=Math.min(minBandMv,(low.on-high.off)*supply*1000)
    for(const t of [-1,1])for(const e of ext)for(const f of ext){
      const v=t===1?high:low
      const on=inverse(parallel,v.on+t*offset/supply,leg*e,leg*f)
      const off=inverse(parallel,v.off+t*offset/supply,leg*e,leg*f)
      if(!(on>0&&off>0))return {valid:false}
      for(const g of ntc?ext:[1])for(const h of ntc?ext:[1]){
        const x=ntc?temperature(on,10*g,3950*h):on,y=ntc?temperature(off,10*g,3950*h):off
        onMin=Math.min(onMin,x);onMax=Math.max(onMax,x)
        offMin=Math.min(offMin,y);offMax=Math.max(offMax,y)
      }
    }
  }
  return {valid:true,onMin,onMax,offMin,offMax,minBandMv}
}

export function thresholdMetrics(board,spec){
  const val=ref=>board.components.find(c=>c.ref===ref)?.value??''
  const [r5,r6,r7,r8]=[5,6,7,8].map(i=>kValue(val('R'+i)))
  const led=parseFloat(val('R1')),leg=kValue(val('R3')),goal=limits(spec,leg)
  const {on,off}=reference(r5,r6,r7,r8),est=envelope(goal,r5,r6,r7)
  const worstMa=worstLed(led),sinkMa=worstMa+5.25/.99*(1/r8+1/r7)
  const validValues=dividers.includes(leg)&&leg===kValue(val('R4'))&&ledPool.includes(led)&&upper.includes(r5)&&lower.includes(r6)&&feedback.includes(r7)&&r8===10&&
    1/(1/r5+1/r6)>=2.2&&1/(1/r5+1/r6)<=12
  // 分压电路的戴维南等效，NTC 与等效电源内阻相等时功耗最大。
  const sensorMw=5.25**2/(4*leg*.99)*(goal.parallel?.505:.5)
  return {...evaluate(goal,on,off),est,leg,r5,r6,r7,led,validValues,worstMa,sinkMa,sensorMw,
    nominalMa:(5-1.7-.13)*1000/led,powerMw:5.25**2*1000/(.99*led),
    onV:on*5,offV:off*5,unit:goal.ntc?'°C':'kΩ',ntc:goal.ntc,parallel:goal.parallel,
    cmMargin:4.75-2-(.505*4.75+.000525*1.01*(leg+1))}
}
