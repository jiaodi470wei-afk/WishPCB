import {isDeepStrictEqual as same} from 'node:util'
import {anchoredLayout,wireLength,clearZones,fabricationZones} from './layout.mjs'
import {checkFab} from './fab.mjs'

const e24=[10,11,12,13,15,16,18,20,22,24,27,30,33,36,39,43,47,51,56,62,68,75,82,91]
const range=[100,1000,10000,100000].flatMap(k=>e24.map(v=>v*k))
const label=r=>r>=1e6?String(r/1e6).replace('.','M')+(r%1e6?'':'M'):
  r>=1e3?String(r/1e3).replace('.','K')+(r%1e3?'':'K'):r+'R'
const parseR=v=>v.includes('M')?parseFloat(v.replace('M','.'))*1e6:
  v.includes('K')?parseFloat(v.replace('K','.'))*1e3:parseFloat(v)
const capacitors=[['1uF',1],['470nF',.47],['220nF',.22]]
const at=(board,ref)=>board?.components.find(c=>c.ref===ref)
const ask=(valid,error)=>{if(!valid)throw new Error(error)}
const one=(v,n=3)=>+v.toFixed(n)
const rate=(a,b,uf)=>1e6/(Math.LN2*(a+2*b)*uf)
const limit=(max,r)=>5250/(.99*r)<=max

// TLC555 无稳态连接。低电平时 LED 亮，按住 RESET 令输出持续为低。
export function chooseTimer(spec,prior){
  const {blinkHz:hz,ledMaxMa:max}=spec
  const fits=(ref,value)=>!at(prior,ref)?.locked||at(prior,ref).value===value
  const led=range.find(r=>limit(max,r)&&fits('R1',r+'R'))
  ask(led,'无法用锁定的 R1 满足 LED 电流上限')
  const pool=[]
  for(const [cap,uf] of capacitors){
    if(!fits('C1',cap))continue
    for(const rb of range){
      if(rb<10000||rb>1500000||!fits('R3',label(rb)))continue
      const ideal=1e6/(Math.LN2*hz*uf)-2*rb
      if(ideal<-.06*rb||ideal>.6*rb)continue
      for(const ra of range){
        if(ra<2000||ra>.5*rb||ra<rb*.07||!fits('R2',label(ra)))continue
        const actual=rate(ra,rb,uf),err=Math.abs(actual/hz-1)
        if(err>.03)continue
        const duty=rb/(ra+2*rb)
        // 先满足频率，再权衡亮灭时间、既有物料和定时电阻的阻抗。
        const edits=[['C1',cap],['R2',label(ra)],['R3',label(rb)]].filter(([ref,v])=>prior&&at(prior,ref)?.value!==v).length
        const score=err*50+Math.abs(.45-duty)*2+Math.max(0,Math.log(rb/470000))*.5+edits*.015
        pool.push({ra,rb,cap,uf,actual,duty,err,score})
      }
    }
  }
  ask(pool.length,'锁定的定时元件与所需频率冲突，无法在 3% 标称误差内选取 E24 组合')
  // 同一容量下 E24 不同阻值的估算单价相同。先淘汰超预算的组合，避免误拒绝较低价的电容。
  const costs=new Map()
  for(const c of pool)if(!costs.has(c.cap))costs.set(c.cap,partsFor(spec,{...c,led},prior).bom.unit)
  const choices=pool.filter(c=>costs.get(c.cap)<=(spec.budgetCny??Infinity)).sort((a,b)=>a.score-b.score)
  ask(choices.length,'单板预算不足，满足定时约束的最低物料估算 ¥'+Math.min(...costs.values()).toFixed(2)+'。')
  return {led,choices,...choices[0]}
}

