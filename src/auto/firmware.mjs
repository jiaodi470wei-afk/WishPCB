import {readFileSync} from 'node:fs'
import {stmRuntime} from '../stm32/firmware.mjs'
import {isSht} from './climate.mjs'
import {alarmText} from './config.mjs'

const source=file=>readFileSync(new URL('fw/'+file,import.meta.url),'utf8').replace(/\r\n/g,'\n')
const pins={OE:'OE_N',TX:'TX1',RX:'RX1',SCL:'SCL',SDA:'SDA',BEEP:'BEEP',LED:'LED_N',KEY:'KEY_N',CS:'CS'}
const yes=v=>v?1:0
const mask={light:4,humidity:2,temperature:1}
const reading=x=>Math.round(10*x)
// Vishay AN 84323. Quantise each point only after evaluating the polynomial.
// This fits an 8-bit AVR while preserving the low-light hysteresis threshold.
const correct=x=>reading(x*(1.0023+x*(8.1488e-5+x*(-9.3924e-9+x*6.0135e-13))))
const samples=Array.from({length:50},(_,i)=>correct(i*100)).filter(n=>n<65535)
const channel=s=>s.startsWith('TIM')?[Number(s.slice(3,s.indexOf('_'))),Number(s.at(-1))]:[Number(s[2]),s[3]==='A'?1:2]

function definitions(board,s){
  const {device:d,pinout}=board.core??board.stm32,avr=d.family==='avr',a=s.accessories
  const pin=name=>(s.stm32?16:8)*(name.charCodeAt(1)-65)+Number(name.slice(2))
  const find=net=>Object.entries(pinout).find(([,u])=>u.net===net)
  const adc=Array.from({length:s.adc},(_,i)=>find('AIN'+i))
  const pwm=Array.from({length:s.expander?0:s.pwm},(_,i)=>find('PWM'+(i+1)))
  const interval=a?.records?a.intervalS:0
  const cycle=s.sampleSeconds?s.sampleSeconds*1000:s.humidity&&!isSht(s)?(interval?Math.floor(interval*1000/Math.floor(interval/2)):2000):1000
  const toggles={BANK:s.expander,UART:s.uart1||s.uart2||s.uart3,UART1:s.uart1,UART2:s.uart2,UART3:s.uart3,KEY:s.userKey,LED:s.statusLed,BUZZER:s.buzzer,SPI:s.spi,I2C:s.i2c,
    TMP75:a?.thermometer,LIGHT:s.light,DHT20:s.humidity&&!isSht(s),SHT4X:isSht(s),EEPROM:a?.memory}
  const data=[
    '#pragma once','#include <stdint.h>','#define BOARD_NAME "'+s.mcu+'"',
    '#define F_CPU '+s.clock.sysMHz+'000000UL',
    '#ifndef TEST_PWM','#define TEST_PWM 0','#endif',
    '#ifndef ENABLE_LOG','#define ENABLE_LOG 0','#endif',
    ...Object.entries(toggles).map(([k,v])=>'#define HAS_'+k+' '+yes(v)),
    ...Object.entries(pins).map(([name,n])=>{
      const [p,info]=find(n)??[]
      return '#define P_'+name+' '+(p?pin(p)+' /* '+p+'  U1.'+info.number+'  '+n+' */':'255 /* not connected */')
    }),
    '#define ALARM_MASK '+(s.alarm?mask[s.alarm.metric]:0),
    '#define EXPECTED_MASK '+((s.humidity?3:0)|(a?.thermometer?1:0)|(s.light?4:0)),
    '#define ALARM_LOW '+yes(s.alarm?.direction==='low'),
    '#define STRICT_TRIP '+yes(s.alarm?.strict),
    '#define TRIP_VALUE ('+reading(s.alarm?.trip??0)+'L)',
    // threshold() clears inclusively. One unit in the integer domain is 0.1.
    '#define RESET_VALUE ('+(reading(s.alarm?.release??0)+(s.alarm?.releaseStrict?(s.alarm.direction==='low'?1:-1):0))+'L)'+
      (s.alarm?.releaseStrict?' /* first 0.1-unit reading strictly beyond the release level */':''),
    '#define SAMPLE_MS '+cycle+'UL',
    '#define SLOT_COUNT '+(a?.records?a.slots:0)+'U',
    '#define LOG_INTERVAL_MS '+(interval*1000)+'UL',
    '#define PARAM_BYTES '+(s.parameters?.bytes??0)+'UL',
    '#define PARAM_INTERNAL '+yes(s.parameters?.internal),
    '#ifndef ENABLE_PARAM_WRITE','#define ENABLE_PARAM_WRITE 0','#endif',
    '#define ADC_MAX '+(s.stm32?4095:1023)+'U',
    '#define ADC_COUNT '+s.adc,
    '#define PWM_COUNT '+pwm.length,
    '#define OUT_COUNT '+(s.expander?s.pwm:0),
    '#define PRE_SCALE '+(s.expander?.prescale??0)
  ]
  if(adc.length){
    data.push('static const uint8_t analog_inputs[ADC_COUNT] = {'+adc.map(([,q])=>q.role.slice(6)).join(',')+'};')
    if(!avr)data.push('static const uint8_t analog_pins[ADC_COUNT] = {'+adc.map(([p])=>pin(p)).join(',')+'};')
  }
  if(pwm.length)data.push('#if TEST_PWM',
    'static const struct { uint8_t pin,timer,channel; } pwm_lines[PWM_COUNT] = {',
    ...pwm.map(([p,q])=>'    {'+[pin(p),...channel(q.role)].join(',')+'}, /* '+q.net+'  '+p+'  '+q.role+' */'),
    '};','#endif')
  if(s.light)data.push('#define LUX_STEPS '+(samples.length-1)+'U','#define LUX_LIMIT '+samples.at(-1)+'U',
    ...(avr?['#include <avr/pgmspace.h>']:[]),
    'static const uint16_t lux_table[] '+(avr?'PROGMEM ':'')+'= {'+samples.join(',')+'};',
    '#define LUX_POINT(n) '+(avr?'pgm_read_word(lux_table+(n))':'lux_table[(n)]'))
  if(s.stm32){
    const {constants}=stmRuntime(board,s)
    for(const k of ['F030','SWD_ONLY','TARGET_HZ','USE_HSE','USE_PLL','PLL_MULTIPLIER','FLASH_WAIT','PPRE1_BITS'])
      data.push('#define '+k+' '+constants[k]+'u')
    for(const n of [1,2,3])data.push('#define BAUD_REG'+n+' '+Math.round(constants.TARGET_HZ/(n!==1?s.clock.apb1Divider:1)/s.baud)+'u')
  }
  return data.join('\n')+'\n'
}

