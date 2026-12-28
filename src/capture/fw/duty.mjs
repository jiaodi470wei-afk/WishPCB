// Duty is the time-weighted ratio between the first and last observed
// rising edges. Never combine unrelated high/low pulses at the boundaries.
export function dutyStats(b,k,from=0,to=b.length){
  const mask=1<<k
  let rise=-1,fall=-1,ticks=0,high=0,count=0,min=1,max=0
  for(let i=from+1;i<to;i++){
    if(!((b[i]^b[i-1])&mask))continue
    if(!(b[i]&mask)){fall=i;continue}
    if(rise!==-1){
      const period=i-rise,on=fall-rise
      ticks+=period;high+=on;count++
      const ratio=on/period
      min=Math.min(min,ratio)
      max=Math.max(max,ratio)
    }
    rise=i
  }
  return count?{count,ticks,high,ratio:high/ticks,min,max}:null
}

export function showDuty(bytes,k){
  const stats=dutyStats(bytes,k),pct=n=>(n*100).toFixed(2)+'%'
  const host=document.getElementById('duty')
  host.textContent='D'+k+'   占空比    '+(stats?pct(stats.ratio):'—')
  const note=document.getElementById('periods')
  note.textContent=stats?'全帧 '+stats.count+' 个完整周期，单周期范围 '+pct(stats.min)+' – '+pct(stats.max):
    '至少需要两次上升沿，首尾残缺周期不计入。'
}