export function timerMetrics(board){
  const value=ref=>at(board,ref).value
  const ra=parseR(value('R2')),rb=parseR(value('R3')),led=parseR(value('R1'))
  const uf=capacitors.find(([v])=>v===value('C1'))?.[1]
  const hz=rate(ra,rb,uf),lit=rb/(ra+2*rb)
  // 只估 RC 容差，不计芯片阈值误差、温漂、漏电和引线寄生。
  return {hz,lit,hzMin:hz/(1.05*1.01),hzMax:hz/(.95*.99),onMs:lit*1000/hz,offMs:(1-lit)*1000/hz,
    led,ra,rb,uf,nominalMa:3000/led,worstMa:5250/(.99*led),powerMw:5.25**2*1000/(.99*led)}
}

function partsFor(spec,{led,ra,rb,cap},prior){
  const components=[],rows=[]
  const pad=(number,name,net,x,y,drill=1,diameter=1.75)=>({number:String(number),name,net,x,y,drill,diameter})
  function part(ref,kind,value,footprint,width,height,pads,price,item,reason){
    const old=at(prior,ref)
    const locked=old?old.locked:!prior&&!['R1','R2','R3','C1'].includes(ref)
    components.push({ref,kind,value,footprint,locked,x:0,y:0,
      body:{x:-width/2,y:-height/2,width,height},pads})
    rows.push({ref,price,name:item,reason})
  }
  const pair=(pitch,a,b,n1='1',n2='2',drill=1,diameter=1.75)=>[
    pad(1,n1,a,-pitch/2,0,drill,diameter),pad(2,n2,b,pitch/2,0,drill,diameter)]
  const pins=['GND','TRIG','OUT','RESET','CONT','THRES','DISCH','VDD']
  const nets=['GND','TIMING','OUT','RESET','CTRL','TIMING','DISCH','5V']
  part('U1','timer','TLC555CP','DIP-8-P2.54-W7.62',9.7,10.25,pins.map((n,i)=>
    pad(i+1,n,nets[i],i<4?-3.81:3.81,(i<4?i:7-i)*2.54-3.81)),395,
    'TI TLC555CP · PDIP-8 · 排距 7.62 mm','CMOS 定时器，5 V 无稳态工作，无需固件')
  part('J1','power','DC 5V','PinHeader-1x02-P2.54',2.54,5.08,
    [pad(1,'5V','5V',0,-1.27),pad(2,'GND','GND',0,1.27)],12,
    '直排针 1×2 · 2.54 mm','1 脚接稳压 5 V，2 脚接地，不能反接')
  const resistor=(ref,r,from,to,reason,reverse=false)=>part(ref,'resistor',ref==='R1'?r+'R':label(r),
    'Axial-P7.62'+(reverse?'-RL':''),9.6,2.8,pair(reverse?-7.62:7.62,from,to),6,
    '小型轴向金属膜电阻 '+r+' Ω 1% · ≥1/8 W · 本体长 ≤4.2 mm · 跨距 7.62 mm',reason)
  resistor('R1',led,'5V','LED_A','按 5 V +5% 与电阻 −1% 保守限流')
  part('D1','led','RED','LED-D3-P2.54',4.5,4,pair(2.54,'OUT','LED_A','K','A'),48,
    '红色低电流 LED · Kingbright WP710A10LID · Φ3 · 2.54 mm','OUT 低时导通，平边朝 1 脚 K')
  resistor('R2',ra,'5V','DISCH','定时电阻 RA，决定充电时间')
  resistor('R3',rb,'DISCH','TIMING','定时电阻 RB，参与充放电',true)
  part('C1','capacitor',cap,'Film-P5.00-W7.2-D5',7.6,5.4,pair(5,'TIMING','GND'),cap==='1uF'?155:cap==='470nF'?105:85,
    '聚酯薄膜电容 '+cap+' ±5% · ≥16 V · 跨距 5 mm · 最大 7.2 × 5 mm',
    '低漏电、无极性定时电容，避免用高容差电解代替')
  const ceramic=(ref,value,net,reason)=>part(ref,'capacitor',value,'Ceramic-P5.08-RL',7,3.5,
    pair(-5.08,net,'GND'),10,'陶瓷电容 '+value+' ≥16 V · 跨距 5.08 mm',reason)
  ceramic('C2','10nF','CTRL','控制端旁路，靠近 5 脚')
  ceramic('C3','100nF','5V','供电高频去耦，靠近 8 脚')
  part('C4','polar','1uF','Radial-D5-P2.00',5.4,5.4,pair(2,'5V','GND','+','−',.8,1.45),22,
    '铝电解电容 1 µF ≥16 V · 直径 5 mm · 跨距 2 mm','电源储能，1 脚为正极')
  resistor('R4',10000,'5V','RESET','保持复位脚为高，支持增配常亮按键')
  if(spec.button)part('SW1','button','HOLD','SW-NO-2P-P6.5',8.5,6,pair(6.5,'RESET','GND'),25,
    '两脚常开轻触按键 · 跨距 6.5 mm','按住时复位，红灯常亮，释放后恢复闪烁')
  const items=rows.map(({ref,name,price})=>({ref,name,count:1,price:price/100,total:price/100}))
  const cents=rows.reduce((n,r)=>n+r.price,0)
  const bom={items,unit:cents/100,batch:cents*spec.quantity/100,estimated:true}
  return {components,bom,choices:rows.map(({ref,reason},i)=>({ref,model:components[i].value,reason}))}
}

