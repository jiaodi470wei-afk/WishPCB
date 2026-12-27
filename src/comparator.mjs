import {isDeepStrictEqual as same} from 'node:util'
import {anchoredLayout,wireLength,clearZones,fabricationZones} from './layout.mjs'
import {sourceFor} from './sourcing.mjs'
import {checkDc} from './dc-check.mjs'
import {checkFab} from './fab.mjs'
import {chooseThreshold,thresholdMetrics,thermal,shunt,directions,kLabel} from './threshold.mjs'

const at=(board,ref)=>board?.components.find(c=>c.ref===ref)
const ask=(ok,message)=>{if(!ok)throw new Error(message)}
const round=(n,digits=3)=>+n.toFixed(digits)
const tune=['R1','R3','R4','R5','R6','R7']

function partsFor(spec,{leg,r5,r6,r7,led},prior){
  const sourced=!prior||!!at(prior,'U1')?.source
  const components=[],items=[],choices=[]
  let cents=0
  const pad=(number,name,net,x,y,drill=1,diameter=1.75)=>({number:String(number),name,net,x,y,drill,diameter})
  function part(ref,kind,value,footprint,width,height,pads,price,name,reason){
    const locked=at(prior,ref)?.locked??!tune.includes(ref)
    components.push({ref,kind,value,footprint,locked,x:0,y:0,
      body:{x:-width/2,y:-height/2,width,height},pads})
    if(sourced)components.at(-1).source=sourceFor(components.at(-1))
    cents+=price
    items.push({ref,name,count:1,price:price/100,total:price/100})
    choices.push({ref,model:value,reason})
  }
  const pair=(pitch,a,b,n1='1',n2='2',drill=1,diameter=1.75)=>[
    pad(1,n1,a,-pitch/2,0,drill,diameter),pad(2,n2,b,pitch/2,0,drill,diameter)]
  const pins=['1OUT','1IN-','1IN+','GND','2IN+','2IN-','2OUT','VCC']
  const nets=['OUT','CMP_IN','REF','GND','BIAS','REF',null,'5V']
  part('U1','comparator','LM393P','DIP-8-P2.54-W7.62',9.7,10.25,pins.map((n,i)=>
    pad(i+1,n,nets[i],i<4?-3.81:3.81,(i<4?i:7-i)*2.54-3.81)),145,
    'TI LM393P · PDIP-8 · 排距 7.62 mm · 参考 C5209','双比较器，通道一低电平点灯，通道二固定偏置，7 脚悬空')
  part('J1','power','DC 5V','PinHeader-1x02-P2.54',2.54,5.08,
    [pad(1,'5V','5V',0,-1.27,sourced?1.02:1),pad(2,'GND','GND',0,1.27,sourced?1.02:1)],12,
    '直排针 1×2 · 2.54 mm','1 脚接稳压 5 V，2 脚接地，不能反接')
  const resistor=(ref,k,from,to,reason,reverse=false)=>part(ref,'resistor',ref==='R1'?led+'R':kLabel(k),
    'Axial-P7.62'+(reverse?'-RL':''),9.6,2.8,pair(reverse?-7.62:7.62,from,to),6,
    '小型轴向金属膜电阻 '+Math.round(k*1000)+' Ω 1% · ≥1/8 W · 本体长 ≤4.2 mm · 跨距 7.62 mm',reason)
  resistor('R1',led/1000,'5V','LED_A','按 5.25 V 与电阻 −1% 保守限流')
  part('D1','led','RED','LED-D3-P2.54',4.5,4,pair(2.54,'OUT','LED_A','K','A'),48,
    '红色低电流 LED · Kingbright WP710A10LID · Φ3 · 2.54 mm','OUT 低时导通，平边朝 1 脚 K')
  const parallel=shunt(spec.trigger),[p,q]=parallel?['SENSE','GND']:['5V','DIV']
  if(thermal(spec.trigger)){
    part('R2','thermistor','NTC10K','NTC-D3-P2.54-Formed',4.8,4,pair(2.54,p,q,'1','2',.8,1.55),42,
      'JDT MF52A103F3950(J1) · 10 kΩ ±1% · B25/50 3950 K ±1% · C56508589',
      '负温度系数，按 2.54 mm 预弯引脚，珠体悬离板面并远离发热器件')
  }else{
    part('R2','photoresistor','GL5528','LDR-D5-P3.4',5.8,5.8,pair(3.4,p,q),35,
      'GL5528 (10–20) · 直径 5 mm · 跨距 3.4 mm · 参考 C10081',
      '光照变弱时阻值上升，测实际光照下的阻值，避免 D1 照到感光面')
  }
  resistor('R3',leg,parallel?'5V':'DIV','SENSE',parallel?'上臂限压':'与 R2 串联，强光或高温时限制输入电压')
  resistor('R4',leg,'SENSE','GND',parallel?'与 R2 并联，开路时钳制分压上限':'传感分压下臂',true)
  resistor('R5',r5,'5V','REF','基准分压上臂')
  resistor('R6',r6,'REF','GND','基准分压下臂')
  resistor('R7',r7,'OUT','REF','正反馈，分离亮灯和熄灯门限')
  resistor('R8',10,'5V','OUT','开集电极上拉，关灯时经 R7 提高 REF')
  resistor('R9',10,'BIAS','GND','闲置通道同相输入通过电阻接地，反相输入接 REF',true)
  resistor('R10',1,'SENSE','CMP_IN','隔离滤波电容与比较器输入')
  const pitch=sourced?5:5.08
  const ceramic=(ref,value,net,reason)=>part(ref,'capacitor',value,'Ceramic-P'+pitch.toFixed(2)+'-RL',7,3.5,
    pair(-pitch,net,'GND'),value==='1uF'?28:10,
    '无极性陶瓷电容 '+value+' · X7R ≥16 V · 跨距 '+pitch.toFixed(2)+' mm · 本体 ≤7 × 3.5 mm',reason)
  ceramic('C1','100nF','5V','8 脚电源去耦')
  ceramic('C2','1uF','5V','J1 输入旁路')
  ceramic('C3','100nF','SENSE','仅滤波传感节点，保持正反馈响应速度')
  const bom={items,unit:cents/100,batch:cents*spec.quantity/100,estimated:true}
  return {components,bom,choices}
}

