// Steady-state board → host budget, in bytes/s at nominal line rates.
// Only cyclic status and RX events. No handshake, TX confirmations, other
// status changes, errors, scheduler stalls or measurements of USB latency.
// Keep all dependencies inside this function for the offline bench page.
export function receiveBudget(profile){
  const positive=n=>Number.isSafeInteger(n)&&n>0
  if(!positive(profile?.baud)||!positive(profile.idleMs)||profile.idleMs<4||!Array.isArray(profile.ports))
    throw Error('请核对主机速率、心跳超时与通信端口。')
  // link.mjs polls with 0x02. Only the 0x82 reply travels upstream.
  // packet.h wraps the 22-byte status in 7 bytes of framing.
  const capacity=profile.baud/10,warningAt=capacity*4/5
  const pulseMs=Math.min(400,Math.floor(profile.idleMs/4))
  const heartbeat=(7+22)*1000/pulseMs
  const overhead=7+6,chunk=32,timeoutMs=3 // event header, MAX_BURST, serial_loop
  const reportBytes=overhead+5+8 // CAN ID, DLC and eight data bytes
  let can=null
  const ports=profile.ports.map((p,index)=>{
    if(!positive(p?.rate))throw Error('请核对 P'+(index+1)+' 速率。')
    const {i=index,type,rate,format}=p
    if(type==='can'){
      if(can)throw Error('本通信台只支持一路经典 CAN。')
      // Same stuffing bound as limits.mjs. The 13 fixed bits include the
      // intermission. The no-stuff figures are optimistic upper bounds.
      const frame=base=>{
        const stuffed=base+8*8,minBits=stuffed+13,maxBits=minBits+Math.floor((stuffed-1)/4)
        return {minBits,maxBits,maxFps:Math.floor(rate/minBits),stuffedFps:Math.floor(rate/maxBits)}
      }
      const standard=frame(34),extended=frame(54)
      can={i,rate,reportBytes,standard,extended}
      // No incoming event rate was specified. A bus bit rate is not a
      // payload byte rate. The remaining CAN allowance is scenario-specific.
      return {i,type,rate,bits:null,payload:null,up:null,spanMs:null}
    }
    if(!['uart','232','422','485'].includes(type)||!['8N1','8N2','8E1','8O1'].includes(format))
      throw Error('请核对 P'+(index+1)+' 的接口与每字符位数。')
    const bits=format==='8N1'?10:11,payload=rate/bits
    // A 32-byte event is an ideal packing bound. The first-to-last span
    // can exceed the firmware timeout even with continuous incoming data.
    return {i,type,rate,format,bits,payload,up:payload*(chunk+overhead)/chunk,spanMs:(chunk-1)*1000/payload}
  })
  const uartPayload=ports.reduce((n,p)=>n+(p.payload??0),0)
  const allowance=(limit,up)=>can?Math.min(can.standard.maxFps,Math.floor(Math.max(0,limit-up)/reportBytes)):null
  if(can){
    can.soloFps=allowance(capacity,heartbeat)
    can.solo80Fps=allowance(warningAt,heartbeat)
  }
  const samples=[1,4,8,16,chunk].map(bytes=>{
    const uartUp=uartPayload*(bytes+overhead)/bytes,up=heartbeat+uartUp
    const remaining=Math.max(0,capacity-up)
    // The 80% policy applies to the entire PC uplink, not its remainder.
    const canFps=allowance(capacity,up),can80Fps=allowance(warningAt,up)
    // A saturated, error-free stream of valid 8-byte frames must report
    // at least rate/160 events per second, even using extended IDs and the
    // longest stuffing bound. Keep that real-valued rate until comparison.
    const fullMinUp=up+(can?can.rate/can.extended.maxBits*reportBytes:0)
    return {bytes,uartUp,up,fraction:up/capacity,remaining,canFps,can80Fps,
      fullMinUp,uartOverload:up>capacity,overload:fullMinUp>capacity}
  })
  const best=samples[samples.length-1]
  return {capacity,pulseMs,heartbeat,warningAt,timeoutMs,ports,uartPayload,can,best,samples,overload:best.overload}
}