function* placements({widthMm:w,heightMm:h}){
  for(const [dx,dy] of [[0,0],[1.27,0],[-1.27,0],[0,-1.27]]){
    const x=Math.min(30,w/2)+dx,y=h/2+dy
    const left=x-12.2,right=x+12.2
    yield {U1:[x,y],J1:[Math.min(4,x-19.8),y],R1:[left,y-1.9],D1:[left,y-8.9],
      R2:[right,y-3.35],R3:[right,y+1.75],C1:[right,y+9.05],C2:[x,y+9.05],
      C3:[x,y-9.35],C4:[right,y-10.1],R4:[left,y+3.35],SW1:[left,y+10.1]}
  }
}

function locality(board){
  const pairs=[['5V','U1.8','C3.1',8],['GND','U1.1','C3.2',8],['5V','U1.8','C4.1',15],
    ['CTRL','U1.5','C2.1',10],['TIMING','U1.6','C1.1',18],['TIMING','U1.6','U1.2',16]]
  const traces=pairs.map(([net,from,to,max])=>({from,to,max,length:wireLength(board,net,from,to)}))
  return [{id:'critical',label:'去耦、控制与定时回路',ok:traces.every(r=>r.length<=r.max),
    detail:traces.map(r=>r.from+' 至 '+r.to+' '+one(r.length,2)+' / '+r.max+' mm').join('，')}]
}

