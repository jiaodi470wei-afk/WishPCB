// Pure module, also embedded verbatim in the offline instrument page.
export const bit=(bytes,i,n)=>(bytes[i]>>>n)&1
export const hex=(v,n=2)=>v.toString(16).toUpperCase().padStart(n,'0')
export function crc32(bytes){
  let x=0xffffffff
  for(const b of bytes){
    x^=b
    for(let k=0;k<8;k++)x=(x>>>1)^(x&1?0xedb88320:0)
  }
  return (x^0xffffffff)>>>0
}
export function triggerCode(channels,mode,channel,mask,value){
  const legal=(1<<channels)-1
  if(mode==='now')return '000000'
  if(mode==='level'){
    if(!Number.isInteger(mask)||!Number.isInteger(value)||mask<1||mask>legal||value<0||value>mask||(value&~mask))
      throw Error('掩码须选择有效通道，目标值只能使用已选位。')
    return hex(mask)+hex(value)+'00'
  }
  if(!['rise','fall'].includes(mode)||!Number.isInteger(channel)||channel<0||channel>=channels)throw Error('请检查触发方式和通道。')
  const k=1<<channel
  return hex(k)+(mode==='rise'?hex(k):'00')+hex(k)
}
function checkFrame(p,cmd,b){
  if(b.length!==p.frame||b.some(v=>v>=(1<<p.channels)))throw Error('帧尺寸或通道不符合当前工程。')
  const [mask,value,edge]=cmd.match(/../g).map(v=>parseInt(v,16))
  if((value&~mask)||mask>=(1<<p.channels)||(edge&&(edge!==mask||(edge&(edge-1))))||
      (b[p.pre]&mask)!==value||(edge&&p.pre&&((b[p.pre-1]^value)&edge)===0))
    throw Error('触发点与配置不符，已拒收该帧。')
}

// A payload may contain LF, CR, NUL, or the bytes of a valid ASCII
// header. The length is fixed by the local board profile, never inferred
// by splitting a serial read on LF.
export class FrameReader{
  constructor(p,onEvent){this.p=p;this.onEvent=onEvent;this.reset()}
  reset(){this.line='';this.data=null;this.next=0}
  push(bytes){
    try{for(const b of bytes)this.byte(b)}
    catch(e){this.reset();throw e}
  }
  byte(v){
    const p=this.p
    if(this.data){
      if(this.next<this.data.length){this.data[this.next++]=v;return}
      if(v!==10||crc32(this.data)!==this.check)throw Error('串口帧不完整或 CRC 校验失败。')
      checkFrame(p,this.cmd,this.data)
      const row={type:'data',bytes:this.data,sequence:this.sequence,cmd:this.cmd}
      this.reset()
      this.onEvent(row)
      return
    }
    if(v===13)return
    if(v!==10){
      if(v<32||v>126||this.line.length>=96)throw Error('通信格式错误，请核对串口与固件。')
      this.line+=String.fromCharCode(v)
      return
    }
    const s=this.line
    this.line=''
    if(!s||s==='IDLE')return
    if(s==='WPLOGIC 1 '+p.key)return this.onEvent({type:'ready'})
    if(s==='ARMED '+p.key)return this.onEvent({type:'armed'})
    if(/^ERR [A-Z]+$/.test(s))return this.onEvent({type:'error',message:s.slice(4)})
    const m=/^DATA ([0-9A-F]{12}) ([0-9A-F]{8}) ([0-9A-F]{6}) ([0-9A-F]{4}) ([0-9A-F]{8})$/.exec(s)
    if(!m||m[1]!==p.key||parseInt(m[4],16)!==p.frame)throw Error('设备型号或采样配置不匹配，请用本工程的固件和查看器。')
    this.sequence=parseInt(m[2],16)
    this.cmd=m[3];this.check=parseInt(m[5],16)
    this.data=new Uint8Array(p.frame)
  }
}

