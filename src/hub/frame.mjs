import {screw,shiftRows,widthFor,usesBlocks} from './connection.mjs'
import {lines} from './catalog.mjs'

// Heights in mm, measured from the top edge. The host bridge terminates at
// 32.225 mm including pads. The port legends use the last 34 mm of the panel.
// Keep room for assembly and the connector end labels at the same time.
const hostDepth=32.225
const legendDepth=34
const side=8
export function envelope(r){
  // 2.54 mm single-row header. Allow up to 3.9 mm for the three-character
  // side label and its margin. Each 18.5 mm title has two 0.75 mm gutters.
  const pitch=Math.ceil(4*Math.max(20,...r.links.map(e=>screw(e)?Math.max(22,widthFor(lines(e).length)+3.75):lines(e).length*2.54+2*3.9)))/4
  // The upper deck with USB, SWD, 5 V entry, crystal and RESET needs 86 mm.
  const minWidth=Math.ceil(Math.max(r.external5V?104:86,side*2+r.links.length*pitch))
  const minHeight=Math.ceil(hostDepth+legendDepth+shiftRows(r)+1.5)
  return {minWidth,minHeight,pitch}
}
export function frameFor(r,base){
  const rule=envelope(r)
  const {minWidth,minHeight}=rule
  const w=r.compact?minWidth:Math.max(minWidth,16+25*r.links.length)
  const h=r.compact?minHeight:72+shiftRows(r)
  const widthMm=base?.spec.widthMm??r.widthMm??Math.min(r.maxWidthMm??w,w)
  const heightMm=base?.spec.heightMm??r.heightMm??Math.min(r.maxHeightMm??h,h)
  if(widthMm<minWidth||heightMm<minHeight)
    throw Error('USB、电路分区、'+(usesBlocks(r)?'螺钉端子':'排针')+'、丝印和跳帽操作空间至少需 '+minWidth+' × '+minHeight+' mm。')
  if(widthMm>r.maxWidthMm||heightMm>r.maxHeightMm)
    throw Error('板框或父版尺寸超过本次给定的机械上限。')
  return {widthMm,heightMm,rule}
}
export function fitting(r){
  return !!(r.compact||r.maxWidthMm||r.maxHeightMm||
    r.widthMm<Math.max(86,16+25*r.links.length)||r.heightMm<72||usesBlocks(r))
}

// Check the ACTUAL header envelopes after devices are placed. Preserve
// access above each jumper and to the cable-side edge of the signal header.
export function panelClearance(b){
  const {hub:t}=b.stm32
  const jacks=b.components.filter(c=>/^J[12][1-4]$/.test(c.ref))
  const edges=jacks.filter(p=>p.ref.startsWith('J1')).sort((a,z)=>a.x-z.x)
  const problems=[]
  let gap=Infinity
  for(const c of jacks){
    const {x,y,width:w,height:h}=c.body
    const end=c.ref.startsWith('J1')
    for(const q of b.components){
      if(q===c)continue
      const other=q.body
      const dx=Math.max(other.x-x-w,x-other.x-other.width,0)
      const dy=Math.max(other.y-y-h,y-other.y-other.height,0)
      gap=Math.min(gap,Math.hypot(dx,dy))
      if(dx<.5&&dy<.5)problems.push(c.ref+' 与 '+q.ref+' 的插拔空间过近')
      if(end&&dx<1&&other.y>=y+h)problems.push(c.ref+' 出线被 '+q.ref+' 遮挡')
    }
    for(const hole of b.holes){
      const dx=Math.max(hole.x-x-w,x-hole.x,0)
      const dy=Math.max(hole.y-y-h,y-hole.y,0)
      if(Math.hypot(dx,dy)<3.2)problems.push(c.ref+' 与角孔操作空间冲突')
    }
  }
  const {pitch}=envelope(t)
  const spacing=(b.widthMm-16)/t.io.length
  if(edges.length!==t.io.length||spacing<pitch)problems.push('分区宽度或接口数量未满足机械约束')
  if(b.heightMm<70+shiftRows(t)&&t.activity&&b.components.some(c=>/^D1[1-4]$/.test(c.ref)&&c.y>10))
    problems.push('指示灯需移出 USB 下方的狭长区域')
  return {ok:!problems.length,problems,gap:+gap.toFixed(3),pitch,count:jacks.length}
}
