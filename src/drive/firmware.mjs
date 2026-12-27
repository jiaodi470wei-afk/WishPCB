import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {stmRuntime} from '../stm32/firmware.mjs'

const source=name=>readFileSync(new URL(name,import.meta.url),'utf8').replaceAll('\r','')

export function driveFirmware(board,s,chain){
  const {definitions,clockHeader,linker,hz,pinout}=stmRuntime(board,s)
  const d=s.drive,tb=d.driver==='TB6612FNG'
  const pinNames=Object.entries(pinout).filter(([name,f])=>/^P[A-F]\d+$/.test(name)&&
    /^(E[12][AB]|D[AB][12]|PWM_[AB]|FAULT_N|PERMIT|ARM_CLK|DRIVE_GO|KEY_N|LED_N)$/.test(f.net))
  const min=Math.ceil(120000/(d.cpr*d.feedbackMs))
  const id='0x'+createHash('sha256').update(JSON.stringify([s.mcu,d,pinNames.map(([pin,f])=>[pin,f.net])])).digest('hex').slice(0,8)
  const fields={CONFIG_ID:id,F_CPU:hz,BAUD_REG1:Math.round(hz/s.baud),HAS_UART:1,HAS_UART1:1,HAS_UART2:0,HAS_UART3:0,
    AXES:d.axes,SEPARATE_PWM:Number(tb),PWM_TOP:d.top,PWM_HZ:d.pwmHz,CPR:d.cpr,MAX_RPM:d.maxRpm,
    FEEDBACK_MS:d.feedbackMs,REPORT_MS:d.reportMs,TIMEOUT_MS:d.timeoutMs}
  const header=['#include <stdint.h>',definitions,
    ...Object.entries(fields).map(([k,v])=>'#define '+k+' '+v+'u'),
    ...pinNames.map(([p,f])=>'#define PIN_'+f.net+' '+(16*(p.charCodeAt(1)-65)+Number(p.slice(2)))+'u /* '+p+' */'),''].join('\n')
  const gcc=chain.prefix+'gcc '+chain.flags.join(' ')
  const notes=[
    '# 愿板 · '+s.mcu+' · '+d.driver+' 闭环调速','',
    '仅用于 '+d.motorV+' V 小模型的卸载台架联调。实物未验证。上电前核对原理图、料号、引脚 1、极性、焊接和电源短路。',
    'J1 只供控制逻辑。J14 独立稳压限流，与控制共地。外置短路保护，评估减速回馈和电源过压。D5 仅钳位瞬态。切勿拿本板作安全急停。','',
    '## 编译与上电','',
    '使用 Arm GNU Toolchain，在此目录运行。默认映像禁用驱动，联调映像需单独编译。','',
    '```sh',gcc+' -o monitor.elf',chain.prefix+'objcopy -O binary monitor.elf monitor.bin',
    gcc+' -DENABLE_DRIVE=1 -o bench.elf',chain.prefix+'objcopy -O binary bench.elf bench.bin','```','',
    '1. J3 断开，先断开 J14 和电机，用 J2 SWD 下载 monitor。目标自供电，下载器只读 VTref。监视版始终拉低 PERMIT 和 ARM_CLK。程序不改变选项字节。',
    '2. 电脑通过 USB-B 以 115200 8N1 通信。安装 pyserial，执行 `python drive.py --port COM7`，将端口名替换为实际端口。默认只读，可用 `python drive.py --demo` 离线自检协议。',
    '3. 接入 3.3 V 兼容开集反馈，手转输出轴一圈，正转读数应增加 '+d.cpr+'，计数器以 65536 回绕。正转读数为负时断电调换对应 A/B 相，核对两端接线。反馈排针电流必须计入 USB 及 LDO 预算。',
    '4. 换用 bench 后先不接电机。闭合 J13 无源常闭回路，并为 J14 单独限流供电。发连续零速帧，等待就绪后再按 SW2，观察 DRIVE_GO、调制和方向波形。断开 J13、断开通信、复位、拔掉动力再接回，均应保持停驱直到重新确认。J13 适合短线台架，未经抗扰度测试。',
    '5. 断电接线，固定空载电机和外露转件，使用最小可用转速和短时间。阅读 `python drive.py --help`。发指令需显式指定限时台架模式。严禁直接带机械负载试转。',
    '6. 实测限流、电源跌落、堵转温升、关断延迟、换向回馈和速度环稳定性。按实际惯量、反电势和编码器减速比整定。光耦表示动力在场，不提供精密欠压比较。','',
    '## 时序和限制','',
    '- '+d.axes+' 轴，每相每转 '+d.ppr+' 脉冲，TIM'+d.encoderTimers.join('、TIM')+' 正交计数，TIM'+d.pwmTimer+' 调制 '+d.pwmHz+' Hz。时钟使用内部 HSI，实测时基和串口误差。',
    '- 命令为有符号整数 rpm，接受 0 或绝对值 '+min+' 至 '+d.maxRpm+'。最低非零转速按反馈窗口至少两次计数取整。给定上限不保证实际转速，机械超速须外部保护。',
    '- 每 1 ms 采样计数，10 ms 更新控制，100 ms 滑动窗口估速，每 '+d.reportMs+' ms 回传。前馈加 PI，最大占空比 85%，每 10 ms 限变 1.2 个百分点。系数为调试初值。',
    '- 过零先减占空比，再等待至少 150 ms 无计数。静默不保证机械静止。任一轴方向错误、持续超速、输出后 '+d.feedbackMs+' ms 无正向计数或 '+d.timeoutMs+' ms 未收到有效命令均撤销双轴许可。原始计数不能诊断每一种传感器故障。',
    '- 运行版独立看门狗只在控制循环完成后喂狗。超时随 LSI 偏差而变。外部常闭链清除锁存器，恢复触点不自动置位。'+(tb?'TB6612 的 STBY 低时高阻，零占空请求使用双输入低、PWM 高的停止态。没有故障反馈引脚。':'DRV8833 的 nSLEEP 低时禁用，nFAULT 低时停驱，双输入低时滑行。'),
    '','## 帧格式','',
    '多字节小端。末尾两字节是此前全部字节的 CRC-16/CCITT-FALSE，初值 0xFFFF，多项式 0x1021。仅防误码。','',
    '- 命令 16 字节。A5 5A、操作码、轴数、递增序号 u16、目标 A/B 各 i16、配置编号 u32、CRC。单轴的 B 必须为零。0x10 为全零心跳，0x11 设定，0x1F 无条件停驱。坏帧或跳号停驱。先连续发送零速心跳，松开按钮后重新按下，收到 ACTIVE 后才接受设定。',
    '- 回传 28 字节。5A A5 21、轴数、序号 u16、状态、故障、标志、保留、实测 A/B 各 i16（0.1 rpm）、占空比 A/B 各 i16（千分比）、计数 A/B 各 u16、配置编号 u32、CRC。标志从低位依次为联调固件、按键按下、驱动许可、未报告驱动故障、按键已释放。状态和故障表见 drive.py。',''
  ].join('\n')
  return {'firmware/main.c':source('fw/main.c'),'firmware/protocol.h':source('fw/protocol.h'),
    'firmware/motion.h':source('fw/motion.h'),'firmware/platform.h':source('../auto/fw/stm.h'),
    'firmware/board.h':header,'firmware/stm32-clock.h':clockHeader,'firmware/stm32.ld':linker,
    'firmware/drive.py':source('fw/drive.py').replace('# GENERATED CONFIG',
      'AXES, MIN_RPM, MAX_RPM, REPORT_MS, CONFIG_ID = '+[d.axes,min,d.maxRpm,d.reportMs,id].join(', ')),
    'firmware/BUILD.md':notes}
}
