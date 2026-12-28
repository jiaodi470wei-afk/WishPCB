// Independent acceptance scenarios. Production selection and layout never
// read this manifest. No chip, symbol, footprint or routing choice is input.
const base={auto:true,meter:true}
const pair=(mV,mA)=>({mV,mA})
const repeat=(n,mV,mA)=>Array.from({length:n},()=>pair(mV,mA))
const rails=[pair(1800,100),pair(3300,400),pair(5000,1000),pair(12000,2000)]
export const cases={
  main:{
    prompt:'给研发台架做一台四路直流功耗记录仪，共地，分别是 1.8 V / 100 mA、3.3 V / 400 mA、5 V / 1 A、12 V / 2 A。每路测负载侧电压、电流和功率，统计峰值、毫安时和瓦时。满量程分流压降不超过 55 mV，电流读数步进不超过 0.2 mA。每秒全路更新 50 次。任一路掉到标称电压 90% 以下或电流达到量程 90% 时，亮起对应故障灯，保存触发前 4 秒和后 2 秒。断电后能读回上一次完整记录。用一根 USB 线供电并在电脑上看曲线、导出 CSV，带启动键和状态灯，预算 220 元，板框 R3 圆角，自动选层并优化布局布线。',
    intent:{...base,rails,dropMv:55,stepUa:200,rate:50,underPct:90,overPct:90,faultLeds:true,record:true,
      preMs:4000,postMs:2000,armKey:true,indicator:true,budgetCny:220,cornerRadiusMm:3,layerCount:'auto',tidy:true}
  },
  deep:{
    parent:'main',prompt:'锁定J1、各端子和全部走线，触发前改为8秒，触发后4秒。',
    intent:{...base,lockRoutes:true,lockRefs:['J1','J11','J12','J13','J14'],record:true,preMs:8000,postMs:4000}
  },
  adjust:{
    parent:'main',prompt:'锁定所有现有走线，第4路的电流量程改为800mA。',
    intent:{...base,lockRoutes:true,rails:[...rails.slice(0,3),pair(12000,800)]}
  },
  budget:{
    parent:'main',prompt:'优先看清小电流，预算改为 116 元，锁定 J1、J2 和各端子。',
    intent:{...base,priority:'resolution',budgetCny:116,lockRefs:['J1','J11','J12','J13','J14','J2']}
  },
  single:{
    prompt:'做一块共地的单路直流功耗监测板，2.4 V / 300 mA，每秒刷新 20 次，实时看电脑曲线，不要启动键、状态灯和故障灯，不用断电保存。自动选层，板框圆角 R2。',
    intent:{...base,rails:[pair(2400,300)],rate:20,armKey:false,indicator:false,faultLeds:false,record:false,
      layerCount:'auto',cornerRadiusMm:2}
  },
  rack:{
    prompt:'给老化工装做八路直流功耗测试仪，2 路 1.8 V / 100 mA、2 路 3.3 V / 500 mA、4 路 5 V / 1 A。每秒整组更新 25 次，电流步进 0.1 mA，分流和铜线合计压降不超过 55 mV，触发前 1.8 秒、触发后 1.2 秒，断电后可读回。自动选层，板框 R4 圆角。',
    intent:{...base,rails:[...repeat(2,1800,100),...repeat(2,3300,500),...repeat(4,5000,1000)],rate:25,stepUa:100,
      pathMv:55,preMs:1800,postMs:1200,record:true,layerCount:'auto',cornerRadiusMm:4}
  },
  five:{
    prompt:'做一台主板电源调试用的五路功耗监视仪，1 V、1.8 V、2.5 V、3.3 V、5 V，每路最大 500 mA。分流和铜线合计压降不超过各路标称电压的 1.2%，电流步进 250 µA，每秒更新 30 次，故障前后各留 1 秒，断电后回看。共地，自动选层，板框 R3 圆角。',
    intent:{...base,rails:[1000,1800,2500,3300,5000].map(mV=>pair(mV,500)),pathPct:1.2,stepUa:250,
      rate:30,preMs:1000,postMs:1000,record:true,layerCount:'auto',cornerRadiusMm:3}
  },
  cool:{
    parent:'five',prompt:'每路分流电阻满载热耗不超过 20 毫瓦，锁定所有走线。',
    intent:{...base,lockRoutes:true,maxShuntMw:20}
  }
}