export function asCSV(p,b){
  const head=['index','time_us','trigger',...Array.from({length:p.channels},(_,i)=>'D'+i)]
  return [head.join(','),...Array.from(b,(v,i)=>[i,((i-p.pre)*1e6/p.sampleHz).toFixed(6),+(i===p.pre),
    ...Array.from({length:p.channels},(_,k)=>(v>>k)&1)].join(','))].join('\r\n')+'\r\n'
}
export function fromCSV(p,s){
  const rows=s.trim().split(/\r?\n/)
  const first=asCSV(p,[]).trim()
  if(rows.shift()!==first||rows.length!==p.frame)throw Error('请导入路数、采样率和长度一致的愿板 CSV。')
  return Uint8Array.from(rows,(line,i)=>{
    const a=line.split(',')
    if(a.length!==p.channels+3||a[0]!==String(i)||a[1]!==((i-p.pre)*1e6/p.sampleHz).toFixed(6)||
      a[2]!==String(+(i===p.pre))||!a.slice(3).every(v=>v==='1'||v==='0'))throw Error('CSV 采样数据或时基不符。')
    return a.slice(3).reduce((bits,v,k)=>bits|(+v<<k),0)
  })
}
export function asVCD(p,b){
  const lines=['$version WishPCB Logic 1 $end','$timescale 1 ps $end','$scope module probes $end']
  for(let k=0;k<p.channels;k++)lines.push('$var wire 1 d'+k+' D'+k+' $end')
  lines.push('$var wire 1 t trigger $end','$upscope $end','$enddefinitions $end')
  const time=i=>'#'+Math.round(i*1e12/p.sampleHz)
  for(let i=0;i<b.length;i++){
    const changed=i===0?255:b[i]^b[i-1]
    if(!changed&&i!==p.pre&&i!==p.pre+1)continue
    lines.push(time(i))
    for(let k=0;k<p.channels;k++)if((changed>>k)&1)lines.push(bit(b,i,k)+'d'+k)
    if(i===0||i===p.pre||i===p.pre+1)lines.push(+(i===p.pre)+'t')
  }
  lines.push(time(b.length))
  if(p.pre===b.length-1)lines.push('0t')
  return lines.join('\n')+'\n'
}


