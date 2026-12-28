import {series,bias,tvs,damp,gates} from './catalog.mjs'

// Receiver sections follow the actual grouping. Never split a dual gate
// between columns. The PW20 gets a separate pin-level bank diagram.
function sections(t){
  const shared=gates[t.banks[0].type].lanes===8
  const options=shared?t.io.map(({i})=>i+1):t.banks.map(g=>g.start+g.count)
  const split=options.sort((a,b)=>Math.abs(t.channels-2*a)-Math.abs(t.channels-2*b))[0]
  const floor=-25-200*Math.max(split,t.channels-split)
  return {split,floor,shared}
}
export function captureBottom(t){
  const {floor,shared}=sections(t)
  return floor-(shared?380:45)
}
import {channelRole} from '../../web/capture.js'
export {channelRole}
export function captureSheet(board,w,d){
  const {block,put,tags,tag,connect,pen,text,earth,ink,accent,note,info}=d
  const t=board.stm32.capture,{split,shared,floor}=sections(t)
  const left=1055
  info(left,646,'通道映射   /   PROBE MAP')
  pen([[left,628],[1314,628]])
  for(const [i,label]of ['入口','数据','端口','默认解码'].entries())note(left+[0,55,100,164][i],607,label)
  for(const {ref,pin,i} of t.io){
    const y=580-i*33
    note(left,y,ref)
    text(left+55,y,'D'+i,12,accent,true)
    note(left+100,y,pin)
    info(left+164,y,channelRole(t,i))
  }
  pen([[left,324],[1314,324]])
  info(left,294,'采样窗口   /   WINDOW')
  for(const [i,line]of [
    t.sampleHz.toLocaleString('en-US')+' S/s     ×    '+t.channels+' CH',
    '前 '+t.pre+'    +    触发 1    +    后 '+t.post,
    '环形区 '+t.ring+' B     /     '+t.timeoutMs+' ms 等待',
    'TIM3 更新   →   DMA1 CH3',
    'GPIOA_IDR   →   SRAM',
    '采完一帧再上传，传输期间暂停采样。'
  ].entries())note(left,257-i*33,line)

  block(10,1355,290,w-20,45,'时序采样与台架检查','COMMON GROUND    /    INPUT ONLY')
  if(t.testHz){
    put('R9',1500,180)
    put('J12',1700,170)
    tag('R9.1',75)
    connect('R9.2',[['R9.2','J12.1']],[1590,180])
    connect('J12.2',[['J12.2',[1600,160],[1600,120]]],[1575,139])
    earth(1600,120)
    info(1390,90,'PA8    /    '+t.testHz+' Hz   ·   3.3 V   ·   50%')
  }else{
    info(1390,184,'EDGE    /    LEVEL    /    IMMEDIATE')
    note(1390,135,'不带校验输出，使用独立低压台架信号源。')
  }
  for(const [i,line]of [
    t.armKey?'SW2 重新采集，SW1 复位。':'电脑启动采样，SW1 复位。',
    t.indicator?'D1 指示等待、采集与超时。':'状态由电脑显示。',
    '先插 USB，再接地，最后接被测信号。',
    t.testHz?'校验时拔掉被测板，仅用 CAL 回接探头。':'禁止带电改接被测端电源。',
    '板上无隔离，所有 GND 与电脑相连。'
  ].entries())note(1780,218-i*32,line)

  const x0=i=>i<split?20:1085
  const level=i=>-80-200*(i<split?i:i-split)
  if(!shared)for(const g of t.banks)put(g.ref,x0(g.start)+555,level(g.start)-100*(g.count-1))
  for(const [side,first,last] of [[0,0,split],[1,split,t.channels]]){
    const x=side?1085:20
    if(first===last){
      block(11+side,x,30,x+1050,floor,'接线与量测','BENCH NOTES')
      info(x+40,-61,'TRIGGER     /     D0')
      note(x+40,-107,'触发前数据填满后开始匹配，超时不返回旧波形。先上电再接探头，程序运行期间勿接被测端电源。')
      note(x+40,-145,'示波器用于确认模拟电平与边沿，本板只记录数字状态。短于一个采样周期的脉冲可能漏检。')
      continue
    }
    const list=t.banks.filter(a=>a.start>=first&&a.start<last)
    const caption=last<=t.lowChannels?'1.8 / 2.5 V   ·   推挽快沿':
      first>=t.lowChannels?(list.some(g=>gates[g.type].schmitt)?'3.3 / 5 V   ·   施密特输入':'3.3 / 5 V   ·   推挽快沿'):
        '按端口分区   ·   共地'
    block(11+side,x,30,x+1050,floor,'D'+first+(first===last-1?'':' – D'+(last-1))+'    探头与输入调理',caption)
    for(let i=first;i<last;i++){
      const {ref,low}=t.io[i],y=level(i),v=tvs(i),a=series(i),r=bias(i),s=damp(i)
      const g=t.banks.find(a=>i>=a.start&&i<a.start+a.count)
      const k=i-g.start
      if(i>first){
        const gap=y+70
        pen([[x+18,gap],[x+(shared?1030:465),gap]])
        if(!shared&&k===0)pen([[x+700,gap],[x+1030,gap]])
      }
      put(ref,x+70,y-10)
      put(v,x+210,y-60)
      put(a,x+320,y)
      put(r,x+400,y-60)
      put(s,x+740,y)
      connect(ref+'.1',[[ref+'.1',[x+210,y],a+'.2'],[[x+210,y],v+'.1']],[x+162,y])
      const ret=y-115
      connect(ref+'.2',[[ref+'.2',[x+150,y-20],[x+150,ret],[x+210,ret],[x+400,ret],[x+450,ret]],
        [v+'.2',[x+210,ret]],[r+'.2',[x+400,ret]]],[x+310,ret])
      earth(x+450,ret)
      info(x+30,y-81,low?'LV   /   D'+i:'IN   /   D'+i)
      const from=[[x+400,y],r+'.1']
      const dest=shared?[x+465,y]:g.ref+'.'+(g.count===1?2:1+2*k)
      connect(a+'.1',[[a+'.1',[x+400,y],dest],from],[x+432,y])
      if(shared)tag(s+'.2',75)
      else{
        const key=g.ref+'.'+(g.count===1?4:6-2*k)
        connect(key,[[key,s+'.2']],[x+666,y])
      }
      tag(s+'.1',70)
      text(x+880,y,'PA'+i+'     /     '+channelRole(t,i),12,ink,true)
      if(shared)note(x+553,y,'→  '+g.ref+'  →')
    }
    if(last-first<Math.max(split,t.channels-split)){
      const end=level(last-1)-225
      info(x+40,end,'D0  ·  D'+(t.channels-1)+'      /      '+t.frame+' 点')
      note(x+40,end-42,'边沿只匹配一次跳变。组合电平在已选通道同时满足时触发。')
    }
  }
  for(const g of t.banks){
    const x=x0(g.start),y=level(g.start)-100*(g.count-1)
    if(shared){
      const a=floor-15
      block(13,20,a,w-20,a-320,'并行缓冲与电平域','BYTE INPUT    /    '+g.mpn)
      put(g.ref,315,a-177);tags(g.ref,100)
      put(g.cap,625,a-177);tags(g.cap,75)
      info(850,a-105,'A1 – A8   →   '+(g.type==='wide'?'B1 – B8':'Y1 – Y8'))
      note(850,a-151,g.type==='wide'?'DIR 接高，OE 接低，方向始终从探头到主控。':'两个低有效使能均接地。')
      note(850,a-200,'未使用的输入接地，输出留空。每路信号经 33 Ω 电阻后进入采样端口。')
      note(850,a-249,'按通道顺序排列。输入须满足器件规定的边沿与电平要求。')
    }else{
      put(g.cap,x+940,y-(g.count===1?70:0))
      if(g.count===2){
        connect(g.ref+'.5',[[g.ref+'.5',g.cap+'.2']],[x+792,y+40])
        connect(g.ref+'.2',[[g.ref+'.2',g.cap+'.1']],[x+792,y-40])
      }else{
        tag(g.ref+'.5',85)
        tag(g.ref+'.3',85)
        tag(g.cap+'.2',75)
        tag(g.cap+'.1',65)
      }
    }
  }
}