function* placements({widthMm:w,heightMm:h}){
  for(const [dx,dy] of [[0,0],[1,0],[-1,0],[0,1]]){
    const x=Math.max(29.15,Math.min(w/2+3.5,37))+dx,y=Math.max(18.85,h/2+.35)+dy
    const l=x-12.2,r=x+12.2,s=x-23.7
    yield {U1:[x,y],J1:[Math.min(x+20,w-1.95),y-(w<53?6.35:2.54)],
      R1:[l,y-11.43],D1:[x,y-15.05],R2:[s,y+1.55],R3:[s,y-11.1],R4:[s,y+7.85],
      R5:[l,y+8.89],R6:[r,y+1.27],R7:[l,y+3.81],R8:[l,y-6.35],
      R9:[x,y+9.35],R10:[l,y-1.27],C1:[x,y-9.35],C2:[r,y-4.45],C3:[s+.65,y-6.1]}
  }
}

function locality(board){
  const pairs=[['5V','U1.8','C1.1',8],['GND','U1.4','C1.2',22],['5V','J1.1','C2.1',10],
    ['CMP_IN','U1.2','R10.2',8],['SENSE','C3.1','R10.1',10],['REF','U1.3','R7.2',9]]
  const paths=pairs.map(([net,from,to,max])=>({from,to,max,length:wireLength(board,net,from,to)}))
  const led=at(board,'D1'),sensor=at(board,'R2')
  const distance=Math.hypot(led.x-sensor.x,led.y-sensor.y)
  return [{id:'critical',label:'去耦、滤波与回差路径',ok:paths.every(p=>p.length<=p.max),
    detail:paths.map(p=>p.from+' 至 '+p.to+' '+round(p.length,2)+' / '+p.max+' mm').join('，')},
    {id:'isolation',label:'传感与指示位置',ok:distance>=25,detail:'R2 与 D1 中心距 '+round(distance,1)+' mm。'+
      (sensor.kind==='thermistor'?'感温珠保持通风，避开发热部件。':'感光面避开灯光，外壳加遮光隔板。')}]
}

