// The browser and node tests share these calculations. They are estimates.
// Count serial reports AFTER the firmware chunks data into events, not USB packets.
export function estimateTraffic(profile,rows){
  if(!Array.isArray(rows)||profile.ports.length!==rows.length)throw Error('请逐口填写事件数。')
  const pulseMs=Math.min(400,Math.floor(profile.idleMs/4))
  const heartbeats=1000/pulseMs,capacity=profile.baud/10
  let down=19*heartbeats,up=29*heartbeats
  const wires=profile.ports.map(({type,format,rate},i)=>{
    const {bytes,rx,tx,extended=false}=rows[i],can=type==='can'
    if(!Number.isInteger(bytes)||bytes<(can?0:1)||bytes>(can?8:32)||
       ![rx,tx].every(n=>Number.isFinite(n)&&n>=0&&n<=1e6)||typeof extended!=='boolean')
      throw Error('请核对 P'+(i+1)+' 的字节数和每秒事件数。')
    const data=bytes+(can?5:0)
    // Successful TX has both an outbound command and an inbound confirmation.
    const toBoard=(7+data)*tx,toPC=(13+data)*(rx+tx)
    up+=toPC;down+=toBoard
    const stuffed=(extended?54:34)+8*bytes
    const bits=can?13+stuffed+Math.floor((stuffed-1)/4):bytes*(format==='8N1'?10:11)
    const combined=can||type==='485'
    const fraction=bits*(combined?tx+rx:Math.max(tx,rx))/rate
    return {bits,fraction,combined,toBoard,toPC}
  })
  return {capacity,pulseMs,down,up,wires,peak:Math.max(up/capacity,down/capacity,...wires.map(w=>w.fraction))}
}

// Only use operator-supplied readings. No assumption about USB descriptor or
// measured load is inferred from the connector, regulator or MCU model.
export function regulatorHeat(vin,vout,load,ta){
  const watts=vin!=null&&vout!=null&&load!=null&&vin>vout?(vin-vout)*load/1000:null
  const tj=watts!=null&&ta!=null?ta+184*watts:null
  return {watts,tj}
}
export function electricalReview(inputs,profile){
  const domains={declared:[0,500],startup:[0,2000],active:[0,2000],vin:[0,10],vout:[0,10],load:[0,2000],ta:[-50,150]}
  const missing=[],issues=[]
  for(const [k,[min,max]]of Object.entries(domains)){
    const n=inputs[k]
    if(n===null||n===undefined){missing.push(k);continue}
    if(!Number.isFinite(n)||n<min||n>max)throw Error('电气读数超出表单范围，请核对单位。')
  }
  const {declared,startup,active,vin,vout,load,ta}=inputs
  if(startup!=null&&startup>100)issues.push('USB 配置前稳态电流超过 100 mA，停止联调并核对取电。')
  if(declared!=null&&active!=null&&active>declared)issues.push('运行电流超过 USB 配置声明，停止联调。请检查负载或调整供电方案。')
  if(active!=null&&active>500)issues.push('运行电流已超出标准 USB 2.0 下行口的总线供电范围。')
  if(vin!=null&&(vin<4.35||vin>(profile?.external5V?5.1:5.25)))issues.push(profile?.external5V?'U2 输入偏离本设计预期，请复核 J4、D5 压降与 U10。':'U2 输入偏离本设计预期，需要复核 VBUS、线缆与 U10 压降。')
  if(vout!=null&&(vout<3.15||vout>3.45))issues.push('3V3 偏离本设计的首板筛查范围 3.15 至 3.45 V。')
  const slow=profile?.ports.filter(p=>p.part==='SN65HVD1470DR')??[]
  if(slow.length&&vout!=null&&vout<3.2)issues.push(slow.map(p=>'P'+(p.i+1)).join('、')+' 的 SN65HVD1470 要求在芯片处复测供电。100 Ω 负载下保证差分输出至少 2 V 需 VCC ≥ 3.2 V、结温 ≥ 0 ℃。')
  if(load!=null&&load>600)issues.push('3V3 电流超过稳压器额定值。')
  if(ta!=null&&(ta<0||ta>50))issues.push('超出本次室内台架的估算温度范围。')
  if(vin!=null&&vout!=null&&vin<=vout)issues.push('稳压器输入不高于输出，请排查测点或反向供电。')
  if(!profile?.external5V&&load!=null&&active!=null&&load>active)issues.push('3V3 负载电流大于 USB 输入读数，请按相同工况重测并排查反向供电。')
  const {watts,tj}=regulatorHeat(vin,vout,load,ta)
  if(tj!=null&&tj>=100)issues.push('估算结温达到 100 ℃ 的台架预警线，停止并复核散热和占空比。')
  return {watts,tj,issues,missing}
}
