// 每个通道从接线端子到固件使用同一个编号。D1、D2 与既有工程保持一致。
// 普通版 XIAO RP2040 的 D0..D3 对应 GP26..GP29。C3 片内只使用已核实的两路 ADC1。
export const analogPins=[1,2,0,3]
export const pinNumber=channel=>8+analogPins[channel-1]
// 旧工程保留 rangeV/rangesV 和原有帧格式。电流量程始终带单位，避免把 20 mA 当作 20 V。
export const isCurrent=v=>v==='4-20mA'||v==='0-20mA'
export const scaleLabel=v=>isCurrent(v)?v[0]+'–20 mA':'0–'+v+' V'
export const rangeFor=(s,channel)=>s.signals?.[channel-1]??s.rangesV?.[channel-1]??s.rangeV
export const taggedFrame=s=>!!s.signals||s.rangeV>5||!!s.rangesV?.some(v=>v>5)
export const frameSize=s=>s.inputs>2||taggedFrame(s)?32:16
export const fullScales=s=>Array.from({length:s.inputs},(_,i)=>rangeFor(s,i+1))
export const oneWirePin=s=>s.inputs===4&&!s.externalAdc?(s.rs485?9:6):3
export const adcPort=(s,i)=>s.externalAdc?'U5.'+i:'U1.'+pinNumber(i)
export const adcLabel=(s,i)=>s.externalAdc?'U5 · CH'+(i-1):'D'+analogPins[i-1]

export function setRanges(s,input,previous){
  if(!Number.isInteger(s.inputs)||s.inputs<0||s.inputs>4)
    throw new Error('目前支持 1 至 4 路共地直流输入。')
  if(Object.hasOwn(input,'lockInputs')){
    if(!Array.isArray(input.lockInputs)||!input.lockInputs.length||
      input.lockInputs.some(n=>!Number.isInteger(n)||n<1||n>(previous?.inputs??0)))
      throw new Error('只能锁定父版已有通道的量程。')
    s.lockedRanges=[...new Set([...(previous.lockedRanges??[]),...input.lockInputs])].sort((a,b)=>a-b)
  }
  if(!s.inputs){
    if(['rangeV','rangesV','channel','signals'].some(k=>Object.hasOwn(input,k)))throw new Error('请指定直流采集路数和量程。')
    return
  }
  const before=previous?.inputs?fullScales(previous):[]
  let ranges
  const grouped=Object.hasOwn(input,'signals')
  if(grouped){
    if(!Array.isArray(input.signals)||input.signals.length!==s.inputs||!input.signals.some(isCurrent)||
      ['rangeV','rangesV','channel'].some(k=>Object.hasOwn(input,k)))
      throw new Error('混合输入需逐路给出完整的 signals 列表，电流用 4-20mA 或 0-20mA，电压用满量程数值。')
    ranges=[...input.signals]
  }else if(Object.hasOwn(input,'channel')){
    if(!previous||!Number.isInteger(input.channel)||input.channel<1||input.channel>before.length||
      s.inputs!==before.length||input.rangesV!==undefined||input.rangeV===undefined)
      throw new Error('单路量程修改需要父版已有通道、明确的编号和一个新量程。')
    ranges=[...before]
    ranges[input.channel-1]=input.rangeV
  }else if(Object.hasOwn(input,'rangesV')){
    if(!Array.isArray(input.rangesV)||input.rangesV.length!==s.inputs||input.rangeV!==undefined)
      throw new Error('请按输入路数逐一指定量程，不能同时指定统一量程。')
    ranges=[...input.rangesV]
  }else if(Object.hasOwn(input,'rangeV')){
    // 「再加一路 3.3 V」只约束新增的通道。若需整体修改，传完整的量程列表。
    ranges=s.inputs>before.length?[...before,...Array(s.inputs-before.length).fill(input.rangeV)]:
      Array(s.inputs).fill(input.rangeV)
  }else ranges=before
  if(ranges.length!==s.inputs||ranges.some((v,i)=>isCurrent(v)?!grouped&&before[i]!==v:
    !Number.isFinite(v)||v<.5||v>10||Math.round(v*1000)/1000!==v))
    throw new Error('请明确每路直流量程。电压由 0 V 起，满量程 0.5–10 V，最多三位小数。电流支持 4–20 mA 和 0–20 mA。')
  for(const i of s.lockedRanges??[])if(ranges[i-1]!==before[i-1])throw new Error('第 '+i+' 路量程已锁定，不能修改。')
  for(const [i,v] of before.entries())if(isCurrent(v)!==isCurrent(ranges[i]))
    throw new Error('第 '+(i+1)+' 路已固定为'+(isCurrent(v)?'电流采样':'电压分压')+'电路，切换类型需要改网。请新增一路或新建设计。')
  delete s.signals
  delete s.rangeV
  delete s.rangesV
  if(ranges.some(isCurrent))s.signals=ranges
  else if(ranges.every(v=>v===ranges[0]))s.rangeV=ranges[0]
  else s.rangesV=ranges
  if(s.rangesV||s.inputs>2||s.externalAdc||taggedFrame(s))s.inputMarkings=true
}