export class ComparatorLayoutError extends Error {}

function pinsMatch(components,expected){
  return components.length===expected.length&&expected.every(c=>{
    const p=components.find(item=>item.ref===c.ref)
    if(!p||p.kind!==c.kind||!same(p.source,c.source)||p.value!==c.value||p.footprint!==c.footprint||p.pads.length!==c.pads.length||
      p.body.width!==c.body.width||p.body.height!==c.body.height||(!tune.includes(c.ref)&&!p.locked))return false
    const match=(local,abs)=>round(abs.x-p.x)===round(local.x)&&round(abs.y-p.y)===round(local.y)
    return match(c.body,p.body)&&c.pads.every((pad,i)=>{
      const q=p.pads[i]
      return match(pad,q)&&same({...pad,x:q.x,y:q.y},q)
    })
  })
}

function targetValid(spec){
  if(!Object.hasOwn(directions,spec.trigger)||spec.controller!=='lm393'||spec.led!==true)return false
  if(!thermal(spec.trigger))return Number.isFinite(spec.tripKOhm)&&spec.tripKOhm>=5&&spec.tripKOhm<=50
  const gap=(spec.tripC-spec.releaseC)*(spec.trigger==='hot'?1:-1)
  return [spec.tripC,spec.releaseC].every(Number.isFinite)&&spec.tripC>=10&&spec.tripC<=55&&gap>=2-1e-9&&gap<=8+1e-9
}

