# 愿板 WishPCB 目标验收表

[0.8 无线四路](engineering-08.md)覆盖相同量程下的两种主控和两种 ADC 连接方式。复验包含 8 份工程、一次通道锁定冲突，以及两份独立的[实验台工作台记录](bench-08.json)。[0.7 多路采集](engineering-07.md)、[0.6.1 板框与器件选择](engineering-061.md)、[0.6 记录仪与风扇](engineering-06.md)保留各自测试范围。

[0.5 按键板记录](engineering-05.md)补充多路串并联、按键试按、逐组检查实际网络和 LED 极性检查。[宿主记录](panel-05.json)含 5 个首版、3 次改版及 1 次锁定冲突。最大的六路十键板逐行检查 1,024 种理想开关状态。实物尚未上电。

[0.4 感应板记录](engineering-04.md)补充光敏、NTC、正反馈回差、独立直流复算、制造商料号和按阻值改版。原生检查记录涵盖 7 份工程及一次被拦截的锁定冲突。

[0.3 开发与复验](engineering-03.md)补充了独立定时电路、板载测温、可选 I²C 上拉、实铺铜、装配图和跨版本回归结果。下文中的 0.2 记录保留原始统计范围。

[使用说明](../README.md) · [十二步实测与复现](validation.md) · [原始记录](host-run.json) · [比赛要求](https://oshwhub.com/activities/ai-hardware-tool-ecosystem)

目标用户是使用嘉立创 EDA 制作原型板的开发者和硬件初学者。首轮需求通常只交代用途、尺寸和预算，装配后还需加功能或调整指标。验收重点是从需求到能在专业版继续编辑的工程，以及改动前后可检查的差异。

| 立项目标 | 验收判据 | 本轮结果与证据 |
| --- | --- | --- |
| 识别一句话中的功能和约束 | 从“能联网、测温湿度、估测海拔”识别 Wi-Fi、温湿度、气压及板框预算，不凭空指定型号 | [station 的原文及宿主回答](host-run.json)覆盖 60 × 40 mm、55 元与三项功能。超范围需求会返回错误，仍需核对语义 |
| 器件选型与成本权衡 | 控制板、扩展板使用不同拓扑。相同测量需求可随预算变化调整方案 | [选型测试](../test/synthesis.test.mjs)验证预算 23 元时选 AHT20 + BMP280，估价 22.80 元。预算 55 元时登山板优先单个 BME280，减少一条线束 |
| 可编辑原理图与 PCB | 专业版实际打开独立副本，符号、封装、引脚与 PCB 网络对应，检查两端网表 | 10 份工程读取成功，ERC 和 DRC 均为 0，网表、孔位、铜线和锁定状态匹配。见[原生验证方法](eda.md) |
| 物料清单与制造资料 | 每版具备 BOM、接线、坐标、光绘和两类钻孔文件，原生制造资料与设计对应 | 10 份带原生图纸的 ZIP。[制造文件检查](fab.md)核对 IPC-D-356A、Gerber、PTH、NPTH、物料与坐标，未进行实物生产 |
| 在父版增删功能 | 加屏保留主控、原接口、安装孔、原走线，撤回后恢复首版 | screen 新增 J2 和四条支线，增加 9.95 元。undo 与 station 的板图摘要相同，原理图、PCB、BOM 及制造预览逐文件恢复 |
| 锁定和冲突回退 | 禁止挪动 USB-C、替换已锁定的电阻或切断锁定铜线。拒绝时不产生版本 | lock、conflict 两次拒绝均验证父版未变。freeze 锁定 7 个器件和 10 条走线，key 仍可用空闲 GPIO 接新按键 |
| 按关键指标做局部改版 | 把新增红灯的限流目标从 2 mA 降到 1 mA，保留几何与铜线，重算容差上界 | [指标测试](../test/metrics.test.mjs)和 limit 步骤核对 910 Ω → 1.8 kΩ、1.926 mA → 0.974 mA。按供电与器件假设估计，尚未实测 |
| 可制造性和复现 | 核对铜到板边、开窗、孔距、网络连通性，在空工作区复建 | [规则与阈值](fab.md)和[十二步验收](validation.md)。工程级一致性检查已通过，板厂工艺、实际装配与整机电气验证待做 |

![登山板选中的 BME280 与两组备选方案](selection.png)

## 评审用复现路径

- 快速核对可运行 `node scripts/audit.mjs`。脚本复算 10 个板图摘要和 2 个拒绝原因，不访问网络或编辑器。`node scripts/brief.mjs` 将结果整理到 `artifacts/WishPCB-report.html`。
- 生成全新工程使用 `node scripts/acceptance.mjs --extended --isolated`。本机专业版可用时加 `--native`。可在 `node scripts/audit.mjs` 后追加该次验收目录，核对每个 ZIP 的 SHA-256。
- 独立模型验证使用[宿主输入方式](validation.md#亲自重做)。本轮使用 OpenAI Codex 宿主，其他厂商暂未实测。离线复算和固定回答回放不计入新模型验证。

## 边界与假设

- 适用范围是矩形双层通孔载板。温湿度、光照、气压、时钟、姿态和 OLED 通过 3.3 V I²C 线束连接。外接模块内部电路不在载板网表内。支持从愿板快照增量改版，任意外部工程和副本手改的自动合并尚未实现。
- 光敏电阻按 [GL5528 的参考封装](https://www.lcsc.com/product-detail/C10081.html)和所选阻值估算。[ESP32-C3 ADC](https://docs.espressif.com/projects/esp-idf/en/v4.4.5/esp32c3/api-reference/peripherals/adc.html) 采样电压需要考虑供电和容差。明暗门限需按安装环境标定，数值照度需使用专门的照度传感器。
- [BME280](https://www.bosch-sensortec.com/en/products/environmental-sensors/humidity-sensors-bme280/) 用于温度、湿度与气压。海拔估算、屏幕读数、联网应用所需的完整固件和实际运行验证不在本次结果内。[自检程序](../firmware/README.md)面向初次接线和通电调试。
