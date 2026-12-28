# 用 Codex 宿主生成愿板工程

## 从需要调试的设备开始

用户可以只说「做一块共地 USB 通信调试板，帮我同时调试一条经典 CAN、两路 RS-485 和目标板的 TTL 串口，能看每口收发记录，按键确认后才允许发送，板框 R3，自动选层。」将需求原文和明确条件送给 `node scripts/wish.mjs --host --firmware` 的 UTF-8 标准输入。用工作台输入中文或直接运行 `node scripts/wish.mjs "需求原文"` 也可以走本地选型。

```json
{"prompt":"做一块共地 USB 通信调试板，帮我同时调试一条经典 CAN、两路 RS-485 和目标板的 TTL 串口，能看每口收发记录，按键确认后才允许发送，板框 R3，自动选层。","intent":{"auto":true,"hub":true,"layerCount":"auto","armKey":true,"links":[{"type":"can"},{"type":"485"},{"type":"485"},{"type":"uart"}],"cornerRadiusMm":3}}
```

省略的速率和电平不要补进宿主 JSON。规划器会给出默认值并标在报告。复验样例中的 CAN 使用 500 kbit/s，三路异步口均用 115200 8N1，TTL 跟随目标板参考电压。用户明示的条件则必须保留，包括每一路的速率、帧格式和电平。下面的需求在相同主控资源上选用不同收发电路。

```json
{"prompt":"研发台架做一块共地的 USB 多协议通信调试板，一根线供电并连接电脑，同时收发经典 CAN 500 kbit/s、半双工 RS-485 115200、RS-232 57600 和一路跟随目标板 1.8/3.3/5 V 参考电源的 TTL 串口 115200。CAN 支持标准帧和扩展帧，上电只听，差分口各有可跳选 120 Ω 终端。每口独立活动灯，按键许可发送，电脑断联 2 秒撤销许可。分口显示时间戳、收发十六进制，能筛选并导出 CSV。单板物料 160 元以内，四角 R3，自动选层，优化布局布线。","intent":{"auto":true,"hub":true,"links":[{"type":"can","rate":500000},{"type":"485","rate":115200},{"type":"232","rate":57600},{"type":"uart","rate":115200,"level":"ref"}],"termination":true,"activity":true,"armKey":true,"idleMs":2000,"budgetCny":160,"layerCount":"auto","cornerRadiusMm":3,"tidy":true}}
```

若用户继续提出下一行改动，请把 `parent` 换成上一个**明确速率的四口项目**生成的实际版本号。锁定范围从父版工程读取，仅传本次改动。

```json
{"prompt":"保留所有接口位置，TTL 口上电、复位和撤销许可后 TX 自动高阻，接收保持开启，优化布局布线。","intent":{"auto":true,"hub":true,"lockRefs":["J1","J11","J12","J13","J14","J2","J21","J22","J24","J3"],"txHiZ":true,"tidy":true,"refine":true},"parent":"v1-<父版编号>"}
```

这里锁住接口的器件、焊盘、位置与网络。允许在锁外增加独立收发与下拉电阻并调整布线。若还要求锁住全部走线，必须报告冲突。需要控制接收时，请勿把 `txHiZ` 当作能关闭 RX 的选项。不得把高阻等同于隔离。

