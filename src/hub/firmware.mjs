import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {fillOhms} from './termination.mjs'
import {localPolicy} from './ttl-policy.mjs'
import {peerLabel} from './lab-terms.mjs'
import {stmRuntime} from '../stm32/firmware.mjs'
import {label,rateText,levelText,lines,titleFor} from './catalog.mjs'

// One batch must not mix firmware from different edits of the templates.
const templates=new Map(['driver.h','can.h','packet.h','main.c','link.mjs','link.html','codec.mjs','protocol.md']
  .map(f=>[f,readFileSync(new URL('fw/'+f,import.meta.url),'utf8').replaceAll('\r','')]))
const source=f=>templates.get(f)
const pin=p=>p?16*(p.charCodeAt(1)-65)+Number(p.slice(2)):255
export function hubProfile(s){
  const {io,idleMs,rxSize,run,key}=s.hub
  const ports=io.map(e=>({...e,name:label[e.type]+peerLabel(e),speed:rateText(e),voltage:levelText(e),
    wires:lines(e).map(n=>n.replace(/^P\d+_/,''))}))
  const p={version:1,mcu:s.mcu,baud:s.baud,idleMs,rxSize,run,keyPin:key,ports,...(s.hub.external5V?{external5V:true}:{})}
  return {...p,key:createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0,12).toUpperCase()}
}

function interruptMap(t,f0){
  const irq=new Map()
  function add(n,line){
    if(!irq.has(n))irq.set(n,[])
    irq.get(n).push(line)
  }
  add(f0?27:37,'pc_irq();')
  for(const e of t.io){
    const c=e.controller
    if(e.type==='can')add(f0?30:20,'can_irq();')
    else add(f0?Math.min(26+c,29):36+c,'serial_irq('+e.i+', '+t.io.filter(q=>q.i<e.i&&q.type!=='can').length+');')
  }
  const defs=[...irq.keys()].map(n=>'static void irq'+n+'(void);').join('\n')
  const table=Array.from({length:64},(_,n)=>irq.has(n)?'irq'+n:'fault').join(', ')
  const handlers=[...irq].map(([n,c])=>'static void irq'+n+'(void) { '+c.join(' ')+' }')
  const start=[...irq.keys()].map(n=>'    REG(0xe000e10'+(n>=32?'4':'0')+'u)=BIT('+(n%32)+');')
  return {defs,table,source:[...handlers,'static void start_interrupts(void) {',...start,'}',''].join('\n')}
}

export function hubSources(b,s){
  const {definitions,clockHeader,linker,f0}=stmRuntime(b,s)
  const p=hubProfile(s),t=s.hub,can=t.io.find(e=>e.type==='can')
  const v=interruptMap(t,f0)
  const flags={PORTS:t.io.length,SERIALS:t.need,RX_CAP:t.rxSize,HOST_DIV:t.pc.div,
    KEY:pin(t.key),RUN:pin(t.run),IDLE_MS:t.idleMs,HAS_CAN:+t.hasCan,
    CAN_INDEX:can?.i??255,CAN_BTR:can?.timing.btr??0}
  let serial=0
  const header=[definitions,...Object.entries(flags).map(([k,a])=>'#define '+k+' '+a+'u'),
    '#define MATCH_CODE "'+p.key+'"',
    'enum mode { CAN_BUS, HALF, FULL, RS232, TTL };',
    'typedef struct { uint8_t mode, num, slot, tx, rx, af, en, led; uint16_t div, format, stop; } Port;',
    'static const Port port[PORTS]={',...t.io.map(e=>{
      const flag=e.format==='8O1'?0x1600:e.format==='8E1'?0x1400:0
      const fields=[({can:'CAN_BUS',485:'HALF',422:'FULL',232:'RS232',uart:'TTL'})[e.type],
        e.type==='can'?0:e.controller,e.type==='can'?255:serial++,pin(e.tx),pin(e.rx),e.af,pin(e.en),pin(e.led),
        e.timing.div??0,flag,e.format==='8N2'?0x2000:0]
      return '    {'+fields.join(',')+'}, /* P'+(e.i+1)+' '+e.part+' '+rateText(e)+' */'
    }),'};',''].join('\n')
  const startup=clockHeader.replace('static void systick(void);',v.defs+'\nstatic void systick(void);')
    .replace('[16 ... 79] = fault',v.table)
    .replace('static void fault(void) {','static void fault(void) { REG(0xe000ed0cu)=0x05fa0004u;')
  return {'firmware/board.h':header,'firmware/stm32-clock.h':startup,'firmware/vectors.h':v.source,
    'firmware/stm32.ld':linker.replace('_ebss + 1024','_ebss + 2048'),
    ...Object.fromEntries(['driver.h','can.h','packet.h','main.c'].map(f=>['firmware/'+f,source(f)]))}
}

