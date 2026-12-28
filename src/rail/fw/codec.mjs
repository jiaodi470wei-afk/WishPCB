// Shared by the self-contained reader and protocol fixtures. No serial or DOM I/O.
export function crc16(bytes){
  let v=65535
  for(const b of bytes){
    v^=b<<8
    for(let i=0;i<8;i++)v=((v<<1)^((v&32768)?0x1021:0))&65535
  }
  return v
}
export function checksum32(frames){
  let v=-1
  for(const {bytes} of frames)for(const b of bytes){
    v^=b
    for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0)
  }
  return (~v)>>>0
}
const base16=(v,n)=>v.toString(16).toUpperCase().padStart(n,'0')
export function encodePacket(bytes){
  return '@'+Array.from(bytes,c=>base16(c,2)).join('')+base16(crc16(bytes),4)
}
export function decodePacket(line,p){
  if(line.length!==p.frameBytes*2+5||!/^@[0-9A-F]+$/i.test(line))throw Error('数据帧长度或格式不符')
  const bytes=Uint8Array.from(line.slice(1,-4).match(/../g),s=>parseInt(s,16))
  if(crc16(bytes)!==parseInt(line.slice(-4),16))throw Error('帧 CRC16 校验失败')
  const d=new DataView(bytes.buffer),low=bytes[6],high=bytes[7]
  if((low|high)>>p.channels)throw Error('通道标记越界')
  const values=p.io.map((c,i)=>{
    const raw=d.getInt16(8+4*i,true),bus=d.getUint16(10+4*i,true)
    const uv=bus*c.busUv,nv=raw*c.rawNv
    const under=!!(low&1<<i),over=!!(high&1<<i)
    if(under!==(uv<c.mV*10*p.underPct)||over!==(nv>=c.mA*c.mOhm*10*p.overPct))
      throw Error('CH'+(i+1)+' 阈值与本版不符')
    if(bus>(c.type==='ina226'?32767:8191))throw Error('母线码越界')
    const V=uv/1e6,mA=nv/c.mOhm/1000
    const clip=Math.abs(nv)>=c.fsUv*1000-c.stepUa*c.mOhm
    return {raw,bus,V,mA,mW:V*mA,under,over,clip,limit:Math.abs(mA)>c.mA||V>15}
  })
  return {line,bytes,stamp:d.getUint32(0,true),seq:d.getUint16(4,true),low,high,values}
}

// Store absolute totals on every retained reading so that seeking does not
// recompute energy. Across a discontinuity keep the total but omit that area.
export function accumulate(frame,prev,p){
  const dt=prev?(frame.stamp-prev.stamp)>>>0:0
  const gap=!!prev&&(((frame.seq-prev.seq)&65535)!==1||!dt||dt>1.6e6/p.rate)
  frame.gap=gap
  frame.gaps=(prev?.gaps??0)+Number(gap)
  frame.us=(prev?.us??0)+(prev&&(!dt||dt>0x7fffffff)?Math.round(1e6/p.rate):dt)
  frame.values.forEach((v,i)=>{
    const a=prev?.values[i]
    const hours=(!a||gap||v.clip||a.clip)?0:dt/3.6e9
    v.mAh=(a?.mAh??0)+(v.mA+(a?.mA??0))*.5*hours
    v.Wh=(a?.Wh??0)+(v.mW+(a?.mW??0))*.0005*hours
    v.peakMa=Math.max(a?.peakMa??v.mA,v.mA)
    v.peakMw=Math.max(a?.peakMw??v.mW,v.mW)
    v.clips=(a?.clips??0)+Number(v.clip)
  })
  return frame
}
export function seriesOf(lines,p){
  const result=[]
  for(const line of lines)result.push(accumulate(decodePacket(line,p),result.at(-1),p))
  return result
}
export function recordMeta(line,p){
  const m=/^(REPLAY|SAVED) ([0-9A-F]{12}) ([0-9A-F]{8}) ([0-9A-F]{4}) ([0-9A-F]{8})$/.exec(line)
  if(!m||!p.record||m[2]!==p.key||parseInt(m[4],16)!==p.frames)throw Error('记录版本或长度不匹配')
  return {generation:parseInt(m[3],16),crc:parseInt(m[5],16)}
}
export function verifiedWindow(frames,meta,p){
  if(!p.record||frames.length!==p.frames)throw Error('记录帧数不完整')
  if(checksum32(frames)!==meta.crc)throw Error('记录 CRC32 校验失败')
  const result=seriesOf(frames.map(f=>f.line),p)
  if(result.at(-1).gaps)throw Error('记录不连续')
  if(!(result[p.pre].low||result[p.pre].high))throw Error('记录缺少触发标记')
  return result
}