export function checkTimer(board,spec,before){
  const checks=[]
  const check=(id,label,ok,detail)=>checks.push({id,label,ok:!!ok,detail})
  const {components}=board,metrics=timerMetrics(board)
  const {hz,hzMin,hzMax,lit,nominalMa,worstMa,powerMw,ra,rb,led}=metrics
  const expected=partsFor(spec,{ra,rb,led,cap:at(board,'C1').value},before)
  const pins=components.length===expected.components.length&&expected.components.every(c=>{
    const part=at(board,c.ref)
    if(!part||part.kind!==c.kind||part.value!==c.value||part.footprint!==c.footprint||
       part.pads.length!==c.pads.length||part.body.width!==c.body.width||part.body.height!==c.body.height)return false
    const eq=(relative,abs)=>one(abs.x-part.x)===one(relative.x)&&one(abs.y-part.y)===one(relative.y)
    return eq(c.body,part.body)&&c.pads.every((p,i)=>{
      const q=part.pads[i]
      return eq(p,q)&&same({...p,x:q.x,y:q.y},q)
    })
  })
  check('pins','引脚与定时网络',pins,'1 脚接地，2、6 脚共用定时节点，3 脚灌电流点灯，4 脚上拉，5 脚旁路，7 脚放电，8 脚供电。')
  check('frequency','闪烁频率与占空比',Math.abs(hz/spec.blinkHz-1)<=.03&&lit>=.4&&lit<.5&&range.includes(ra)&&range.includes(rb)&&
    spec.blinkHz>=.5&&spec.blinkHz<=10&&rb>=10000&&rb<=1500000&&ra>=2000&&ra>=rb*.07&&ra<=rb*.5,
    '目标 '+spec.blinkHz+' Hz，标称 '+one(hz)+' Hz，估计亮灯 '+one(lit*100,1)+'%。仅按电阻 ±1%、电容 ±5% 估算 '+one(hzMin)+'–'+one(hzMax)+' Hz，实物还受芯片阈值、温度、漏电和寄生影响。')
  check('led','低电平点亮与限流',worstMa<=spec.ledMaxMa&&worstMa<=4&&powerMw<=125&&range.includes(led),
    'R1 为 '+led+' Ω。按 5 V、红灯 1.8 V、输出压降 0.2 V 估计 '+one(nominalMa,2)+' mA，按 5.25 V 且忽略压降保守估计不超过 '+one(worstMa,2)+' mA。R1 最坏耗散 '+one(powerMw,2)+' mW。')
  check('cost','单板物料预算',expected.bom.unit<=spec.budgetCny,'估算 ¥'+expected.bom.unit.toFixed(2)+'，上限 ¥'+spec.budgetCny+'，不含板费、加工及运费。')
  const body=components.every(({body:b},i)=>b.x>=.54&&b.y>=.54&&b.x+b.width<=board.widthMm-.54&&b.y+b.height<=board.heightMm-.54&&
    components.slice(i+1).every(({body:r})=>b.x+b.width+1.64<=r.x||r.x+r.width+1.64<=b.x||b.y+b.height+1.64<=r.y||r.y+r.height+1.64<=b.y))
  check('body','器件安装面',body,'核对 DIP 缺口、板边、通孔封装和装配间隙。')
  const keep=!before||same(board.holes,before.holes)&&before.components.every(c=>{
    const next=at(board,c.ref)
    return next?(!c.locked||next.locked&&c.value===next.value)&&c.footprint===next.footprint&&
      c.x===next.x&&c.y===next.y&&same(c.body,next.body)&&same(c.pads,next.pads):!c.locked&&c.ref==='SW1'
  })&&before.traces.every(t=>board.traces.some(r=>same(t,r))||!t.locked&&[t.from,t.to].some(p=>!at(board,p.split('.')[0])))
  const shape=board.widthMm===spec.widthMm&&board.heightMm===spec.heightMm&&board.holes.length===4&&
    board.holes.every((p,i)=>p.id==='H'+(i+1)&&p.drill===2.7&&p.x===one(i%2?spec.widthMm-3:3)&&p.y===one(i<2?3:spec.heightMm-3))
  check('locks','约束保护',keep&&shape&&(!before||board.widthMm===before.widthMm&&board.heightMm===before.heightMm),
    '固定板框、孔位和已锁定器件及走线。R1、R2、R3、C1 的值可在锁定前调整。')
  check('zones','安装孔避让',same(board.ground,fabricationZones(board))&&clearZones(board),'安装孔周围保留无铜区。')
  return [...checks,...locality(board),...checkFab(board)]
}

export class TimerLayoutError extends Error {}

