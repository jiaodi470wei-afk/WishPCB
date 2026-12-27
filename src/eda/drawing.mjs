import {coreSheet} from '../auto/sheet.mjs'
import {stmSheet} from '../stm32/sheet.mjs'
import {id} from './records.mjs'
import {features,modules} from '../catalog.mjs'
import {instrumentSheet} from './instrument-sheet.mjs'
import {panelSheet} from './panel-sheet.mjs'
import {comparatorSheet} from './comparator-sheet.mjs'
import {timerMetrics} from '../timer.mjs'

// 图页坐标正向朝上，每格为 0.01 英寸。每一组导线从真实引脚坐标开始。
// 同一个连通分支只挂一个 NET 属性，在不同功能区之间用同名网络连接。
const ink='#16354E',accent='#00766E',muted='#476479',rule='#99B1BD',signal='#176744'
const base={locked:false,zIndex:1,yAxisDirection:'up'}
const stroke={fillColor:'',fillStyle:null,strokeColor:rule,strokeWidth:1,strokeStyle:null}
const txt={...base,rotation:0,fillColor:null,fontFamily:null,strikeout:false,underline:false,italic:false}
const small=(s,n=24)=>String(s).length>n?String(s).slice(0,n-1)+'…':String(s)

export function drawSheet(sheet,board,parts,layouts,attribute){
  const placed=new Map(),pins=new Map(),wired=new Set(),wireNodes=new Map()
  let index=0
  const insert=(kind,obj)=>sheet.add(kind,id('sheet',kind,++index),obj)
  const text=(x,y,value,size=12,color=ink,strong=false,align='LEFT_MIDDLE')=>
    insert('TEXT',{...txt,x,y,value:String(value),fontSize:size,color,fontWeight:strong,align})
  function pen(points,color=rule,width=1){
    insert('POLY',{...base,...stroke,closed:false,points:points.map(([x,y])=>({x,y})),strokeColor:color,strokeWidth:width})
  }
  function frame(left,top,right,bottom,bold=false){
    insert('RECT',{...base,...stroke,dotX1:left,dotY1:top,dotX2:right,dotY2:bottom,
      radiusX:0,radiusY:0,rotation:0,strokeColor:bold?ink:rule,strokeWidth:bold?1.35:.8})
  }
  function title(number,x,y,name,tail=''){
    text(x,y,String(number).padStart(2,'0'),14,accent,true)
    pen([[x+26,y-7],[x+26,y+7]],accent,1.6)
    text(x+38,y,name,14,ink,true)
    if(tail)text(986,y,tail,10,muted,false,'RIGHT_MIDDLE')
  }
  function complete(){
    if(placed.size!==parts.length||[...pins.values()].some(p=>p.net&&!wired.has(p.key)))
      throw new Error('原理图存在未放置的器件或未连接的引脚')
    return placed
  }
  // 专业版默认的电气栅格为 50 mil，页面装饰和文字不受这一限制。
  const snap=n=>Math.round(n/5)*5
  function put(ref,x,y){
    x=snap(x)
    y=snap(y)
    const layout=layouts.get(ref)
    if(!layout||placed.has(ref))throw new Error('原理图位号无效或重复 '+ref)
    placed.set(ref,{x,y})
    for(const p of layout.pins){
      const key=ref+'.'+p.number
      pins.set(key,{...p,key,at:[x+p.x,y+p.y]})
    }
  }
  const pin=key=>{
    const p=pins.get(key)
    if(!p)throw new Error('未找到图页引脚 '+key)
    return p
  }
  function connect(key,paths,label){
    const p=pin(key),net=p.net
    if(!net)throw new Error('未分配网络 '+key)
    const chain=sheet.add('WIRE',id('wire',p.pinId),{locked:false,zIndex:2})
    const lines=[]
    let i=0
    for(const points of paths){
      const path=points.map(pt=>{
        if(typeof pt!=='string')return pt.map(snap)
        const q=pin(pt)
        if(q.net!==net||wired.has(pt))throw new Error('原理图网络冲突 '+pt+' '+net)
        wired.add(pt)
        return q.at
      })
      for(let k=1;k<path.length;k++){
        const [startX,startY]=path[k-1],[endX,endY]=path[k]
        if(startX===endX&&startY===endY)continue
        if(startX!==endX&&startY!==endY)throw new Error('原理图导线需要正交 '+net)
        for(const pos of [path[k-1],path[k]]){
          const a=pos.join(',')
          if(wireNodes.has(a)&&wireNodes.get(a)!==net)throw new Error('图页导线交点冲突 '+net)
          wireNodes.set(a,net)
        }
        sheet.add('LINE',id(chain,'segment',i++),{...stroke,yAxisDirection:'up',lineGroup:chain,
          startX,startY,endX,endY,strokeColor:signal,strokeWidth:1.25})
        lines.push([path[k-1],path[k]])
      }
    }
    if(!lines.length||!wired.has(key))throw new Error('空导线 '+key)
    const reached=new Set([p.at.join(',')])
    for(let step=0;step<lines.length;step++)for(const [a,b] of lines){
      if(reached.has(a.join(','))||reached.has(b.join(','))){reached.add(a.join(','));reached.add(b.join(','))}
    }
    if(lines.some(([a,b])=>!reached.has(a.join(','))||!reached.has(b.join(','))))throw new Error('分支悬空 '+key)
    const [x,y,align='CENTER_BOTTOM']=label
    attribute(sheet,chain,'NET',net,{x,y,align,fontSize:10,color:'#12549D'})
  }
  function tag(key,length=65){
    const p=pin(key)
    if(!p.net)return
    const [a,y]=p.at,x=a+p.side*length
    connect(key,[[key,[x,y]]],[x-p.side*3,y,p.side>0?'RIGHT_BOTTOM':'LEFT_BOTTOM'])
  }
  function earth(x,y){
    x=snap(x)
    y=snap(y)
    for(const [i,r] of [10,6,2].entries())pen([[x-r,y-i*3.4],[x+r,y-i*3.4]],signal,1.65)
  }
  function pinTable(c,x,y){
    const used=c.pads.filter(p=>p.net&&!['3V3','GND','5V'].includes(p.net))
    for(const [i,p] of used.entries()){
      const level=y-i*19
      text(x,level,p.name,11,muted,true)
      text(x+97,level,p.net,11,ink)
      text(x+234,level,'PIN  '+String(p.number).padStart(2,'0'),10,muted)
    }
  }

  const headers=parts.filter(p=>p.kind==='header')
  const host=parts.find(p=>['controller','upstream'].includes(p.kind))
  const passive=host?.kind==='upstream'
  const indicator=parts.find(c=>c.kind==='led')
  const button=parts.find(c=>c.kind==='button')
  if(parts[0].feature==='core'){
    coreSheet(board,{put,tag,pin,connect,pen,frame,text,earth,ink,muted,accent})
    return complete()
  }
  if(parts[0].feature==='stm32'){
    stmSheet(board,{put,tag,pin,connect,pen,frame,text,earth,ink,muted,accent})
    return complete()
  }
  if(parts[0].feature==='instrument'){
    instrumentSheet(board,{put,tag,pin,connect,pen,frame,text,earth,ink,muted,accent})
    return complete()
  }
  if(parts[0].feature==='panel'){
    panelSheet(board,{put,connect,pen,frame,text,earth,ink,muted,accent})
    return complete()
  }
  if(parts[0].kind==='comparator'){
    comparatorSheet(board,{put,tag,connect,title,pen,frame,text,earth,ink,muted,accent})
    return complete()
  }
  if(parts[0].kind==='timer'){
    const osc=timerMetrics(board)
    frame(0,690,1020,0,true)
    pen([[0,622],[1020,622]],ink,1.2)
    pen([[0,50],[1020,50]],ink,1.15)
    pen([[438,622],[438,50]])
    pen([[0,410],[1020,410]])
    pen([[438,205],[1020,205]])
    text(23,656,'WISHPCB',23,accent,true)
    pen([[163,640],[163,672]])
    text(183,656,'独立红灯闪烁板    /    '+osc.hz.toFixed(3)+' Hz',19,ink,true)
    text(992,656,'SCHEMATIC     /     TLC555CP',13,muted,true,'RIGHT_MIDDLE')
    text(23,25,board.widthMm+' × '+board.heightMm+' mm     /     2 LAYERS     /     THT',11,muted)
    text(408,25,'J1 输入稳压 5 V     ·     1 脚为正，禁止反接',11,muted)
    text(990,25,'SHEET     01   /   01',11,muted,true,'RIGHT_MIDDLE')
    title(1,24,593,'电源输入与旁路')
    put('J1',365,505)
    put('C3',70,505)
    put('C4',185,505)
    connect('J1.1',[['J1.1',[275,515],[275,565],[185,565],[70,565],'C3.1'],[[185,565],'C4.1']],[262,565,'RIGHT_BOTTOM'])
    connect('J1.2',[['J1.2',[275,495],[275,445],[185,445],[70,445],'C3.2'],[[185,445],'C4.2'],[[185,445],[185,430]]],[265,445,'RIGHT_BOTTOM'])
    earth(185,430)
    title(2,462,593,'充放电与定时','RA    /    RB    /    CT')
    put('R2',590,525)
    put('R3',785,525)
    put('C1',915,475)
    connect('R2.1',[[[470,525],'R2.1']],[475,525,'LEFT_BOTTOM'])
    connect('R2.2',[['R2.2','R3.1']],[688,525])
    connect('R3.2',[['R3.2',[915,525],'C1.1']],[870,525])
    connect('C1.2',[['C1.2',[915,425]]],[905,425,'RIGHT_BOTTOM'])
    earth(915,425)
    text(470,477,'f ≈ 1 / [ ln(2) × (R2 + 2 × R3) × C1 ]',13,ink,true)
    text(470,446,'C1 选用薄膜电容，靠近 2、6 脚的公共节点。',11,muted)
    title(3,24,382,'定时器与输出')
    put('U1',220,245)
    for(const n of [4,5,8,7,3])tag('U1.'+n,95)
    connect('U1.6',[['U1.6',[330,275],[330,245],'U1.2'],[[330,245],[400,245]]],[395,245,'RIGHT_BOTTOM'])
    connect('U1.1',[['U1.1',[85,185],[85,155]]],[91,185,'LEFT_BOTTOM'])
    earth(85,155)
    pen([[24,127],[413,127]])
    text(25,104,'标称亮灯 '+(osc.lit*100).toFixed(1)+'%     /     每周期 '+(1000/osc.hz).toFixed(1)+' ms',13,accent,true)
    text(25,76,'按 RC 容差估算 '+osc.hzMin.toFixed(3)+' – '+osc.hzMax.toFixed(3)+' Hz，需实测校准。',11,muted)
    title(4,462,382,'复位与控制端',button?'按住常亮，松开恢复闪烁':'RESET 上拉保持运行')
    put('R4',590,315)
    put('C2',815,240)
    connect('R4.1',[[[470,315],'R4.1']],[475,315,'LEFT_BOTTOM'])
    if(button){
      put('SW1',815,315)
      connect('R4.2',[['R4.2','SW1.1']],[705,315])
    }else connect('R4.2',[['R4.2',[775,315]]],[770,315,'RIGHT_BOTTOM'])
    connect('C2.1',[[[470,240],'C2.1']],[475,240,'LEFT_BOTTOM'])
    const paths=[['C2.2',[945,240],[945,220]]]
    if(button)paths.push(['SW1.2',[945,315],[945,240]])
    connect('C2.2',paths,[940,240,'RIGHT_BOTTOM'])
    earth(945,220)
    title(5,462,177,'限流与指示','OUT 为低电平时亮灯')
    put('R1',590,105)
    put('D1',815,105)
    connect('R1.1',[[[470,105],'R1.1']],[475,105,'LEFT_BOTTOM'])
    connect('R1.2',[['R1.2','D1.2']],[705,105])
    connect('D1.1',[['D1.1',[970,105]]],[965,105,'RIGHT_BOTTOM'])
    return complete()
  }
  const ambient=parts.some(c=>c.kind==='photoresistor')
  const probe=parts.some(c=>c.kind==='thermometer')
  const pullups=parts.some(c=>c.feature==='pullups')
  const groups=[]
  if(indicator||button)groups.push({type:'controls',height:indicator&&button?220:165})
  if(ambient)groups.push({type:'adc',height:280})
  if(probe)groups.push({type:'thermometer',height:300})
  if(pullups)groups.push({type:'pullups',height:254})
  if(headers.length)groups.push({type:'ports',height:55+Math.ceil(headers.length/3)*165})
  const area=Math.max(420,groups.reduce((s,g)=>s+g.height,0))
  const top=area+50, mid=395
  const functions=headers.flatMap(c=>c.features??[]).map(k=>features[k])
  const screen=functions.length>3||groups.length>2?'I²C × '+headers.length:functions.join('  ·  ')
  const heading=[probe&&'板载测温',ambient&&'明暗采样',indicator&&'指示灯',button&&'按键',headers.length&&screen].filter(Boolean).join('  ·  ')
  frame(0,top+68,1020,0,true)
  pen([[0,top],[1020,top]],ink,1.2)
  pen([[0,50],[1020,50]],ink,1.1)
  text(23,top+34,'WISHPCB',23,accent,true)
  pen([[163,top+19],[163,top+49]],rule)
  text(183,top+34,heading,19,ink,true)
  text(992,top+34,'SCHEMATIC     /     '+(passive?'I²C':host.value.includes('ESP32')?'ESP32-C3':'RP2040'),13,muted,true,'RIGHT_MIDDLE')
  text(23,25,board.widthMm+' × '+board.heightMm+' mm     /     2 LAYERS     /     THT',11,muted)
  text(412,25,'同名网络标签相连     ·     × 为未用引脚',11,muted)
  text(992,25,'SHEET     01   /   01',11,muted,true,'RIGHT_MIDDLE')
  pen([[mid,top],[mid,50]],rule,1.06)
  title(1,24,top-28,passive?'主机接口与接线':'主控与供电')
  put(host.ref,194,top-(passive?124:174))
  for(const p of host.pads)tag(host.ref+'.'+p.number,passive?76:71)
  const split=top-(passive?202:290)
  pen([[24,split],[368,split]],rule,.8)
  if(passive){
    text(25,split-26,'外部主机提供 3.3 V 与公共地',13,accent,true)
    text(25,split-53,'1  GND       2  3V3       3  SDA       4  SCL',12,ink)
    text(25,split-87,'模块按信号接线，不直接对插。',11,muted)
    text(25,split-109,pullups?'已装 R6、R7 时，断开外部上拉。':'请检查各模块上拉电阻的并联值。',11,muted)
    text(25,split-131,'上拉至 3.3 V，建议总线 100 kHz。',11,muted)
  }else{
    text(25,split-23,'USB-C  5 V     /     逻辑电平  3.3 V',12,accent,true)
    pinTable(host,25,split-52)
    // 随功能数量排版。利用较长图幅的空白给出实际测点和接线条件。
    const mapRows=host.pads.filter(p=>p.net&&!['3V3','GND','5V'].includes(p.net)).length
    let next=split-57-19*mapRows
    function notes(title,rows){
      const space=45+22*rows.length
      if(!rows.length||next-space<55)return false
      pen([[24,next],[368,next]],rule,.8)
      text(25,next-23,title,12,accent,true)
      for(const [j,[ref,desc]] of rows.entries()){
        text(25,next-49-j*22,ref,11,muted,true)
        text(123,next-49-j*22,desc,11,ink)
      }
      next-=space+10
      return true
    }
    const checks=[
      ['U1.2','公共地   /   测量参考端'],
      ...(host.pads.some(p=>p.net==='3V3')?[['U1.3','3.3 V   /   外设供电']]:[]),
      ...(probe?[['U2.2','DQ   /   总线空闲时为高电平']]:[]),
      ...(ambient?[['C1.1','ADC   /   光照增强时电压升高']]:[]),
      ...(indicator?[['D1.2','LED 阳极   /   输出高电平点亮']]:[]),
      ...(button?[['SW1.1','KEY   /   按下时为低电平']]:[])]
    const added=notes('上电检查与测点',checks)
    if(headers.length&&area>=600)notes('外接模块与地址设置',[
      ...headers.map(c=>[c.ref+'  ·  '+c.value,c.address+'    '+(c.value==='MPU6050'&&c.address==='0x69'?'AD0 接高':modules[c.value].setting)]),
      ['SDA / SCL','总线仅保留一组 4.7 kΩ 上拉至 3.3 V'],
      ['接口线序','按信号逐一接线，勿按排针顺序对插']])
    if(!added&&ambient&&next>92)text(25,88,'明暗判定阈值需按使用环境标定。',11,muted)
  }

  let cursor=top
  for(const [i,group] of groups.entries()){
    const gap=(area-groups.reduce((n,r)=>n+r.height,0))/groups.length
    const h=group.height+gap
    const offset=cursor-gap/2
    if(i)pen([[mid,cursor],[1020,cursor]],rule,.85)
    if(group.type==='controls'){
      title(i+2,420,cursor-28,[indicator&&'红灯限流',button&&'按键输入'].filter(Boolean).join('与'),button?'低电平按下   /   内部上拉':'GPIO')
      const y=snap(offset-95),k=y-(indicator?75:0)
      const g=930
      if(indicator){
        put('R1',603,y)
        put(indicator.ref,807,y)
        connect('R1.1',[[[438,y],'R1.1']],[441,y,'LEFT_BOTTOM'])
        connect('R1.2',[['R1.2','D1.2']],[702,y])
      }
      if(button){
        put('SW1',603,k)
        connect('SW1.1',[[[438,k],'SW1.1']],[441,k,'LEFT_BOTTOM'])
      }
      const paths=[]
      if(indicator)paths.push(['D1.1',[g,y]])
      if(button)paths.push(['SW1.2',[g,k]])
      const end=(button?k:y)-25
      paths.push([[g,y],...(button&&indicator?[[g,k]]:[]),[g,end]])
      connect(indicator?'D1.1':'SW1.2',paths,[g-5,y,'RIGHT_BOTTOM'])
      earth(g,end)
    }
    if(group.type==='adc'){
      title(i+2,420,cursor-28,'光敏分压与输入滤波','ADC    /    '+host.pads.find(p=>p.net==='LIGHT_ADC').name)
      const y=snap(offset-105),z=y-65,ret=y-130
      put('R2',535,y)
      put('R3',680,y)
      put('R4',795,z)
      put('C1',915,z)
      connect('R2.1',[[[438,y],'R2.1']],[441,y,'LEFT_BOTTOM'])
      connect('R2.2',[['R2.2','R3.1']],[608,y])
      connect('R3.2',[['R3.2',[795,y],[915,y],[975,y]],[[795,y],'R4.1'],[[915,y],'C1.1']],[970,y,'RIGHT_BOTTOM'])
      connect('R4.2',[['R4.2',[795,ret],[915,ret],'C1.2'],[[795,ret],[795,ret-15]]],[850,ret])
      earth(795,ret-15)
      text(438,z-1,'光照增强时，采样电压升高。',11,muted)
      text(438,z-23,'R3 限制强光输入，C1 滤除高频干扰。',11,muted)
    }
    if(group.type==='thermometer'){
      const gpio=host.pads.find(p=>p.net==='ONEWIRE').name
      title(i+2,420,cursor-28,'板载数字测温','1-WIRE    /    '+gpio)
      const y=snap(offset-169)
      put('U2',920,y)
      put('R5',690,y+40)
      put('C2',545,y)
      connect('U2.3',[[[445,y+80],[545,y+80],[690,y+80],'U2.3'],[[545,y+80],'C2.1'],[[690,y+80],'R5.1']],[450,y+80,'LEFT_BOTTOM'])
      connect('U2.2',[['R5.2','U2.2']],[803,y])
      connect('U2.1',[['U2.1',[545,y-80],'C2.2'],[[545,y-80],[545,y-100]]],[780,y-80])
      earth(545,y-100)
      text(633,y-30,'DQ 上拉至 3.3 V',11,accent,true)
      text(633,y-52,'三脚独立供电',11,muted)
    }
    if(group.type==='pullups'){
      title(i+2,420,cursor-28,'总线上拉与排针旁路','I²C    /    3V3')
      const y=snap(offset-75),end=y-110
      put('C3',535,y-55)
      put('R6',710,y-55)
      put('R7',895,y-55)
      connect('C3.1',[[[440,y],[535,y],[710,y],[895,y],'R7.1'],[[535,y],'C3.1'],[[710,y],'R6.1']],[445,y,'LEFT_BOTTOM'])
      connect('C3.2',[['C3.2',[535,end],[465,end]],[[535,end],[535,end-10]]],[470,end,'LEFT_BOTTOM'])
      earth(535,end-10)
      connect('R6.2',[['R6.2',[710,end],[790,end]]],[785,end,'RIGHT_BOTTOM'])
      connect('R7.2',[['R7.2',[895,end],[975,end]]],[970,end,'RIGHT_BOTTOM'])
      text(430,end-43,'R6、R7 已装时请断开线束模块和主机侧的额外上拉。',11,muted)
    }
    if(group.type==='ports'){
      title(i+2,420,cursor-28,'外接模块与总线','3V3    /    100 kHz')
      const cols=Math.min(3,headers.length)
      const span=600/cols
      const rows=Math.ceil(headers.length/3)
      const guide=h>=rows*165+188
      const space=h-54-(guide?128:0)
      headers.forEach((c,j)=>{
        const x=Math.round(409+span*((j%3)+.5)+23)
        const y=snap(cursor-54-(Math.floor(j/3)+.5)*space/rows)
        put(c.ref,x,y)
        for(const p of c.pads)tag(c.ref+'.'+p.number,48)
        text(x-10,y-65,small(c.address+'  ·  '+c.features.map(k=>features[k]).join('、')),10,muted,false,'CENTER_MIDDLE')
      })
      if(guide){
        const y=cursor-h+114
        pen([[420,y],[990,y]],rule,.8)
        text(420,y-22,'接线与地址配置',12,accent,true)
        text(990,y-22,'按信号逐一接线，整条总线保留一组 4.7 kΩ 上拉。',11,muted,false,'RIGHT_MIDDLE')
        headers.forEach((c,j)=>{
          const address=c.value==='MPU6050'&&c.address==='0x69'?'AD0 接高':modules[c.value].setting
          text(420,y-46-j*20,c.ref+'   /   '+c.value,11,muted,true)
          text(574,y-46-j*20,c.address+'     '+address,11,ink)
        })
      }
    }
    cursor-=h
  }
  return complete()
}
