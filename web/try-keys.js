import {contactGraph,describeChannels,colors,modes,markContact} from './keys.js'

const held=new Map()
const ink={red:'#ff634f',yellow:'#ffd555',green:'#4ded94'}
const tone={red:'#cf3c2a',yellow:'#ce8100',green:'#00885d'}
const isPanel=d=>d?.spec?.controller==='panel'&&!d.invalid
const pressed=d=>held.get(d.id)??new Set()

export function toggleKey(d,ref){
  if(!isPanel(d))return
  const keys=new Set(pressed(d))
  if(ref==='clear')keys.clear()
  else if(!d.board.components.some(c=>c.kind==='button'&&c.ref===ref))return
  else if(keys.has(ref))keys.delete(ref)
  else keys.add(ref)
  held.set(d.id,keys)
}

export function keyBox(d){
  if(!isPanel(d))return ''
  const rows=describeChannels(d.spec.channels)
  const active=pressed(d),{lit}=contactGraph(d.board)(active)
  const metrics=new Map(d.metrics?.rows.map(r=>[r.id,r.to])??[])
  const lines=rows.map(({id,color,keys,mode})=>{
    const ref='D'+id,net=keys.length?'KEY'+id:'5V'
    const compact=keys.map(k=>`<button type="button" data-hold="${k}" aria-label="按住或松开 ${k}" aria-pressed="${active.has(k)}">${k}</button>`).join('')
    return `<div class="key-row" style="--hue:${tone[color]}">
      <div class="key-label"><b>${ref} · ${colors[color]}灯</b><span>${modes[mode]}</span>
      <output data-lamp="${ref}" data-lit="${lit.includes(ref)}">${lit.includes(ref)?'点亮':'熄灭'}</output></div>
      <div class="key-actions">${compact}<button type="button" class="testpoint" data-net="${net}" title="定位 ${net} 网络">${net} ↗</button></div>
    </div>`
  }).join('')
  return `<section class="key-demo"><h3>试按电路 <button type="button" data-hold="clear">全部松开</button></h3>
    <p>点选按键保持按下，再点松开。可同时选多个。</p>
    ${lines}<div class="key-meta"><span>${metrics.get('states')} 种组合</span><a href="/api/truth-table/${d.id}" download>状态表 CSV ↓</a>
      <a href="/api/panel-preview/${d.id}" download title="保存一个可以在浏览器中单独打开的 HTML 文件">离线试按 ↓</a></div>
    <small>按触点连接演示。实物松手即复位，未模拟抖动和亮度。全亮稳态上界约 ${metrics.get('supplyMax')} mA。</small>
  </section>`
}

// 只给交互图加状态标记，原生图片和导出文件保持原貌。
export function paintKeys(d,mode,g){
  if(!isPanel(d)||mode==='diff')return
  const active=pressed(d),{lit}=contactGraph(d.board)(active)
  for(const el of g.querySelectorAll('g[data-ref]')){
    const ref=el.dataset.ref
    const c=d.board.components.find(c=>c.ref===ref)
    if(!c||!['button','led'].includes(c.kind))continue
    const key=c.kind==='button',on=key?active.has(ref):lit.includes(ref)
    const color=key?'#a7efff':ink[c.value.toLowerCase()]
    if(key)el.classList.add('key-hit')
    el.dataset.contact=on?'on':'off'
    if(mode==='sch'){
      if(key)markContact(el,on)
      const box=el.querySelector('rect')
      if(on&&box){
        box.setAttribute('fill',color+'60')
        box.setAttribute('stroke',key?'#07949b':tone[c.value.toLowerCase()])
        box.setAttribute('stroke-width','2')
      }
    }else{
      const mark=document.createElementNS('http://www.w3.org/2000/svg','circle')
      const attrs={cx:c.x,cy:c.y,r:key?.98:1.99,fill:on?color:key?'#cde8da22':'none',
        stroke:on?'#ffffff':key?'none':color,'stroke-width':.18,opacity:on?1:.72,'pointer-events':'none'}
      for(const [k,v] of Object.entries(attrs))mark.setAttribute(k,v)
      if(key)el.append(mark)
      else el.insertBefore(mark,el.querySelector('[data-net]'))
    }
  }
}
