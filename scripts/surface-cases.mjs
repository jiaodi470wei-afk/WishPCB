// Independent acceptance inputs. Production parsing, part selection and
// routing do not import these fixtures.
export const cases={
  studio:{
    prompt:'给直播和现场演出做一台八路桌面调音控制台，每路一个音量旋钮和一个静音键，分别显示静音和等待接管。另加总音量和交叉淡化。用一根线连电脑供电，音乐软件能直接识别、双向同步，不装常驻转发程序。再单独接一台外部合成器，通道音量、静音和总音量同时发给它，交叉淡化只发给电脑。四个场景键，短按调用，长按 1.5 秒保存，断电保留。电脑回写或调用后，转到目标才接管，上电不自动发送。旋钮中心间距至少 20 mm，板框四角 R3，物料预算 220 元，自动选层并优化布局布线。',
    intent:{auto:true,surface:true,layerCount:'auto',budgetCny:220,pitchMm:20,holdMs:1500,tidy:true,host:'midi',master:true,crossfade:true,pickup:true,din:true,scenes:4,keys:8,indicators:8,knobs:10,cornerRadiusMm:3}
  },
  bench:{
    prompt:'做一块四路台式电压设定和回读工装，每路一个旋钮、一个按键、一盏状态灯，各有独立的模拟电压输出和模拟电压输入，接共地的 0 至 3.3 V 高阻设备。电脑一根线供电，能设定也能读回。两个场景键，保存后断电保留。回写后旋钮到位才接管。',
    intent:{auto:true,surface:true,host:'serial',pickup:true,scenes:2,keys:4,indicators:4,analogOutputs:4,analogInputs:4,knobs:4}
  },
  contact:{
    prompt:'为线束检查做一块六路常开干接点通断测试板，每路一个状态灯，接电脑供电，自动记录变化，每 50 毫秒上报。',
    intent:{auto:true,surface:true,reportMs:50,host:'serial',contacts:6,indicators:6}
  },
  keys:{
    prompt:'做一块独立运行的八键灯光提示面板，八路 3.3V 逻辑输出，每键配一盏状态灯，按一下反转状态，不接电脑，稳压 5V 供电。',
    intent:{auto:true,surface:true,keyMode:'toggle',host:'none',logicOutputs:8,keys:8,indicators:8}
  },
  signals:{
    prompt:'给工位做四路可编程模拟电压输出，电脑直接设置，接 3.3 V 高阻信号输入。',
    intent:{auto:true,surface:true,host:'serial',analogOutputs:4}
  },
  pads:{
    prompt:'给音乐软件做十二键触发面板，按下亮灯并触发音符，松开就熄灭并停止音符，从 36 号开始。用一根线连电脑，音乐软件能识别，不装转发软件。',
    intent:{auto:true,surface:true,noteBase:36,keyMode:'momentary',host:'midi',keys:12,indicators:12}
  },
  dimmer:{
    prompt:'做一块台式偏置设定板，两个手调旋钮和两路模拟输出，接高阻输入，不要电脑，独立使用。',
    intent:{auto:true,surface:true,host:'none',analogOutputs:2,knobs:2}
  },
  recall:{
    prompt:'锁定 J1、J11 和 RV1，锁定所有现有走线。场景保存长按改为 2 秒，音乐控制通道改为 3。',
    parent:'studio',intent:{auto:true,surface:true,lockRoutes:true,lockRefs:['J1','J11','RV1'],midiChannel:3,holdMs:2000}
  },
  window:{
    prompt:'给产线做六路电压合格判定工装，每路独立接输入，2.8 至 3.1 V 范围内亮灯并给出六路 3.3 V 逻辑输出。电脑供电，记录原始值，每 50 毫秒上报。',
    intent:{auto:true,surface:true,reportMs:50,windowLowMv:2800,windowHighMv:3100,host:'serial',logicOutputs:6,indicators:6,analogInputs:6}
  },
  quiz:{
    prompt:'给教室做个八路抢答器，八个按键各有一盏指示灯，先按的锁定，复位后重新抢答。5V 独立供电。',
    intent:{auto:true,surface:true,keyMode:'first',host:'none',keys:8,indicators:8}
  },
  rack:{
    prompt:'为产品测试工位做一张混合信号卡，用一根线连电脑供电。八路常开干接点输入各有一盏状态灯，电脑独立控制八路 3.3 V 逻辑输出，不跟随触点。再要四路模拟电压输出和四路模拟电压输入，0 至 3.3 V，共地高阻负载。逻辑输出上电全低，电脑断联 500 毫秒后输出清零，每 50 毫秒上报，自动记到电脑。物料预算 180 元，四角 R3，自动选层并优化布局布线。',
    intent:{auto:true,surface:true,layerCount:'auto',budgetCny:180,reportMs:50,idleMs:500,tidy:true,host:'serial',independent:true,analogInputs:4,analogOutputs:4,contacts:8,logicOutputs:8,indicators:8,cornerRadiusMm:3}
  },
  pedal:{
    prompt:'演出时双手都在弹琴，需要接六个常开干接点脚踏开关，每路有一盏灯，踩下触发音符、松开停止，起始音符为 48，电脑音乐软件直接识别。接一台外部合成器。',
    intent:{auto:true,surface:true,noteBase:48,keyMode:'momentary',host:'midi',din:true,contacts:6,indicators:6}
  },
  radio:{
    prompt:'做一个给生产工位用的独立四通道选择盒，每路一个按键和一盏灯，只能选中一路。选中的那路输出高电平，其余为低，接共地3.3V逻辑。不要电脑。',
    intent:{auto:true,surface:true,keyMode:'radio',host:'none',keys:4,indicators:4,logicOutputs:4}
  },
  pulse:{
    prompt:'工位上需要一块六键操作盒，每个按键输出一个 250 毫秒的脉冲，各带一盏指示灯，六路 3.3V 逻辑输出，5V 独立供电。',
    intent:{auto:true,surface:true,keyMode:'pulse',pulseMs:250,host:'none',logicOutputs:6,keys:6,indicators:6}
  }
}
