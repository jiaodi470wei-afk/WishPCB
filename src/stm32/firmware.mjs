import {releasedJtag} from './catalog.mjs'
import {readFileSync} from 'node:fs'
const source=name=>readFileSync(new URL('../../firmware/stm32-'+name,import.meta.url),'utf8').replaceAll('\r','')
const clockHeader=source('clock.h')
const c=source('bringup.c').replace('#include "stm32-clock.h"\n',clockHeader),i2c=source('i2c.h'),logger=source('log.h'),reader=source('readlog.py')
export function stmRuntime(board,spec){
  const {device,clock,pinout}=board.stm32
  const f0=device.series==='F030',tx=spec.uart1?1:spec.uart2?2:0
  const hz=clock.sysMHz*1000000
  const a=spec.accessories
  const constants={
    HAS_TMP75:Number(!!a?.thermometer),EEPROM_BYTES:(a?.capacityKB??0)*1024,LOG_INTERVAL_S:a?.intervalS??0,
    F030:Number(f0),SWD_ONLY:Number(releasedJtag(board.stm32).length>0),TARGET_HZ:hz,USE_HSE:Number(clock.source==='HSE'),USE_PLL:Number(clock.pll),PLL_MULTIPLIER:clock.multiplier,
    FLASH_WAIT:hz>48000000?2:hz>24000000?1:0,PPRE1_BITS:clock.apb1Divider===2?4:0,
    STATUS_LED:Number(spec.statusLed),USER_KEY:Number(spec.userKey),TX_USART:tx,
    TARGET_BRR:Math.round(hz/(tx===2?clock.apb1Divider:1)/115200)
  }
  const definitions=['#pragma once','#define MCU_NAME "'+device.model+'"',
    ...Object.entries(constants).map(([k,v])=>'#define '+k+' '+v+'u'),'',
    ...Object.entries(pinout).filter(([pin])=>/^P[A-F]\d+$/.test(pin)).flatMap(([p,r])=>[
      '/* '+p+' / '+r.role+' / physical pin '+r.number+' */',
      '#define WISH_'+r.net+'_PORT \''+p[1]+'\'','#define WISH_'+r.net+'_BIT '+p.slice(2)+'u'
    ])].join('\n')+'\n'
  const linker=[
    'ENTRY(_start)','MEMORY {','  FLASH (rx) : ORIGIN = 0x08000000, LENGTH = '+device.flashKB+'K',
    '  RAM (rwx) : ORIGIN = 0x20000000, LENGTH = '+device.ramKB+'K','}',
    '_stack = ORIGIN(RAM) + LENGTH(RAM);','SECTIONS {','  .vectors : { KEEP(*(.vectors)) } > FLASH',
    '  .text : { *(.text*) *(.rodata*) . = ALIGN(4); } > FLASH',
    '  .ARM.exidx : { *(.ARM.exidx*) } > FLASH',
    '  .data : { . = ALIGN(4); _sdata = .; *(.data*) . = ALIGN(4); _edata = .; } > RAM AT> FLASH',
    '  _sidata = LOADADDR(.data);',
    '  .bss (NOLOAD) : { . = ALIGN(4); _sbss = .; *(.bss*) *(COMMON) . = ALIGN(4); _ebss = .; } > RAM',
    '  ASSERT(_ebss + 1024 <= _stack, "Insufficient stack space")','}',''
  ].join('\n')
  return {clockHeader,definitions,linker,f0,tx,a,device,pinout,clock,constants,hz}
}
export function firmware(board,spec){
  const {definitions,linker,f0,tx,a,device,pinout,clock,constants,hz}=stmRuntime(board,spec)
  const cpu=f0?'cortex-m0':'cortex-m3'
  const flags='-std=gnu11 -mthumb -ffreestanding -fno-builtin -fno-stack-protector -Os -nostdlib -Wl,--gc-sections -Wl,-T,stm32.ld bringup.c -o wish.elf'
  const steps=[
    '# '+device.model+' 样板自检','',
    '这是独立裸机程序。使用复位默认选项，从内部 Flash 运行。编译时不要再加入 HAL、启动文件或其他向量表。','',
    '在本目录选择一种交叉编译器。使用 GNU Arm Embedded 时运行','',
    '```sh','arm-none-eabi-gcc -mcpu='+cpu+' '+flags,'arm-none-eabi-objcopy -O binary wish.elf wish.bin','```','',
    '使用 Zig 0.14.1 时运行','',
    '```sh','zig cc -target thumb-freestanding-eabi -mcpu='+cpu.replace('-','_')+' '+flags,
    'zig objcopy -O binary wish.elf wish.bin','```','',
    '## 首次调试','',
    '先确认稳压、复位和供电电流正常。J3 开路，用 SWD 读出芯片型号并与板上丝印核对。仅在空白样板上烧写，BIN 起始地址为 0x08000000。复位后运行。','',
    '- 在调试器中观察 ticks 递增。clock_ok 为 1 表示已切到目标时钟，sys_hz 显示预期频率，不能代替示波器实测。',
    '- 切换失败时回到 8 MHz HSI，clock_ok 为 0。检查电源、Y1 及负载参数。不要通过移除保护或反复强制切换来掩盖故障。',
    ...(constants.SWD_ONLY?['- '+releasedJtag(board.stm32).join('、')+' 复位时属于 JTAG。程序写入 SWJ_CFG=010 后可作 GPIO，保留 SWD。上电期间不要外接会强驱这些引脚的电路。']:[]),
    ...(tx?['- '+(tx===1?'J4 的 TX1':'J9 的 TX2')+' 接 3.3 V USB 串口适配器的 RX，另接地线，不接供电脚。115200 8N1，每约 1 秒输出一次。']:[]),
    ...(spec.statusLed?['- D1 周期闪烁。'+(spec.userKey?'按住 SW2 则常亮，松开恢复。':'')]:[]),
    ...(spec.userKey?['- SW2 按下时调试器中的 key_down 为 1，原始按键值未消抖。']:[]),
    ...(a?['- PB6、PB7 配置为开漏，用软件 I²C 低速轮询板载器件。先断开 J5 上的所有外部设备。']:[]),
    ...(a?.thermometer?['- temperature_ok 为 1 时，temp_centi_c 的单位是百分之一摄氏度。TMP75 保持复位默认的 0.5 °C 分辨率，显示小数位不代表精度。']:[]),
    ...(a?.memory?['- eeprom_ok 表示启动时成功读到地址 0 的一个字节。默认程序只读，不验证写入和保持能力。']:[]),
    '- 其他接口保持复位状态。SPI、PWM、ADC 和其余串口需按 pinout.csv 在应用固件中配置并实测。','',
    ...(a?.records?[
      '## 温度记录模式','',
      '默认关闭写入。只在专用空白芯片或已备份的记录板上启用。确认 U4 是 '+a.memory+'，WP 接地，J5 无其他设备。先验证总线和供电。','',
      '将编译命令中的 -std=gnu11 改成 -std=gnu11 -DWISH_LOG_ENABLE=1，重编译并核对后再烧写。','',
      '- 启动时扫描整片，顺序号接续最新有效记录。有未知格式、读写错误或时钟异常时不写。中断写入可能损坏当条记录或同页数据，不能代替断电保护。',
      '- 每 '+a.intervalS+' 秒记录一次，按开机时间计时，无 RTC。额定 '+a.slots+' 条，写满后覆盖最旧记录。本次目标 '+a.records+' 条。温度读取失败时跳过该次。断电后时间从零重计。',
      '- 观察 log_ready、log_next、log_writes、log_errors。每条 16 字节，含 WT、版本、序号、相对时间、TMP75 原始读数和 CRC-16 校验。写后读回比对。频繁写入需核算 EEPROM 页寿命。',
      '- 读取一份完整的 '+a.capacityKB+' KB 原始 EEPROM 镜像后运行 python readlog.py eeprom.bin > temperature.csv。解码脚本只读取本地镜像。',''
    ]:[])
  ].join('\n')
  return {'firmware/board.h':definitions,'firmware/bringup.c':c,'firmware/stm32.ld':linker,'firmware/BUILD.md':steps,
    ...(a?{'firmware/i2c.h':i2c}:{}),...(a?.records?{'firmware/logger.h':logger,'firmware/readlog.py':reader}:{})}
}