可以逐个逻辑串口指定发送路径。例如「USB 转 1.8V TTL 115200 和 3.3V TTL 9600，P1 未许可时 TX 高阻，P2 只用跳帽断开 TX」的两个 `links` 条目分别为 `{"type":"uart","level":1.8,"rate":115200,"txHiZ":true}` 和 `{"type":"uart","level":3.3,"rate":9600,"txHiZ":false}`。请勿同时使用顶层与逐口的 `txHiZ`。未指明初始状态的逻辑口不加此字段。更换速率时保留原口的方式。整板仍共用发送许可，程序停止发帧后，跳帽短接的手动口仍可能保持空闲高电平。见[两路不同电平的联调板](engineering-20.md#分别控制逻辑口的发送线)。

新工程也可以直接给机壳余量。板框上限用 `maxWidthMm` 和 `maxHeightMm`，明确要求精确尺寸才用 `widthMm` 和 `heightMm`。上限只约束裸板，外壳、突出接头和线缆需另留空间。

```json
{"prompt":"给研发做个USB调试小板，同时接CAN、485、232和TTL，先只听，断联TTL发送高阻，装进10×7厘米盒子，尽量小。","intent":{"auto":true,"hub":true,"compact":true,"maxWidthMm":100,"maxHeightMm":70,"txHiZ":true,"links":[{"type":"can"},{"type":"485"},{"type":"232"},{"type":"uart"}]}}
```

按端口提取接头要求。「差分口的线缆直接拧紧，TTL 口保留排针」给各 485、422 和 CAN 口填 `"connector":"screw"`，给 TTL 口填 `"connector":"header"`。未指定则省略。仅支持 3.50 mm 螺钉式接线端子或 2.54 mm 单排直针，位数由信号、参考电源和 GND 决定。重复同类口需要端口号、对端名称或「所有」等明确限定。保留其它接口时排除本次改动的口与所属跳帽。改版仍受父版板框限制，空间不足应报冲突。

按端口提取收发器条件。「USB 转 RS-485 9600，RS-422 115200，485 收发器共模范围至少 ±20 V，422 采用缓边沿」在对应的 `links` 项分别填 `{"type":"485","rate":9600,"cmV":20}` 和 `{"type":"422","rate":115200,"slowEdge":true}`。仅 RS-485 支持对称输入共模条件。明确要求差分输出的上升与下降时间均不低于某个数值时用 `edgeNs` 正整数，缓边沿默认下限 100 ns，二者都给时取高值。不能把收发器的额定值作为板端许可电压。多口同制式用 P 编号或已命名的设备指定，改速率时保留这些约束。

安装孔径 `drillMm`、绝缘垫圈外径 `supportMm` 与单侧预留 `supportMarginMm` 分开提取，按毫米换算。例如「四孔 Φ3.2 mm，7 mm 尼龙垫圈，每侧 0.25 mm」给 `{"drillMm":3.2,"supportMm":7,"supportMarginMm":0.25}`。省略余量就不传。原版孔位或锁定的 USB 插座不够空间时报告冲突。新建可自动避让。详见[三维装配范围与实例](engineering-20.md#把安装空间写进需求)。

若明确指出「PLC 走 485、打印机走 232」，给对应的 `links` 条目分别加 `"peer":"PLC"` 和 `"peer":"打印机"`。只记录原文明确绑定到一个端口的[受支持设备名称](../src/hub/lab-terms.mjs)。不要从名称猜制式、目标板电平、速率或负载。改速率保留设备名。按设备名锁定时把对应物理接口与跳帽都列入 `lockRefs`，分不清同名设备时先确认端口号。[四口输入与复验](engineering-20.md#按现场设备名联合调试)

命令使用本机 EDA CLI 复验，`--firmware` 另需 `WISH_ARM_BIN` 指向 Arm GNU Toolchain 的 bin 目录。若用户要求查看，追加 `--open` 让程序只打开新副本。已经生成并验收的版本可运行 `node src/cli.mjs open 版本号`。详情见[通信调试台工程记录](engineering-20.md)。

### 双仪表工位的供电与端接

愿板 0.20 可按工位的线缆、总线位置、电源和机械限制选型。下面的首版没有指定芯片。P1 至 P4 按 `links` 顺序编号，`ordered:true` 额外要求板边从左到右保持这个顺序。仅按原文传速率和格式，串口格式可选 `8N1`、`8E1`、`8O1`、`8N2`。最多一路经典 CAN 和三路异步串口，其中最多一路超过 230400 bit/s。适用范围是共地研发台架上的短帧调试，不保证各路同时满速无损。

```json
{"prompt":"给双仪表工位做一块共地的 USB 联调板，按输入顺序从左到右布置半双工 RS-485 38400 8E1、全双工 RS-422 115200、全双工 RS-422 230400 和经典 CAN 500 kbit/s。P1 在总线中间，不装端接。P2 接收端在 100 Ω 双绞线末端。P3 接收端在 120 Ω 双绞线末端。P4 可选 120 Ω 终端。P1 收发器共模输入范围至少 ±20 V，P2 采用缓边沿。四个信号口都用螺钉端子。每口独立活动灯，按键确认后才允许发送，电脑断联 1 秒撤销。板框不超过 118 × 80 mm，尽量紧凑，四角 R4，四个 3.2 mm 安装孔，外径 6 mm 绝缘垫圈，单侧预留 0.5 mm。物料不超过 130 元，自动选层，优化布局布线。电脑 USB 只给通信桥供电，板上逻辑用外接稳压 5 V，拔掉 USB 后主控保持供电。","intent":{"auto":true,"hub":true,"external5V":true,"layerCount":"auto","supportMm":6,"supportMarginMm":0.5,"drillMm":3.2,"compact":true,"maxWidthMm":118,"maxHeightMm":80,"budgetCny":130,"idleMs":1000,"armKey":true,"activity":true,"ordered":true,"tidy":true,"links":[{"type":"485","rate":38400,"format":"8E1","cmV":20,"connector":"screw","terminationOhm":0},{"type":"422","rate":115200,"slowEdge":true,"connector":"screw","terminationOhm":100},{"type":"422","rate":230400,"connector":"screw","terminationOhm":120},{"type":"can","rate":500000,"connector":"screw","terminationOhm":120}],"cornerRadiusMm":4}}
```

**先分清谁给谁供电。** 首版 USB 单线给整板供电时省略 `external5V`。明确主板外接稳压限流 5 V、USB 只供通信侧时才写顶层 `external5V:true`。仅说「USB 只负责通信」且没有主板电源信息时先确认。目标板独立供电或 5 V TTL 都不能据此推断本板有 J4。

| 分开供电版本的三种工况 | 设计预期与实物复核 |
| --- | --- |
| 只接 J4 | 主板由外部 5.00 V ±2% 稳压限流源供电。USB 桥侧应断电，检查 C28.1 残压。 |
| 只接 J1 | USB 只供通信桥和电平转换器的 USB 侧，主板应断电，检查 C27.1 残压。 |
| J4 和 J1 同时接入 | 两侧共地，正端禁止并接。分别核对电流、启动、压降、温升和断开一侧时的反向电流。 |

实物检查应断电改线，先核对 J4.1 为正、J4.2 为地。`5V` 是串联器件之后的网名，带载电压需要实测。可在核验包的 `power.html` 记录读数。上表没有承诺零反灌、零压降或热插拔。J4 持续供电时，USB 失联后主控可保持上电。例中的 `idleMs:1000` 表示心跳超时后撤销发送许可，恢复通信需要重新申请。不能据此承诺拔线后离线记录、自动收发、两路自动切换、充电、隔离或 12 V 接入。

**按每个差分口选端接。** 逐口约束写入 `links[i].terminationOhm`，下表的数值都是 JSON 数字。整板统一跳选 120 Ω 才用顶层 `termination:true`，整板明确取消时用 `termination:false`。不要在同一次请求混用顶层与逐口端接。未指定的端口不替用户填写。

| 原文 | 逐口值 | 实际含义 |
| --- | --- | --- |
| P1 在总线中间，不装端接 | `0` | 省去端接电阻与跳帽，不安装零欧电阻 |
| P2 接收端在 100 Ω 双绞线末端 | `100` | 仅 RS-422 接收对 B/A 可选，发送对 Y/Z 不装 |
| P3 接收端在 120 Ω 双绞线末端，P4 可选 120 Ω 终端 | `120` | 用于 RS-422 接收对、两线 RS-485 或经典 CAN |

非零值表示配备电阻和跳帽，跳帽默认断开。RS-232 和 TTL 不接受此字段。重复制式应按 P 编号、已绑定的设备或明确的整组指定。不能把指定的 100 Ω 改成 120 Ω，也不接受焊死端接。

**TTL 的参考电源与发送方式分别提取。** 下面的 P1 和 P2 都是 3.3 V。P1 由目标板提供 REF，P2 用板上 3.3 V 直连。此处无需为主板增加外接电源。

```json
{"prompt":"USB 转两路 3.3 V TTL，P1 目标板独立供电，P1 未许可时 TX 高阻，P2 只用跳帽断开 TX。","intent":{"auto":true,"hub":true,"links":[{"type":"uart","level":3.3,"targetRef":true,"txHiZ":true},{"type":"uart","level":3.3,"txHiZ":false}]}}
```

- `targetRef:true` 仅用于明确 3.3 V 且目标板独立供电或可能单独掉电的 TTL 口。改回直连要从该口删除这个字段，不能填 `false`。1.8、2.5、5 V 和 `"ref"` 已有目标参考脚。REF 接目标板逻辑电源，不从本板给对端送电。
- `txHiZ` 只描述 TTL 发送通路。`true` 表示未许可时自动高阻，`false` 表示仅靠跳帽物理断开，RX 常开。所有 TTL 统一指定时才放顶层。共用发送许可，不支持逐帧释放或逐口独立授权。
- 否定条件要区分取消功能和无法实现。「不要按键，不装状态灯，不装活动灯，不要硬件静默」分别对应 `armKey:false`、`indicator:false`、`activity:false`、`silent:false`。后者仅取消 CAN 硬件静默功能。未提及就省略。冲突、超范围或无法归属的条件应停止生成并说明，不能删去条件、补默认值或强行把拒绝改成通过。

### 从双仪表工位改版

`parent` 用该工位的实际父版 ID。只改整板供电时，例如「主板改回 USB 单线供电」，意图为 `{"auto":true,"hub":true,"external5V":false}`。未要求改变供电就省略该字段。改动某个端口时要从父版 `spec.hub.links` 复制完整数组，按原序只改相应项，保留父版已确定的格式、设备、接头、电平、端接及收发器约束。不要把 `spec.hub.io` 中的型号、引脚或槽位传给宿主。

```json
{"parent":"v1-<工位父版编号>","prompt":"P2 的端接改成 120 Ω，锁定所有接口和全部走线。","intent":{"auto":true,"hub":true,"lockRoutes":true,"lockRefs":["J1","J11","J12","J13","J14","J2","J22","J23","J24","J3","J4"],"links":[{"type":"485","rate":38400,"format":"8E1","connector":"screw","terminationOhm":0,"cmV":20},{"type":"422","rate":115200,"format":"8N1","connector":"screw","terminationOhm":120,"slowEdge":true},{"type":"422","rate":230400,"format":"8N1","connector":"screw","terminationOhm":120},{"type":"can","rate":500000,"connector":"screw","terminationOhm":120}]}}
```

「锁定所有接口」覆盖父版 USB、SWD、BOOT、已有的 J4、信号接头和实际存在的跳帽。此例没有 J21，因为 P1 不装端接。「锁定所有端口」只锁信号接头。按 `P2` 锁定包含 J12 和已有的 J22。「保留其他接口位置」排除本次改动的口及其跳帽。`lockRefs` 使用去重、排序后的大写位号，只有另行要求锁全部现有走线才给 `lockRoutes:true`。

锁定只可追加。切回 USB 单线涉及移除 J4，若 J4 已锁定，应报告冲突并保留父版。改版沿用板框尺寸、孔位和叠层，外接电源版本至少需 104 mm 板宽，实际还受接头、支承和布线空间限制。意图通过校验不代表改版一定布通，也不代表已完成原生复验。

### 仅回归通信意图

在仓库根目录用 PowerShell 7 和 Node.js 22 或更新版执行。以下命令复核本文的通信台首版、P2 改版和宿主篡改拦截，再运行供电专项测试。`prior` 使用本例 104 × 74 mm 四层父版的尺寸、孔位和接口摘要，仅供解析测试。实际生成时必须使用真实父版 ID。全程使用本地解析，不调用模型和 EDA，不生成工程或执行布局布线。

```powershell
@'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseWish,validateReply} from './src/intent.mjs'
import {parameters} from './src/hub/config.mjs'
const rows=readFileSync('docs/agent.md','utf8').split(/\r?\n/)
  .filter(line=>line.startsWith('{')&&line.includes('"hub":true')).map(line=>JSON.parse(line))
const fresh=rows.filter(row=>!row.parent)
const station=fresh.find(row=>row.prompt.startsWith('给双仪表工位'))
const edit=rows.find(row=>row.prompt.startsWith('P2 的端接改成'))
assert.ok(station && edit)
for(const {prompt,intent} of fresh){
  assert.deepEqual((await parseWish(prompt,{provider:'local'})).intent,intent)
  assert.deepEqual(validateReply(intent,prompt),intent)
}
assert.throws(()=>validateReply({...station.intent,external5V:false},station.prompt))
const {cornerRadiusMm,...fields}=station.intent
const requirements=parameters(fields)
const io=requirements.links.map((e,i)=>({...e,i,slot:i,term:e.terminationOhm>0}))
const prior={widthMm:104,heightMm:74,layerCount:4,cornerRadiusMm,drillMm:3.2,
  mountingInsetMm:3.75,usbCenterY:13.25,requirements,hub:{...requirements,io}}
const changed=await parseWish(edit.prompt,{provider:'local',isRevision:true,prior})
assert.deepEqual(changed.intent,edit.intent)
assert.deepEqual(validateReply(edit.intent,edit.prompt,true,prior),edit.intent)
const missingJ4=edit.intent.lockRefs.filter(ref=>ref!=='J4')
assert.throws(()=>validateReply({...edit.intent,lockRefs:missingJ4},edit.prompt,true,prior))
console.log('首版通过',fresh.length,'工位改版和锁定校验通过')
'@ | node --input-type=module
if ($LASTEXITCODE -ne 0) { throw '通信台宿主示例校验失败' }
node --test --test-concurrency=1 test/hub-supply-terms.test.mjs
if ($LASTEXITCODE -ne 0) { throw '通信台供电意图回归失败' }
```

## 从各路的电压与电流量程开始

用户可以只输入中文，不指定物料。直流功耗仪在桌面工作台和 `node scripts/wish.mjs "需求原文"` 均可使用。宿主模式把下方 UTF-8 JSON 作为 `node scripts/wish.mjs --host --firmware --open` 的标准输入。编译依赖本机 Arm 工具链，可按需省略 `--firmware`。这一命令不会烧录。

```json
{"prompt":"给研发台架做一台四路直流功耗记录仪，共地，分别是 1.8 V / 100 mA、3.3 V / 400 mA、5 V / 1 A、12 V / 2 A。每路测负载侧电压、电流和功率，统计峰值、毫安时和瓦时。满量程分流压降不超过 55 mV，电流读数步进不超过 0.2 mA。每秒全路更新 50 次。任一路掉到标称电压 90% 以下或电流达到量程 90% 时，亮起对应故障灯，保存触发前 4 秒和后 2 秒。断电后能读回上一次完整记录。用一根 USB 线供电并在电脑上看曲线、导出 CSV，带启动键和状态灯，预算 220 元，板框 R3 圆角，自动选层并优化布局布线。","intent":{"auto":true,"meter":true,"rails":[{"mV":1800,"mA":100},{"mV":3300,"mA":400},{"mV":5000,"mA":1000},{"mV":12000,"mA":2000}],"dropMv":55,"stepUa":200,"rate":50,"underPct":90,"overPct":90,"faultLeds":true,"record":true,"preMs":4000,"postMs":2000,"armKey":true,"indicator":true,"budgetCny":220,"cornerRadiusMm":3,"layerCount":"auto","tidy":true}}
```

保留连接器和现有铜线，延长故障窗口。把 `parent` 替换为本机刚生成的四路首版号。

```json
{"prompt":"锁定J1、各端子和全部走线，触发前改为8秒，触发后4秒。","intent":{"auto":true,"meter":true,"lockRoutes":true,"lockRefs":["J1","J11","J12","J13","J14"],"record":true,"preMs":8000,"postMs":4000},"parent":"v1-877f1f027441"}
```

另一个选型方法按每路电压的百分比限制压降。下面五路即使电流相同也会选用不同阻值。

```json
{"prompt":"做一台主板电源调试用的五路功耗监视仪，1 V、1.8 V、2.5 V、3.3 V、5 V，每路最大 500 mA。分流和铜线合计压降不超过各路标称电压的 1.2%，电流步进 250 µA，每秒更新 30 次，故障前后各留 1 秒，断电后回看。共地，自动选层，板框 R3 圆角。","intent":{"auto":true,"meter":true,"layerCount":"auto","pathPct":1.2,"stepUa":250,"rate":30,"record":true,"preMs":1000,"postMs":1000,"rails":[{"mV":1000,"mA":500},{"mV":1800,"mA":500},{"mV":2500,"mA":500},{"mV":3300,"mA":500},{"mV":5000,"mA":500}],"cornerRadiusMm":3}}
```

各通道按原文顺序给 `mV` 和 `mA`。`dropMv` 与 `dropPct` 只约束分流电阻，`pathMv` 与 `pathPct` 包含板内载流铜线。`maxShuntMw` 对单路分流热耗设限。`stepUa` 为电流步进，`busStepUv` 为电压步进。它们不能代替实测精度。模板不覆盖负压、浮地、同步示波、自动切断和负载供电。详见[适用范围、端子与上板检查](engineering-19.md)。

## 直接描述低压数字测量

只写用途、通道、电平和时基即可。用工作台或 `node scripts/wish.mjs "需求原文"` 都能直接处理中文。宿主可把下述 UTF-8 JSON 送入 `node scripts/wish.mjs --host --open` 的标准输入。加 `--firmware` 还会调用已配置的 Arm GCC，输出与本版关联的程序包。

```json
{"prompt":"给实验室做台便携逻辑分析仪，8 路同步每路 2 MS/s，前 4 路观察 1.8 V 的 SPI，后 4 路兼容 3.3 V 和 5 V 的 I²C 和串口。一根线连电脑供电和传数据，支持任意通道上升沿、下降沿和多路组合电平触发，触发前后各留 4096 点，等不到信号 5 秒超时。电脑上能看波形、量脉宽和频率、解码这三种协议，导出 CSV 和 VCD。每路带地和静电防护，板上有 1 kHz 自检方波、采集键和状态灯，物料不超过 100 元，板框 R3 圆角，自动选层并优化布局布线。","intent":{"auto":true,"capture":true,"channels":8,"lowChannels":4,"sampleHz":2000000,"pre":4096,"post":4096,"timeoutMs":5000,"protocols":["spi","i2c","uart"],"testHz":1000,"armKey":true,"indicator":true,"budgetCny":100,"cornerRadiusMm":3,"layerCount":"auto","tidy":true}}
```

追加需求时 `parent` 替换为本机首版号。保持默认的物理约束，只传明确的变数和锁定。

```json
{"prompt":"把触发前后各加长到 16384 点，保持采样率和板框尺寸，锁定 J1 和 J2，锁定全部走线。","intent":{"auto":true,"capture":true,"lockRefs":["J1","J2"],"lockRoutes":true,"pre":16384,"post":16384},"parent":"v1-bc2fcc827750"}
```

`sampleHz` 是每路同步采样率，`spiHz`、`i2cHz` 和 `uartBaud` 是被测信号速率。`testHz` 是 J12 独立校验输出。采样前后点数为 `pre`、`post`，总点数另含触发点。K 点以 1,024 计，kS/s 以 1,000 计。低阈值输入从 D0 连续排，1.8 / 2.5 V 限快沿推挽。其余为 3.3 / 5 V 逻辑。协议列表按 spi、i2c、uart、ab、pulse、bus 排列。若输入指定了与默认分配不同的通道，`bindings` 指明各协议对应的从零开始的通道号数组。占空比统计用 `dutyCycle:true`。

只说电平、协议和记录时长也可以。按[自动时基算例](scope-18.json)，四线低压 SPI 和两线常规电平 I²C 无需显式指定总路数。按电平提取 `lowChannels:4`，其余由协议决定，省略 `channels`。SPI 200 kHz、I²C 100 kHz、记录 20 ms 同时成立时，按每位至少八点和存储限制得到 `sampleHz:1600000`、`pre:16000` 和 `post:16000`。不得降低用户指定的采样率。

[七路工位记录](fixture-18.json)给出不同协议组合的完整输入与引脚分配。参见[复验记录和接线边界](engineering-18.md)。`logic.html` 的合成波形只演示协议和界面。不能把 2 MS/s 当作 2 MHz 总线能力，也不能把通过原生检查表述为实测。

## 直接描述面板和测试工装

在空白工作台直接写功能，或在本机仓库根目录运行 `node scripts/wish.mjs "需求原文"`。宿主也可以按下例通过 UTF-8 标准输入调用 `node scripts/wish.mjs --host --open`，自动完成解析校验、生成、原生复验、导出和打开副本。省略 `--open` 可保留后台处理。`--host` 的改版父版由 JSON 提供。本地原文模式另用 `--parent 版本号`。可选 `--firmware` 需要已配置的交叉编译器，不执行烧录。仅需生成时仍可调用 `node scripts/agent.mjs`。

```json
{"prompt":"给产线做六路电压合格判定工装，每路独立接输入，2.8 至 3.1 V 范围内亮灯并给出六路 3.3 V 逻辑输出。电脑供电，记录原始值，每 50 毫秒上报。","intent":{"auto":true,"surface":true,"reportMs":50,"windowLowMv":2800,"windowHighMv":3100,"host":"serial","logicOutputs":6,"indicators":6,"analogInputs":6}}
```

用户不必写 JSON、位号或料号。宿主只提取明确约束，根据每路描述换算通道总数。针对面板和低压工装的规则见 [WishPCB Skill](../.agents/skills/wishpcb/SKILL.md) 和[功能边界](engineering-17.md)。操作面板的程序会按功能输出信号，有场景时长按会写非易失存储。只读串口采集与输出命令需区分。工程和程序由版本号、文件摘要绑定，切勿跨版本使用。

## 从有刷直流电机的功能和负载开始

下面的 JSON 可由 `node scripts/agent.mjs` 从标准输入读取。需求没有限定主控或电桥。

```json
{"prompt":"给展示架做一块单轴有刷直流电机闭环控制板，动力 5 V，额定 150 mA，堵转 350 mA，每圈 48 脉冲，最高 150 转/分，电脑控制，四层板。","intent":{"auto":true,"drive":true,"layerCount":4,"axes":1,"motorV":5,"ratedMa":150,"stallMa":350,"ppr":48,"maxRpm":150}}
```

使用 `auto`、`drive` 进入运动控制。必填 `axes`、`motorV`、`ratedMa`、`stallMa`、`ppr`、`maxRpm`。电流按每轴 mA，PPR 是输出轴每转每相的原始脉冲数。可指定 `pwmHz`、`reportMs`、`timeoutMs`、`feedbackMs`、叠层、圆角、尺寸、整板物料预算和数量。缺少负载数据时保留缺项并说明，切勿猜测堵转电流。只接受适配的有刷低压速度闭环，不能静默忽略其他电机、位置控制、额外接口或不适用的安全要求。

改版携带 `parent`、`auto:true`、`drive:true` 和明示变化。例如「把最高转速改为 90 转/分，断联 200 ms 停机，每 50 ms 上报一次，保留板框和全部走线，其他不变。」对应 `{"auto":true,"drive":true,"lockRoutes":true,"maxRpm":90,"timeoutMs":200,"reportMs":50}`。使用 `selection.drivers` 看电桥比较，`selection.stack.trials` 看自动选层记录。`node scripts/drive-replay.mjs <id>` 在主机执行控制代码并回放合成反馈，绝不代替样板实测。见[设计与验证记录](engineering-16.md)。

## 用全新的功能描述试排两种层数

> 做一块展柜环境记录器，只用一根线连电脑供电并读取数据。每秒上报温湿度、照度和 4 路 12 位模拟输入。温湿度和照度每 5 分钟记录一次，断电保留至少 14 天。湿度超过 65% 或照度超过 150 lx 就声光报警，湿度回落到 60%、照度回落到 120 lx 分别解除，按键静音。板框四角 R3，物料预算 120 元，自动选层并优化布局和布线。

在本地工作台使用原话。宿主调用 `node scripts/agent.mjs` 时按[规则](../.agents/skills/wishpcb/SKILL.md)提交 `prompt` 和 `intent`，不要给自动选择的料号。新的主控板支持 `layerCount` 为 2、4 或 `"auto"`。一根线给电脑供电和读数的歧义应先澄清，明确由电脑给板供电并接收读数时使用 `usbLink:true`、`uart1:true`。板载桥的接口是 USB-B。指定 USB-C 的模块载板沿用原有路径。

此例的 `intent` 可在[原始输入和复算数据](multi-15.json)第一条 `computed.intent` 中核对。`rules` 描述湿度和照度分别触发的上限与恢复条件。改版使用下列形状，将 `parent` 换为本机首版 ID。

```json
{"parent":"v1-a367cd98db27","prompt":"照度改为超过 180 lx 报警，回落到 130 lx 解除，其他不变，锁定全部走线。","intent":{"auto":true,"light":true,"alarmEnabled":true,"metric":"light","direction":"high","trip":180,"strict":true,"release":130,"lockRoutes":true}}
```

复验时确认 `stackMatch`、两组实铺和制板资料都通过，再比较父子两个版本。执行 `node scripts/auto-image.mjs <id>` 得到只读自检包。要记录环境量，单独执行 `node scripts/record-image.mjs <id>`。后者输出会在样板运行时写入 U4 的程序，导出本身不接触设备。[工程与固件说明](engineering-15.md)列出接线、记录字段和实物限制。

## 从静态倾角需求开始

把这段 UTF-8 JSON 作为标准输入传给 `node scripts/agent.mjs`。使用工作台时只需粘贴 `prompt` 的内容。

```json
{"prompt":"做一块桌面倾角提醒器，倾斜超过 20° 持续 2 秒就声光报警，回到 15° 以内解除，按键校零，每秒把角度发给电脑，5 V 供电，板框四角 R3。","intent":{"auto":true,"tilt":true,"zeroKey":true,"userKey":true,"holdMs":2000,"uart1":true,"sampleSeconds":1,"buzzer":true,"alarmEnabled":true,"metric":"tilt","direction":"high","trip":20,"strict":true,"release":15,"statusLed":true,"inputV":5,"cornerRadiusMm":3}}
```

`holdMs` 是触发前需要连续超限的时间。`sampleSeconds` 是串口上报间隔。默认使用板载三轴加速度计，按下并松开 SW2 后请保持静止。下面给出两个从同一原版派生的请求，将 `parent` 换成上一步返回的 `id`，分开执行。

```json
{"parent":"<原版 ID>","prompt":"倾角超过25°持续3秒报警，回到18°以内解除，锁定全部走线。","intent":{"auto":true,"tilt":true,"holdMs":3000,"alarmEnabled":true,"metric":"tilt","direction":"high","trip":25,"strict":true,"release":18,"lockRoutes":true}}
```

```json
{"parent":"<原版 ID>","prompt":"增加两路PWM和两路ADC，锁定全部走线。","intent":{"auto":true,"lockRoutes":true,"adc":2,"pwm":2}}
```

[选型与装配说明](engineering-14.md)包含原版端子、预算比较和本地验证方法。开发板经软件复核，尚未打样。

## 只指定功能

各段为独立的 UTF-8 JSON，传给 `node scripts/agent.mjs`。无需填写建议的芯片、封装或引脚。`logicV` 表示信号电平，`inputV` 表示供电。请求中的电脑读数通过逻辑串口提供，连接电脑需要外接转换器。

```json
{"prompt":"八路电压零到五伏，测出来发给电脑。","intent":{"auto":true,"uart1":true,"logicV":5,"adc":8}}
```

```json
{"prompt":"温室板载温湿度和光照，湿度超过 85% 声光报警，低于 70% 停止，每 5 分钟记录一次，保存 7 天，串口输出。","intent":{"auto":true,"buzzer":true,"light":true,"humidity":true,"alarmEnabled":true,"metric":"humidity","direction":"high","trip":85,"strict":true,"release":70,"releaseStrict":true,"statusLed":true,"intervalS":300,"historyHours":168,"logging":true,"uart1":true}}
```

在下面的示例中，用上面温室板的版本号替换 `parent`。保存时长翻倍后要检查 U4 的容量、已锁定引脚和走线。

```json
{"parent":"v1-0123456789ab","prompt":"锁定 U1、J2 和全部走线，记录保存时长改为 14 天。","intent":{"auto":true,"lockRoutes":true,"lockRefs":["J2","U1"],"historyHours":336,"logging":true}}
```

```json
{"prompt":"4 路 12 位 ADC，16 路 PWM，两个串口，SPI、I²C 和用户按键。","intent":{"auto":true,"uartAny":true,"adcBits":12,"uart1":true,"uart2":true,"spi":2,"i2c":true,"adc":4,"pwm":16,"userKey":true,"spiAny":true}}
```

上例要求两组串口和一组 SPI，不限制具体硬件编号，规划器允许重新分配。三路串口用 `uart1`、`uart2` 和 `uart3`。报警的 `strict` 与 `releaseStrict` 分别描述触发和恢复条件，改变报警点时勿混用。新建、改版与复核见[选型与工程记录](engineering-13.md)。

## STM32 最小系统和板载温度记录

一次向 `scripts/agent.mjs` 发送一条 UTF-8 JSON。以下分别是两个首版及第二个首版的改版。主控由程序按资源和封装选取。未点名的参数留给规划器，不能自行安排引脚、删除要求或传入其他平台的字段。

```json
{"prompt":"做一块 STM32 最小系统板，5 V 输入，主频 72 MHz，外接 8 MHz 晶振，带 SWD、串口、I²C、用户按键和 LED，板框四角 R2。","intent":{"stm32":true,"inputV":5,"clockMHz":72,"oscillator":"hse","uart1":true,"i2c":true,"userKey":true,"statusLed":true,"cornerRadiusMm":2}}
```

```json
{"prompt":"做一块 STM32 温度记录板，5 V 输入，主频 72 MHz，板载测温，每 5 分钟记录一次，断电保存 7 天，带串口、用户按键和 LED。","intent":{"stm32":true,"inputV":5,"clockMHz":72,"thermometer":true,"eeprom":true,"intervalS":300,"historyHours":168,"logging":true,"uart1":true,"userKey":true,"statusLed":true}}
```

将 `parent` 换成七天记录板的实际版本号。U4 应改为 64 KB，主控、调试口和 113 条铜线应保留。

```json
{"parent":"v1-0123456789ab","prompt":"锁定 U1、J2 和所有走线，将保存时间改为 14 天。","intent":{"stm32":true,"lockRefs":["J2","U1"],"lockRoutes":true,"historyHours":336,"logging":true}}
```

宿主提取结果要与本地对原文和父版的校验一致。`node scripts/stm32-benchmark.mjs` 回放 11 个示例，使用本地解析与生成。公开的[验收结果](stm32-12.json)中单独列出专业版原生检查数据。原生复验、引脚分配和上板注意事项见[工程记录](engineering-12.md)。

## 板框与圆角

新板默认四角 R2 mm。指定“板框圆角 R1.5 mm”时写 `"cornerRadiusMm":1.5`，明确要求直角时写 0。改版时省略表示沿用原轮廓。独立修改圆角不改变长宽、孔位、器件或走线。只要半径变化，就要重新铺铜并在嘉立创复验。

```json
{"prompt":"板框层记得加圆角","parent":"v2-0123456789ab","intent":{"cornerRadiusMm":2}}
```

将示例 `parent` 换成实际父版编号。遇到超出净空、要求单个角变化或同时锁定板框形状的请求，停止改版并保留父版。[查看板框层和 Gerber 验收](engineering-11.md)。

## 从多台采集到原板增减站点

```json
{"prompt":"做三个 485 从站，采温湿度。站号 11 到 13，9600 bps，8E1，跳线端接。","intent":{"instrument":true,"rs485":true,"stations":[11,12,13],"quantity":3,"baud":9600,"framing":"8E1","termination":"jumper","air":true}}
```

第二次请求带父版 ID。宿主结合父版保留原站号次序，将 19 追加到末尾。

```json
{"prompt":"再加一台，站号19，改为19200，锁定所有走线。","intent":{"instrument":true,"stations":[11,12,13,19],"quantity":4,"baud":19200,"lockRoutes":true}}
```

单站用 `station`，多站用 `stations`。只说台数时给 `quantity`，由规划器按顺序编号。要求空闲保护给 `idleSafe:true`。跳线、固定 120 Ω 和无端接分别用 `termination` 的 `jumper`、`end`、`none`。开发板仅支持共地低压、短线非隔离，仅读 FC04。结果中核对 `firmware/stations.csv`、每机的 `station.py`、总套数与端接位置。详见[设计约束和真实记录](engineering-10.md)。

## 从电流与电压生成两套不同的输入电路

> 做一个无线四路采集仪，前两路 4–20 mA，后两路 0–10 V。

```json
{"prompt":"做一个无线四路采集仪，前两路 4–20 mA，后两路 0–10 V。","intent":{"instrument":true,"wifi":true,"inputs":4,"signals":["4-20mA","4-20mA",10,10]}}
```

电流量程写成字符串，电压写成以伏特计的满量程数字。只有电压时沿用 `rangeV` 或 `rangesV`。改混合板时按原通道顺序补齐 `signals`。例如锁定第二路再将第三路减到 5 V，提交 `{"instrument":true,"inputs":4,"signals":["4-20mA","4-20mA",5,10],"lockInputs":[2]}` 和父版本号。既有输入不可跨类型改网。

实验信号限共地低压直流。不能将工业两线制回路、24 V、隔离、信号输出或精度要求改写成普通采集板。点名冲突的器件和锁定项都需明确反馈。参见[混合采集的复现与限制](engineering-09.md)。

## 无线四路采集和追加输入

> 做块 Wi-Fi 四路电压采集板，前两路 0–5 V，后两路 0–3.3 V，单板预算 70 元。

```json
{"prompt":"做块 Wi-Fi 四路电压采集板，前两路 0–5 V，后两路 0–3.3 V，单板预算 70 元。","intent":{"instrument":true,"wifi":true,"inputs":4,"rangesV":[5,5,3.3,3.3],"budgetCny":70}}
```

把明确的功能要求交给规划器。上例没有点名转换器，规划器根据 Wi-Fi 和路数选用 MCP3204。若用户限定片内 ADC，传 `externalAdc=false`，此组合会被拒绝。若明确提出外置 ADC 或 MCP3204 则传 `externalAdc=true`。从三路外置版追加第四路 2.5 V 时，用旧版 `parent` 和 `{"instrument":true,"inputs":4,"rangeV":2.5}`。操作与原生检查见[无线采集](engineering-08.md)。

## 组合采集仪

> 给仓库做块板载温湿度记录仪，每分钟记录一次，保留一天，配 OLED，单板预算 75 元。

```json
{"prompt":"给仓库做块板载温湿度记录仪，每分钟记录一次，保留一天，配 OLED，单板预算 75 元。","intent":{"instrument":true,"air":true,"logging":true,"intervalS":60,"historyHours":24,"display":true,"budgetCny":75}}
```

接着说「保存时间延长到两天，保留原有走线和安装孔。」传上一步返回的 `id` 为 `parent`，本轮意图为 `{"instrument":true,"logging":true,"historyHours":48}`。程序根据写入间隔、留存和每条 16 字节选择 U3，保留旧焊盘和铜线。若选择同一首版并要求「锁定 U3，再把保存时长改成 48 小时」，传 `{"instrument":true,"lockRefs":["U3"],"logging":true,"historyHours":48}`，应收到冲突。

对于明确提出的「成本优先」传 `costFirst=true`，仅有金额上限时传 `budgetCny`。紧凑模式用 `compact=true` 比较候选面积。固定单轴时保留该轴尺寸，指定型号时不允许用另一种传感器替代。可在 `selection.sizing.attempts` 查看多种器件布局的试排记录，未单独布线的同封装容量只参与容量与价格筛选。

[字段与适用范围](../.agents/skills/wishpcb/SKILL.md) · [设计和接线](engineering-06.md) · [宿主运行记录](instrument-06.json)

## 原有电路

0.5 可以说「做一块 5 V 按键灯板，第一路按下亮红灯，第二路两个按键同时按下亮黄灯，第三路两个按键任选亮绿灯」。首版把 `controller` 写为 `"panel"`，`channels` 按顺序写为 `["red/key","yellow/all2","green/any2"]`。追加「再加一路独立按键点亮绿灯」只传 `{"channels":["green/key"]}`。再说「D4 换成红灯，电流上限 1 mA」，传 `{"channelIndex":4,"panelColor":"red","ledMaxMa":1}`。按键板不用额外的 `button` 或 `led` 标志。

[接线和复验方法](engineering-05.md) · [9 条输入和 8 版原生数据](panel-05.json)。工作台试按可保持多个开关接通，`truth-table.csv` 记录所有按法。实际按键松手即复位。要把多个版本放在同一离线试按页，可用 `node scripts/panel-preview.mjs <首版ID> <改版ID>`。只向脚本传入版本号，生成的 HTML 无需启动服务。

0.4 可以直接说「用 NTC 做一块 5 V 高温提示板，35 ℃ 亮红灯、30 ℃ 熄灭」，再说「把亮灯温度改为 40 ℃」。改版保留原来的 5 ℃ 温差。也可指定光敏电阻的亮灯阻值。见[接法和校准方法](engineering-04.md)及[本轮 8 条意图与原生检查结果](analog-04.json)。运行 `node --test test/lab-replay.test.mjs` 可在本地回放记录，无需调用模型或启动专业版。

0.3 支持独立 5 V 闪灯、板载测温与高温提示、I²C 上拉，以及保持锁定对象的图纸优化。见[本轮宿主输入与实测](engineering-03.md)及[四条意图记录](host-03.json)。

在本仓库中打开 Codex，使用 [wishpcb Skill](../.agents/skills/wishpcb/SKILL.md)。运行环境需 Node.js 22 或更新版本。宿主大模型提取本轮需求，`scripts/agent.mjs` 将原文和字段交给与网页相同的规划、检查和导出流程。脚本不额外调用云端模型 API。宿主本身的数据处理和费用仍遵循你使用的服务。

可以依次向 Codex 发送以下请求。

> $wishpcb 做一块 USB-C 供电的温湿度监测板，尺寸 50 × 35 mm，100 套单板物料费不超过 30 元。
>
> 在刚才的版本上新增光照传感器，板框、安装孔和 USB-C 接口位置不变。
>
> 在光照版上把 USB-C 接口向右移动 3 mm。

预期前两步分别生成独立版本，第二版增加 J2 和四条走线，保留全部基础连接。第三步应提示 USB-C 固定在 U1 上，工程目录中不会新增版本。继续要求移除光照时，父版本仍应选第二步返回的 ID。

## 手动重放

以下 PowerShell 7 示例把同一组意图作为 JSON 经标准输入发送。请在仓库根目录运行。三次调用中只有前两次应成功。可将 `Send-WishBoardRequest` 的输出交给其他脚本处理。

```powershell
function Send-WishBoardRequest([hashtable]$Request) {
    $Request | ConvertTo-Json -Depth 5 -Compress | node scripts/agent.mjs | ConvertFrom-Json
}

$v1 = Send-WishBoardRequest @{
    prompt = '做一块 USB-C 供电的温湿度监测板，尺寸 50 × 35 mm，100 套单板物料费不超过 30 元。'
    intent = @{
        temperature = $true
        widthMm = 50
        heightMm = 35
        quantity = 100
        budgetCny = 30
    }
}
if (-not $v1.ok) { throw $v1.error }
$v1 | Select-Object id,project,report,bom

$v2 = Send-WishBoardRequest @{
    parent = $v1.id
    prompt = '新增光照传感器，板框、安装孔和 USB-C 接口位置不变。'
    intent = @{
        light = $true
        moveHoles = $false
        moveUsb = $false
    }
}
if (-not $v2.ok) { throw $v2.error }
$v2 | Select-Object id,parent,changes,project,bom,eda

$blocked = Send-WishBoardRequest @{
    parent = $v2.id
    prompt = '把 USB-C 接口向右移动 3 mm'
    intent = @{ moveUsb = $true }
}
if ($blocked.ok -or $blocked.code -ne 'REJECTED') { throw '请检查锁定结果' }
$blocked.error
```

也可用单个 JSON 参数调用。下例适用于 Bash。

```bash
node scripts/agent.mjs '{"prompt":"做一块温湿度监测板，单板预算 30 元","intent":{"temperature":true,"budgetCny":30}}'
```

输入限 32 KiB，`prompt` 限 1 至 2000 字。只接受 `prompt`、`intent` 和可选的 `parent`。父版本是完整版本号，不能传文件路径。字段定义见 [Skill](../.agents/skills/wishpcb/SKILL.md#意图字段)。所有文件写入本仓库的 `workspace/`，不接受自选目录、脚本、提供商或 API 密钥。原文随工程保存，请勿写入密钥和个人资料。

## 结果与复核

标准输出为单行 JSON。退出码 0 且 `ok=true` 时，`project` 与 `report` 为相对仓库根目录的路径，`intent` 是本轮字段，`spec` 是合并后的需求，`bom` 为样例成本，`checks` 列出载板检查结果。查看 `eda.available` 和 `eda.ok` 可判断本机是否执行并通过格式校验。打开工程时请复制完整版本文件夹，手动更改基线文件会触发改版保护。

退出码 1 且 `ok=false` 时读取 `code` 和 `error`。输入格式错误为 `INVALID_INPUT`，意图校验或约束拒绝为 `REJECTED`，缺少工程文件为 `MISSING_FILE`，其他生成错误为 `GENERATION_FAILED`。遇到校验不一致时核对原文和字段，不要擅自放宽用户要求。

执行 `node --test test/agent.test.mjs` 可在隔离目录中重放生成、增删光照、约束冲突及异常输入。单测使用离线验证函数，未执行原生 EDA 校验。手动输入 JSON 和单测仅验证脚本与工程链路。快照的 `parsed.source=host` 表示由宿主送入字段，不能单凭此字段证明模型厂商或版本。参赛复现请额外保留宿主实际显示的模型名称与版本、输入、运行命令及检查输出。其他模型接口的验证见 [多厂商验证说明](models.md)。

## 从用途中选择电路

可直接在 Codex 中输入这一段，保留原话用于验证推断过程。

> $wishpcb 做一块能用 Wi-Fi 的登山板，测温湿度，还要估测海拔，60 × 40 mm，单板预算 55 元。

宿主可把海拔用途映射为 `pressure=true`。候选包括一块 BME280，以及 SHT30 或 AHT20 搭配 BMP280。规划器倾向减少接口，超出预算时再看可行方案。气压计只提供压力读数，估算海拔还要参考气压和校准。进一步要求“配一块小屏让我能直接看清读数”时，宿主增加 `display=true`。工程包含接线与自检程序，读取和显示海拔需要另写应用固件。

在浏览器中也可以先填需求，点击「复制给 Codex」，粘贴至已经打开本项目的会话。改版指令会带上父版 ID。生成完毕点击「版本记录」旁的「刷新」。只有唯一新版本同时匹配原文和父版时，工作台才会自动切换。复制操作只写本机剪贴板，用户粘贴后才交给所选宿主。

## 锁定与复验

对已加装指示灯的明暗感应板，可以继续提“锁定 R1 和 D1，锁定全部现有走线”。使用 `lockRefs: ["D1","R1"]` 和 `lockRoutes: true`。位号对应的型号、封装、位置、外设地址会得到保护。仅锁定走线时不禁止原位改阻值，但移除走线端点会被拒绝。锁定从新版本起生效，历史和兄弟分支保留原状态。

在仓库根目录执行下列命令。下方的 `<ID>` 用实际 ID 替换。

| 命令 | 用途 |
| --- | --- |
| `node scripts/export.mjs <ID> --native` | 新建隐藏会话运行全套原生检查，通过后写出带图纸的完整包 |
| `node scripts/export.mjs <ID> --checked` | 用已保存的匹配记录严格导出，缺少图纸或制造文件会失败 |
| `node scripts/export.mjs <ID>` | 可以没有客户端。仅在核对通过时附带原生资料，检查输出的 `native` 标志 |

命令输出 JSON，字段 `file` 指向 ZIP，`sha256` 可用于核对文件。`metrics.json` 计算本版与父版的关键指标。缺少父版时 `compared=false`。参赛验证详见[验收与复现](validation.md)。
