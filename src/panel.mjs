import {isDeepStrictEqual as same} from 'node:util'
import {anchoredLayout,clearZones,fabricationZones} from './layout.mjs'
import {assemblyGraphics} from './eda/artwork.mjs'
import {checkFab} from './fab.mjs'
import {sourceFor} from './sourcing.mjs'
import {kLabel,kValue} from './threshold.mjs'
import {colors,describeChannels,contactGraph} from '../web/keys.js'

const at=(board,ref)=>board?.components.find(c=>c.ref===ref)
const ask=(ok,message)=>{if(!ok)throw new Error(message)}
const round=n=>+n.toFixed(3)
const e24=[1.5,1.6,1.8,2,2.2,2.4,2.7,3,3.3,3.6,3.9,4.3,4.7,5.1,5.6,6.2,6.8,7.5,8.2,9.1,10,11,12]
const peak=k=>5.25/(k*.99)
const Vf={red:1.70,green:1.90,yellow:1.85}
const choose=ma=>e24.find(k=>peak(k)<=ma)
export class PanelLayoutError extends Error {}

// 每行可以是一个触点、串联、并联或常亮。按键为 B3F-6020，从顶面看 2 在左、1 在右。
function partsFor(spec,prior){
  const components=[],items=[],choices=[],anchors={}
  let cents=0
  const pair=(pitch,left,right,reverse=false,drill=1,diameter=1.75)=>{
    const pad=(n,net,x)=>({number:String(n),name:String(n),net,x,y:0,drill,diameter})
    const a=pad(reverse?2:1,left,-pitch/2),b=pad(reverse?1:2,right,pitch/2)
    return reverse?[b,a]:[a,b]
  }
  function part(ref,kind,value,footprint,w,h,pads,x,y,price,reason,lane=0,locked=true){
    const component={ref,kind,value,footprint,x:0,y:0,locked:at(prior,ref)?.locked??locked,
      feature:'panel',lane,body:{x:-w/2,y:-h/2,width:w,height:h},pads}
    component.source=sourceFor(component)
    anchors[ref]=[round(x),round(y)]
    components.push(component)
    cents+=price
    const {mpn,fit}=component.source
    items.push({ref,name:mpn+' · '+fit,count:1,price:price/100,total:price/100})
    choices.push({ref,model:value,reason})
  }
  const power=pair(2.54,'5V','GND',false,1.02)
  for(const p of power){p.name=p.net;p.y=p.x;p.x=0}
  part('J1','power','DC 5V','PinHeader-1x02-P2.54',2.54,5.08,power,9.75,7.85,12,'输入稳压 5 V，1 脚为正，2 脚接地')
  part('C1','capacitor','100nF','Ceramic-P5.00',7,3.5,pair(5,'5V','GND'),18.2,7.85,10,'电源入口旁路，X7R，5 mm 引脚间距')
  const lanes=describeChannels(spec.channels)
  for(const {id:i,mode,color,keys,count,name} of lanes){
    const gate=count?'KEY'+i:'5V',anode='A'+i
    const y=20+(i-1)*13,rx=spec.widthMm-19.5
    // 直通常亮支路省去触点和下拉，每个发光二极管的正极均有独立的限流电阻。
    for(const [j,ref] of keys.entries()){
      const series=mode.startsWith('all')
      const left=series&&j?'S'+i+'_'+j:'5V',right=series&&j<count-1?'S'+i+'_'+(j+1):gate
      part(ref,'button','B3F-6020','SW-6x6-P5.00',7.8,6.6,pair(5,left,right,true,1.05,1.90),
        9.75+j*12.7,y,115,name+'，常开轻触，松开复位',i)
    }
    const max=spec.channelMa[i-1],r=choose(max)
    part('R'+i,'resistor',kLabel(r),'Axial-P7.62',9.6,2.8,pair(7.62,gate,anode),rx,y-(count?3.15:0),
      6,'D'+i+' 独立限流，按 5.25 V、电阻 −1% 且忽略灯压降计算 ≤ '+peak(r).toFixed(3)+' mA',i,false)
    if(count)part('R'+(10+i),'resistor','4K3','Axial-P7.62',9.6,2.8,pair(7.62,gate,'GND'),rx,y+3.15,
      6,'释放后拉低 '+gate+'，导通时为整组触点提供约 1.16 mA 电阻负载',i)
    const led=pair(2.54,anode,'GND',true)
    led[0].name='K'
    led[1].name='A'
    part('D'+i,'led',color.toUpperCase(),'LED-D3-P2.54',4.5,4,led,spec.widthMm-7.5,y,
      color==='red'?48:56,name+'，平边朝 1 脚阴极，2 脚接 '+anode,i,false)
  }
  return {components,anchors,choices,bom:{items,unit:cents/100,batch:cents*spec.quantity/100,estimated:true}}
}