export function checkComparator(board,spec,before){
  const checks=[]
  const check=(id,label,ok,detail)=>checks.push({id,label,ok:!!ok,detail})
  const m=thresholdMetrics(board,spec),e=m.est
  const {components}=board,expected=partsFor(spec,m,before)
  const amount=v=>round(v,2)+' '+m.unit
  check('pins','比较器与传感网络',pinsMatch(components,expected.components),
    'U1.1 灌电流点灯，2 脚经 R10 采样，3 脚接正反馈基准，4 脚接地。5 脚经 R9 拉低，6 脚接 REF，7 脚空置，8 脚接 5 V。'+
    (m.parallel?'R2 与 R4 并联，感应电阻上升时触发。':'R2 与 R3 串联，感应电阻变小时触发。'))
  check('threshold','触发、释放与正反馈',targetValid(spec)&&m.validValues&&m.ok&&e.valid&&e.minBandMv>20,
    directions[spec.trigger]+'。标称触发 '+amount(m.actual)+'，释放 '+amount(m.back)+'。REF 约 '+round(m.onV)+' / '+round(m.offV)+
    ' V，回差 '+round(m.bandMv,1)+' mV。按同一组电阻的输出电平情景估算最小回差 '+round(e.minBandMv??0,1)+' mV。')
  checks.push(checkDc(board,m))
  check('tolerance','门限误差估算',e.valid&&[e.onMin,e.onMax,e.offMin,e.offMax].every(Number.isFinite),
    e.valid?'估算触发 '+amount(e.onMin)+' 至 '+amount(e.onMax)+'，释放 '+amount(e.offMin)+' 至 '+amount(e.offMax)+
      '。两组范围为不同样品的误差包络。'+(m.ntc?'按 B 参数近似，成板需用参考温度计校准。':'阻值不能直接等同照度。'):'误差包络超出可达到的分压范围。')
  check('analog','输入范围与传感自热',m.cmMargin>.25&&m.sensorMw<1&&m.onV<=2.5&&m.offV>0,
    '分压上限约 0.505 VCC。按 4.75 V 供电及偏置估算，共模上限剩余 ≥'+round(m.cmMargin,2)+' V。R2 分压功耗上界约 '+
    round(m.sensorMw,3)+' mW。'+(m.ntc?'按静空气 2 mW/℃ 估算自热约 '+round(m.sensorMw/2,2)+' ℃ 以内。':'避免指示灯反馈到光敏电阻。'))
  check('led','开集电极与限流',m.worstMa<=spec.ledMaxMa&&spec.ledMaxMa<=3&&spec.ledMaxMa>=.5&&m.sinkMa<=4&&m.powerMw<=125,
    'R1 为 '+m.led+' Ω。以红灯 1.7 V 和低电平 0.13 V 估算 '+round(m.nominalMa,2)+' mA。5.25 V 下忽略压降估算红灯 ≤'+
    round(m.worstMa,3)+' mA，计入 R8 和 R7 后总灌电流 ≤'+round(m.sinkMa,3)+' mA。需实测输出压降。')
  check('cost','单板物料预算',expected.bom.unit<=spec.budgetCny,'估算 ¥'+expected.bom.unit.toFixed(2)+'，上限 ¥'+spec.budgetCny+'，不含板费、加工及运费。')
  const body=components.every(({body:b},i)=>b.x>=.54&&b.y>=.54&&b.x+b.width<=board.widthMm-.54&&b.y+b.height<=board.heightMm-.54&&
    components.slice(i+1).every(({body:r})=>b.x+b.width+1.64<=r.x||r.x+r.width+1.64<=b.x||b.y+b.height+1.64<=r.y||r.y+r.height+1.64<=b.y))
  check('body','器件安装面',body,'检查 DIP 缺口、通孔封装、板边和装配间隙。')
  const shape=board.widthMm===spec.widthMm&&board.heightMm===spec.heightMm&&board.holes.length===4&&
    board.holes.every((p,i)=>p.id==='H'+(i+1)&&p.drill===2.7&&p.x===round(i%2?spec.widthMm-3:3)&&p.y===round(i<2?3:spec.heightMm-3))
  const keep=!before||same(board.holes,before.holes)&&before.widthMm===board.widthMm&&before.heightMm===board.heightMm&&before.components.every(c=>{
    const p=at(board,c.ref)
    return p&&(!c.locked||p.locked&&p.value===c.value&&same(p.source,c.source))&&p.footprint===c.footprint&&p.x===c.x&&p.y===c.y&&same(p.body,c.body)&&same(p.pads,c.pads)
  })&&before.traces.every(t=>board.traces.some(r=>same(t,r)))
  check('locks','约束保护',shape&&keep&&board.traces.every(t=>t.locked),
    '保持板框、孔位、所有焊盘和铜线。只调整未锁定的 '+tune.join('、')+' 阻值。')
  check('zones','安装孔避让',same(board.ground,fabricationZones(board))&&clearZones(board),'安装孔周围保留无铜区。')
  return [...checks,...locality(board),...checkFab(board)]
}

