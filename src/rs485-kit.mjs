import {readFileSync} from 'node:fs'
import {driverFor,stationText,termInfo,railLimit} from './rs485.mjs'

const source=name=>readFileSync(new URL('../firmware/'+name+'.py',import.meta.url),'utf8').replaceAll('\r','').trimEnd()
const device=source('modbus_rtu')
const host=source('poll')

// 将设备端与电脑端分别装成单文件。CRC 和量程定义与固件测试共用同一个实现。
function replaceOnce(text,before,after){
  if(text.split(before).length!==2)throw new Error('RS-485 固件模板锚点缺失或不唯一。'+before)
  return text.replace(before,()=>after)
}

export function poller(s){
  const crc=device.slice(device.indexOf('def rtu_crc('),device.indexOf('def read_reply(')).trimEnd()
  const py=replaceOnce(host,'from modbus_rtu import rtu_crc',crc)
  const configured=s.stations?replaceOnce(py,'args.stations or [STATION]','args.stations or ['+s.stations.join(', ')+']'):py
  return replaceOnce(configured,'1, 19200, "8E1"',s.station+', '+s.baud+', "'+s.framing+'"')+'\n'
}

export function attachRtu(text){
  let py=text
  for(const pair of [
    ['def run(cfg):',device+'\n\n\ndef run(cfg):'],
    ['    link = None\n    try:', '    link, port = None, None\n    try:\n        port = RtuPort(cfg)'],
    ['        print(CSV)\n        running,','        port.reset()\n        print(CSV)\n        running,'],
    ['                wait(min(100, next_read-elapsed))','                port.serve(min(100, next_read-elapsed))'],
    ['                print("# Sample rejected:", err)','                port.data.publish(None, False, log_fault, time.ticks_ms())\n                port.reset()\n                print("# Sample rejected:", err)'],
    ['                    screen = None\n    finally:', '                    screen = None\n            port.data.publish(frame, running, log_fault, time.ticks_ms())\n            port.reset()\n    finally:\n        if port is not None:\n            port.enable.value(0)']
  ])py=replaceOnce(py,...pair)
  return py
}

export function wireTips(s){
  return [
    ...groupTips(s),
    ['U6 · '+s.rsPart,'DIP-8 缺口朝上。D6 发送、D7 接收、D8 控制方向。R8 使复位默认接收，R9 仅上拉 RX。'+
      (driverFor(s).idle?'U6 自带空闲保护，仍须核实同线其他节点的偏置。':'由主站提供合适的总线空闲偏置，实测整条线上空闲时各接收器均为高。')],
    ['J6 · 两线 RS-485','1 脚 B− 反相（D0），2 脚 A+ 同相（D1），3 脚 GND。按极性核对对端，不能只看 A/B 字母。只接短双绞线和信号地，禁止接供电。'+termInfo(s)+'。'],
    ['Modbus RTU · 只读从站',stationText(s)+'。各站使用同一串口格式和不同站号。读输入寄存器 FC04，起始地址 0，数量 17。']
  ]
}