export function panelMetrics(board,spec){
  const rows=describeChannels(spec.channels).map(lane=>{
    const {id,color,count}=lane
    const limit=spec.channelMa[id-1],r=kValue(at(board,'R'+id).value)
    const load=count?kValue(at(board,'R'+(10+id)).value):null
    const ma=(5-Vf[color])/r,upper=peak(r)
    const peakMa=upper+(count?peak(load):0)
    const mw=Math.max(upper,count?peak(load):0)*5.25
    const valid=r===choose(limit)&&upper<=limit&&mw<125&&(!count||load===4.3&&4.75/(load*1.01)>1&&peakMa<50)
    return {...lane,limit,r,ma,upper,peakMa,mw,valid}
  })
  return {rows,peakMa:rows.reduce((s,row)=>s+row.peakMa,0),switches:rows.flatMap(row=>row.keys)}
}

// 用实际接点闭包核对全部输入向量，独立于分支生成逻辑。任何一路偷亮、断路、跨路或短路都报告按键组合。
export function panelLogic(board,spec,{table=false}={}){
  const rows=describeChannels(spec.channels)
  const keys=rows.flatMap(r=>r.keys),expected=rows.map(r=>'D'+r.id)
  const physical=kind=>board.components.filter(c=>c.kind===kind).map(c=>c.ref).sort()
  ask(keys.length<=10&&same([...keys].sort(),physical('button'))&&same(expected,physical('led')),'按键或灯的数量与通道定义不符')
  const states=2**keys.length,graph=contactGraph(board),records=[]
  for(let mask=0;mask<states;mask++){
    const pressed=new Set(keys.filter((_,i)=>(mask&(1<<i))!==0))
    const {lit,short}=graph(pressed)
    const wanted=rows.filter(r=>r.mode==='on'||(r.mode.startsWith('any')?r.keys.some(k=>pressed.has(k)):r.keys.every(k=>pressed.has(k)))).map(r=>'D'+r.id)
    if(short||!same(lit,wanted))return {ok:false,states,detail:([...pressed].join('、')||'全松开')+
      (short?' 存在短路或绕过限流':' 期望 '+(wanted.join('、')||'全灭')+'，实际 '+(lit.join('、')||'全灭'))}
    if(table)records.push([...keys.map(k=>Number(pressed.has(k))),...expected.map(d=>Number(lit.includes(d)))])
  }
  return {ok:true,states,detail:'按实际焊盘网络逐一核对 '+states+' 种按键组合，灯色、开关与支路对应。',keys,leds:expected,records}
}

export function panelFiles(v){
  if(v.spec.controller!=='panel')return {}
  const {ok,detail,keys,leds,records}=panelLogic(v.board,v.spec,{table:true})
  ask(ok,detail)
  return {'truth-table.csv':'\ufeff'+[[...keys,...leds],...records].map(row=>row.join(',')).join('\r\n')+'\r\n'}
}

