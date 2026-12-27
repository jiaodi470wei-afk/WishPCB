// Test inputs are plain requests. The planner does not import these.
export const request='做一块展柜环境记录器，只用一根线连电脑供电并读取数据。每秒上报温湿度、照度和 4 路 12 位模拟输入。温湿度和照度每 5 分钟记录一次，断电保留至少 14 天。湿度超过 65% 或照度超过 150 lx 就声光报警，湿度回落到 60%、照度回落到 120 lx 分别解除，按键静音。板框四角 R3，物料预算 120 元，自动选层并优化布局和布线。'
export const adjust='照度改为超过 180 lx 报警，回落到 130 lx 解除，其他不变，锁定全部走线。'
export const dual=request.replace('自动选层','双层板')
export const otherRails=[
  '做块四层板，5 V 逻辑，6 路模拟输入，串口输出，布局布线优化。',
  '做一块温湿度采集板，串口输出，四层板，物料预算 60 元。'
]
