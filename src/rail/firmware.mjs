import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {stmRuntime} from '../stm32/firmware.mjs'
import {timingRuntime} from '../capture/runtime.mjs'
import {titleFor} from './resources.mjs'
import {meterTips} from './kit.mjs'

const source=f=>readFileSync(new URL(f,import.meta.url),'utf8').replaceAll('\r','')
const pin=p=>!p?255:16*(p.charCodeAt(1)-65)+Number(p.slice(2))
export function meterProfile(s){
  const {meter:t}=s
  const settings=['channels','pre','post','rate','frames','frameBytes','underPct','overPct',
    'indicator','armKey','faultLeds','record','memory','memoryBytes','buses','ledPins']
  const io=t.io.map(({mV,mA,mOhm,type,part,rawNv,busUv,stepUa,fsUv,address,bus,config,i})=>
    ({i,mV,mA,mOhm,type,part,rawNv,busUv,stepUa,fsUv,address,bus,config}))
  const p={version:1,mcu:s.mcu,baud:s.baud,...Object.fromEntries(settings.map(k=>[k,t[k]])),io}
  return {...p,key:createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0,12).toUpperCase()}
}
export function meterSources(b,s){
  const {definitions,clockHeader:oscillator,linker,hz,device}=stmRuntime(b,s)
  const {flags:chip,platform,clockHeader}=timingRuntime(device,oscillator,source('../auto/fw/stm.h'))
  const t=s.meter,p=meterProfile(s)
  const flags={...chip,F_CPU:hz,HAS_UART:1,HAS_UART1:1,HAS_UART2:0,HAS_UART3:0,BAUD_REG1:Math.round(hz/s.baud),
    INDICATOR:+t.indicator,ARM_KEY:+t.armKey,FAULT_LEDS:+t.faultLeds,ARM_PIN:pin('PB15'),STATE_PIN:pin('PB14'),SETTLE_US:t.settleUs,
    CHANNELS:t.channels,RATE:t.rate,FRAMES:t.frames,FRAME_BYTES:t.frameBytes,PRE:t.pre,POST:t.post,
    PAYLOAD:t.payload,ARCHIVE:+t.record,FRAM_BYTES:t.memoryBytes,HEADER_SIZE:t.headerBytes}
  const busPins=k=>[0,1,2].map(n=>pin(t.buses.find(m=>m.bus===n)?.pins[k])).join(',')
  const header=[definitions,...Object.entries(flags).map(([k,v])=>'#define '+k+' '+v+'u'),
    '#define PROFILE "'+p.key+'"',
    'static const uint8_t clock_pin[3]={'+busPins(0)+'},data_pin[3]={'+busPins(1)+'};',
    ...(t.faultLeds?['static const uint8_t fault_pin[CHANNELS]={'+t.ledPins.map(pin).join(',')+'};']:[]),
    'static const struct { uint8_t bus,addr,fine; uint16_t config,raw_nv,bus_uv; uint32_t uv_limit; int32_t oc_limit; } chips[CHANNELS]={',
    ...t.io.map(a=>'    {'+[a.bus,'0x'+a.address.toString(16),+(a.type==='ina226'),'0x'+a.config.toString(16),a.rawNv,
      a.busUv,a.mV*10*t.underPct,a.mA*a.mOhm*10*t.overPct].join(',')+'}, /* CH'+(a.i+1)+' '+a.part+', '+a.mOhm+' mOhm */'),
    '};',''].join('\n')
  return {'firmware/board.h':header,'firmware/stm32-clock.h':clockHeader,
    'firmware/stm32.ld':linker.replace('_ebss + 1024','_ebss + 2048'),
    'firmware/platform.h':platform.replace('timing sampler only','DC rail recorder'),
    ...Object.fromEntries(['bus.h','window.h','store.h','main.c'].map(f=>['firmware/'+f,source('fw/'+f)]))}
}

export function viewerFor(s){
  return source('fw/viewer.html').replace('/*PROFILE*/',()=>JSON.stringify(meterProfile(s)))
    .replace('/*CODEC*/',()=>source('fw/codec.mjs').replace(/^export /gm,''))
    .replace('/*CONTROLS*/',()=>source('fw/viewer.mjs'))
}

export function meterFirmware(b,s,chain){
  const p=meterProfile(s)
  const build=['# 愿板 · '+titleFor(s.meter),'',s.mcu+' / '+p.key+' / '+p.rate+' 次每秒','',
    ...meterTips(s).map(([label,body])=>'- **'+label+'**　'+body),'',
    '## 生成与烧录','',
    '在本目录使用 Arm GNU Toolchain，按以下命令构建。使用独立 SWD 下载器，地址 0x08000000，保持 J3 断开。先备份已有程序与参数，只在已核对的自有样板上操作。','',
    '```sh',chain.prefix+'gcc '+chain.flags.join(' ')+' -o app.elf',chain.prefix+'objcopy -O binary app.elf app.bin','```','',
    '## 数据与命令','',
    '单字节大写 ASCII，无需换行。? 查询 WPRAIL 1 及匹配码。L 连续实时读数，X 停止。'+
    (p.record?'A 等待一次触发。D 在空闲时读回最新有效窗口。SAVING 之后请等待 SAVED 再断电。写入和回读期间不采样或接受命令。':'本版无板载掉电存储。'),'',
    '串口 115200 8N1。每行 @ 后是十六进制负载，尾部为四位十六进制 CRC-16/CCITT-FALSE 和 LF。每帧 '+p.frameBytes+
    ' 字节，小端。头部依次是 32 位相对微秒时间、16 位序号、8 位欠压和过流掩码，位 0 为 CH1。各路依次为 16 位带符号分流读数和 16 位无符号母线码。INA219 的母线码已右移 3 位。','',
    '每个周期依次启动所有监测器，等待转换，检查就绪后再取数。时间戳对应整组启动时刻，各路并非同步采样。电流按分流码乘纳伏权重除毫欧得到微安。电压按母线码乘微伏权重换算。电脑按相邻时间戳作梯形积分，数据缺口不跨段积分。','',
    ...(p.record?['头部占 48 B，双槽等分可用空间。CRC32/IEEE 分别校验头部和完整数据。先清目标槽有效位，写完后逐段回读校验，再写有效标志。读回须匹配本版配置。存储芯片需专用，首次使用前备份，必须满足上电斜率和掉电时序。','']:[]),
    '参考 [INA219](https://www.ti.com/lit/ds/symlink/ina219.pdf)、[INA226](https://www.ti.com/lit/ds/symlink/ina226.pdf)。只读原始电压寄存器，未使用校准电流寄存器。装配后检查总线边沿、时钟、串口、供电瞬态、零点和增益。',''].join('\n')
  return {...meterSources(b,s),'firmware/rail.html':viewerFor(s),'firmware/BUILD.md':build}
}
