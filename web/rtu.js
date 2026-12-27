// 与设备的 FC04 映射一一对应。只对用户粘贴的十六进制字节求值，不访问串口。
function check(bytes){
  let n=0xffff
  for(const byte of bytes){
    n^=byte
    for(let bit=0;bit<8;bit++)n=(n>>>1)^((n&1)?0xa001:0)
  }
  return n
}
function frame(bytes){
  const crc=check(bytes)
  return [...bytes,crc&255,crc>>8].map(b=>b.toString(16).padStart(2,'0')).join(' ').toUpperCase()
}
export function readCommand(s){
  if(!s.rs485||!Number.isInteger(s.station)||s.station<1||s.station>247)throw Error('请选择有效的采集从站。')
  return frame([s.station,4,0,0,0,17])
}
function profile(s){
  return Array.from({length:4},(_,i)=>{
    if(i>=s.inputs)return 0
    const scale=s.signals?.[i]??s.rangesV?.[i]??s.rangeV
    return typeof scale==='string'?0x8000+Number(scale[0])*1000:Math.round(scale*1000)
  })
}
export function exampleReply(s){
  const codes=profile(s)
  const samples=codes.map(c=>!c?65535:c&0x8000?(20000+(c&32767))/2:Math.round(c/2))
  const flags=1+(s.clock?8:0)+(s.fan?16:0)
  const stamp=s.clock?86400:360
  const words=[0x0100,flags,12,1,s.sensor?227:32768,s.sensor==='DHT20'?518:65535,s.light?345:65535,
    ...samples,...codes,stamp>>16,stamp&65535]
  return frame([s.station,4,34,...words.flatMap(w=>[w>>8,w&255])])
}
export function parseReply(s,raw){
  if(raw.length>500)throw Error('请只粘贴一帧响应。')
  const data=raw.replace(/\s+/g,'')
  if(!/^([0-9a-f]{2})+$/i.test(data)||![10,78].includes(data.length))throw Error('请粘贴完整的 39 字节响应或 5 字节异常帧。')
  const bytes=data.match(/../g).map(v=>parseInt(v,16))
  if(check(bytes)!==0)throw Error('CRC 校验失败，请检查丢字节、帧边界和串口设置。')
  if(bytes[0]!==s.station)throw Error('收到站号 '+bytes[0]+'，本板为 '+s.station+'。')
  if(bytes[1]===0x84&&bytes.length===5)throw Error('从站异常 '+bytes[2]+'，'+({1:'功能码不支持',2:'地址越界',3:'数量不合法'}[bytes[2]]??'请检查设备')+'。')
  if(bytes[1]!==4||bytes[2]!==34||bytes.length!==39)throw Error('需要从 0 起读取 17 个输入寄存器。')
  const words=Array.from({length:17},(_,i)=>bytes[i*2+3]*256+bytes[i*2+4])
  if(words[0]!==0x0100)throw Error('寄存器表版本不匹配。')
  const state=words[1]
  if((state&~63)||(state&3)===3||((state&32)&&(!(state&16)||!(state&1))))
    throw Error('状态位冲突，请核对从站固件和寄存器表。')
  const mismatch=profile(s).findIndex((code,i)=>code!==words[11+i])
  if(mismatch>=0)throw Error('第 '+(mismatch+1)+' 路量程或单位与当前工程不符，请核对固件版本。')
  if(Boolean(state&8)!==s.clock||Boolean(state&16)!==s.fan)throw Error('时钟或风扇配置与当前工程不符。')
  if(state&2)throw Error('从站报告采样失败，已清空测量值。')
  if(!(state&1))throw Error('尚无有效采样，请等待下一轮。')
  const age=words[3],stamp=words[15]*65536+words[16]
  if(age===65535||s.clock&&stamp>3155759999)throw Error('采样时刻或时间间隔无效，检查从站时钟。')
  // DS3231 保存本地日历。只用 UTC 算术换算秒数，不套用电脑时区或夏令时。
  const time=s.clock?new Date(Date.UTC(2000,0,1)+stamp*1000).toISOString().slice(0,19).replace('T',' '):stamp+' 秒'
  const result=[['采样序号',String(words[2])],[s.clock?'外接时钟读数':'采样时已上电',time],
    ['采样至回包',age===65534?'≥ 65534 秒':age+' 秒']]
  if(s.intervalS>0&&age>s.intervalS*2+5)result.push(['采样延迟','超过两个采样周期，检查从站'])
  if(state&4)result.push(['存储器','写入故障，请先备份'])
  if((words[4]!==0x8000)!==!!s.sensor||(words[5]!==65535)!==(s.sensor==='DHT20')||(words[6]!==65535)!==s.light)
    throw Error('传感器配置与当前工程不符。')
  const temp=words[4]-(words[4]&32768?65536:0)
  if(s.sensor&&(temp< -550||temp>1250))throw Error('温度超出设备端允许范围。')
  if(s.sensor==='DHT20'&&words[5]>1000)throw Error('湿度超出 0–100% 范围。')
  if(s.sensor)result.push(['温度',(temp/10).toFixed(1)+' ℃'])
  if(s.sensor==='DHT20')result.push(['相对湿度',(words[5]/10).toFixed(1)+' %'])
  if(s.light)result.push(['照度',words[6]+' lx'])
  if(s.fan)result.push(['风扇',state&32?'已开启':'已关闭'])
  for(let i=0;i<4;i++){
    const code=words[i+11],n=words[i+7]
    if((n===65535)!==!code)throw Error('第 '+(i+1)+' 路的有效位与量程不匹配。')
    // 与 firmware/instrument_signals.py 的有效窗口一致。测量容差不改变接线允许上限。
    if(code&&(code&32768?n>21000||((code&32767)!==0&&n<3600):n>code*1.05))
      throw Error('第 '+(i+1)+' 路读数超出固件允许范围，请核对接线和标定。')
    if(code)result.push(['J1'+(i+1)+' · 第 '+(i+1)+' 路',(n/1000).toFixed(3)+(code&32768?' mA':' V')])
  }
  return result
}
