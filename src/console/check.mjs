import {isDeepStrictEqual as same} from 'node:util'
import {families} from '../auto/catalog.mjs'
import {usbReport} from '../auto/usb.mjs'
import {checkStm} from '../stm32/check.mjs'
import {parameters,surfaceSpec,options,fields} from './config.mjs'

const every=(n,f)=>Array.from({length:n},(_,i)=>i).every(f)
const distance=(a,b)=>a&&b?Math.hypot(a.x-b.x,a.y-b.y):Infinity
export function checkSurface(board,spec,old){
  const fail=detail=>[{id:'constraints',label:'功能与资源分配',ok:false,detail}]
  const t=spec.surface
  try{
    const r=parameters({auto:true,surface:true,...spec.requirements},null,true)
    const d=families.find(c=>c.model===spec.mcu)
    if(!options({...r,tidy:true}).some(p=>same(p,spec.placement)))return fail('无效的布局候选。')
    const expected=surfaceSpec(r,d,spec.layerCount,{cornerRadiusMm:spec.cornerRadiusMm},spec.placement,{spec})
    if(!same(spec,expected)||![2,4].includes(spec.layerCount)||![spec.layerCount,'auto'].includes(r.layerCount)||
      ['widthMm','heightMm'].some(k=>spec[k]>fields[k][2]||r[k]&&r[k]!==spec[k]||!Number.isInteger(spec[k])))
      return fail('端口、功能数量、物理尺寸或时钟与需求不符。')
  }catch(e){return fail(e.message)}
  const result=checkStm(board,spec,old)
  if(result.some(v=>!v.ok))return result
  const add=(id,label,ok,detail)=>result.push({id,label,ok:!!ok,detail})
  const part=ref=>board.components.find(c=>c.ref===ref)
  const pin=(ref,n)=>part(ref)?.pads[n-1]?.net
  const wires=(ref,...nets)=>same(part(ref)?.pads.map(p=>p.net),nets)
  const local=(ref,n,cap)=>distance(part(ref)?.pads[n-1],part(cap)?.pads.find(p=>p.net==='3V3'))
  const map=board.stm32.pinout
  const pins=Object.values(map)
  const io=t.io.every(e=>e.pin?map[e.pin]?.net===e.net&&map[e.pin].role===(e.input?'GPIO_IN':'GPIO_OUT'):
    pin(e.bank,e.bit+(e.bit<8?4:5))===e.net)
  const nets=new Set(t.io.map(e=>e.net))
  const expected=t.keys+t.contacts+t.indicators+t.logicOutputs+(t.pickup?t.knobs:0)+2*t.scenes
  const direct=t.io.filter(e=>e.pin)
  add('io','端点与直连资源',io&&t.io.length===nets.size&&nets.size===expected&&direct.length===t.direct&&
    new Set(direct.map(e=>e.pin)).size===t.direct&&new Set(pins.map(p=>p.number)).size===pins.length,
    t.adc+' 路独立模拟输入，'+t.direct+' 个数字端点直接分配，'+(t.io.length-t.direct)+' 个经 '+t.banks.length+' 片扩展器连接。')
  const hardware=i=>{
    const net='AIN'+i,port=i<t.knobs?'IN'+i:'VI'+(i-t.knobs+1)
    const name=Object.keys(map).find(p=>map[p].net===net)
    return name&&map[name].role==='ADC_IN'+(+name.slice(2)+(name[1]==='B'?8:0))&&
      wires('R'+(20+i),net,port)&&part('R'+(20+i)).value==='1K'&&
      wires('C'+(30+i),net,'GND')&&part('C'+(30+i)).value==='100nF'&&
      distance(part('C'+(30+i)),part('R'+(20+i)))<3&&
      (i<t.knobs?wires('RV'+(i+1),'GND',port,'3V3','GND','GND')&&
        (!i||part('RV'+(i+1)).x-part('RV'+i).x>=t.size.pitch):wires('J'+(20+i-t.knobs),port,'GND'))
  }
  if(t.adc)add('analog','模拟输入与操作空间',every(t.adc,hardware),
    t.knobs+' 路板载线性旋钮，'+t.analogInputs+' 路外接共地输入。每路独立 1 kΩ 和 100 nF。'+
    (t.knobs>1?'旋钮中心距 '+t.size.pitch+' mm。':'')+'仅限 0 至 3.3 V，绝对精度和采样串扰待测。')
  const led=(n,r,net)=>wires('D'+n,net,'A_'+net)&&wires('R'+r,'3V3','A_'+net)&&part('R'+r).value==='2K2'
  add('ui','开关与状态回读',every(t.keys,i=>wires('SW'+(3+i),'KEY'+(i+1),'GND'))&&
    every(t.indicators,i=>led(11+i,40+i,'STAT'+(i+1)))&&every(t.pickup?t.knobs:0,i=>led(41+i,80+i,'WAIT'+(i+1)))&&
    every(t.scenes,i=>wires('SW'+(21+i),'BANK'+(i+1),'GND')&&led(31+i,70+i,'SAVE'+(i+1)))&&
    every(t.contacts,i=>wires('J'+(30+i),'DRY'+(i+1),'GND')&&wires('R'+(100+i),'SENSE'+(i+1),'DRY'+(i+1))&&
      wires('R'+(110+i),'3V3','SENSE'+(i+1))&&wires('C'+(50+i),'SENSE'+(i+1),'GND')),
    t.keys+' 枚通道键，'+t.indicators+' 路独立状态，'+t.contacts+' 路常开无源触点。'+(t.pickup?'另有 '+t.knobs+' 路接管提示。':''))
  if(t.i2c){
    const bus=wires('R4','3V3','SDA')&&wires('R5','3V3','SCL')&&map.PB6.net==='SCL'&&map.PB7.net==='SDA'&&
      new Set(t.devices.map(d=>d.address)).size===t.devices.length
    const banks=t.banks.every(({ref,address},i)=>address===32+i&&pin(ref,1)===null&&pin(ref,2)==='GND'&&pin(ref,3)==='GND'&&
      pin(ref,12)==='GND'&&pin(ref,21)===(i?'3V3':'GND')&&pin(ref,22)==='SCL'&&pin(ref,23)==='SDA'&&pin(ref,24)==='3V3'&&local(ref,24,'C'+(40+i))<2.5)
    add('bus','板载总线与片选',bus&&banks,'PB6 / PB7，七位地址 '+t.devices.map(d=>d.ref+' 0x'+d.address.toString(16)).join('，')+'。按 100 kHz 以内设计，样板须测上升时间。')
  }
  if(t.scenes)add('scene','掉电场景与冗余副本',wires('U4','GND','GND','GND','GND','SDA','SCL','GND','3V3')&&
    local('U4',8,'C14')<2.5&&part('U4').source.mpn==='AT24C64D-SSHM-T'&&t.scenes*2*32<=8192,
    t.scenes+' 组，按住 '+t.holdMs+' ms 保存。每组使用两页轮换，带版本、校验和回读。')
  if(t.analogOutputs||t.logicOutputs){
    const logic=every(t.logicOutputs,i=>wires('J'+(50+i),'DO'+(i+1),'GND')&&wires('R'+(130+i),'BIT'+(i+1),'DO'+(i+1))&&
      wires('R'+(140+i),'BIT'+(i+1),'GND'))
    const dac=!t.analogOutputs||wires('U15','3V3','SCL','SDA','GND',null,...[1,2,3,4].map(n=>n<=t.analogOutputs?'DAC'+n:null),'GND')&&
      local('U15',1,'C42')<2.3&&every(t.analogOutputs,i=>wires('J'+(40+i),'VO'+(i+1),'GND')&&wires('R'+(120+i),'DAC'+(i+1),'VO'+(i+1)))
    add('outputs','输出与负载',logic&&dac,t.analogOutputs+' 路 12 位电压设定，'+t.logicOutputs+
      ' 路 3.3 V 逻辑。输出串 1 kΩ，接 ≥ 1 MΩ 共地输入。不能带功率负载。')
  }
  if(spec.usbLink){
    const music=t.host==='midi',pair=usbReport(board)
    const clocked=board.traces.filter(a=>/^USB_X[IO]$/.test(a.net))
    const polarity=!music||wires('U13',null,'MOUT','GND','RX1','3V3')&&wires('Y2','USB_XO','GND','USB_XI','GND')&&
      wires('C27','GND','USB_XI')&&wires('C28','USB_XO','GND')&&clocked.length>=4&&clocked.every(a=>a.layer==='top')&&
      !board.vias.some(v=>v.net.startsWith('USB_X'))&&local('U9',5,'C22')<3.1&&local('U9',19,'C23')<3
    add('usb','电脑通信和差分线',pair.good&&polarity&&map.PA9.net==='TX1'&&map.PA10.net==='RX1',
      'D+ '+pair.p+' mm，D− '+pair.n+' mm，顶层无过孔。'+(music?'CH345T 配 12 MHz 晶体，MOUT 经反相后回读。':'CH340N 双向串口，115200 8N1。')+
      '实测枚举、挂起功耗及信号质量后再定版。')
  }
  if(t.din){
    const pinName=t.instrument===3?'PB10':t.instrument===2?'PA2':'PA9'
    add('instrument','外部乐器独立输出',map[pinName]?.net==='EXT_TX'&&map[pinName]?.role==='USART'+t.instrument+'_TX'&&
      (!spec.usbLink||t.instrument!==1)&&wires('U14',null,'EXT_TX','GND','EXT_BUF','3V3')&&
      wires('J11',null,'GND',null,'MIDI_4','MIDI_5','GND','GND')&&wires('R17','3V3','EXT_TX')&&
      wires('R15','3V3','MIDI_4')&&part('R15').value==='33R'&&wires('R16','MIDI_5','EXT_BUF')&&part('R16').value==='10R',
      pinName+' USART'+t.instrument+' 独立 31250 bit/s 输出。DIN 4 经 33 Ω / 0.5 W 馈电，5 经 10 Ω / 0.25 W 接缓冲，2 为屏蔽。')
  }
  add('order','采购与装配',board.components.every(c=>/^C\d+$/.test(c.source?.lcsc)&&c.source.mpn&&c.source.fit&&c.source.url),
    board.components.length+' 个位号逐项列出采购编码。供货、单价、旋向、插拔和开孔配合仍需样件复核。')
  return result
}
