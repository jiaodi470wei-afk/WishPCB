// 只画专业版返回的实铺图元。局部图始终从顶面看地平面，不镜像，也不模拟实物颜色。
const escape=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const number=v=>Number.isFinite(v)?v:0

export function reliefList({board,view}){
  if(!view?.plane?.length)return []
  const lines=view.plane.filter(p=>!p.fill&&p.span)
  return board.components.flatMap(c=>c.pads.filter(p=>p.net==='GND'&&!p.smd).map(p=>{
    const spokes=lines.filter(({span:[x1,y1,x2,y2]})=>
      Math.min(Math.hypot(x1-p.x,y1-p.y),Math.hypot(x2-p.x,y2-p.y))<.002)
    return {id:c.ref+'.'+p.number,ref:c.ref,p,spokes}
  })).sort((a,b)=>a.spokes.length-b.spokes.length||a.id.localeCompare(b.id,'en',{numeric:true}))
}

export function reliefGraphic({board,view},item){
  const {x,y}=item.p
  const box=[x-3.2,y-2.35,6.4,4.7].map(number).join(' ')
  const path=(s,color)=>`<path d="${escape(s.path)}" fill-rule="evenodd" fill="${s.fill?color:'none'}" stroke="${color}" stroke-width="${number(s.width)}"/>`
  const circle=(p,r,color)=>`<circle cx="${number(p.x)}" cy="${number(p.y)}" r="${number(r)}" fill="${color}"/>`
  const base=view.plane.filter(p=>!item.spokes.includes(p)).map(p=>path(p,'#137b70')).join('')
  const lines=board.traces.filter(t=>!board.stackup&&t.layer==='bottom').map(t=>
    `<polyline fill="none" stroke="${t.net==='GND'?'#43b7a0':'#86cffa'}" stroke-width="${number(t.width)}" points="${t.points.map(p=>p.map(number).join(',')).join(' ')}"/>`).join('')
  const pads=board.components.flatMap(c=>c.pads.filter(p=>!p.smd)).concat(board.vias??[]).filter(p=>Math.abs(p.x-x)<5&&Math.abs(p.y-y)<4)
    .map(p=>circle(p,p.diameter/2,p===item.p?'#ffc759':'#d9a65b')+circle(p,p.drill/2,'#102e39')).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" role="img" aria-label="${escape(item.id)} 处的${board.stackup?'L2':'底层'}地铜，${item.spokes.length} 条热焊线" stroke-linecap="round" stroke-linejoin="round">
    <rect x="${number(x-3.2)}" y="${number(y-2.35)}" width="6.4" height="4.7" fill="#102e39"/>
    ${base}${lines}${item.spokes.map(p=>path(p,'#c0ffe2')).join('')}${pads}</svg>`
}

export function reliefPanel(d,id){
  const pads=reliefList(d)
  if(!pads.length)return ''
  const item=pads.find(p=>p.id===id)||pads[0]
  const count=pads.reduce((sum,p)=>sum+p.spokes.length,0)
  const proof=d.native?.manufacturing?.plane
  const matches=d.native?.manufacturing?.ok&&proof?.groundPads===pads.length&&proof?.thermalSpokes===count
  const status=!item.spokes.length?'未识别到热焊线，请复核铺铜和制造文件。':
    matches?'铺铜与 Gerber 的地焊盘、热焊线总数一致。':'局部图来自工程铺铜，制造文件仍需复验。'
  const options=pads.map(p=>`<option value="${escape(p.id)}" ${p===item?'selected':''}>${escape(p.id)}　·　${p.spokes.length} 条</option>`).join('')
  return `<section class="relief"><h3>地焊盘放大图</h3>${d.board.stm32||d.board.core?'<p>这里只列通孔焊盘。顶层贴片地端通过 '+d.board.vias.filter(v=>v.net==='GND').length+' 个地过孔接入'+(d.board.stackup?'L2':'底层')+'地铜。</p>':''}
    <div class="relief-bar"><select aria-label="查看地焊盘" data-ground-pad>${options}</select>
      <button data-ground-locate>在 PCB 定位</button></div>
    <div class="relief-art">${reliefGraphic(d,item)}</div>
    <div class="relief-key"><span>地铜</span><span>热焊线</span><span>其他网络</span></div>
    <small>顶视${d.board.stackup?' L2':'底层'} · 宽 6.4 mm · 钻孔 Ø${number(item.p.drill)} mm</small>
    <small class="${matches&&item.spokes.length?'':'signal-caution'}" aria-live="polite">${status}</small></section>`
}

export function copperLayers(d){
  const profile=d?.board?.stackup
  return profile?[
    ['all','外层与丝印'],['top','L1 · 顶层铜'],['ground','L2 · GND','GND'],
    ['power','L3 · '+profile.layers[4].net,profile.layers[4].net],['bottom','L4 · 底层铜'],['outline','板框层']
  ]:[['all','全部图层'],['top','顶层铜'],['bottom','底层铜'],['outline','板框层']]
}

export function planeKey(d,layer){
  return copperLayers(d).find(([k])=>k===layer)?.[2]
}
function layerTrials(d){
  const stack=d.selection?.stack
  if(!stack?.trials?.length)return ''
  const panel=stack.trials.map(({count,mcu,width,height,q,reason})=>{
    const picked=count===stack.count
    return '<div class="candidate-foil'+(picked?' chosen':'')+'"><b>'+count+' 层'+(picked?' · 已选':'')+'</b>'+
      (q?'<span>'+escape(mcu)+'　'+number(width)+' × '+number(height)+' mm</span>'+
        '<div><span>'+number(q.length)+' mm</span><span>'+number(q.bends)+' 处转角</span><span>'+number(q.vias)+' 个过孔</span></div>'+
        (q.power!==undefined&&q.supply!==undefined?'<div><span>信号 '+q.changes+'</span><span>供电 '+(q.power+q.supply)+'</span><span>接地 '+q.returns+'</span></div>':''):
        '<span>未布通</span><div>'+escape(reason)+'</div>')+'</div>'
  }).join('')
  return '<section class="stack-trials"><h3>自动选层 <small>同一条需求</small></h3>'+panel+
    '<p>'+escape(stack.comparison)+'</p><small>过孔按网络分类。供电包含逻辑电源和输入电源。对照方案只经过本地检查，物料估价不含制板。</small></section>'
}
export function stackPanel(d,active){
  const s=d.board.stackup,trials=layerTrials(d)
  if(!s)return trials
  const made=d.native?.manufacturing
  const sequence=copperLayers(d).slice(1,5)
  const layers=sequence.map(([k,name],i)=>{
    const layer=s.layers[i*2]
    const region=made?.ok&&(i===1?made.plane:i===2?made.powerPlane:null)
    const desc=region?region.areaMm2+' mm²':i===0||i===3?'信号走线':d.copper?.filled?'已实铺':'待实铺'
    return '<button type="button" data-foil="'+k+'" aria-pressed="'+(active===k)+'"><i></i><b>'+escape(name)+'</b><span>'+desc+'</span>'+
      '<small>'+Number((layer.mm*1000).toFixed(2))+' µm</small></button>'
  })
  return trials+'<section class="layer-stack"><h3>铜层与介质 <small>顶视 · 点选图层</small></h3>'+
    layers.map((html,i)=>html+(i<3?'<div>'+escape(s.layers[2*i+1].name)+'　'+s.layers[2*i+1].mm+' mm</div>':'')).join('')+
    '<button class="surface" data-foil="all" aria-pressed="'+(active==='all')+'">查看两面走线与丝印</button>'+
    '<small>'+escape(s.reference)+' · 标称 '+s.nominalMm+' mm。内层轮廓按专业版实铺结果显示，图例不按厚度缩放。</small></section>'
}