export function wireNotes(s,f){
  const {a,b}=f.line
  return ['## RS-485 联调','',...wireTips(s).map(([k,v])=>k+'。'+v),
    '仅用于同一低压实验台、共地且无明显地电位差的设备。无隔离和现场浪涌防护。禁止接 24 V、远距离或工业现场总线。先断电接线并检查极性，再接通各节点。只在总线两个物理末端各接一组 120 Ω，避免星形与长支线。断电后排除偏置网络影响，确认两端并联约 60 Ω。',
    'A、B 板内走线分别为 '+a.toFixed(1)+'、'+b.toFixed(1)+' mm。3.3 V 外设估算 '+f.railMa+' mA，设计预算 '+railLimit(s)+' mA。先实测具体 XIAO 版本在双端负载和外设同时工作时的压降、供电余量和温升。',
    '在普通版 XIAO RP2040 使用支持 UART.flush() 和 txdone() 的 MicroPython。USB 串口查看 CSV。用自动换向、无本地回显的 USB 转 RS-485 适配器接 J6，在电脑执行 python -m pip install pyserial，然后在本目录运行 python poll.py COM6。将 COM6 改为实际端口。加 --hex 可额外打印原始帧，复制到工作台的“读取指令与响应解码”核对当前工程的站号和各路量程。单一主站轮询多块兼容板可用 python poll.py COM6 1 7 --count 3。先单台上电逐一确认站号，重复站号会冲突。',
    '只读最新整帧。主站一次只发一笔请求，帧间至少留 3.5 个字符时间，建议留 10 ms。上电扫描、采样、写存储器和刷新显示会暂时停止收包，恢复后丢弃期间的积压字节。示例等待 350 ms，失败后间隔 550 ms 最多重试两次。MicroPython 轮询和垃圾回收不保证逐字节时序，需上示波器验收 DE、空闲偏置和收发切换。没有做协议认证。',
    '## 输入寄存器表','',
    ['地址（从 0 起） | 含义 | 单位和无效值','--- | --- | ---',
      '0 | 表版本 | 0x0100',
      '1 | 状态字 | 位 0 有效，1 采样失败，2 存储故障，3 RTC 时基，4 有风扇，5 风扇开启。位 0 未置位时不得使用测量值',
      '2 | 成功采样序号 | 首次为 1，65535 后回零，独立于日志序号',
      '3 | 距最近有效帧 | 秒，饱和在 65534，65535 为无效',
      '4 | 温度 | 有符号补码，0.1 ℃，0x8000 缺失',
      '5、6 | 湿度、照度 | 0.1 %RH、lx，65535 缺失',
      '7–10 | 第 1–4 路测量值 | 按量程码使用 mV 或 µA，65535 缺失',
      '11–14 | 第 1–4 路量程码 | 0 未装，500–10000 为电压满量程 mV，0x8000 为 0–20 mA，0x8FA0 为 4–20 mA',
      '15、16 | 采样时间，高字在前 | 上电起秒数或自 2000-01-01 起的本地时钟秒数，无效时两字均为 65535'].join('\n'),
    '寄存器内高字节在前，RTU 帧 CRC 低字节在前。采样失败立即清空旧值。错误 CRC、广播及其他站号静默，未支持的功能码、越界地址、非法读取数量分别报告异常 01、02、03。禁止把本板用作安全联锁。']
}

// 同一块 PCB 批量装配。只共享测量程序，每台单独写入站号，漏写时不占用总线。
export function stationFiles(s){
  if(!s.stations)return {}
  const files={}
  const csv=['台序,站号,波特率,串口,站号文件,端接,单机核对命令']
  for(const [i,id] of s.stations.entries()){
    const path='stations/'+String(id).padStart(3,'0')+'/station.py'
    const end=i===s.stations.length-1
    const instruction=s.termination==='end'?'固定端接，置于物理末端':
      s.termination==='none'?'不装，物理两端另配端接':end?'末站短接 J7':'J7 断开'
    files['firmware/'+path]='# WishPCB Modbus RTU / copy beside main.py on this board only\nSTATION = '+id+'\n'
    csv.push([i+1,id,s.baud,s.framing,path,instruction,'python poll.py COM6 '+id+' --hex'].join(','))
  }
  files['firmware/stations.csv']='\ufeff'+csv.join('\r\n')+'\r\n'
  return files
}

export function stationEntry(s){
  if(!s.stations)return '    run(CONFIG)\n'
  return [
    '    try:',
    '        from station import STATION',
    '    except ImportError:',
    '        raise ValueError("Install this board\'s station.py next to main.py")',
    '    if type(STATION) is not int or STATION not in CONFIG["stations"]:',
    '        raise ValueError("Wrong RS-485 station for this build")',
    '    CONFIG["station"] = STATION',
    '    print("# Modbus RTU station:", STATION)',
    '    run(CONFIG)',''
  ].join('\n')
}

export function groupTips(s){
  if(!s.stations)return s.quantity>1?[['批量备料','当前只分配一个站号。不要把运行同一站号的设备并接。需要同线使用时，请明确站号范围或完整名单。']]:[]
  const term=s.termination==='jumper'?'按清单顺序接成一条线。主站置于一端并接 120 Ω，最后一台（'+s.stations.at(-1)+' 号站）断电短接 J7，其余 J7 断开。':
    s.termination==='end'?'这两台各自占一个物理末端，主站接在中间，不再另加端接。':'各板不装端接，需在实际两端另配端接。'
  return [
    ['多站装配 · '+s.quantity+' 台','按 firmware/stations.csv 的名单逐台核对。每台都要把专属目录中的 station.py 和公用 main.py 一起放到主控根目录。缺少站号文件或站号不在清单中会停止运行。'],
    ['布线次序',term+' 一台一台上电、查站号并贴标签，确认没有重复再并线。同一文件刷给两台仍会冲突。'],
    ['电脑轮询','在电脑执行 python poll.py COM6 --hex，按实际端口替换 COM6。默认按清单轮询全部站号。不要在已有主站工作的总线上再开一个主站。']
  ]
}