export function comparatorPlan(input,base,changes,profile={}){
  if(input.unsupported?.length)throw new Error(input.unsupported.join('。'))
  ask(!base||base.spec.controller==='lm393','平台已锁定，请新建独立感应板。')
  const before=base?.board,trigger=input.trigger??base?.spec.trigger
  ask(typeof trigger==='string'&&Object.hasOwn(directions,trigger),'请指定天黑亮灯、天亮亮灯、高温亮灯或低温亮灯。')
  ask(!base||trigger===base.spec.trigger,'感应方向与器件接线已锁定。改变触发方向或传感器类型请新建设计。')
  const ntc=thermal(trigger)
  const spec={controller:'lm393',trigger,widthMm:60,heightMm:40,budgetCny:20,quantity:100,led:true,ledMaxMa:3,
    ...(ntc?{tripC:trigger==='hot'?35:15,releaseC:null}:{tripKOhm:15}),...base?.spec,...profile}
  for(const [key,value] of Object.entries(input)){
    if(Object.hasOwn(spec,key))spec[key]=value
    else ask(['lockRefs','lockRoutes','unsupported'].includes(key)||(['moveHoles','moveUsb','wifi'].includes(key)&&value===false),
      '独立感应板只支持一只光敏或 NTC 电阻与一颗红色指示灯，请核对平台、传感器和单位。')
  }
  ask(spec.controller==='lm393'&&spec.led===true,'感应板的 LM393P 和红色指示灯已锁定。')
  if(ntc&&!Object.hasOwn(input,'releaseC')&&(!base||Object.hasOwn(input,'tripC'))){
    const gap=base?base.spec.releaseC-base.spec.tripC:trigger==='hot'?-3:3
    spec.releaseC=round(spec.tripC+gap,6)
  }
  ask(targetValid(spec),ntc?'亮灯温度支持 10–55 ℃。高温亮灯需降温 2–8 ℃ 后熄灭，低温亮灯需回升 2–8 ℃ 后熄灭。':'光敏触发电阻支持 5–50 kΩ。')
  ask([spec.widthMm,spec.heightMm,spec.ledMaxMa,spec.budgetCny,spec.quantity].every(n=>Number.isFinite(n)&&n>0&&n<=1e6)&&
    Number.isInteger(spec.quantity),'请核对尺寸、数量、电流或预算。')
  ask(spec.ledMaxMa>=.5&&spec.ledMaxMa<=3,'红灯上限须在 0.5–3 mA 内。')
  ask(!base||spec.widthMm===base.spec.widthMm&&spec.heightMm===base.spec.heightMm,'板框已锁定，修改尺寸请新建设计。')
  if(!(spec.widthMm>=50&&spec.heightMm>=35&&spec.widthMm<=120&&spec.heightMm<=100&&spec.widthMm===round(spec.widthMm)&&spec.heightMm===round(spec.heightMm)))
    throw new ComparatorLayoutError('通孔感应电路需要至少 50 × 35 mm 的板框，最大 120 × 100 mm。建议 60 × 40 mm。')
  ask(!base||changes.length||!same(spec,base.spec),'这项需求已满足，没有生成重复版本。')
  const choice=chooseThreshold(spec,before),selected=partsFor(spec,choice,before),{components,bom}=selected
  ask(bom.unit<=spec.budgetCny,'单板预算不足，当前物料估算 ¥'+bom.unit.toFixed(2)+'。')
  let board
  try{board=anchoredLayout(spec,components,placements(spec),before,locality)}
  catch(e){throw new ComparatorLayoutError(e.message)}
  const checks=checkComparator(board,spec,before)
  for(const c of checks)ask(c.ok,c.label+'未通过。'+c.detail)
  const unit=ntc?' °C':' kΩ',target=ntc?spec.tripC:spec.tripKOhm
  if(!base)changes.push('生成 '+spec.widthMm+' × '+spec.heightMm+' mm 独立感应板，J1 输入稳压 5 V，无需固件')
  else if(ntc?spec.tripC!==base.spec.tripC||spec.releaseC!==base.spec.releaseC:spec.tripKOhm!==base.spec.tripKOhm)
    changes.push('调整触发目标为 '+target+unit+(ntc?'，释放目标为 '+spec.releaseC+unit:''))
  for(const c of components){
    const old=at(before,c.ref)
    if(!old)changes.push('新增 '+c.ref+' '+c.value)
    else if(old.value!==c.value)changes.push('调整 '+c.ref+' '+old.value+' → '+c.value+'，保留封装、焊盘和走线')
  }
  if(!changes.length)changes.push('更新需求，保留电路')
  const reason=t=>'标称触发 '+round(t.actual,2)+unit+'，释放 '+round(t.back,2)+unit+'，回差 '+round(t.bandMv,1)+' mV'
  const selection={reason:'LM393P 反相施密特触发器，'+(shunt(trigger)?'R2 并入分压下臂。':'R2 接在分压上臂。')+
    '比较 6 档分压电阻与 E24 基准、反馈组合，'+choice.choices.length+' 组符合门限、回差和锁定条件。'+reason(choice)+'。实物需校准。',
    choices:selected.choices,alternatives:choice.choices.slice(1,4).map(t=>({
      models:'R3/R4 '+kLabel(t.leg)+' / R5 '+kLabel(t.r5)+' / R6 '+kLabel(t.r6)+' / R7 '+kLabel(t.r7),unit:bom.unit,reason:reason(t)}))}
  return {spec,title:directions[trigger]+' · '+target+unit,selection,checks,bom,board,changes,
    delta:base?round(bom.unit-base.bom.unit,2):0,removed:null}
}