export function metrics(b,k,from=0,to=b.length){
  let first,last,count=0,high=0,low=0,pulses=0,lows=0,prev=from
  for(let i=from+1;i<to;i++){
    if(!((b[i]^b[i-1])&(1<<k)))continue
    const up=bit(b,i,k)
    if(up){first??=i;last=i;count++}
    if(prev!==from){
      if(up){low+=i-prev;lows++}
      else{high+=i-prev;pulses++}
    }
    prev=i
  }
  return {cycles:Math.max(0,count-1),period:count>1?(last-first)/(count-1):null,
    high:pulses?high/pulses:null,low:lows?low/lows:null}
}
export function widthAt(b,k,i){
  const level=bit(b,i,k)
  let left=i,right=i+1
  while(left>0&&bit(b,left-1,k)===level)left--
  while(right<b.length&&bit(b,right,k)===level)right++
  return {left,right,level,complete:left>0&&right<b.length}
}
export function uartEvents(b,k,hz,baud){
  if(!Number.isFinite(baud)||baud<=0||baud>hz/8)throw Error('UART 每位至少需要 8 个采样点。')
  const step=hz/baud,out=[]
  for(let i=1;i<b.length;i++){
    if(bit(b,i,k)||!bit(b,i-1,k))continue
    const sample=n=>i+Math.floor((n+.5)*step)
    if(sample(9)>=b.length)break
    if(bit(b,sample(0),k))continue
    let v=0
    for(let j=0;j<8;j++)v|=bit(b,sample(j+1),k)<<j
    const ok=!!bit(b,sample(9),k)
    out.push({type:'UART',channel:k,start:i,end:sample(9),ok,value:v,
      text:'D'+k+'   0x'+hex(v)+(ok?(v>=32&&v<=126?'   '+String.fromCharCode(v):''):'   停止位错误')})
    i=sample(9)
  }
  return out
}
export function i2cEvents(b,[scl,sda]){
  const out=[]
  let active=false,address=false,bits=0,x=0,start=0
  for(let i=1;i<b.length;i++){
    const prev=bit(b,i-1,scl),clock=bit(b,i,scl)
    const d=bit(b,i,sda)
    if(prev&&clock&&d!==bit(b,i-1,sda)){
      const text=d?'STOP':active?'RESTART':'START'
      if(!d||active)out.push({type:'I²C',start:i,end:i,ok:true,text})
      active=!d;bits=0;x=0;address=true
      continue
    }
    if(prev||!clock||!active)continue
    if(bits===0)start=i
    if(bits++<8){x=(x<<1)|d;continue}
    const value=address?x>>1:x
    out.push({type:'I²C',start,end:i,ok:true,address,ack:!d,value,
      text:(address?'地址 0x'+hex(value)+(x&1?'  读':'  写'):'数据 0x'+hex(x))+(d?'  NACK':'  ACK')})
    bits=0;address=false;x=0
  }
  return out
}
export function spiEvents(b,[sck,mosi,miso,cs],mode=0,lsb=false){
  const out=[]
  const edge=(mode>>1)^(mode&1)?0:1
  let armed=false,position=0,start=0,tx=0,rx=0
  for(let i=1;i<b.length;i++){
    if(bit(b,i,cs)){armed=false;position=tx=rx=0;continue}
    // An already asserted CS at the start of the capture might be mid-byte.
    if(bit(b,i-1,cs))armed=true
    if(!armed||bit(b,i,sck)!==edge||bit(b,i-1,sck)===edge)continue
    if(position===0)start=i
    const shift=lsb?position:7-position
    tx|=bit(b,i,mosi)<<shift;rx|=bit(b,i,miso)<<shift
    if(++position===8){
      out.push({type:'SPI',start,end:i,ok:true,tx,rx,text:'MOSI 0x'+hex(tx)+'  ·  MISO 0x'+hex(rx)})
      position=tx=rx=0
    }
  }
  return out
}
export function quadrature(b,[a,c]){
  const out=[]
  const state=i=>bit(b,i,a)*2+bit(b,i,c)
  const step=[0,-1,1,2,1,0,2,-1,-1,2,0,1,2,1,-1,0]
  let count=0,errors=0
  for(let i=1;i<b.length;i++){
    const delta=step[(state(i-1)<<2)+state(i)]
    if(!delta)continue
    if(delta===2)errors++
    else count+=delta
    out.push({type:'AB',start:i,end:i,ok:delta!==2,count,errors,text:delta===2?'非法双跳变':(delta>0?'正向':'反向')+'    ×4 计数 '+count})
  }
  return out
}


