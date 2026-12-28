// Both drawings consume the actual design snapshot. Coordinates in the PCB view are mm.
// 短标题只用于浏览。需求原文和历史快照中的完整功能列表保留不变。
export function projectTitle({title,spec:s={},light}){
  const fallback=title||((s.light??light)?'温湿度 + 光照':'温湿度监测')
  if(s.auto)return title||s.mcu+' 自动选型板'
  if(s.stm32)return title||s.mcu+' 最小系统板'
  if(s.instrument)return title||'数据采集仪'
  if(!s.controller||['lm393','tlc555','panel'].includes(s.controller))return fallback
  const platform=s.controller==='xiao'?'RP2040':'ESP32-C3'
  const ports=[s.motion,s.temperature,s.light,s.pressure,s.clock,s.display].filter(Boolean).length
  if(s.controller==='passive'){
    const suffix=s.pullups?' · 板载上拉':''
    if(ports>2)return '多功能 I²C 扩展板'+suffix
    return fallback.replace('、I²C 板载上拉','')+suffix
  }
  if(s.ambient&&s.thermometer)return platform+(ports?' 综合监测板':' 明暗与温度监测板')
  if(s.thermometer&&ports<=Number(s.display)){
    const main=s.display?'数显温度计':'DS18B20 测温板'
    return main+(s.alarmC!=null?' · '+s.alarmC+' ℃ 提示':s.button?' · 带按键':'')
  }
  if(s.temperature&&s.pressure&&ports<=3)return platform+' 气象监测板'
  if(s.ambient&&!ports)return '明暗感应板'+(s.button?' · 带按键':'')
  return fallback.length>22?platform+' 综合监测板':fallback
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';')
const text = (x,y,s,size=1,color='#f4fff8',anchor='start',extra='') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="${anchor}" ${extra}>${esc(s)}</text>`
const rect = (x,y,w,h,r,fill,stroke='none',sw=.1) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
const circle = (x,y,r,fill,stroke='none',sw=.1) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
const polyline = (t,color,extra='') =>
  `<polyline points="${esc(t.points.join(' '))}" stroke="${color}" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-width="${t.width}" ${extra}><title>${esc(t.net)} · ${t.width} mm</title></polyline>`
const xs = p => p.x, ys = p => p.y
const extent = (points, key) => [Math.min(...points.map(key)), Math.max(...points.map(key))]
const labelStyle = 'paint-order="stroke" stroke="#075650" stroke-width=".34" stroke-linejoin="round"'

// Legacy projects predate explicit kinds and locks. Use footprint geometry for display.
export const kindOf = c => c.kind || (new Set(c.pads.map(xs)).size > 1 && c.pads.length>8 ? 'controller' : 'header')
export const netsOf = b => [...new Set(b.components.flatMap(c=>c.pads.map(p=>p.net)).filter(Boolean))]
const fallbackBody = c => {
  const [x1,x2]=extent(c.pads,xs), [y1,y2]=extent(c.pads,ys)
  return {x:x1-1.3,y:y1-1.3,width:x2-x1+2.6,height:y2-y1+2.6}
}

function dimensions(w,h) {
  const ink='#637b7e'
  return `<path d="M0 -2v-3M${w} -2v-3M0 -3.8H${w} M-2 0h-3M-2 ${h}h-3M-3.8 0V${h}" stroke="${ink}" stroke-width=".08"/>
    ${[[0,-3.8],[w,-3.8],[-3.8,0],[-3.8,h]].map(([x,y])=>circle(x,y,.19,ink)).join('')}
    ${rect(w/2-5,-4.8,10,2,0,'#f3f6f6')}${text(w/2,-3.42,w+' mm',1.21,ink,'middle')}
    <g transform="translate(-3.8 ${h/2}) rotate(-90)">${rect(-5,-1,10,2,0,'#f3f6f6')}${text(0,.4,h+' mm',1.21,ink,'middle')}</g>`
}

// Compare electrical and mechanical attributes, ignoring metadata added in newer releases.
export function compareBoards(board,parent) {
  if (!parent) return null
  const changed = new Set(), added = new Set(), removed = [], newLines = new Set(), oldLines = []
  const rewired = new Map()
  const signature = c => JSON.stringify([c.value,c.footprint,c.x,c.y,c.angle,c.address,
    c.body?.x,c.body?.y,c.body?.width,c.body?.height,
    c.pads.map(p=>[p.number,p.name,p.x,p.y,p.diameter,p.drill,p.width,p.height,p.smd])])
  const oldComps = new Map(parent.components.map(c=>[c.ref,c]))
  for(const c of board.components) {
    const old = oldComps.get(c.ref)
    if (!old) added.add(c.ref)
    else {
      if (signature(c) !== signature(old)) changed.add(c.ref)
      // A locked controller may keep the same footprint while an unused pin gains a net.
      for (const pin of c.pads) {
        const prior=old.pads.find(p=>p.number===pin.number)
        if(prior && prior.net!==pin.net)rewired.set(pin,{ref:c.ref,from:prior.net})
      }
    }
    oldComps.delete(c.ref)
  }
  removed.push(...oldComps.values())
  const lineKey=t=>JSON.stringify([t.net,t.width,t.layer,t.points])
  const oldByKey = new Map(parent.traces.map(t=>[lineKey(t),t]))
  for(const t of board.traces) if (!oldByKey.delete(lineKey(t))) newLines.add(t)
  oldLines.push(...oldByKey.values())
  const from=parent.cornerRadiusMm??0,to=board.cornerRadiusMm??0
  return {changed,added,removed,newLines,oldLines,rewired,outline:from===to?null:{from,to}}
}

function controllerSilk(c,b) {
  const [left,right] = extent(c.pads,xs)
  const x = b.x+b.width/2, y = b.y+b.height/2, mid = (left+right)/2
  const free = Math.max(5,right-left-7)
  const words = c.value.split(/\s+/)
  return rect(x-4.2,b.y-.25,8.4,4.55,.48,'#cbd4d6','#6a8188',.16) +
    rect(x-3.7,b.y,7.4,.87,.4,'#37464e') + text(x,b.y+3,'USB-C',1.2,'#273f42','middle') +
    text(mid,y-1.3,c.ref,1.26,'#cff8e7','middle',labelStyle) +
    words.map((s,i)=>text(mid,y+.5+i*1.38,s,Math.min(1.13,free/(s.length*.6)),'#eefbfa','middle',labelStyle)).join('') +
    c.pads.map(p=>text(p.x+(p.x<mid?1.24:-1.24),p.y+.24,
      p.name.replace('GPIO','IO'),.72,'#e0f2e9',p.x<mid?'start':'end',labelStyle)).join('')
}

// Choose non-overlapping text positions rather than assuming free space around a header.
function labels(board) {
  const occupied = board.components.map(c=>c.body||fallbackBody(c))
  occupied.push(...board.holes.map(p=>({x:p.x-p.drill/2-.4,y:p.y-p.drill/2-.4,width:p.drill+.8,height:p.drill+.8})))
  const {widthMm:w,heightMm:h}=board
  const fits = a=>a.x>.3 && a.y>.3 && a.x+a.width<w-.3 && a.y+a.height<h-.3 &&
    occupied.every(b=>a.x+a.width+.12<b.x||b.x+b.width+.12<a.x||a.y+a.height+.12<b.y||b.y+b.height+.12<a.y)
  return (c,b)=>{
    const x=b.x+b.width/2,y=b.y+b.height/2
    for (const s of [c.ref+' '+c.value,c.ref]) {
      const size=s===c.ref?1.22:1.12
      const len=(s.replace(/[^\x00-\x7F]/g,'xx').length*.62+.36)*size
      const candidates=[
        [x-len/2,b.y-1.9,len,1.5],
        [x-len/2,b.y+b.height+.4,len,1.5],
        [b.x+b.width+.48,y-len/2,1.5,len,true],
        [b.x-1.98,y-len/2,1.5,len,true],
        [b.x+b.width+.38,y-.75,len,1.5],
        [b.x-len-.38,y-.75,len,1.5],
      ]
      for(const [ax,ay,width,height,rotate] of candidates) {
        const a={x:ax,y:ay,width,height}
        if(!fits(a))continue
        occupied.push(a)
        return `<g transform="translate(${ax+width/2} ${ay+height/2}) rotate(${rotate?90:0})">${text(0,.36,s,size,'#f4fff8','middle',labelStyle)}</g>`
      }
    }
    return ''
  }
}

function partSymbol(c,b) {
  if (c.pads.length!==2) return ''
  const [a,z]=c.pads
  const length=Math.hypot(z.x-a.x,z.y-a.y)
  const angle=Math.atan2(z.y-a.y,z.x-a.x)*180/Math.PI
  const mx=(a.x+z.x)/2,my=(a.y+z.y)/2
  let shape=''
  if(c.kind==='resistor'){
    const bw=Math.min(5,length-2)
    shape=rect(-bw/2,-.9,bw,1.8,.32,'#deba8b','#f6e0bd',.09)+
      text(0,.3,c.ref,.82,'#482f20','middle','font-weight="bold"')
  }else if(c.kind==='thermistor'){
    shape=circle(0,0,1.53,'#39675f','#99dcca',.13)+circle(-.39,-.49,.44,'#b0e2d8')
  }else if(c.kind==='photoresistor'){
    shape=circle(0,0,2.64,'#b65c30','#f7ca81',.18)+
      '<path d="M-1.2 -1.8H.9V-1H-.9V-.3H.9V.4H-.9V1.1H.9V1.8H-1.2" fill="none" stroke="#ffdd9b" stroke-width=".27"/>'
  }else if(c.kind==='capacitor'){
    shape=rect(-2.1,-1.3,4.2,2.6,.5,'#c7772d','#fed99c',.15)+text(0,.33,({'1uF':'105','10nF':'103','220nF':'224','470nF':'474'})[c.value]??'104',1,'#432918','middle')
  }else if(c.kind==='button') shape=circle(0,0,Math.min(1.9,b.width*.34,b.height*.34),'#254144','#9ab2af',.2)
  else if(c.kind==='led') shape=circle(0,0,Math.min(b.width,b.height)*.45,'#b23b36','#fedbb3',.15)+circle(0,-.45,.45,'#ff9385')
  return `<g transform="translate(${mx} ${my}) rotate(${angle})">${shape}</g>`
}

function nativeInk(collection){
  if(!collection)return ''
  const shapes=collection.paths.map(mark=>mark.circle?circle(...mark.circle,'none','#fff1bf',mark.width):
    '<polyline points="'+esc(mark.points.join(' '))+'" stroke="#fff1bf" stroke-width="'+Number(mark.width)+'" fill="none" stroke-linejoin="round" stroke-linecap="round"/>')
  const labels=collection.labels.map(t=>text(t.x,t.y+t.size*.30,t.value,t.size*1.02,'#fff3c8','middle',
    'font-family="Arial, sans-serif" font-weight="650" paint-order="stroke" stroke="#114748" stroke-width=".14"'))
  return '<g pointer-events="none">'+shapes.join('')+labels.join('')+'</g>'
}

// A path is a view selection, never a new electrical net. Keep input,
// buffer and MCU nets electrically separate on both drawings.
const pathIndex=key=>/^通道 D[0-7]$/.test(key)?Number(key.slice(-1)):-1
function associated(key){
  const port=/^通道 (P[1-4])$/.exec(key)?.[1]
  if(port)return name=>!!name&&name.startsWith(port+'_')
  const i=pathIndex(key)
  const ch=/^通道 CH([1-8])$/.exec(key)?.[1]
  const nets=ch?['SRC'+ch,'LOAD'+ch]:i<0?[key]:['IN'+i,'A'+i,'Y'+i,'D'+i]
  return name=>!!key&&nets.includes(name)
}
function pagePreview(view,selected,net){
  const matches=associated(net)
  const {height:h,width:w,groups}=view
  const page=groups.map(g=>{
    const active=net&&(matches(g.net)||g.nets?.some(matches))
    const fade=net&&!active&&(g.net||g.ref)
    const hit=g.net?'data-net="'+esc(g.net)+'"':g.ref?'data-ref="'+esc(g.ref)+'"':''
    const chosen=g.ref&&g.ref===selected
    const box=g.bounds?rect(g.bounds[0]-5,g.bounds[1]-5,g.bounds[2]-g.bounds[0]+10,g.bounds[3]-g.bounds[1]+10,4,
      chosen?'#fcdf7290':active?'#cef1e2':'transparent',chosen?'#be8d00':'none',1.4):''
    const label=g.labels.map(t=>text(t.at[0],t.at[1],t.text,t.size,active?'#075341':esc(t.color),t.anchor,
      'dominant-baseline="central" font-weight="'+(t.bold?700:500)+'"')).join('')
    const paths=g.paths.map(p=>{
      const coords=esc(p.points.join(' '))
      return (g.net?'<polyline points="'+coords+'" stroke="transparent" stroke-width="9"/>':'')+
        '<polyline points="'+coords+'" stroke="'+(active?'#009065':esc(p.color))+'" stroke-width="'+(active?2.25:Number(p.width))+'" />'
    }).join('')
    const dots=g.dots.map(([x,y])=>circle(x,y,3.05,active?'#009065':'#116b4c')).join('')
    return '<g '+hit+' opacity="'+(fade?.23:1)+'">'+box+'<g fill="none" stroke-linecap="round" stroke-linejoin="round">'+paths+'</g>'+dots+label+'</g>'
  })
  return '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="从原生工程读取的原理图" class="sheet" viewBox="-11 -11 '+(w+22)+' '+(h+22)+'">'+
    rect(-10,-10,w+20,h+20,3,'#fffefa')+'<g font-family="Arial, Microsoft YaHei, sans-serif">'+page.join('')+'</g></svg>'
}

// 只显示实际板框和非金属化安装孔。中间是左上角的放大示意，不写入工程或光绘。
export function outlineDrawing(board){
  const {widthMm:w,heightMm:h,cornerRadiusMm:r=0,holes}=board
  const ink='#163a40',muted='#45666d',edge='#b52687',drill='#007861'
  const s=Math.min((w-9)/86,(h-7)/42)
  const hole=holes.find(p=>p.x<w/2&&p.y<h/2)
  const a=Math.max(6.5,r+1.5,hole?Math.max(hole.x,hole.y)+hole.drill/2+1:0)
  const mark=p=>circle(p.x,p.y,p.drill/2,'#eef8f6',drill,.13)+
    '<path d="M'+(p.x-.6)+' '+p.y+'h1.2M'+p.x+' '+(p.y-.6)+'v1.2" stroke="'+drill+'" stroke-width=".085"/>'
  const units=[...new Set(holes.map(h=>h.drill))].map(d=>holes.filter(h=>h.drill===d).length+' × Ø'+d+' mm').join('  ')
  const arc=r?'V'+r+'A'+r+' '+r+' 0 0 1 '+r+' 0':'V0'
  const guide=r?'<path d="M0 '+r+'V0H'+r+'" stroke="#89a0a4" stroke-dasharray=".25 .24" stroke-width=".08" fill="none"/>':''
  const strong='font-weight="700"'
  return '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="板框层与安装孔，左上角放大" viewBox="-6.8 -6.5 '+(w+11)+' '+(h+10)+'">'+
    dimensions(w,h)+rect(0,0,w,h,r,'#fafffe',edge,.16)+holes.map(mark).join('')+
    '<g font-family="Segoe UI, Microsoft YaHei, sans-serif" transform="translate('+(w-86*s)/2+' '+(h-42*s)/2+') scale('+s+')">'+
    rect(0,0,86,42,2,'white','#cddfdd',.2)+
    '<g transform="translate(4 4) scale('+(28/a)+')">'+guide+
    '<path d="M0 '+a+arc+'H'+a+'" fill="none" stroke="'+edge+'" stroke-width=".15"/>'+
    (hole?mark(hole):'')+'</g>'+text(18,38,'左上角放大',2.6,muted,'middle')+
    '<path d="M36 4V38" stroke="#cededa" stroke-width=".2"/>'+
    text(41,8,'11   /   BOARD OUTLINE',2.65,edge,'start',strong)+
    text(41,17,r?'4 × R'+r+' mm':'直角',5.65,ink,'start',strong)+
    text(41,23.5,r?'4 条直边   +   4 段圆弧':'4 条直边',2.95,muted)+
    text(41,31,'安装孔   /   NPTH',2.55,muted)+text(41,37,units||'无',3.7,drill,'start',strong)+'</g></svg>'
}

export function pcb(board,layer='all',selected='',diff=null,net='',view,focus='') {
  if(layer==='outline')return outlineDrawing(board)
  const sub=board.stackup&&(layer==='ground'||layer==='power')
  const bottomGround=(board.stackup?layer==='ground'&&(!net||net==='GND'):layer==='bottom'&&net==='GND')&&view?.plane?.length>0
  const planeNet=layer==='power'?board.stackup?.layers.find(p=>p.id===16)?.net:'GND'
  const region=sub?(layer==='power'?view?.powerPlane:view?.plane):board.stackup?[]:view?.plane
  const {widthMm:w,heightMm:h}=board
  const full=layer==='all', place=view?null:labels(board)
  const matches=associated(net)
  const plane=!region||layer==='top'||diff?'':region.map(p=>{
    const color=layer==='power'?(p.fill?'#aa5336':'#fff0b0'):bottomGround?(p.fill?'#137b70':'#c0ffe2'):net==='GND'?'#9df8c1':'#49bcdd'
    return '<path d="'+esc(p.path)+'" fill-rule="evenodd" fill="'+(p.fill?color:'none')+'" stroke="'+color+'" stroke-width="'+Number(p.width)+'" stroke-linejoin="round" stroke-linecap="round"/>'
  }).join('')
  const copper=board.traces.filter(t=>full||t.layer===layer)
    .sort((a,b)=>Number(a.layer==='top')-Number(b.layer==='top'))
    .map(t=>{
      const color = diff?.newLines.has(t)?'#fff673':t.layer==='top'?'#ffad6c':'#58d6ff'
      const alpha = net && !matches(t.net) ? .16 : 1
      return `<g data-net="${esc(t.net)}" opacity="${alpha}">${polyline(t,matches(t.net)?'#f8ffa2':color)}</g>`
    }).join('')
  // 差异视图只高亮变化的四个角。虚线是原轮廓，实线是当前轮廓。
  let cornerMarks=''
  if(diff?.outline){
    const {from,to}=diff.outline,length=Math.max(from,to)+.6
    const path=r=>r?'M0 '+length+'V'+r+'A'+r+' '+r+' 0 0 1 '+r+' 0H'+length:'M0 '+length+'V0H'+length
    cornerMarks='<g data-outline-diff="" fill="none" stroke-width=".2" pointer-events="none">'+
      [[0,0,1,1],[w,0,-1,1],[w,h,-1,-1],[0,h,1,-1]].map(([x,y,u,v])=>
        '<g transform="translate('+x+' '+y+') scale('+u+' '+v+')"><path d="'+path(from)+'" stroke="#cb5543" stroke-dasharray=".34 .21"/>'+
        '<path d="'+path(to)+'" stroke="#ffd760"/></g>').join('')+'</g>'
  }
  const ghosts = diff ? `<g class="ghost">
      ${diff.oldLines.map(t=>polyline(t,'#ff9980','stroke-dasharray=".52 .33"')).join('')}
      ${diff.removed.map(c=>{
        const b=c.body||fallbackBody(c)
        return `<g stroke-dasharray=".5 .33">${rect(b.x,b.y,b.width,b.height,0,'none','#ffb19a',.17)}
        ${c.pads.map(p=>p.smd?rect(p.x-p.width/2,p.y-p.height/2,p.width,p.height,0,'none','#ffb19a',.12):circle(p.x,p.y,p.diameter/2,'none','#ffb19a',.19)).join('')}
        ${text(c.x,Math.max(1.2,b.y-.6),'− '+c.ref,1.1,'#ffbfaf','middle',labelStyle)}</g>`
      }).join('')}</g>` : ''
  const vias=(board.vias??[]).map(v=>{
    const hit=matches(v.net)
    return `<g data-net="${esc(v.net)}" opacity="${!net||hit?1:.28}"><title>${esc(v.net)} · 过孔 Ø${v.drill} mm</title>
      ${circle(v.x,v.y,v.diameter/2,hit?'#fff489':'#c6aa63',hit?'#fff6b6':'#f2d681',.055)}
      ${circle(v.x,v.y,v.drill/2,'#042b39')}</g>`
  }).join('')
  let marker=''
  const comps=board.components.map(c=>{
    const b=c.body||fallbackBody(c)
    const kind=kindOf(c)
    const frame = c.ref===selected?'#fff':diff?.added.has(c.ref)?'#fff673':diff?.changed.has(c.ref)?'#d7a9ff':null
    const marked=net && !c.pads.some(p=>matches(p.net))
    const inner=view?nativeInk(view.legend[c.ref]):kind==='controller'?controllerSilk(c,b):partSymbol(c,b)+place(c,b)
    const pads=c.pads.map(p=>{
      const first=!view&&String(p.number)==='1' && kind!=='controller'
      const prior=diff?.rewired.get(p)
      if(p.smd){
        if(layer==='bottom'||sub)return ''
        const hit=matches(p.net)
        return `<g data-pad="${esc(c.ref+'.'+p.number)}" ${p.net?'data-net="'+esc(p.net)+'"':''} opacity="${net&&!hit?.45:1}">
          <title>${esc(c.ref)}.${esc(p.number)} · ${esc(p.name)}${prior?' · '+esc(prior.from||'NC'):''} → ${esc(p.net||'NC')} · ${p.width} × ${p.height} mm</title>
          ${rect(p.x-p.width/2,p.y-p.height/2,p.width,p.height,.018,hit?'#fff68a':'url(#gold)',prior?'#d7a9ff':hit?'#ffffce':'#ffdf8c',prior||hit?.085:.035)}</g>`
      }
      const ground=sub?p.net===planeNet:bottomGround&&p.net==='GND'
      if(ground&&planeNet==='GND'&&focus===c.ref+'.'+p.number){
        const r=p.diameter/2+.56
        marker=`<g pointer-events="none" data-ground-focus="${esc(focus)}">
          <circle cx="${p.x}" cy="${p.y}" r="${r}" fill="none" stroke="#fff6bd" stroke-width=".08" stroke-dasharray=".29 .15"/>
          ${rect(p.x-1.36,p.y-r-1.1,2.72,.94,.14,'#fff6bd')}
          ${text(p.x,p.y-r-.44,focus,.55,'#123737','middle','font-weight="bold"')}</g>`
      }
      return `<g ${p.net?'data-net="'+esc(p.net)+'"':''}>
        <title>${esc(c.ref)}.${esc(p.number)} · ${esc(p.name)}${prior?' · '+esc(prior.from||'NC'):''} → ${esc(p.net||'NC')}</title>
        ${prior?circle(p.x,p.y,p.diameter/2+.24,'none','#d7a9ff',.23):''}
        ${matches(p.net)&&!ground?circle(p.x,p.y,p.diameter/2+.25,'#fff58c'):''}
        ${first?rect(p.x-p.diameter/2-.22,p.y-p.diameter/2-.22,p.diameter+.44,p.diameter+.44,0,'none','#f2f5d1',.084):''}
        ${circle(p.x,p.y,p.diameter/2,ground?'#ffc759':'url(#gold)','#ffdf8c',.08)}
        ${circle(p.x,p.y,p.drill/2,'#0b3030','#966c26',.08)}</g>`
    }).join('')
    return `<g data-ref="${esc(c.ref)}" opacity="${marked ? .4 : 1}">
      <title>${esc(c.ref+' · '+c.value)}</title>
      ${rect(b.x,b.y,b.width,b.height,.15,frame?'#f7da4c30':'transparent',frame||(full&&!view?'#bee0d0':'none'),frame ? .23 : .11)}
      ${full?inner:''}${pads}</g>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="载板布线顶视图" viewBox="-6.8 -6.5 ${w+11} ${h+10}">
    <defs><linearGradient id="green" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="#127566"/><stop offset="1" stop-color="#064c48"/></linearGradient>
    <linearGradient id="gold" x2=".8" y2="1"><stop stop-color="#ffe396"/><stop offset=".55" stop-color="#dda948"/><stop offset="1" stop-color="#fac766"/></linearGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy=".78" stdDeviation=".64" flood-color="#173636" flood-opacity=".23"/></filter></defs>
    ${dimensions(w,h)}<g filter="url(#shadow)">${rect(0,0,w,h,board.cornerRadiusMm??0,full?'url(#green)':'#17363d','#044a41',.17)}</g>
    ${board.holes.map(p=>circle(p.x,p.y,p.drill/2+.5,'none','#a6d3c3',.1)+circle(p.x,p.y,p.drill/2,'#eef5f5','#062f31',.22)).join('')}
    <g pointer-events="none" data-plane="${sub?esc(planeNet):''}" opacity="${sub?1:bottomGround?1:net==='GND'?.62:net?.06:full?.16:.54}">${plane}</g>
    ${copper}${vias}${ghosts}${comps}${marker}${full&&view?nativeInk(view.legend.board):''}${cornerMarks}</svg>`
}

// A lane per net keeps discrete circuits, fan-outs, and shared rails distinct.
// Only connections from the pin list get a junction dot. Crossings have no dot.
export function schematic(board,selected='',net='',view) {
  if(view?.sheet)return pagePreview(view.sheet,selected,net)
  const ink='#183d42', nets=netsOf(board)
  const columns=[[],[]], heights=[0,0]
  for (const c of board.components) {
    const pins=c.pads.filter(p=>p.net)
    const h=(Math.max(2,pins.length)+1)*22
    const side=heights[0]<=heights[1]?0:1
    columns[side].push({c,pins,y:heights[side],h})
    heights[side]+=h+44
  }
  const block=148
  const gap=Math.max(72,Math.max(...nets.map(n=>n.length))*7.2+12)
  const spacing=Math.min(33,Math.max(17,160/Math.max(1,nets.length)))
  const left=block+16, right=left+2*gap+(nets.length-1)*spacing
  const maxHeight=Math.max(...heights)
  const paths = new Map(nets.map((n,i)=>[n,{x:left+gap+i*spacing,legs:[]}]))
  const blocks=[]
  for(const [side,col] of columns.entries()) {
    const x=side?right:left-block
    const textX=side?x+10:left-10
    for(const {c,pins,y,h} of col) {
      // Offset the facing pins by half a pitch to prevent overlapping horizontal wires.
      const top=y+Math.floor((maxHeight-heights[side])/44)*22+34+side*11
      const title=c.ref+' · '+c.value
      const focus=c.ref===selected
      const chip=rect(x,top,block,h,4,focus?'#e4f6ef':'white',focus?'#008267':ink,focus?2.7:1.3)
      const details=[]
      details.push(text(x,top-10,title,Math.min(14,(block*1.6)/Math.max(1,title.length)),ink,'start','font-weight="600"'))
      if(c.address) details.push(text(x+block/2,top+h-9,c.address,10,'#087e69','middle'))
      pins.forEach((p,i)=>{
        const yy=top+i*22+20
        const name=p.name===String(p.number)?p.name:p.number+'  '+p.name
        paths.get(p.net).legs.push({side,y:yy,p,ref:c.ref})
        details.push(text(textX,yy+4,name,Math.min(12,(block-18)*1.6/name.length),ink,side?'start':'end'))
      })
      if(!pins.length)details.push(text(x+block/2,top+32,'NC',12,ink,'middle'))
      blocks.push(`<g data-ref="${esc(c.ref)}"><title>${esc(title)}</title>${chip}${details.join('')}</g>`)
    }
  }
  let wires=''
  const palette=['#007b63','#216798','#9f5638','#8f578f','#317972','#42679f','#925021']
  for(const [i,n] of nets.entries()) {
    const {x,legs}=paths.get(n)
    const [top,bottom]=extent(legs,ys)
    const color=palette[i%palette.length]
    const dim=net?net!==n:selected && !legs.some(l=>l.ref===selected)
    const path=`M${x} ${top}V${bottom} `+legs.map(l=>`M${x} ${l.y}H${l.side?right:left}`).join(' ')
    wires+=`<g data-net="${esc(n)}" opacity="${dim ? .2 : 1}">
      <title>${esc(n+' · '+legs.map(l=>l.ref+'.'+l.p.number).join(' ↔ '))}</title>
      <path d="${path}" stroke="${color}" stroke-width="${net===n?2.65:1.7}" fill="none"/>
      ${legs.map(l=>circle(x,l.y,3,color)+circle(l.side?right:left,l.y,2.5,color)+
        text(l.side?right-8:left+8,l.y-4,n,11,color,l.side?'end':'start')).join('')}</g>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="按引脚连接生成的简化原理图" viewBox="0 0 ${right+block+16} ${Math.max(220,maxHeight+9)}">
    ${blocks}${wires}</svg>`
}

// 按标称门限说明迟滞。两点之间必须知道上一次状态，不能随便选一个比较结果。
export function thresholdState(trigger,trip,release,input,previous=false){
  const sign=['hot','dark'].includes(trigger)?1:-1
  if((trip-release)*sign<=0||![trip,release,input].every(Number.isFinite))throw new Error('门限方向或数值无效')
  if((input-trip)*sign>=0)return {on:true,held:false}
  if((input-release)*sign<=0)return {on:false,held:false}
  return {on:previous,held:true}
}

function probeRegion(design,key,sheet){
  const t=design.spec.meter,hub=design.spec.hub
  const path=hub?Number(/^通道 P([1-4])$/.exec(key)?.[1]??0)-1:t?Number(/^通道 CH([1-8])$/.exec(key)?.[1]??0)-1:pathIndex(key)
  const n=path>=0?path:hub?Number(/^P([1-4])_/.exec(key)?.[1])-1:t?Number(/^(?:SRC|LOAD|TRIP|LED)([1-8])$/.exec(key)?.[1])-1:
    Number(/^(?:IN|A|Y|D)([0-7])$/.exec(key)?.[1])
  if(!(t??hub??design.spec.capture).io[n])return null
  const matches=associated(key)
  const target=design.board.components.filter(c=>c.pads.some(p=>matches(p.net)))
  let points=[]
  if(sheet){
    const select=new Set(target.filter(c=>hub||path<0||c.ref!=='U1').map(c=>c.ref))
    for(const g of design.view?.sheet?.groups??[])if(select.has(g.ref)&&g.bounds){
      const [x,y,u,v]=g.bounds
      points.push([x,y],[u,v])
    }
    if(!t&&!hub&&path>=0)for(const g of design.view?.sheet?.groups??[])for(const label of g.labels){
      if(label.text.startsWith('PA'+n+' ')&&label.text.includes('/'))
        points.push([label.at[0]+label.size*label.text.length*.53,label.at[1]])
    }
  }else{
    for(const c of target){
      if(c.ref==='U1')points.push(...c.pads.filter(p=>matches(p.net)).map(p=>[p.x,p.y]))
      else{const b=c.body;points.push([b.x,b.y],[b.x+b.width,b.y+b.height])}
    }
    for(const t of design.board.traces)if(matches(t.net))points.push(...t.points)
  }
  if(!points.length)return null
  const [x,u]=extent(points,p=>p[0]),[y,v]=extent(points,p=>p[1])
  const pad=sheet?85:4.5
  return [x-pad,y-pad,u-x+2*pad,v-y+2*pad]
}

// 用原生图框定位输入电路或主控。传感器和存储器变化时，电路所在的行、列也会变化。
export function channelRegion(design,net,sheet,cpu=false){
  if(design?.spec?.capture||design?.spec?.meter||design?.spec?.hub)return probeRegion(design,net,sheet)
  const match=/^(?:ADC|IN)([1-4])$/.exec(net)
  const spi=design?.spec.externalAdc&&/^SPI_(?:CS|CLK|MOSI|MISO)$/.test(net)
  const rtu=design?.spec.rs485&&/^RS_(?:A|B|TX|RX|EN)$/.test(net)
  const cable=rtu&&/^RS_[AB]$/.test(net)
  if(!design?.spec.instrument||!rtu&&!spi&&(!match||Number(match[1])>design.spec.inputs))return null
  const n=match?.[1]
  const bounds=(points,pad=0)=>{
    const [x,u]=extent(points,p=>p[0]),[y,v]=extent(points,p=>p[1])
    return [x-pad,y-pad,u-x+pad*2,v-y+pad*2]
  }
  if(sheet){
    const groups=design.view?.sheet?.groups
    const port=design.spec.externalAdc?'U5':'U1'
    const target=rtu?(cable?(cpu?'U6':'J6'):(cpu?'U1':'U6')):spi?(cpu?'U1':'U5'):(cpu?port:'J1'+n)
    const box=groups?.find(g=>g.ref===target)?.bounds
    if(!box)return null
    return groups.filter(g=>!g.net&&!g.ref).flatMap(g=>g.paths)
      .filter(({points:p})=>p.length===5&&p[0][0]===p[4][0]&&p[0][1]===p[4][1])
      .map(p=>bounds(p.points,8))
      .filter(([x,y,w,h])=>x<=box[0]&&y<=box[1]&&x+w>=box[2]&&y+h>=box[3])
      .sort((a,b)=>a[2]*a[3]-b[2]*b[3])[0]??null
  }
  const refs=rtu?(cable?['U6','C7','J6','J7','R50','R51']:['U1','U6','R8','R9']):spi?['U1','U5','R6','R7','C6']:['J1'+n,'R'+n+'1','R'+n+'2','C1'+n]
  const points=design.board.components.filter(c=>refs.includes(c.ref)).flatMap(({body:b})=>
    [[b.x,b.y],[b.x+b.width,b.y+b.height]])
  for(const t of design.board.traces)if(t.net===net)points.push(...t.points)
  return points.length?bounds(points,3.2):null
}

// 从当前板的实际阻值计算标称工作点。电流口的串联电阻在采样支路，不能拿来做直流分压。
export function signalReading({board,spec:s},index,fraction=.5){
  const n=Number(index)
  if(!s.instrument||!(Number.isInteger(n)&&n>=1&&n<=s.inputs)||!Number.isFinite(fraction)||fraction<0||fraction>1)return null
  const scale=s.signals?.[n-1]??s.rangesV?.[n-1]??s.rangeV
  const current=scale==='4-20mA'||scale==='0-20mA'
  const min=current?Number(scale[0]):0,max=current?20:scale
  const input=min+(max-min)*fraction
  const resistor=k=>{
    const value=board.components.find(c=>c.ref==='R'+n+k)?.value??''
    return /^\d+R$/.test(value)?parseInt(value,10):/^\d+K\d*$/.test(value)?1000*Number(value.replace('K','.')):NaN
  }
  const a=resistor(1),b=resistor(2)
  if(!(a>0&&b>0&&Number.isFinite(input)))return null
  const voltage=current?input*b/1000:input*b/(a+b)
  const dissipationMw=1000*voltage*voltage/b
  return {n,min,max,input,unit:current?'mA':'V',current,voltage,dissipationMw,a,b}
}
