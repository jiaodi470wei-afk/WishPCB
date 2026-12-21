import {readFileSync} from 'node:fs'
import {accessories,cpus,needsBus} from './instrument-parts.mjs'
import {frameSize,fullScales} from './input-channels.mjs'
import {instrumentFacts} from './instrument.mjs'

const source=readFileSync(new URL('../firmware/instrument.py',import.meta.url),'utf8').replaceAll('\r','').trimEnd()
const channels=readFileSync(new URL('../firmware/instrument_channels.py',import.meta.url),'utf8').replaceAll('\r','').trimEnd()
function section(text,start,end){
  const i=text.indexOf(start),j=end?text.indexOf(end,i+1):text.length
  if(i<0||i>=j)throw new Error('采集程序模板不完整。')
  return text.slice(i,j).trimEnd()
}

// 保持已有单、双路工程的程序和 16 字节格式不变。扩展版复用总线、环形日志、校时及主循环。
function program(s){
  const many=s.inputs>2
  let py=source
  if(many)py=[
    section(source,'"""WishPCB','GAIN ='),
    section(source,'DAYS =','EMPTY ='),
    section(channels,'CSV =','def encode('),
    section(source,'def crc8(','def encode('),
    section(channels,'def encode(','def measure('),
    section(source,'class Log:','def measure('),
    section(channels,'def measure('),
    section(source,'def next_slot(')
  ].join('\n\n\n')
  if(many||s.rangesV){
    if(!py.includes('cfg["range_mv"] * 1.05'))throw new Error('缺少逐路量程检查。')
    py=py.replace('cfg["range_mv"] * 1.05','cfg["range_mv"][channel] * 1.05')
  }
  return py.replaceAll('len(EMPTY)',String(frameSize(s)))
}
const readme=s=>[s.cpu==='c3'?'在 Seeed XIAO ESP32C3 上安装对应的 MicroPython 固件，使用外置天线。':'在 Seeed XIAO RP2040 上安装匹配的 MicroPython 固件，复核引脚编号。',
  '首次上电前断开外部负载和输入，检查所有焊点与电源阻值。先单独测试主控，再装到载板上。用 Thonny 打开 main.py，保存到设备根目录，复位后观察串口。先在副本里校准，别把未测试的版图或固件用于安全控制。',
  '本板每 '+s.intervalS+' 秒输出一行 CSV。缺失模块、传感器无效、时钟停振或 ADC 超量程时会报错并跳过该帧。'+
    (s.fan?'正常时温控每 2–4 秒读取一次，与历史留存周期分开。控制逻辑异常或按 Ctrl+C 后关闭输出。':''),
  'CSV 字段依次为序号、时基、时间、摄氏温度、相对湿度百分数、'+(s.inputs>2?'第一至第四路':'第一和第二路')+'毫伏、照度 lx。未安装的通道留空。时间戳由 '+(s.clock?'DS3231 提供，按设置的本地时间显示。':'本次采集起点的秒数给出，复位后归零。'),
  ...(s.clock?['## 设置时钟','','首次使用或 OSF 提示停振时，在串口按 Ctrl+C，输入以下形式的命令。把六个数换成当前的年、月、日、时、分、秒，再按 Ctrl+D 软复位。','',
    '    set_clock(2026, 12, 20, 12, 0, 0)','','支持 2000–2099 年、24 小时制，不自动校时。使用无充电电路的 3.3 V DS3231 模块。']:[]),
  ...(s.logging?['## 导出历史记录','','断电前尽量让程序结束当前写入。在串口按 Ctrl+C，输入 dump()。把列名和后续行保存为 UTF-8 CSV，按 Ctrl+D 恢复运行。记录按写入顺序导出，序号在 65535 后回零。',
    '首次使用全 FF 的新 EEPROM，按板上 U3 料号核实容量。每条 '+frameSize(s)+' 字节，页内写入，等待 7 ms 后回读，写满循环覆盖最早一条。复位时扫描有效帧。出现 CRC 错误、地址错位或陌生数据即停写，先备份原器件再排查。不会自动格式化。突然断电可能损坏正在写入的一条。换型号不会自动迁移历史数据。',
    '容量按均匀采样且采集成功计算，数据量不代表连续运行保证。还需评估写入寿命、时钟偏差和供电中断。']:[]),
  ...(s.inputs>2?['三至四路使用普通版 XIAO RP2040，禁止换用 Plus。各输入依次采样，不能同时采样。与一至两路的 EEPROM 格式不同。改板时先用原程序导出历史，再安装匹配容量的全 FF 芯片。']:[]),
  ...(s.inputs?['## 电压标定','',fullScales(s).map((v,i)=>'J1'+(i+1)+' 为 0–'+v+' V').join('，')+'。','低阻信号源共地，先开主控再接输入，先断输入再关主控。用电表和已知的两点直流电压检查每路，把增益和零偏写到 GAIN、OFFSET_MV。'+
    (s.cpu==='c3'?'ESP32-C3 使用 ADC1 和 ADC.ATTN_11DB，要求支持 read_uv() 的固件。靠近地端的读数及全量程线性度均需实测。':'RP2040 的 VREF_MV 是标称值，应按实测参考电压修正。')]:[]),
  ...(s.wifi?['## 可选局域网接收','','不含任何密钥。离线也可本地采集。需要发送时，仅在主控上创建 wifi_config.py，填写自己的 SSID、PASSWORD、HOST 和 PORT 四个变量。HOST 是接收电脑的私网 IPv4 字符串，PORT 为 1024–65535 的整数。',
    '先在隔离的可信测试局域网运行 python receive.py 9071，将端口改为与设备一致。程序仅发送单行明文 UDP，可能丢包，不保证送达或保密。不要传敏感数据，不要将配置上传到仓库。']:[])
].join('\n\n').replace(/\n{3,}/g,'\n\n')+'\n'

