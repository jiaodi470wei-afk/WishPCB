import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {stmRuntime} from '../stm32/firmware.mjs'
import {timingRuntime} from './runtime.mjs'
import {titleFor} from './resources.mjs'
import {captureTips} from './kit.mjs'

const source=name=>readFileSync(new URL(name,import.meta.url),'utf8').replaceAll('\r','')
export function profileFor(s){
  const {mcu,baud,capture:t}=s
  const profile={mcu,baud,...Object.fromEntries('sampleHz channels lowChannels pre post frame timeoutMs testHz indicator armKey decode protocols uartBaud spiMode lsbFirst i2cHz spiHz'.split(' ').map(k=>[k,t[k]])),
    receivers:t.banks.map(g=>g.mpn),...(t.dutyCycle?{dutyCycle:true}:{})}
  return {...profile,key:createHash('sha256').update(JSON.stringify(profile)).digest('hex').slice(0,12).toUpperCase()}
}

export function acquisitionSources(board,s){
  const {definitions,clockHeader:oscillator,linker,hz,device}=stmRuntime(board,s)
  const {flags:chip,platform,clockHeader}=timingRuntime(device,oscillator,source('../auto/fw/stm.h'))
  const t=s.capture,p=profileFor(s)
  const flags={...chip,F_CPU:hz,HAS_UART:1,HAS_UART1:1,HAS_UART2:0,HAS_UART3:0,BAUD_REG1:Math.round(hz/s.baud),
    DMA_INPUT:t.idAddress,INDICATOR:+t.indicator,ARM_KEY:+t.armKey,PERIOD:t.ticks,SAMPLE_HZ:t.sampleHz,
    CAL_HZ:t.testHz,CAL_PERIOD:t.testHz?hz/(24*t.testHz):0,CHANNELS:t.channels,INPUT_MASK:(1<<t.channels)-1,
    RING_SIZE:t.ring,CHUNK:Math.min(128,Math.ceil(t.sampleHz/5000)),PRE:t.pre,POST:t.post,
    FRAME:t.frame,TIMEOUT_POINTS:Math.ceil(t.sampleHz*t.timeoutMs/1000)}
  const header=[definitions,...Object.entries(flags).map(([k,v])=>'#define '+k+' '+v+'u'),
    '#define PROFILE "'+p.key+'"',''].join('\n')
  return {'firmware/board.h':header,'firmware/stm32-clock.h':clockHeader,'firmware/stm32.ld':linker,
    'firmware/platform.h':platform,'firmware/main.c':source('fw/main.c'),'firmware/window.h':source('fw/window.h')}
}

// Analysis tools are generated locally. An extra meter may be used for
// archived captures without changing the device handshake or wire format.
export function viewerFor(s,{duty=s.capture.dutyCycle}={}){
  const meter='<section style="border:0;border-radius:0;border-top:1px solid var(--rule);background:#f6fbfa">'+
    '<strong id="duty" style="color:var(--teal);font-size:16px"></strong><small id="periods"></small></section>'
  return source('fw/viewer.html').replace('/*PROFILE*/',()=>JSON.stringify(profileFor(s)))
    .replace('<!--METER-->',duty?meter:'').replace('/*METER*/',()=>duty?source('fw/duty.mjs'):'')
    .replace('/*CODEC*/',()=>source('fw/codec.mjs'))
    .replace('/*CONTROLS*/',()=>source('fw/viewer.mjs').replace('/*METER*/',duty?'showDuty(bytes,k); ':''))
}

export function captureFirmware(board,s,chain){
  const t=s.capture,p=profileFor(s)
  const notes=[
    '# 愿板 · '+titleFor(t),'',s.mcu+' / '+p.key+' / '+t.sampleHz+' S/s × '+t.channels+' 路','',
    '## 使用','',...captureTips(s).map(([label,body])=>'- **'+label+'**　'+body),'',
    '使用支持 Web Serial 的桌面版 Edge 或 Chrome 打开 logic.html，先用离线样本试读。只在烧录匹配固件并确认硬件无误后连接。没有硬件时，回放数据全部由软件生成。','',
    '## 编译','',
    '在本目录用 Arm GNU Toolchain 编译。J2 使用 SWD，下载地址 0x08000000。J3 断开。请先核对原理图、电源、焊接与晶振，备份自己的程序。','',
    '```sh',chain.prefix+'gcc '+chain.flags.join(' ')+' -o app.elf',chain.prefix+'objcopy -O binary app.elf app.bin','```','',
    '## 采样与链路','',
    'TIM3 更新请求接 DMA1 通道 3，32 位读取 GPIOA_IDR，仅低字节循环写入 '+t.ring+' B SRAM。主循环匹配边沿或组合电平。监测 DMA 错误、环形区追尾和采样时基明显异常。不能排除单点丢失、毛刺、串扰或亚稳态。实测前不承诺持续吞吐或精度。','',
    '串口 115200 8N1。命令以 LF 结束，大写十六进制。? 查询 WPLOGIC 1 和匹配码。A 后接掩码、期望值、边沿位各两位。A000000 立即，A010101 为 D0 上升，A010001 为 D0 下降，A030200 为低两位等于二进制 10。边沿只允许一位。X 中止等待。'+(t.armKey?'SW2 空闲时按下重采，默认 D0 上升，随后使用最近一次有效配置。':''),'',
    '先响应 ARMED 与匹配码。成功帧为 DATA、匹配码、8 位序号、6 位配置、4 位长度、8 位负载 CRC32（IEEE）以空格隔开，LF 后接二进制负载与 LF。按长度读取，负载中的 LF 也是采样点。错误以 ERR 开头，无采样数据。'+
    '每一点为无符号字节，最低位是 D0。第 '+t.pre+' 号点为触发点，编号从零起。传输期间不接收新任务。','',
    s.mcu==='STM32F303CCT6'?'依据 [DS9118](https://www.st.com/resource/en/datasheet/stm32f303cc.pdf) 与 [RM0316](https://www.st.com/resource/en/reference_manual/rm0316-stm32f303xbcde-stm32f303x68-stm32f328x8-stm32f358xc-stm32f398xe-advanced-armbased-mcus-stmicroelectronics.pdf)。40 KiB 总线 SRAM 可用，8 KiB CCM 不参与采集。PA8 选 AF6、PA9 与 PA10 选 AF7。':
    '使用 [RM0008](https://www.st.com/resource/en/reference_manual/rm0008-stm32f103xx-advanced-armbased-32bit-mcus-stmicroelectronics.pdf) 或 [RM0360](https://www.st.com/resource/en/reference_manual/rm0360-stm32f0xxx-arm-based-mcus-stmicroelectronics.pdf) 核对 DMA 与定时器。',''
  ].join('\n')
  const html=viewerFor(s)
  return {...acquisitionSources(board,s),'firmware/logic.html':html,'firmware/BUILD.md':notes}
}
