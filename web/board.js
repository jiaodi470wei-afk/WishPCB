const netColor = {GND:'#4acbf6', '3V3':'#5ee1ff', SDA:'#ff995c', SCL:'#ffb358'}
const text = (x,y,s,size=1,color='#f4fff8',anchor='start',extra='') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="${anchor}" ${extra}>${s}</text>`
const rect = (x,y,w,h,r,fill,stroke='none',sw=0.1) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
const circle = (x,y,r,fill,stroke='none',sw=0.1) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
function dims(w,h) {
  const ink='#6e8286'
  return `<path d="M0 -2v-3M${w} -2v-3M0 -3.8H${w} M-2 0h-3M-2 ${h}h-3M-3.8 0V${h}" stroke="${ink}" stroke-width=".08"/>
    ${[[0,-3.8],[w,-3.8],[-3.8,0],[-3.8,h]].map(([x,y])=>circle(x,y,.19,ink)).join('')}
    ${rect(w/2-5,-4.8,10,2,0,'#f3f6f6')}${text(w/2,-3.42,w+' mm',1.21,ink,'middle')}
    <g transform="translate(-3.8 ${h/2}) rotate(-90)">${rect(-5,-1,10,2,0,'#f3f6f6')}${text(0,.4,h+' mm',1.21,ink,'middle')}</g>`
}
function moduleSilk(c) {
  const b = c.body
  const outline = rect(b.x,b.y,b.width,b.height,0,'none','#d2ebe1',.127)
  if (c.ref !== 'U1') return outline + text(c.x-1.25,b.y-0.7,c.ref,1.1) +
    c.pads.map(p=>text(p.x-1.85,p.y+.32,p.name,.84,'#f6fffa','end','paint-order="stroke" stroke="#075650" stroke-width=".36"')).join('') +
    text(c.x+2,b.y+0.4,c.value,1.05,'#e8fff6','start',`transform="rotate(90 ${c.x+2} ${b.y+.4})" paint-order="stroke" stroke="#075650" stroke-width=".32"`)
  return outline + rect(11.1,-.25,8.56,5.35,.48,'#cbd4d6','#6a8188',.16) +
    rect(11.64,0,7.48,1,.4,'#37464e') + text(c.x,3.65,'USB-C',1.26,'#273f42','middle') +
    text(c.x,10,'U1',1.35,'#d8f9e6','middle') + text(c.x,12.15,'ESP32-C3',1.12,'#d8f9e6','middle') +
    text(c.x,13.8,'SuperMini',.93,'#accfc3','middle') +
    c.pads.map(p=>text(p.x+(p.x<c.x?1.35:-1.35),p.y+.27,p.name.replace('GPIO','IO'),.76,'#d5f0e5',p.x<c.x?'start':'end')).join('') +
    `<path d="M11 21v-2.5h1.6v2.2h1.6v-2.2h1.6v2.2h1.6v-2.2H19v2.2h1" fill="none" stroke="#90c8b4" stroke-width=".2"/>`
}

export function pcb(board,layer,selected,diff,removed) {
  const {widthMm:w,heightMm:h}=board
  const full=layer==='all'
  const changed=diff && board.components.length>2
  const ghost=removed ? `<g fill="none" stroke="#ffac96" stroke-dasharray=".6 .38" stroke-width=".24">
    ${removed.traces.map(t=>`<polyline points="${t.points.join(' ')}"/>`).join('')}
    ${removed.component.pads.map(p=>circle(p.x,p.y,p.diameter/2,'none','#ffac96',.24)).join('')}
  </g>${text(removed.component.x,removed.component.body.y-.85,'- J2',1.1,'#ffbfaf','middle')}`:''
  const traces=board.traces.filter(t=>full||t.layer===layer).map(t=>{
    const color=changed && t.id.startsWith('J2-')?'#fff673':netColor[t.net]
    return `<polyline points="${t.points.join(' ')}" stroke="${color}" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-width="${t.width}"><title>${t.net} · ${t.width} mm</title></polyline>`
  }).join('')
  const comps=board.components.map(c=>{
    const b=c.body
    const highlight=selected===c.ref || (changed && c.ref==='J2')
    return `<g data-ref="${c.ref}"><title>${c.ref} · ${c.value}</title>
      ${rect(b.x-.6,b.y-.5,b.width+1.2,b.height+1,.4,highlight?'#f7da4c30':'transparent',highlight?'#fff67e':'none',.15)}
      ${full?moduleSilk(c):''}
      ${c.pads.map(p=>circle(p.x,p.y,p.diameter/2,'url(#gold)','#ffdf8c',.08)+circle(p.x,p.y,p.drill/2,'#0b3030','#966c26',.08)).join('')}
    </g>`
  }).join('')
  const silk=full ? text(7.5,h-6.45,'WishPCB',2.1,'#e9fff5','start','font-weight="700"') +
    text(7.5,h-4.4,'ENV  /  MONITOR    •    2L',.9,'#b9decc') +
    `<path d="M7.6 ${h-9.5}H22" stroke="#b7e7cc" stroke-width=".14"/>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="载板布线顶视图" viewBox="-6.8 -6.5 ${w+11} ${h+10}">
    <defs><linearGradient id="green" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="#127566"/><stop offset="1" stop-color="#064c48"/></linearGradient>
    <linearGradient id="gold" x2=".8" y2="1"><stop stop-color="#ffe396"/><stop offset=".55" stop-color="#dda948"/><stop offset="1" stop-color="#fac766"/></linearGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy=".78" stdDeviation=".64" flood-color="#173636" flood-opacity=".23"/></filter></defs>
    ${dims(w,h)}<g filter="url(#shadow)">${rect(0,0,w,h,0,full?'url(#green)':'#17363d','#044a41',.17)}</g>
    ${board.holes.map(p=>circle(p.x,p.y,2.05,'none','#a6d3c3',.1)+circle(p.x,p.y,p.drill/2,'#eef5f5','#062f31',.22)).join('')}
    ${traces}${ghost}${comps}${silk}</svg>`
}

export function schematic({components}) {
  const ink='#183d42',green='#00765c'
  const rows=components.slice(1)
  const y1=rows.length===2?77:143
  const lines=components[0].pads.filter(p=>p.net).map((p,i)=>{
    const y=y1+21*i, x=234+i*29
    const terminals=rows.flatMap((c,k) => {
      const pin=c.pads.find(e=>e.net===p.net)
      return pin?[{y:y1+k*157+21*i,pin}]:[]
    })
    return `<path d="M159 ${y}H422 ${rows.length===2?'M'+x+' '+y+'v157H422':''}" stroke="${green}" stroke-width="1.75" fill="none"/>
      ${rows.length===2?circle(x,y,3.15,green):''}${text(150,y+4,p.name,12,ink,'end')}
      ${text(172,y-5,p.net,11,green)}
      ${terminals.map(t=>circle(422,t.y,2.6,green)+text(432,t.y+4,t.pin.number+'  '+p.net,12,ink)).join('')}`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="接口原理图" viewBox="0 0 590 360">
    ${rect(33,y1-23,126,110,4,'#fff',ink,1.6)}${text(33,y1-34,'U1 · ESP32-C3',14,ink)}
    ${rows.map((c,i)=>rect(422,y1+i*157-23,131,110,4,'#fff',ink,1.6)+text(422,y1+i*157-34,c.ref+' · '+c.value,14,ink)+text(435,y1+i*157+77,c.address,10,green)).join('')}
    ${lines}${text(34,338,'I²C  /  100 kHz      ·      3.3 V',13,ink)}</svg>`
}