export function linkFor(s){
  const panel=fillOhms(s.hub,source('link.mjs'))
  const app=s.hub.io.some(e=>e.connector==='screw')?panel.replace('排针按 1 脚开始排列','接线按 1 脚开始排列'):panel
  const page=source('link.html')
  const header=s.hub.external5V?page.replace('<main class="wrap">','<main class="wrap"><div class="notice">J4 为主板电源，5.00 V ±2%。J1 只给通信侧供电。两侧共地，正端禁止并接。断开 USB 后主板仍有电。</div>'):page
  return header.replace('/*PROFILE*/',()=>JSON.stringify(hubProfile(s)))
    .replace('/*CODEC*/',()=>source('codec.mjs').replace(/^export /gm,''))
    .replace('/*APP*/',()=>app.replace('/*TTL_POLICY*/',localPolicy(s.hub)||(s.hub.txHiZ?
      'TTL 未许可及复位时 TX 高阻，RX 常开。拔帽可额外断开 TX。带 REF 的端口需接目标板参考电源。':
      'TTL 口拔掉 TX 跳帽才是物理断开发送。REF 接目标板参考电源，严禁反供。')))
}

export function hubFirmware(b,s,chain){
  const p=hubProfile(s)
  const build=['# 愿板 · '+titleFor(s.hub),'',s.mcu+' / '+p.key+' / USB 串口 '+p.baud+' 8N1','',
    ...p.ports.map(e=>'- P'+(e.i+1)+' · '+e.name+' '+e.speed+' '+e.voltage+'　'+e.wires.join(' / ')),'',
    ...(p.external5V?['主板使用 J4 外接稳压限流 5.00 V ±2%。J1 仅供 USB 通信侧。两侧共地，正端不得并接。先拔除所有线缆，脱机核对 J4 线束极性，元件面 USB 朝右时右侧为正。','']:[]),
    '## 构建','',
    '在本目录用 Arm GNU Toolchain 编译。先独立限流检查电源、复位、时钟与引脚，再用 SWD 烧录空白样板。已有内容先备份。J3 断开，起始地址 0x08000000。','',
    '~~~sh',chain.prefix+'gcc '+chain.flags.join(' ')+' -o app.elf',chain.prefix+'objcopy -O binary app.elf app.bin','~~~','',
    '## 调试','',
    '按装配说明接线，只能连接共地台架。用支持 Web Serial 的桌面浏览器打开 link.html，选择本板串口。上电只听。'+
    (p.keyPin?'连接成功后按一下 SW2，在 5 秒内点允许发送。再次按键可撤销。':'本版无实体许可键。只在确认接线和端口后点允许发送。')+
    '电脑心跳中断 '+p.idleMs+' ms 后自动撤销。所有口共用发送许可。'+
    (localPolicy(s.hub)||(s.hub.txHiZ?'独立使能脚关闭时 TTL 发送高阻，接收常开。断开 TX 跳帽可另行切断物理通路。':'断开 TTL 口的 TX 跳帽才能物理断开发送线。'))+'CAN 许可后将参与应答。','',
    source('protocol.md')].join('\n')
  return {...hubSources(b,s),'firmware/link.html':linkFor(s),'firmware/BUILD.md':build}
}
