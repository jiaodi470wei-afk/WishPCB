/* Shared with the standalone Web Serial console. No external imports. */
export const hex=(n,w=2)=>n.toString(16).toUpperCase().padStart(w,'0')
export const hexBytes=a=>Array.from(a,n=>hex(n)).join(' ')
export function crc16(bytes){
  let crc=65535
  for(const b of bytes){
    crc^=b<<8
    for(let i=0;i<8;i++)crc=((crc<<1)^((crc&32768)?0x1021:0))&65535
  }
  return crc
}
export function packet(code,index=0,payload=[]){
  if(payload.length>38||![code,index,...payload].every(b=>Number.isInteger(b)&&b>=0&&b<=255))throw Error('无效的数据包')
  const p=Uint8Array.of(165,90,code,index,payload.length,...payload,0,0)
  const c=crc16(p.subarray(2,-2))
  p[p.length-2]=c&255;p[p.length-1]=c>>>8
  return p
}
export function decoder(onFrame,onError=()=>{}){
  const f=[]
  return chunk=>{
    for(const b of chunk){
      f.push(b)
      while(f.length){
        if(f[0]===165&&(f.length<2||f[1]===90)){
          if(f.length<5)break
          const n=f[4]
          if(n<=38){
            if(f.length<n+7)break
            if(crc16(f.slice(2,n+5))===(f[n+5]|f[n+6]<<8)){
              const frame=f.splice(0,n+7)
              onFrame(frame[2],frame[3],Uint8Array.from(frame.slice(5,n+5)))
              continue
            }
          }
          onError()
        }
        f.shift()
      }
    }
  }
}
export function readHex(text){
  const s=text.trim()
  if(!s)return []
  const words=s.split(/[\s,，]+/)
  if(words.some(w=>!/^(?:0x)?(?:[a-f\d]{2})+$/i.test(w)))throw Error('每字节用两位十六进制表示，例如 01 A5 00')
  return words.flatMap(w=>w.replace(/^0x/i,'').match(/../g).map(v=>parseInt(v,16)))
}
export function sendBody(port,text,idText,extended=false){
  const bytes=readHex(text)
  if(port.type!=='can'){
    if(!bytes.length||bytes.length>32)throw Error('串口每次可发 1 至 32 字节')
    return bytes
  }
  if(bytes.length>8)throw Error('经典 CAN 每帧最多 8 字节')
  const raw=idText.trim().replace(/^0x/i,'')
  if(!/^[a-f\d]{1,8}$/i.test(raw)||parseInt(raw,16)>(extended?0x1fffffff:0x7ff))
    throw Error(extended?'扩展帧 ID 应在 0 至 1FFFFFFF 之间':'标准帧 ID 应在 0 至 7FF 之间')
  const id=parseInt(raw,16)|(extended?0x80000000:0)
  return [id&255,id>>>8&255,id>>>16&255,id>>>24,bytes.length,...bytes]
}
const u32=(a,i)=>(a[i]|a[i+1]<<8|a[i+2]<<16|a[i+3]<<24)>>>0
export function parsePacket(ports,code,index,p){
  if(code===0x81&&!index&&p.length===12){
    const key=String.fromCharCode(...p)
    if(/^[A-F0-9]{12}$/.test(key))return {kind:'key',key}
  }
  if(code===0x82&&!index&&p.length===22){
    return {kind:'status',armed:!!(p[0]&1),permit:!!(p[0]&2),ready:!!(p[0]&4),linked:!!(p[0]&8),
      fault:!!(p[0]&16),can:p[1],ms:u32(p,2),errors:u32(p,6),host:u32(p,10),lost:u32(p,14),failed:u32(p,18)}
  }
  if(code===0x83&&index<=ports.length&&p.length===1){
    const reasons=['','配置码不匹配','没有发送许可或尚未就绪','报文参数不正确','接口忙，请稍后重试','CAN 发送失败，检查应答节点和总线','CAN 初始化失败或总线关闭','CAN 发送结果未确认，报文可能已发出。请核对对端记录，避免重复发送。']
    return {kind:'error',port:index,reason:p[0],...(p[0]===7?{uncertain:true}:{}),message:(index?'P'+index+' · ':'')+(reasons[p[0]]||'设备拒绝请求')}
  }
  if((code===0x90||code===0x91)&&index>0&&index<=ports.length&&p.length>=7&&p.length<=38){
    const port=ports[index-1]
    const row={kind:'event',port:index,name:port.name,seq:p[0]|p[1]<<8,ms:u32(p,2),dir:code===0x90?'RX':'TX',
      id:'',format:port.format,dlc:p.length-6,bytes:hexBytes(p.slice(6))}
    if(port.type==='can'){
      const word=u32(p,6),ext=!!(word>>>31),rtr=!!(word&0x40000000),dlc=p[10],id=word&0x1fffffff
      if(p.length<11||dlc>8||word&0x20000000||!ext&&id>2047||p.length!==11+(rtr?0:dlc)||rtr&&code===0x91)return null
      Object.assign(row,{id:hex(id,ext?8:3),dlc,format:(ext?'EXT':'STD')+(rtr?' RTR':''),bytes:hexBytes(p.slice(11))})
    }
    return row
  }
  return null
}
export function logCsv(rows,profile,demo=false){
  const table=[['source','profile','uptime_ms','sequence','port','bus','direction','format','id_hex','length','payload_hex'],
    ...rows.map(r=>[demo?'DEMO':'DEVICE',profile,r.ms,r.seq,'P'+r.port,r.name,r.dir,r.format,r.id,r.dlc,r.bytes])]
  return '\ufeff'+table.map(a=>a.join(',')).join('\r\n')+'\r\n'
}
export function keepRow(r,filter,dir,q){
  if(filter&&r.port!==filter||dir&&r.dir!==dir)return false
  const query=q.replace(/\s/g,'').replace(/^0X/i,'').toUpperCase()
  return !query||r.bytes.replace(/ /g,'').includes(query)||r.id.includes(query)
}