export const baudFor=p=>p.uartBaud??[115200,57600,38400,19200,9600,4800,2400,1200].find(n=>n<=p.sampleHz/8)
export function demonstration(p,{mode=p.spiMode??0,lsb=p.lsbFirst??false,baud=baudFor(p)}={}){
  const n=p.frame,b=new Uint8Array(n),d=p.decode
  const center=Math.max(n*.32,Math.min(n*.68,p.pre))
  const start=Math.max(2,Math.round(center-180))
  const set=(k,i,j,high)=>{
    if(high===0)return
    for(let a=Math.max(0,i);a<Math.min(j,n);a++)b[a]|=1<<k
  }
  if(d.spi){
    const [s,tx,rx,cs]=d.spi,cpol=mode>>1,cpha=mode&1
    const half=Math.max(4,Math.min(10,Math.round(n/300)))
    let pos=Math.max(2,start-120)
    set(cs,0,pos,1);set(s,0,pos,cpol)
    // Asynchronous data changes are separated from the sampling edge
    // even in the synthetic fixture. CS asserts before the first SCK.
    set(s,pos,pos+half,cpol);pos+=half
    for(const [a,c] of [[0xa5,0x3c],[0x42,0xf0],[0x09,0xab]])for(let j=0;j<8;j++){
      const shift=lsb?j:7-j,delay=cpha?half:0
      set(s,pos,pos+half,cpol)
      set(s,pos+half,pos+2*half,1-cpol)
      set(tx,pos+delay,pos+delay+half*2,(a>>shift)&1)
      set(rx,pos+delay,pos+delay+half*2,(c>>shift)&1)
      pos+=half*2
    }
    set(s,pos,n,cpol);set(cs,pos+2*half,n,1)
  }
  if(d.i2c){
    const [s,data]=d.i2c
    let pos=0
    const span=(v,c,m=5)=>{set(data,pos,pos+m,v);set(s,pos,pos+m,c);pos+=m}
    span(1,1,start);span(0,1)
    const byte=(x,nack=0)=>{
      for(let j=7;j>=-1;j--){
        const v=j<0?nack:(x>>j)&1
        span(v,0,10);span(v,1,10)
      }
    }
    byte(0x90);byte(0x02)
    span(1,0,10);span(1,1,10);span(0,1,5)
    byte(0x91);byte(0x5a,1)
    span(0,0,10);span(0,1,10);span(1,1,n)
  }
  for(const [j,k] of (d.uart??[]).entries()){
    const step=p.sampleHz/baud
    let pos=Math.max(4,start-90+j*190)
    set(k,0,pos,1)
    for(const v of (j?[0x4f,0x4b]:[0x57,0x50,0x43,0x42])){
      const next=a=>Math.round(pos+a*step)
      for(let bit=0;bit<8;bit++)set(k,next(bit+1),next(bit+2),(v>>bit)&1)
      set(k,next(9),next(11),1);pos=next(11)
    }
    set(k,pos,n,1)
  }
  if(d.ab){
    const [a,c]=d.ab
    for(let i=0;i<n;i++){
      const pos=Math.floor(i/24)%4
      set(a,i,i+1,+(pos===1||pos===2));set(c,i,i+1,+(pos===2||pos===3))
    }
  }
  const known=Object.values(d).flat().filter(i=>!d.pulse?.includes(i))
  for(let k=0;k<p.channels;k++)if(!known.includes(k)){
    for(let i=0;i<n;i++)if(p.protocols.includes('bus')?(Math.floor(i/8)>>k)&1:(i%(80+k*20))<24+k*10)b[i]|=1<<k
  }
  return b
}

export function decodeFrame(p,b,options={}){
  const result=[],d=options.decode??p.decode
  if(d.spi)result.push(...spiEvents(b,d.spi,options.mode??p.spiMode,options.lsb??p.lsbFirst))
  if(d.i2c)result.push(...i2cEvents(b,d.i2c))
  if(d.uart)for(const k of d.uart)result.push(...uartEvents(b,k,p.sampleHz,options.baud??baudFor(p)))
  if(d.ab)result.push(...quadrature(b,d.ab))
  if(p.protocols.includes('bus'))for(let i=0;i<b.length;i++){
    if(i>0&&b[i]===b[i-1])continue
    result.push({type:'BUS',start:i,end:i,value:b[i],text:'0x'+hex(b[i])+'  ·  '+b[i].toString(2).padStart(p.channels,'0')})
  }
  if(d.pulse)for(const k of d.pulse){
    let edge=-1
    for(let i=1;i<b.length;i++)if(((b[i]^b[i-1])>>k)&1){
      if(bit(b,i,k))edge=i
      else if(edge>=0)result.push({type:'PW',channel:k,start:edge,end:i,ok:true,width:i-edge,text:'D'+k+'   '+((i-edge)*1e6/p.sampleHz).toFixed(3)+' µs'})
    }
  }
  return result.sort((a,b)=>a.start-b.start)
}
