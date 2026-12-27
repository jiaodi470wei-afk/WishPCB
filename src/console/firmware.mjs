import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {stmRuntime} from '../stm32/firmware.mjs'
import {titleFor} from './config.mjs'

const source=name=>readFileSync(new URL(name,import.meta.url),'utf8').replaceAll('\r','')
function port(pin){
  if(!/^P[ABC](?:\d|1[0-5])$/.test(pin))throw Error('控制端点没有匹配到有效 GPIO')
  return 16*(pin.charCodeAt(1)-65)+Number(pin.slice(2))
}
const physical=e=>e.bank?48+16*(Number(e.bank.slice(1))-11)+e.bit:port(e.pin)
const table=(name,ids)=>'static const uint8_t '+name+'[]={'+(ids.join(',')||'0')+'};'

export function surfaceFirmware(board,s,chain){
  const {definitions,clockHeader,linker,hz,pinout,f0}=stmRuntime(board,s)
  const t=s.surface,online=t.host!=='none',serial=t.host==='serial'
  const irq=f0?27:37,vector=16+irq
  const hook='[16 ... 79] = fault'
  if(online&&!clockHeader.includes(hook))throw Error('请核对串口中断向量表')
  const vectors=online?clockHeader.replace(hook,
    '[16 ... '+(vector-1)+'] = fault, ['+vector+'] = serial_irq, ['+(vector+1)+' ... 79] = fault'):clockHeader
  const flags={F_CPU:hz,HOST_LINK:+online,RX_VECTOR:irq,HOST_DIVISOR:Math.round(hz/s.baud),
    INSTRUMENT_USART:t.instrument,EXT_PORT:['0','0x40013800','0x40004400','0x40004800'][t.instrument],
    EXT_PIN:[0,9,2,26][t.instrument],SERIAL_CONSOLE:+serial,LOCAL_BUS:+t.i2c,
    P_SCL:22,P_SDA:23,ADC_COUNT:t.adc,HAS_UART:0}
  const layout={mode:['toggle','momentary','radio','first','pulse'].indexOf(t.keyMode??'toggle'),
    notes:+(t.noteBase!==undefined),note_base:t.noteBase??0,window:+(t.windowLowMv!==undefined),
    knobs:t.knobs,analog_in:t.analogInputs,analog_out:t.analogOutputs,keys:t.keys,
    contacts:t.contacts,lights:t.indicators,logic:t.logicOutputs,scenes:t.scenes,master:+t.master,fade:+t.crossfade}
  const identity='0x'+createHash('sha256').update(JSON.stringify(layout)).digest('hex').slice(0,4)
  const features={...layout,identity,pulse:t.pulseMs??0,low_mv:t.windowLowMv??0,high_mv:t.windowHighMv??0,pickup:+t.pickup,channel:t.midiChannel,music:+(t.host==='midi'),
    din:+t.din,serial:+serial,hold:t.holdMs,report:t.reportMs,independent:+!!t.independent,idle_ms:t.idleMs??0}
  const endpoints=(...types)=>types.flatMap(type=>t.io.filter(o=>o.type===type).sort((a,b)=>a.index-b.index).map(physical))
  const adc=Array.from({length:t.adc},(_,i)=>{
    const [pin,e]=Object.entries(pinout).find(([,r])=>r.net==='AIN'+i)??[]
    if(!/^ADC_IN\d$/.test(e?.role))throw Error('模拟端点与主控通道不一致')
    return {pin:port(pin),channel:Number(e.role.slice(6))}
  })
  const header=[definitions,'#include "events.h"',...Object.entries(flags).map(([k,v])=>'#define '+k+' '+v+'u'),
    ...(online?['static void serial_irq(void);']:[]),
    'static const Features config={',...Object.entries(features).map(([k,v])=>'    .'+k+'='+v+'u,'),'};',
    'static const unsigned expander_count='+t.banks.length+'u, setpoint_count='+Math.max(t.knobs,t.analogOutputs)+'u;',
    table('analog_channel',adc.map(o=>o.channel)),table('analog_pins',adc.map(o=>o.pin)),
    table('button_pin',endpoints('key','contact','recall')),table('pick_pin',endpoints('pick')),
    table('light_pin',endpoints('light')),table('scene_pin',endpoints('scene')),table('logic_pin',endpoints('logic')),''].join('\n')
  const notes=[
    '# 愿板 · '+titleFor(t)+' · '+s.mcu,'','## 编译与联调','',
    '使用 Arm GNU Toolchain，在当前目录执行。','',
    '```sh',chain.prefix+'gcc '+chain.flags.join(' ')+' -o app.elf',
    chain.prefix+'objcopy -O binary app.elf app.bin','```','',
    '请先核对器件方向、供电和焊接。拔下外部负载，限流供电后测量 3V3。J2 用于 SWD 下载，目标板自供电，下载器仅读 VTref，程序从 0x08000000 启动。此工程未做实物测试。','',
    ...(t.keys?[{toggle:'各按键独立切换状态。',momentary:'按住有效，松开解除。',first:'首次按下后锁存，按 SW1 复位。去抖后同轮并发以编号较小者优先。',radio:'互斥选择，再按已选键保持。',pulse:'按下输出约 '+t.pulseMs+' ms，再次按下重新计时。扫描和通信会引入抖动。'}[t.keyMode??'toggle']+
      '开关消抖约 18 ms。'+(t.keyMode&&t.keyMode!=='toggle'?'电脑不能覆盖本地按键状态。':''),'']:[]),
    ...(t.windowLowMv!==undefined?['按 3300 mV 名义参考把外接输入换算为毫伏。处于 '+t.windowLowMv+' 至 '+t.windowHighMv+' mV（含边界）置对应状态位，读取失败清除该位。窗口状态由板端计算，不能远程设定。上电校准和临界抖动测试需实物完成，不能用作精密计量或保护。','']:[]),
    ...(t.independent?['独立数字输出只受电脑 D 命令控制。状态灯显示输入，开关位依旧先按键后触点，状态末尾另附逻辑输出位。故障期间读取故障位，输出值只表示程序设定，不能代替端子电压实测。','']:[]),
    ...(t.idleMs?['启用通信超时清零。最后一次有效写命令或活动期间的 K 心跳后 '+t.idleMs+' ms 清零逻辑与模拟设定，状态故障位置位 64。查询、无效命令不会续期，超时后需重发新的设定。仅在有 --set 时可显式使用 --hold 续期，程序结束后不再续期。若总线故障，DAC 可能无法收到清零指令。此机制不用于安全保护。','']:[]),
    ...(t.host==='midi'||t.din?['## 音乐控制','',
      '通道 '+t.midiChannel+'。普通旋钮从 CC20 起顺排。'+(t.master?'总量 CC7。':'')+(t.crossfade?'交叉淡化 CC8 仅送电脑。':'')+
        (t.noteBase!==undefined?'音符从 '+t.noteBase+' 起，按下发送 Note On（力度 100），松开发 Note Off。':'按键从 CC80 起，关闭为 0，开启为 127。')+(t.noteBase!==undefined?'按键后接常开触点，连续编号。':'常开触点从 CC102 起。')+'板上没有音频通路。',
      ...(t.host==='midi'?['在音乐软件中选第一个 MIDI 端口，分别绑定控制输入和状态回写。第二端口会汇入同一接收线，应保持关闭。回写不会自动回送。']:[]),
      ...(t.din?['J11 是标准五针单向 MIDI OUT，接外部设备 MIDI IN。电脑回写仅更新面板状态，不透传。']:[]),'']:[]),
    ...(serial?['## 电脑接口','',
      '运行 `python console.py --demo` 查看离线样本。接实物时先装 pyserial，运行 `python console.py`，读取唯一兼容串口并自动保存时间戳 CSV。Ctrl+C 停止。指定 `--port` 可选择实际串口，`--set` 仅在明确指定端口、收到有效状态且没有故障后按顺序发送，需核对后续回传。','',
      'USB 串口 115200 8N1。ASCII 命令以换行结束，序号从 1 开始。`?` 查询，`A n v` 设置模拟量原码 0 至 4095，`D n v` 设定开关量 0 或 1。无效命令返回 ERR。触点只读。',
      '状态每 '+t.reportMs+' ms 以及开关量变化、有效命令后发送。字段为 WB、毫秒计数、开关位、接管位、场景号、故障位、'+t.adc+' 个实测值和 '+Math.max(t.knobs,t.analogOutputs)+' 个设定值，逗号分隔。开关从低位起，先按键后触点。实测先旋钮后外部输入。故障位 0 至 5 分别指 ADC、扩展器、DAC、场景存储、发送和接收。','']:[]),
    ...(t.pickup?['旋钮需转至目标附近或越过目标才接管，等待时对应指示灯亮。上电采用实际位置，无主动 MIDI 广播。','']:[]),
    ...(t.scenes?['短按场景键调用，按住 '+t.holdMs+' ms 保存一次。各场景用两页轮换写，回读校验失败时场景灯闪烁。未保存的场景不会覆盖当前值。上电不自动恢复。','']:[]),
    ...(t.analogOutputs?['电压输出以实测 3V3 为参考，理论空载电压约为原码 × 3V3 / 4096。串联 1 kΩ，仅接共地高阻输入。上电到首次写入前输出取决于 DAC 原有非易失状态，外设需自行禁止动作。','']:[])
  ].join('\n')
  return {...Object.fromEntries(['main.c','events.h','control.h','scenes.h','ports.h'].map(k=>['firmware/'+k,source('fw/'+k)])),
    ...(serial?{'firmware/console.py':source('fw/console.py').replace('# GENERATED CONFIG',
      'KNOBS, INPUTS, TARGETS, KEYS, CONTACTS, OUTPUTS, SCENES, REPORT = '+
      [t.knobs,t.analogInputs,Math.max(t.knobs,t.analogOutputs),t.keys,t.contacts,
        Math.max(t.indicators,t.logicOutputs),t.scenes,t.reportMs].join(', ')+
        '\nINDEPENDENT, LOGIC, IDLE = '+(t.independent?'True':'False')+', '+t.logicOutputs+', '+(t.idleMs??0)+
        '\nLOCK_KEYS = '+(t.keyMode&&t.keyMode!=='toggle'?t.keys:0)+'\nWINDOW = '+(t.windowLowMv!==undefined?'True':'False'))}:{}),
    'firmware/platform.h':source('../auto/fw/stm.h'),'firmware/board.h':header,'firmware/stm32-clock.h':vectors,
    'firmware/stm32.ld':linker,'firmware/BUILD.md':notes,...(t.i2c?{'firmware/i2c.h':source('../auto/fw/i2c.h')}:{})}
}
