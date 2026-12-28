import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {readNativeTable} from '../eda/manufacture.mjs'
import {landPose} from './lands.mjs'
import {groupParts,reviewCsv} from './tools/angles.mjs'

const load=name=>readFileSync(new URL('tools/'+name,import.meta.url),'utf8').replaceAll('\r','')
const round=n=>Math.round(n*1000)/1000
const numeric=(raw,val)=>/^-?\d+(?:\.\d+)?mm$/.test(raw)&&Math.abs(parseFloat(raw)-val)<=.011
// Project and native pick data use opposite Y axes. Compute pin direction
// from physical pad positions, never from an imported library's rotation.
export function placementData(v,pick){
  const b=v.board,h=b.heightMm
  const rows=readNativeTable(pick),lookup=new Map(rows.map(r=>[r[0],r]))
  if(!b.stm32?.hub||rows.length!==b.components.length||lookup.size!==rows.length)
    throw Error('原生贴装表位号不全或重复')
  const parts=b.components.map(c=>{
    const {ref,kind,value,source,x,y,body,footprint,mount,pads}=c
    const {name:pkg,...pose}=landPose(c),r=lookup.get(ref),p=pads[0]
    const mid=k=>(Math.min(...pads.map(p=>p[k]))+Math.max(...pads.map(p=>p[k])))/2
    const coords=[mid('x'),h-mid('y'),x,h-y,p.x,h-p.y]
    if(!r||r[2]!==footprint||!coords.every((n,i)=>numeric(r[3+i],n))||+r[9]!==pads.length||
      r[10]!=='T'||!r[11]||+r[11]!==0||r[12]!==({THT:'No',SMD:'Yes'})[mount])
      throw Error(ref+' 贴装数据与自定义封装不一致')
    const dx=round(p.x-x),dy=round(y-p.y)
    const side=(dx<0?'左':dx>0?'右':'')+(dy>0?'上':dy<0?'下':'')
    const important=!['capacitor','resistor','button'].includes(kind)
    const polarity=kind==='led'||kind==='diode'?'阴极 K':kind==='usb-b'?'VBUS':important?'1 脚':'焊盘 1'
    return {ref,kind,value,x,y,body,footprint,mount,pkg,...(mount==='SMD'?{pose}:{}),dx,dy,side,important,polarity,
      supplier:source.lcsc,mpn:source.mpn,maker:source.maker,
      url:source.url?.startsWith('https://')?source.url:'',angle:+r[11],mid:coords.slice(0,2).map(round),
      pads:pads.map(t=>({number:t.number,name:t.name,net:t.net??'',x:round(t.x),y:round(t.y),
        w:t.width??t.diameter,h:t.height??t.diameter,drill:t.drill??0}))}
  })
  for(const c of parts)c.opposites=parts.filter(d=>d.mpn===c.mpn&&c.important&&c.side!==d.side).map(d=>d.ref)
  const stats={parts:parts.length,unique:new Set(parts.map(c=>c.mpn)).size,pins:parts.reduce((s,c)=>s+c.pads.length,0),
    smd:parts.filter(c=>c.mount==='SMD').length,tht:parts.filter(c=>c.mount==='THT').length,
    directions:parts.filter(c=>c.important).length,different:parts.filter(c=>c.opposites.length).map(c=>c.ref)}
  return {id:v.id,width:b.widthMm,height:h,radius:b.cornerRadiusMm,holes:b.holes,parts,stats,
    pickSha256:createHash('sha256').update(pick).digest('hex')}
}
export function assemblyFile(v,pick){
  return assemblyFiles(v,pick)['assembly.html']
}
export function assemblyFiles(v,pick){
  const model=placementData(v,pick)
  const html=load('assembly.html')
    .replace('/*MODEL*/',()=>JSON.stringify(model).replaceAll('<','\\u003c'))
    .replace('/*CLIENT*/',()=>load('angles.mjs').replace(/^export \{.*\}$/m,'')+'\n'+load('assembly-ui.mjs'))
  return {'assembly.html':Buffer.from(html),'smt-orientation.csv':Buffer.from(reviewCsv(model,groupParts(model.parts)))}
}