export function toolchain(s){
  const avr=s.controller==='avr'
  const chip=avr?s.mcu.split('-')[0].toLowerCase():s.mcu
  const prefix=s.stm32?'arm-none-eabi-':avr?'avr-':'riscv32-wch-elf-'
  const flags=['-std=gnu11','-Os','-ffunction-sections','-fdata-sections','-Wall','-Wextra','-Werror','-Wl,--gc-sections']
  if(s.stm32)flags.push('-mcpu='+(s.mcu.startsWith('STM32F030')?'cortex-m0':'cortex-m3'),'-mthumb','-ffreestanding','-fno-builtin',
    '-fno-stack-protector','-nostdlib','-Wl,-T,stm32.ld','main.c','-lgcc')
  else if(avr)flags.push('-mmcu='+chip,'main.c')
  else flags.push('-march=rv32ec','-mabi=ilp32e','-msmall-data-limit=0','-nostdlib','-ffreestanding','-Tch32v003.ld','start.S','main.c','-lgcc')
  return {prefix,flags,format:avr?'ihex':'binary',file:avr?'app.hex':'app.bin'}
}

export function coreFirmware(board,s){
  const avr=s.controller==='avr',a=s.accessories
  const {prefix,flags,format,file}=toolchain(s)
  const steps=[
    '# '+s.mcu+' 功能自检','',
    '本程序只适用于同包中的板图和 board.h。先断电核对焊接与极性，限流上电检查 '+s.logicV+' V 电源。J1 为唯一供电入口。只在自己的样板上使用，下载前备份原程序和参数。','',
    '## 编译','',
    s.stm32?'在 firmware 目录用 ARM GNU Toolchain 编译，使用本包内的复位入口、时钟配置与链接脚本。':avr?'在 firmware 目录用带 avr-libc 的 AVR GCC 7.3 或兼容版本编译。目标采用片内 RC 8 MHz。':
      '在 firmware 目录用 WCH RISC-V GCC 15.2 或兼容版本编译。目标为 RV32EC，启动代码使用片内 RC，轮询运行，无外部软件库。','',
    '```sh',
    prefix+'gcc '+flags.join(' ')+' -o app.elf',
    prefix+'size app.elf',
    prefix+'objcopy -O '+format+(avr?' -R .eeprom':'')+' app.elf '+file,
    '```','',
    s.stm32?'J2 为 SWD，按 VTref、SWDIO、SWCLK、GND、NRST 顺序接线。J3 保持断开，写入目标为片内 Flash 起始地址 0x08000000，回读校验后用 SW1 复位。不要改写选项字节。':avr?'J2 连接适配 '+s.logicV+' V 目标电平的 AVR ISP。确认芯片签名，首次用低速 ISP。只写 Flash 并回读比较。保留内部时钟、RESET 和 SPIEN，不自动改熔丝。禁止同时连接外部 SPI 从机。':
      '使用支持 CH32V003 的 WCH-LinkE，配置 RISC-V 模式。J2 的 PD1/SWIO 接下载器数据，GND 共地。独立供电时禁止连接供电输出。选中 '+s.mcu+' 并检查起始地址，使用 ELF 或二进制写入用户 Flash，回读核对。不要改变复位或调试选项字。','',
    '## 上电测试','',
    '- 首先断开外部负载。芯片脚号见上一级 mcu-pins.csv，排针顺序见 pinout.csv。按 SW1 复位。',
    ...(s.uart1||s.uart2||s.uart3?['- '+[s.uart1?'J4':'',s.uart2?'J9':'',s.uart3?'J13':''].filter(Boolean).join(' 和 ')+' 为 '+s.logicV+' V UART，9600 8N1。S 是开机相对秒数，VALID 为有效量位掩码，温度 1、湿度 2、照度 4。T 单位 °C，RH 单位 %，LX 单位 lx，ALARM 为触发状态。读数缺失会标记 FAULT。']:['- 未引出 UART。可在调试环境中查看变量或检查板载输出。']),
    ...(s.light?['- U5 使用 1/4 增益与 100 ms 积分，按 Vishay 应用笔记 84323 对照度作分段近似补偿。大于 '+(samples.at(-1)/10)+' lx 时只显示下限。用参考照度计在实际外壳下标定。']:[]),
    ...(s.humidity?[(isSht(s)?'- '+s.humidityPart+' 的 I²C 地址为 0x44。用 0xFD 触发读数，分别校验温度和湿度的 CRC，任何一项失败时丢弃整组。':'- DHT20 校验状态和 CRC。未完成出厂校准时停止使用该读数，请依原厂说明检查器件。')+(a?.thermometer?'本版同时有 TMP75，温度采用 TMP75 读数。':'')]:[]),
    ...(s.alarm?['- '+alarmText(s.alarm)+'上电默认不报警。跨越触发点后逐步返回恢复值，确认滞回。数据无效时撤销报警，不能作为保护装置。']:[]),
    ...(s.statusLed?['- D1 快闪表示故障。'+(s.alarm?'正常时跟随报警状态。':'正常时短闪心跳。')]:[]),
    ...(s.userKey?['- SW2 按下为低。'+(s.alarm&&s.buzzer?'报警时按一下可静音，再按恢复，报警解除后取消静音。':s.buzzer?'按住发声。':'观察串口 KEY 字段或 D1。')]:[]),
    ...(s.adc?['- A0 起为 '+s.adc+' 路 '+(s.stm32?12:10)+' 位 ADC 原始码，参考电压为板上电源。每次换通道丢弃首个样本。先用共地低阻直流源验证零点与中点。']:[]),
    ...(s.pwm&&!s.expander?['- 默认 PWM 引脚为输入。确认无负载后在编译参数中加 -DTEST_PWM=1，以示波器核对 '+s.pwm+' 路约 25% 占空比，频率约 '+(avr?'488 Hz':'1 kHz')+'。']:[]),
    '- 额外 GPIO 与外部 SPI 设备需按应用编程，程序不会向未知从机发送操作指令。串口、时钟、阈值及实际性能需用样板复测。','',
    ...(s.parameters?[
      '## 校准参数','',
      '参数区在'+(s.parameters.internal?'AVR 片内 EEPROM':'外置 U4')+'，从偏移 0 起共 '+s.parameters.bytes+' 字节。'+(s.parameters.implicit?'未明确容量，按 256 字节预留。':'')+
        '上电自检只读第一个字节。参数结构、有效性和掉电恢复策略由应用定义。'+(s.parameters.internal?'下载前备份参数并确认 EESAVE 熔丝，芯片擦除可能清空 EEPROM。':''),
      '在 main.c 调用 parameter_read(offset, buffer, size)。备份后编译时增加 -DENABLE_PARAM_WRITE=1，才可主动调用 parameter_write(offset, buffer, size)。成功返回 1，越界、空缓冲区、通信失败或读回不一致返回 0。只更新不同的块，单次调用不保证断电原子性，禁止在中断中调用。','']:[]),
    ...(s.expander?[
      '## 多通道逻辑输出','',
      'J8 从 GND、P1 起，'+(s.pwm>8?'J12 从 P9 起，末脚 GND。':'')+'每个通道仅接高阻逻辑输入。默认禁用，输出为低。U7 第 23 脚由 R12 上拉，外接设备应确保低电平时不动作。',
      '内部振荡器按典型值 25 MHz 计算，预分频值 '+s.expander.prescale+'，公共频率约 '+s.expander.actualHz+' Hz。实测可能受芯片偏差影响，不能用于精确定时或互补驱动。',
      '仅在断开负载时添加 -DTEST_PWM=1，以示波器观察全部 '+s.pwm+' 路的 25% 占空比信号。重新上电前去除该选项。',
      ...(s.uart1||s.uart2||s.uart3?[
        '串口控制默认可用。1 至 '+s.pwm+' 为实际排针序号，0 至 4096 对应恒低至恒高，2048 为 50%。0 0 使所有输出禁止。设定保持至下一次指令或复位。修改后用逻辑分析仪核对。',
        'python pwmctl.py 1 2048 只生成帧。等 PWM_READY 后在 9600 8N1 终端将这行连同换行符发给板卡。装有 pyserial 时可用 python pwmctl.py 1 2048 --port COM6 代替，按实际端口修改。请仅用一个串口发指令。',
        '格式 @01=2048*HH 换行。HH 是 01=2048 七字节的 CRC8，大写十六进制。收到 ACK 1=2048 表示器件寄存器回读一致，不验证输出波形。仅在本地直连测试。通信中断会保持既有输出，按 SW1 复位。I²C 读回失败会禁止所有输出。'
      ]:[]),'']:[]),
    ...(a?.records?[
      '## 环境记录','',
      '默认只读检查。写入模式会循环覆盖 U4，务必使用专用空片或备份后再加编译选项 -DENABLE_LOG=1。程序不修改主控内部 EEPROM。','',
      '- 每 '+a.intervalS+' 秒一条，共 '+a.slots+' 个槽位。实际目标为 '+a.records+' 条。记录相对开机时间，无实时时钟，关机期间不计时。',
      '- 启动扫描可能耗时数秒。记录带格式标记与 CRC，序号从最新有效记录延续。写后回读，未识别的存储格式或读写错误会停止写入。不能保证掉电期间最后一页的完整性。',
      '- 读取整片镜像后，运行 python readlog.py eeprom.bin > environment.csv。每条 16 B，小端序，含序号、开机秒、温度、湿度、照度、有效位和报警位、CRC8。三项测量以 0.1 为单位。',
      ...(s.uart1||s.uart2||s.uart3?['- 串口发送单个大写 L 读取最新一槽，R 从下一写入槽开始，N 读取下一槽。未写满时空白槽正常。']:[]),'']:[])
  ].join('\n')
  return {
    'firmware/board.h':definitions(board,s),'firmware/BUILD.md':steps,
    'firmware/main.c':source('main.c'),'firmware/platform.h':source(s.stm32?'stm.h':avr?'avr.h':'wch.h'),
    'firmware/logic.h':source('logic.h'),'firmware/sensors.h':source('sensors.h'),
    ...(s.parameters?{'firmware/parameters.h':source('parameters.h')}:{}),
    ...(s.expander?{'firmware/pwm.h':source('pwm.h'),
      ...(s.uart1||s.uart2||s.uart3?{'firmware/pwmctl.py':source('pwmctl.py').replace('OUT_COUNT_HERE',String(s.pwm))}:{})}:{}),
    ...(s.i2c?{'firmware/i2c.h':source('i2c.h')}:{}),
    ...(a?.records?{'firmware/records.h':source('records.h'),'firmware/readlog.py':source('readlog.py')}:{}),
    ...(s.stm32?{'firmware/stm32-clock.h':stmRuntime(board,s).clockHeader,'firmware/stm32.ld':stmRuntime(board,s).linker}:
      avr?{}:{'firmware/start.S':source('start.S'),'firmware/ch32v003.ld':source('ch32v003.ld')})
  }
}