const receiver=String.raw`"""Run on a PC inside a trusted test LAN, using an unprivileged local port."""
import argparse
import ipaddress
import re
import socket

parser = argparse.ArgumentParser()
parser.add_argument("port", type=int)
args = parser.parse_args()
if not 1024 <= args.port <= 65535:
    parser.error("port outside 1024-65535")
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as listener:
    listener.bind(("", args.port))
    print("seq,time_basis,time,temp_c,rh_pct,in1_mv,in2_mv,lux", flush=True)
    while True:
        data, sender = listener.recvfrom(256)
        if not ipaddress.ip_address(sender[0]).is_private:
            continue
        if re.fullmatch(rb"[0-9]{1,5},(?:rtc|uptime_s),[0-9:T-]{1,19}(?:,(?:-?[0-9]{1,5}(?:\.[0-9])?)?){5}\n", data):
            print(data.decode("ascii").strip(), flush=True)
`

export function instrumentFiles(board,s,common){
  const f=instrumentFacts(board,s)
  const pins=Object.fromEntries(board.components.find(c=>c.ref==='U1').pads.filter(p=>p.net&&/^GPIO\d+$/.test(p.name))
    .map(p=>[p.net,Number(p.name.slice(4))]))
  const expected=Object.fromEntries(board.components.filter(c=>c.address).map(c=>[c.value,Number.parseInt(c.address,16)]))
  const cfg={cpu:s.cpu,sensor:s.sensor,pins,expected,interval_s:s.intervalS,
    memory:f.memory?[f.memory.bytes,f.memory.page]:null,dividers:f.dividers.map(d=>[d.top,d.bottom]),
    range_mv:s.inputs>2||s.rangesV?fullScales(s).map(v=>Math.round(v*1000)):Math.round((s.rangeV??0)*1000),ceiling_mv:cpus[s.cpu].ceiling*1000,oled:s.display,
    rtc:s.clock,light:s.light,wifi:s.wifi,onC:s.fanOnC??null,offC:s.fanOffC??null,onStrict:!!s.onStrict,offStrict:!!s.offStrict}
  const oled=s.display?common.slice(common.indexOf('class OLED:'),common.indexOf('def run(')):''
  const main=program(s)+'\n\n\n'+oled+'import json\nCONFIG = json.loads('+JSON.stringify(JSON.stringify(cfg))+')\n\nif __name__ == "__main__":\n    run(CONFIG)\n'
  return {'firmware/main.py':main,'firmware/README.md':'# 愿板采集程序\n\n'+readme(s),
    ...(s.wifi?{'firmware/receive.py':receiver}:{})}
}