export function checkPanel(board,spec,before){
  const checks=[]
  const check=(id,label,ok,detail)=>checks.push({id,label,ok:!!ok,detail})
  const {components,anchors,bom}=partsFor(spec,before)
  const pins=components.length===board.components.length&&components.every(c=>{
    const actual=at(board,c.ref)
    if(!actual)return false
    const [x,y]=anchors[c.ref],shift=p=>({...p,x:round(p.x+x),y:round(p.y+y)})
    return (!c.locked||actual.locked)&&same(actual,{...c,x,y,locked:actual.locked,body:shift(c.body),pads:c.pads.map(shift)})
  })
  check('pins','通道引脚与极性',pins,'核对 J1、C1、每颗按键、独立限流、下拉和灯色。D 的 1 脚 K 接地。')
  try{
    const logic=panelLogic(board,spec)
    check('logic','逐一核对按键组合',logic.ok,logic.detail)
  }catch(e){check('logic','逐一核对按键组合',false,e.message)}
  try{
    const m=panelMetrics(board,spec)
    check('led','各路限流与最坏电流',m.rows.every(r=>r.valid)&&m.peakMa<35,
      m.rows.map(r=>'D'+r.id+' ≤ '+r.upper.toFixed(2)+' mA').join('，')+'。含下拉的稳态合计 ≤ '+m.peakMa.toFixed(2)+' mA。')
  }catch(e){check('led','各路限流与最坏电流',false,e.message)}
  const keys=board.components.filter(c=>c.kind==='button')
  const pitch=keys.every((a,i)=>keys.slice(i+1).every(b=>Math.hypot(a.x-b.x,a.y-b.y)>=12.699))
  const legend=assemblyGraphics(board)
  check('body','按键间距与装配标注',pins&&pitch&&board.components.every(c=>legend.get(c.ref)?.label),
    '按键中心距至少 12.7 mm，按键两脚相距 5.00 mm，逐位号检查丝印。')
  check('cost','单板物料预算',bom.unit<=spec.budgetCny,'单板估算 ¥'+bom.unit.toFixed(2)+'，上限 ¥'+spec.budgetCny+'。不含板费、加工和运费。')
  const shape=board.widthMm===spec.widthMm&&board.heightMm===spec.heightMm&&board.holes.length===4&&board.holes.every((p,i)=>
    p.id==='H'+(i+1)&&p.drill===2.7&&p.x===round(i%2?spec.widthMm-3:3)&&p.y===round(i<2?3:spec.heightMm-3))
  check('locks','保持父版布局和走线',shape&&(!before||same(board.holes,before.holes)&&before.components.every(c=>{
    const p=at(board,c.ref)
    return p&&p.x===c.x&&p.y===c.y&&p.footprint===c.footprint&&same(p.pads,c.pads)&&(!c.locked||same(p,c))
  })&&before.traces.every(t=>board.traces.some(p=>same(p,t)))),'已有板框、安装孔、器件位置、焊盘与全部走线保持不变。')
  check('zones','安装孔避让',same(board.ground,fabricationZones(board))&&clearZones(board),'四角安装孔保留禁铺区。')
  return [...checks,...checkFab(board)]
}

const minSize=lanes=>({w:41+13*Math.max(0,...lanes.map(l=>l.count-1)),h:29+13*(lanes.length-1)})
export function panelSizes(input,compact){
  const lanes=describeChannels(Array.isArray(input.channels)?input.channels:[])
  const {w,h}=minSize(lanes)
  const nominal=[Math.max(50,w),Math.max(35,h+(lanes.length<6?13:0))]
  return [...(compact?[[w,h]]:[]),nominal,[Math.max(72,w),Math.max(72,nominal[1])],[100,95],[120,100]]
}