export function csvOf(frames,p,source,trigger=-1){
  const keys=['raw_shunt','raw_bus','V','mA','mW','peak_mA','peak_mW','mAh','Wh','under','over','clipped','over_rating']
  const lines=[['profile','source','seq','stamp_us','time_us','gap','trigger',...p.io.flatMap((c,i)=>keys.map(k=>'CH'+(i+1)+'_'+k))].join(',')]
  const t0=frames[trigger]?.us??0
  if(!/^[A-Za-z0-9_]+$/.test(source))throw Error('数据来源无效')
  for(const [i,f] of frames.entries()){
    lines.push([p.key,source,f.seq,f.stamp,f.us-t0,+f.gap,+(i===trigger),
      ...f.values.flatMap(v=>[v.raw,v.bus,v.V,v.mA,v.mW,v.peakMa,v.peakMw,v.mAh.toFixed(10),v.Wh.toFixed(12),
        +v.under,+v.over,+v.clip,+v.limit])].join(','))
  }
  return '\ufeff'+lines.join('\r\n')+'\r\n'
}

// Local file includes the exact wire frames. It is for replay, not provenance.
// Mark files and simulated input separately from a live or device read-back.
export function packLog(frames,p,demo,trigger=-1){
  if(!frames.length)throw Error('没有数据')
  return ['WPRAIL-LOG 1',p.key,demo?'DEMO':'DATA',frames.length,trigger,base16(checksum32(frames),8)].join(' ')+'\n'+frames.map(f=>f.line).join('\n')+'\n'
}
export function unpackLog(text,p){
  if(text.length>8e6)throw Error('记录文件太大')
  const [header,...lines]=text.trim().split(/\r?\n/)
  const m=/^WPRAIL-LOG 1 ([0-9A-F]{12}) (DEMO|DATA) (\d+) (-?\d+) ([0-9A-F]{8})$/.exec(header)
  if(!m||m[1]!==p.key||+m[3]!==lines.length||lines.length>60000||!lines.length)throw Error('文件版本、配置或长度不匹配')
  const frames=seriesOf(lines,p),trigger=+m[4]
  if(checksum32(frames)!==parseInt(m[5],16))throw Error('记录 CRC32 校验失败')
  if(trigger!==-1&&(!frames[trigger]||!(frames[trigger].low||frames[trigger].high)))throw Error('触发点无效')
  return {frames,trigger,demo:m[2]==='DEMO'}
}
export function simulated(p){
  const n=p.record?p.frames:10*p.rate+1,at=p.record?p.pre:6*p.rate
  const lines=[]
  for(let k=0;k<n;k++){
    const data=new Uint8Array(p.frameBytes),d=new DataView(data.buffer)
    d.setUint32(0,Math.floor(1e6*k/p.rate),true)
    d.setUint16(4,k,true)
    for(const [i,c] of p.io.entries()){
      const t=k/p.rate,hit=k>=at&&i===p.channels-1&&k-at<=Math.floor(p.rate*.35)
      const noise=Math.sin(5*t+2*i)*.015+Math.sin(13*t+3*i)*.006
      const fraction=.23+.22*(1+Math.sin(1.9*t+i))+.075*(Math.cos(12*t+i)>0)+noise
      const load=hit?(.5+p.overPct/200):Math.min(fraction,.89*p.overPct/100)
      const voltage=hit?.84*p.underPct/100:Math.max(.995,.997+noise*.22-.01*fraction)
      const bus=Math.round(c.mV*1000*voltage/c.busUv),raw=Math.round(c.mA*c.mOhm*1000*load/c.rawNv)
      d.setInt16(8+4*i,raw,true)
      d.setUint16(10+4*i,bus,true)
      if(bus*c.busUv<c.mV*10*p.underPct)data[6]|=1<<i
      if(raw*c.rawNv>=c.mA*c.mOhm*10*p.overPct)data[7]|=1<<i
    }
    lines.push(encodePacket(data))
  }
  return {frames:seriesOf(lines,p),trigger:at}
}