export function instrumentTips(board,s){
  const f=instrumentFacts(board,s)
  const rows=[['U1 · '+cpus[s.cpu].model,'用两条 1×7 母座，排距 15.24 mm，USB-C 朝上。5V 脚悬空。'+(s.cpu==='c3'?'接原配外置天线并实测壳体净空。':'')]]
  if(s.inputs>2)rows.push(['多路模拟输入','仅使用普通版 XIAO RP2040，禁止换用 Plus。输入依次连接到 '+(s.inputs===3?'D1、D2、D0':'D1、D2、D0、D3')+'，按序读取。'+
    (s.sensor==='DS18B20'&&s.inputs===4?'单总线改用 D6。':'')+'板上 3V3、1V8 等输入标识代表量程，不向外供电。'])
  if(s.sensor)rows.push(['U2 · '+s.sensor,s.sensor==='DHT20'?'网格面朝板图下方，从左到右为 3V3、SDA、GND、SCL。不得反插。':
    'TO-92 平面朝板图下方，从左到右为 GND、DQ、3V3。中脚往平面侧预弯 1.27 mm，R3 上拉 4.7 kΩ。'])
  if(s.logging)rows.push(['U3 · '+s.memory,'凹口朝上，WP 接地，地址 0x50。每条 '+frameSize(s)+' 字节。按 '+s.intervalS+' 秒/条保存 '+s.historyHours+' 小时需 '+f.count+' 条，容量 '+f.capacity+' 条。使用全 FF 的新芯片。'])
  if(needsBus(s))rows.push(['总线 · 3.3 V','R1 和 R2 上拉到 3.3 V，去除外接模块上的重复上拉。外接端口从上到下按 GND、3V3、SDA、SCL 接短线，核对每个模块的针序。'])
  for(const [feature,a] of Object.entries(accessories))if(s[feature])rows.push([a.ref+' · 外接 '+a.name,a.note+'。'])
  for(const d of f.dividers)rows.push(['J1'+d.i+' · 0–'+d.rangeV+' V 直流输入'+(s.lockedRanges?.includes(d.i)?'（量程锁定）':''),'1 脚信号，2 脚共地。上臂 '+d.top+' kΩ，下臂 '+d.bottom+' kΩ。使用低阻源，先开主控再接输入，禁止负压或关机回灌。'])
  if(s.fan)rows.push(['J4 · 外部风扇供电','1 脚接限流稳压 5 V 正极，2 脚接地，主控仍用 USB-C。核对 U4 凹口朝上、C5 上正下负。板上无反接保护。'],
    ['J5 · 两线小风扇','1 脚正，2 脚为开关负端，不得再接地。含启动电流 ≤ '+s.fanMa+' mA。温度 '+(s.onStrict?'> ':'≥ ')+s.fanOnC+' ℃ 开、'+(s.offStrict?'< ':'≤ ')+s.fanOffC+' ℃ 关。先空载实测，再接风扇。'])
  return rows
}

export function instrumentReport(v){
  const {board,spec:s}=v
  const rows=instrumentTips(board,s)
  const f=instrumentFacts(board,s)
  const refs=[...new Set(board.components.map(c=>c.source.url))]
  const doc=[]
  for(const u of refs){
    const names=[...new Set(board.components.filter(c=>c.source.url===u).map(c=>c.ref))]
    doc.push('- ['+names.join('、')+' 规格参考]('+u+')')
  }
  return ['','## 插装、接线与上电','','首次上电前按 1∶1 孔位图核对实物，先断开所有外接设备。断电检查短路和极性，限流供电复测 3V3。实际打样、热、EMC 与精度尚未验证。','',
    ...rows.map(([title,t])=>'- '+title+'　'+t),'',
    ...(s.fan?['仅用于实验台上非安全控制。3.3 V 驱动下的导通压降、风扇启动裕量、钳位及电源纹波都要实测。外供和风扇自备。不能用作保护或必要散热。']:[]),
    ...(s.inputs?['ADC 估算按直流低阻源、电阻 ±1%、输入高出标称 5% 做余量检查。上界不代表允许超量程工作。100 nF 滤波电容误差、ADC 非线性、低端死区和噪声未计入，请用标准源逐路标定。']:[]),
    ...(f.busPf?['总线按 50 pF 基础电容和每个设备 25 pF 估算，4.7 kΩ 上拉考虑 +1% 偏差。接线后按 [TI I²C 上拉计算](https://www.ti.com/lit/an/slva689/slva689.pdf) 实测，100 kHz 的上升时间不超过 1 µs。']:[]),
    '','## 采集与日志','',readme(s),'','## 实物参考','',...doc,
    ...Object.entries(accessories).filter(([k])=>s[k]).map(([,a])=>'- [外接 '+a.name+']('+a.link+')')]
}