export function panelPlan(input,base,changes,profile={}){
  if(input.unsupported?.length)throw new Error(input.unsupported.join('。'))
  ask(!base||base.spec.controller==='panel','平台已锁定。请新建独立按键灯板。')
  const before=base?.board
  const spec={controller:'panel',widthMm:55,heightMm:55,budgetCny:30,quantity:100,ledMaxMa:3,channels:[],channelMa:[],
    ...structuredClone(base?.spec),...profile}
  const editable=['widthMm','heightMm','budgetCny','quantity']
  for(const [k,v] of Object.entries(input)){
    if(editable.includes(k))spec[k]=v
    else ask(['channels','channelIndex','panelColor','ledMaxMa','lockRefs','lockRoutes','unsupported'].includes(k)||
      k==='controller'&&v==='panel'||['moveUsb','moveHoles','wifi'].includes(k)&&v===false,'按键灯板采用稳压 5 V 供电，仅支持独立、同时、任选和常亮通道。')
  }
  ask(!base||spec.widthMm===base.spec.widthMm&&spec.heightMm===base.spec.heightMm,'板框已锁定，修改尺寸请新建设计。')
  ask(editable.every(k=>Number.isFinite(spec[k])&&spec[k]>0&&spec[k]<=1e6)&&Number.isInteger(spec.quantity),'请核对数量、板框与单板物料预算。')
  const {channels,channelIndex,panelColor,ledMaxMa}=input
  if(channels!==undefined){
    ask(Array.isArray(channels)&&channels.length&&channels.length+spec.channels.length<=6,'按键灯板支持 1–6 路。')
    spec.channels.push(...channels)
    spec.channelMa.push(...channels.map(()=>ledMaxMa??spec.ledMaxMa))
  }
  if(channelIndex!==undefined){
    ask(base&&!channels&&Number.isInteger(channelIndex)&&channelIndex>0&&channelIndex<=spec.channels.length,'请指定父版已有的一路，单独改灯色或电流上限。')
    ask(ledMaxMa!==undefined||panelColor!==undefined,'请说明此路新的灯色或电流上限。')
    if(panelColor!==undefined){
      ask(Object.hasOwn(colors,panelColor),'灯色支持红、黄或绿。')
      spec.channels[channelIndex-1]=panelColor+'/'+spec.channels[channelIndex-1].split('/')[1]
    }
    if(ledMaxMa!==undefined)spec.channelMa[channelIndex-1]=ledMaxMa
  }else{
    ask(panelColor===undefined,'修改灯色需要指明第几路。')
    if(ledMaxMa!==undefined&&(!base||!channels)){
      spec.ledMaxMa=ledMaxMa
      spec.channelMa.fill(ledMaxMa)
    }
  }
  ask(spec.channelMa.every(ma=>Number.isFinite(ma)&&ma>=.5&&ma<=4),'每路 LED 电流上限支持 0.5–4 mA。')
  const lanes=describeChannels(spec.channels),n=lanes.reduce((s,c)=>s+c.count,0)
  ask(n>=1&&n<=10,'每板支持 1–10 颗按键。常亮灯须与按键通道一起使用。')
  ask(!base||changes.length||!same(spec,base.spec),'这项需求已满足，没有生成重复版本。')
  const {w,h}=minSize(lanes)
  if(spec.widthMm<w||spec.heightMm<h||spec.widthMm>120||spec.heightMm>100||
    spec.widthMm!==round(spec.widthMm)||spec.heightMm!==round(spec.heightMm))
    throw new PanelLayoutError('按键排布至少需要 '+w+' × '+h+' mm，最大 120 × 100 mm。'+(base?'原板框已锁定，请新建更大的板。':''))
  const {components,anchors,choices,bom}=partsFor(spec,before)
  ask(bom.unit<=spec.budgetCny,'单板物料预算不足，当前估算 ¥'+bom.unit.toFixed(2)+'。')
  for(const c of components){
    const old=at(before,c.ref)
    ask(!old?.locked||old.value===c.value,c.ref+' 的型号已锁定，不能替换。')
  }
  let board
  try{board=anchoredLayout(spec,components,[anchors],before,()=>[])}
  catch(e){throw new PanelLayoutError(e.message)}
  const checks=checkPanel(board,spec,before)
  for(const c of checks)ask(c.ok,c.label+'未通过。'+c.detail)
  if(!base)changes.push('生成 '+spec.widthMm+' × '+spec.heightMm+' mm 按键灯板。J1 接稳压 5 V，无需固件')
  for(const l of lanes.slice(base?.spec.channels.length??0))
    changes.push('新增第 '+l.id+' 路 '+l.name+'，'+(l.keys.length?l.keys.join('、')+' 控制 ':'')+'D'+l.id)
  if(before)for(const c of components){
    const old=at(before,c.ref)
    if(old&&old.value!==c.value)changes.push(c.ref+' 从 '+old.value+' 改为 '+c.value+'，保留焊盘与原有铜线')
  }
  if(!changes.length)changes.push('更新参数，保留原电路')
  const free=spec.heightMm>=h+13&&lanes.length<6&&n<10
  const reason=n+' 个常开触点，'+lanes.length+' 路独立限流。'+lanes.map(l=>'D'+l.id+' '+l.name).join('，')+'。'+
    '按接点实际连接复核 '+2**n+' 种状态。'+(free?'下方空间可容纳下一行独立按键灯。':'')
  return {spec,title:lanes.length+' 路按键灯 · '+n+' 键',selection:{reason,choices,alternatives:[]},checks,bom,board,changes,
    delta:base?round(bom.unit-base.bom.unit):0,removed:null}
}
