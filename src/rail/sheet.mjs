import {ids,pullRefs,monitorFor} from './catalog.mjs'
import {pathDrop} from './resources.mjs'
import {railText} from './config.mjs'

export const meterBottom=t=>30-Math.ceil(t.channels/2)*355-30
function reference(t,{put,connect,info,note,pen,tags,earth}){
  pen([[1050,662],[1320,662]])
  info(1055,632,'测量参考地   /   REF GND')
  put('J10',1190,560)
  connect('J10.1',[['J10.1',[1090,570],[1090,550],[1090,525]],['J10.2',[1090,550]]],[1110,570])
  earth(1090,525)
  note(1245,572,'同一地网')
  note(1245,544,'仅作参考')
  note(1055,495,'负载负极直接回电源，不经过 J10。')
  const y=454
  for(const [i,{bus,pins}] of t.buses.entries()){
    const h=y-i*138
    pen([[1050,h],[1320,h]])
    info(1055,h-23,(bus===2?'存储总线':'测量总线 '+(bus+1))+'     /     '+pins.join('  ·  '))
    for(const [j,ref] of pullRefs(bus).entries()){
      put(ref,1175,h-70-j*45)
      tags(ref,80)
    }
  }
  if(t.buses.length<3){
    info(1055,132,'USB 与被测电路共地')
    note(1055,95,'先断电接线，确认两侧参考电位相同。')
  }
}
function windowBlock(t,w,{block,note,info,tag,put,connect,earth}){
  block(10,1355,290,w-20,45,t.record?'断电记录与触发窗口':'实时功耗与告警',t.rate+' Hz    /    '+t.frameBytes+' B  PER SCAN')
  if(t.record){
    put('U4',1540,155);put('C14',1740,150)
    tag('U4.5',85);tag('U4.6',85)
    connect('U4.8',[['U4.8',[1740,200],[1795,200]],['C14.2',[1740,200]]],[1770,200])
    const ground=[['U4.1',[1420,200],[1420,170],[1420,140],[1420,110],[1420,80],[1645,80],[1740,80]],
      ['C14.1',[1740,80]],['U4.7',[1645,110],[1645,80]]]
    for(let k=2;k<=4;k++)ground.push(['U4.'+k,[1420,230-k*30]])
    connect('U4.4',ground,[1550,80])
    earth(1740,80)
    info(1835,211,'0x50    /    '+t.memoryBytes/1024+' KiB   ·   双槽')
  }else{
    info(1390,194,'LIVE   /   115200  8N1')
    note(1390,150,'电脑记录电流、电压、功率与累计耗电量。')
    note(1390,106,'未装非易失存储器，掉电后不能回读。')
  }
  for(const [i,s]of [
    t.record?'前 '+t.pre+'    +    触发 1    +    后 '+t.post:'实时上传，不保存触发窗口。',
    '欠压 < '+t.underPct+'%  标称    /    电流 ≥ '+t.overPct+'%  量程',
    t.armKey?'SW2 或主机启动，SW1 复位。':'电脑启动测量，SW1 复位。',
    '顺序启动转换，超限不切断电源。'
  ].entries())note(1835,174-33*i,s)
}

function channel(e,t,x,top,d){
  const {block,put,tag,connect,earth,text,accent,note,info}=d
  const {port:j,monitor:u,shunt:r,cap:c,led,limit}=ids(e.i),y=top-180
  const pin=name=>u+'.'+(monitorFor(e).pins.indexOf(name)+1)
  block(11+e.i,x,top,x+1050,top-340,'CH'+(e.i+1)+'    高侧测量    /    '+railText(e),
    'BUS '+(e.bus+1)+'    ·    0x'+e.address.toString(16)+'      /      '+e.part)
  put(j,x+75,y);put(r,x+180,y);put(u,x+420,y);put(c,x+640,y)
  const src=pin('IN+'),load=pin('IN-'),hi=y+65,lo=y-65
  connect(src,[[j+'.2',[x+180,hi],src],[r+'.2',[x+180,hi]]],[x+250,hi])
  const lines=[[j+'.1',[x+180,lo],[x+295,lo],load],[r+'.1',[x+180,lo]]]
  if(e.type==='ina226')lines.push([[x+295,lo],[x+295,y-90],pin('VBUS')])
  connect(load,lines,[x+250,lo])
  for(const name of ['A0','A1','SCL','SDA'])tag(pin(name),75)
  connect(pin('VS'),[[pin('VS'),[x+640,y+85],[x+695,y+85]],[c+'.2',[x+640,y+85]]],[x+580,y+85])
  connect(pin('GND'),[[pin('GND'),[x+640,y-85],[x+695,y-85]],[c+'.1',[x+640,y-85]]],[x+580,y-85])
  earth(x+695,y-85)
  if(t.faultLeds){
    put(limit,x+790,y+40);put(led,x+935,y+40)
    tag(limit+'.1',65);tag(led+'.1',55)
    connect(limit+'.2',[[limit+'.2',led+'.2']],[x+860,y+40])
  }else info(x+745,y+53,'超限状态上传至电脑')
  text(x+740,y-18,e.stepUa+' µA     /     '+e.busUv/1000+' mV    每步',13,accent,true)
  note(x+740,y-58,'分流压降估算  '+e.maxMv+' mV')
  note(x+740,y-91,'满载发热估算  '+e.heatMw+' mW')
  note(x+740,y-124,'含铜线约  '+pathDrop(e)+' mV   (20 °C)')
  info(x+32,y-122,'端子 2    电源正极     →     端子 1    负载正极')
  note(x+388,y-122,'两根取样线分别从分流焊盘引出。')
}

export function meterSheet(board,w,d){
  const t=board.stm32.meter
  reference(t,d)
  windowBlock(t,w,d)
  for(const e of t.io)channel(e,t,e.i%2?1085:20,30-355*Math.floor(e.i/2),d)
  if(t.channels%2){
    const y=30-355*Math.floor(t.channels/2)
    d.block(11+t.channels,1085,y,w-20,y-340,'串接与核验','COMMON GROUND    /    DC ONLY')
    for(const [i,[name,body]] of [
      ['参考地','断电接线。J10 接被测电路参考地，无隔离。只连接已确认与电脑等电位的低压直流系统。'],
      ['串正极','电源正极接 IN，OUT 接负载正极。负载负极直接回外部限流电源，端子两脚之间不接地。'],
      ['小电流','先空载测零点，再逐路接入已知负载，核对极性、分流压降和器件温升。'],
      ['数据','读数步进不等于精度。电压在分流电阻的负载侧读取，不含外部线缆的补偿。']
    ].entries()){
      d.info(1125,y-90-i*64,name)
      d.note(1240,y-90-i*64,body)
    }
  }
}
