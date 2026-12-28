// Verification inputs. The production planner has no import of this file.
export const cases={
  studio:{
    prompt:'给实验室做台便携逻辑分析仪，8 路同步每路 2 MS/s，前 4 路观察 1.8 V 的 SPI，后 4 路兼容 3.3 V 和 5 V 的 I²C 和串口。一根线连电脑供电和传数据，支持任意通道上升沿、下降沿和多路组合电平触发，触发前后各留 4096 点，等不到信号 5 秒超时。电脑上能看波形、量脉宽和频率、解码这三种协议，导出 CSV 和 VCD。每路带地和静电防护，板上有 1 kHz 自检方波、采集键和状态灯，物料不超过 100 元，板框 R3 圆角，自动选层并优化布局布线。',
    intent:{auto:true,capture:true,channels:8,sampleHz:2000000,lowChannels:4,protocols:['spi','i2c','uart'],pre:4096,post:4096,timeoutMs:5000,testHz:1000,armKey:true,indicator:true,budgetCny:100,cornerRadiusMm:3,layerCount:'auto',tidy:true}},
  deep:{parent:'studio',
    prompt:'把触发前后各加长到 16384 点，保持采样率和板框尺寸，锁定 J1 和 J2，锁定全部走线。',
    intent:{auto:true,capture:true,lockRoutes:true,lockRefs:['J1','J2'],pre:16384,post:16384}},
  encoder:{
    prompt:'正交编码器记录仪，两路同步采样，500 kS/s，3.3 V 施密特输入，触发前留 512 点，触发后留 1536 点，配 500 Hz 校验方波，板框 R2。',
    intent:{auto:true,capture:true,channels:2,sampleHz:500000,hysteresis:true,pre:512,post:1536,testHz:500,protocols:['ab'],cornerRadiusMm:2}},
  parallel:{
    prompt:'做一块 8 位并行时序记录仪，5 V 快沿逻辑，1 MS/s，触发前后各 2048 点，输出 VCD 和 CSV，不要采集键。',
    intent:{auto:true,capture:true,channels:8,sampleHz:1000000,pre:2048,post:2048,armKey:false,protocols:['bus']}},
  low:{
    prompt:'给治具做 6 通道并行时序记录仪，1.8 V 快沿推挽，2 MS/s，触发前后各 2 ms，带 5 kHz 自检方波，四层板，板框圆角 R3。',
    intent:{auto:true,capture:true,channels:6,lowChannels:6,sampleHz:2000000,pre:4000,post:4000,testHz:5000,protocols:['bus'],layerCount:4,cornerRadiusMm:3}},
  pulse:{
    prompt:'做个单通道脉宽测量仪，触发前 0 点后 99 点，100 kS/s，3.3 V，双层板，不要状态灯，不要采集键',
    intent:{auto:true,capture:true,channels:1,sampleHz:100000,pre:0,post:99,indicator:false,armKey:false,protocols:['pulse'],layerCount:2}},
  serial:{
    prompt:'给接口模组调试做一个串口时序记录仪，3 路，UART 230400 bps，I²C 100 kHz，采样深度 4K 点，预触发 25%，板框圆角 R2。',
    intent:{auto:true,capture:true,channels:3,uartBaud:230400,i2cHz:100000,sampleHz:2000000,pre:1024,post:3071,protocols:['i2c','uart'],cornerRadiusMm:2}},
  version:{
    prompt:'6 路并行时序记录，3.3 V 施密特输入，2 MS/s，四层，R3，128 KB Flash，触发前 5000 点，触发后 8000 点',
    intent:{auto:true,capture:true,channels:6,hysteresis:true,sampleHz:2000000,layerCount:4,cornerRadiusMm:3,flashKB:128,pre:5000,post:8000,protocols:['bus']}},
  timeout:{parent:'studio',
    prompt:'触发等待改为 2 秒，自检方波改为 500 Hz，锁定全部走线。',
    intent:{auto:true,capture:true,testHz:500,timeoutMs:2000,lockRoutes:true}}
}