export function timerPlan(input,base,changes,profile={}){
  const before=base?.board
  const allowed=['controller','blinkHz','quantity','widthMm','heightMm','budgetCny','ledMaxMa','led','button','lockRefs','lockRoutes','unsupported']
  if(Array.isArray(input.unsupported)&&input.unsupported.length)throw new Error(input.unsupported.join('。'))
  for(const field of Object.keys(input))ask(allowed.includes(field)||(['moveHoles','moveUsb','wifi'].includes(field)&&input[field]===false),
    '独立闪灯板不能同时接入其他平台、外设或移动已固定结构。')
  ask(!base||base.spec.controller==='tlc555','主控已锁定，请新建独立闪灯板。')
  const spec={controller:'tlc555',blinkHz:1,widthMm:50,heightMm:35,budgetCny:20,quantity:100,led:true,button:false,ledMaxMa:3.5,...base?.spec,...profile}
  for(const key of Object.keys(spec))if(Object.hasOwn(input,key))spec[key]=input[key]
  ask(spec.led===true&&typeof spec.button==='boolean'&&spec.controller==='tlc555','独立闪灯板需要 TLC555 和一只红灯，不能更换平台或取消红灯。')
  ask([spec.widthMm,spec.heightMm,spec.blinkHz,spec.ledMaxMa,spec.budgetCny,spec.quantity].every(n=>Number.isFinite(n)&&n>0&&n<=1e6)&&
    Number.isInteger(spec.quantity),'请核对尺寸、频率、数量、电流或预算。')
  ask(spec.blinkHz>=.5&&spec.blinkHz<=10,'当前独立闪灯支持 0.5–10 Hz。')
  ask(spec.ledMaxMa>=.5&&spec.ledMaxMa<=4,'红灯上限须在 0.5–4 mA 内。')
  ask(!base||spec.widthMm===base.spec.widthMm&&spec.heightMm===base.spec.heightMm,'板框已锁定，修改尺寸请新建设计。')
  ask(spec.widthMm>=44&&spec.heightMm>=30&&spec.widthMm<=120&&spec.heightMm<=100&&spec.widthMm===one(spec.widthMm)&&spec.heightMm===one(spec.heightMm),
    '这组通孔定时电路支持 44–120 mm 宽、30–100 mm 高，建议 50 × 35 mm。')
  ask(!base||changes.length||!same(spec,base.spec),'这项需求已满足，没有生成重复版本。')
  ask(!at(before,'SW1')?.locked||spec.button,'SW1 已锁定，不能移除。')
  const timing=chooseTimer(spec,before)
  const selected=partsFor(spec,timing,before)
  const {components,bom}=selected
  ask(bom.unit<=spec.budgetCny,'单板预算不足，当前物料估算 ¥'+bom.unit.toFixed(2)+'。')
  let board
  try{board=anchoredLayout(spec,components,placements(spec),before,locality)}
  catch(e){throw new TimerLayoutError(e.message)}
  const checks=checkTimer(board,spec,before)
  for(const c of checks)ask(c.ok,c.label+'未通过。'+c.detail)
  if(!base)changes.push('生成 '+spec.widthMm+' × '+spec.heightMm+' mm 独立闪灯板，J1 输入稳压 5 V，不需要固件')
  for(const c of components){
    const prior=at(before,c.ref)
    if(!prior)changes.push('新增 '+c.ref+' '+c.value)
    else if(prior.value!==c.value)changes.push('调整 '+c.ref+' '+prior.value+' → '+c.value+'，保留封装、焊盘和走线')
  }
  if(base&&base.spec.blinkHz!==spec.blinkHz)changes.push('目标闪烁频率 '+base.spec.blinkHz+' → '+spec.blinkHz+' Hz')
  const removed=before?.components.filter(c=>!at(board,c.ref))??[]
  for(const c of removed)changes.push('移除 '+c.ref+' '+c.value)
  if(!changes.length)changes.push('更新需求，保留电路')
  const selection={reason:'对 E24 电阻与 3 种聚酯薄膜电容组合计算频率。'+timing.choices.length+' 组满足预算、锁定条件、亮灯比例和 3% 标称频差目标。取标称 '+one(timing.actual)+' Hz，按物料容差另算范围。',
    choices:selected.choices,alternatives:timing.choices.slice(1,4).map(t=>({
      models:'R2 '+label(t.ra)+' / R3 '+label(t.rb)+' / C1 '+t.cap,unit:partsFor(spec,{...t,led:timing.led},before).bom.unit,
      reason:'标称 '+one(t.actual)+' Hz，亮灯 '+one(t.duty*100,1)+'%' }))}
  return {spec,title:'独立红灯闪烁板 · '+spec.blinkHz+' Hz',selection,checks,bom,board,changes,
    delta:base?+((bom.unit-base.bom.unit).toFixed(2)):0,removed:removed.length?{component:removed[0],components:removed,
      traces:before.traces.filter(t=>!board.traces.some(n=>n.id===t.id))}:null}
}
