import {channelRole} from './sheet.mjs'
import {tvs,series,bias,damp,inNet,gateNet,buffered,sampleNet} from './catalog.mjs'

function receiver(t,i){
  const a=t.banks.find(g=>i>=g.start&&i<g.start+g.count)
  const k=i-a.start
  const legs=a.type==='pair'?[1+k*2,6-k*2]:a.type==='wide'||a.type==='octal'?[2+k,18-k]:[2,4]
  return [a.ref,legs[0],legs[1],a.mpn]
}
function voltage(t,i){
  if(i<t.lowChannels)return '1.8 / 2.5 V 快沿推挽'
  return '3.3 / 5 V '+(t.banks.find(g=>i>=g.start&&i<g.start+g.count).type==='octal'?'快沿推挽':'施密特输入')
}
export function capturePort(s,ref,label,net,n){
  const t=s.capture
  if(!/^J(?:2\d|12)$/.test(ref))return
  if(net==='GND')return [ref,label,n,net,'','','公共地','先确认共地，再接信号']
  if(ref==='J12')return [ref,label,n,net,'PA8',29,'TIM1_CH1','3.3 V、'+t.testHz+' Hz 校验方波，只接空闲探头']
  const i=Number(ref.slice(1))-20
  return [ref,label,n,net,'PA'+i,10+i,channelRole(t,i),'D'+i+' · '+voltage(t,i)+' · '+receiver(t,i)[0]+' · 只读']
}
export function captureChannels(t){
  return [['探头','针脚 1','针脚 2','默认用途','外部电平','输入网','双向静电保护','330 Ω','门输入网','47 kΩ 下拉','缓冲器','输入脚','输出脚','型号','门输出网','33 Ω','采样网','主控端口','封装脚号'],
    ...t.io.map(({ref,pin,i})=>['D'+i,ref+'.1',ref+'.2 GND',channelRole(t,i),voltage(t,i),inNet(i),tvs(i),series(i),gateNet(i),bias(i),
      ...receiver(t,i),buffered(i),damp(i),sampleNet(i),pin,i+10])]
}
export function captureTips(s){
  const t=s.capture
  return [
    ['上电顺序','J1 接电脑供电，CH340 端口 115200 8N1。确认板端 3.3 V 正常、参考地等电位后先接 G，再接 D。拔掉信号与地后才能断 USB。J2 的 3V3 只作电压参考。'],
    ...(s.mcu==='STM32F303CCT6'?[['F303 启动与供电','R3 为 PB2 兼容下拉，沿用 F1 板的 BOOT1 网名。F303 的启动方式由 BOOT0 与 nBOOT1 选项位决定，保持 J3 断开。C5 用 10 nF，C6 用 1 µF。与 F103 配置不同，按本版料单装配。']]:[]),
    ['接线','每组双针左边为信号，右边 G 为地。channel-map.csv 标出每个门的进出脚号。只测自有设备共地低压逻辑，禁止负压、高压、差分、12 V、24 V 或市电。TVS 只抑制瞬态。'],
    ...(t.lowChannels?[['低阈值输入','D0 至 D'+(t.lowChannels-1)+' 用于 1.8 / 2.5 V 快沿推挽。建议实测门端高电平 ≥ 1.55 V、低电平 ≤ 0.55 V，转换速率应满足 20 ns/V。禁止用于低压开漏慢沿。']]:[]),
    ...(t.lowChannels<t.channels?[['常规输入','D'+t.lowChannels+' 至 D'+(t.channels-1)+' 可接 3.3 V 或最高 5.0 V 逻辑。'+
      (t.banks.some(g=>g.type==='octal')?'使用快沿推挽，门输入转换时间不超过 10 ns/V。':'使用施密特输入。I²C 上拉由目标板提供。47 kΩ 下拉与被测端并联，先测上升时间和高低电平裕量。')]]:[]),
    ...(t.decode.i2c?[['I²C 监听','仅支持 3.3 / 5 V 目标总线。解码 7 位地址、读写、应答、起止与数据。'+(t.i2cHz?'目标 SCL '+t.i2cHz+' Hz。':'')]]:[]),
    ...(t.decode.spi?[['SPI 监听','4 线，片选低有效，每字 8 位，默认模式 '+(t.spiMode??0)+'，'+(t.lsbFirst?'低':'高')+'位在先。'+(t.spiHz?'目标 SCK '+t.spiHz+' Hz。':'')]]:[]),
    ...(t.decode.uart?[['串口监听','仅共地逻辑电平，8N1。'+(t.uartBaud?'被测串口 '+t.uartBaud+' 波特。':'请在查看器选择匹配被测端的波特率。')+'采后上传的 USB 串口固定为 115200。']]:[]),
    ['串行与时基','电脑打开 firmware/logic.html，选择正确端口和触发条件。'+t.sampleHz+' S/s 是每路同步采样率，不等于被测总线最高频率。选择每位至少 8 个采样点、每个高低电平各至少 3 点的测试信号，先用低速台架复核。'],
    ...(t.dutyCycle?[['占空比','在波形上选中通道。全帧首个到最后一个上升沿之间，高电平累计时间除以完整周期总时长。少于两个上升沿时显示空值。']]:[]),
    ['触发','预留 '+t.pre+' 点，触发点 1 个，后置 '+t.post+' 点。填满预触发区后最多等待 '+t.timeoutMs+' ms。先采后传，上传期间不连续采样。过短脉冲可能漏采。'],
    ...(t.testHz?[['回接','断开被测板后，J12 CAL 输出 '+t.testHz+' Hz、3.3 V 方波，只回接空闲探头，禁止接入外部供电或输出端。共用时钟只能检查连通与相对计数，绝对时基需独立信号源。']]:[]),
    ['复测','逐路检查探头负载、通道间延时、保护、供电瞬态和 USB 枚举，复核触发数据与独立仪器。未实物联调。']
  ]
}
