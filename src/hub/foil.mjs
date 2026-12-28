import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {unpackPlots} from '../eda/manufacture.mjs'
import {hubProfile} from './firmware.mjs'
import {testCircuits} from './circuit-test.mjs'
import {pourGeometry} from '../eda/plot-check.mjs'

const load=file=>readFileSync(new URL('tools/'+file,import.meta.url),'utf8').replaceAll('\r','')
const sum=data=>createHash('sha256').update(data).digest('hex')
const mm=v=>+v.toFixed(5)
const pair=([x,y])=>[mm(x),mm(y)]
const path=points=>'M'+points.map(p=>pair(p).join(' ')).join('L')
const ensure=(ok,msg)=>{if(!ok)throw Error('铜层核对失败。'+msg)}

// Actual pours and thermal spokes from the Gerber. Labels, pads and tracks
// come from the version whose geometry and IPC files were checked against it.
// Only present this page after native verification. No external viewer needed.
export function foilModel(v,files,proof){
  const m=proof?.manufacturing,b=v.board,t=v.spec.hub
  const zip=files['native/gerber.zip'],ipc=files['native/test.ipc']
  ensure(t&&proof?.ok&&m?.ok&&proof.netsMatch&&proof.geometryMatch&&proof.outlineMatch,'缺少本版原生复验。')
  ensure(zip&&ipc&&sum(zip)===m.hashes['gerber.zip']&&sum(ipc)===m.hashes['test.ipc'],'制造文件摘要不符。')
  const bom=files['native/bom.tsv'],source=files['firmware/board.h']
  ensure(bom&&source&&sum(bom)===m.hashes['bom.tsv']&&sum(source)===v.files['firmware/board.h'],'固件引脚表或 BOM 摘要不符。')
  const profile=hubProfile(v.spec)
  const {stats,groups,map}=testCircuits(files,profile)
  const entries=[...unpackPlots(zip)]
  const w=b.widthMm,h=b.heightMm,full=v.spec.layerCount===4
  const layout=full?[['GTL','顶层'],['G1','地平面',m.plane],['G2','电源平面',m.powerPlane],['GBL','底层']]:
    [['GTL','顶层'],['GBL','底层',m.plane]]
  const layers=layout.map(([ext,title,plane],idx)=>{
    const names=entries.filter(([name])=>name.endsWith('.'+ext))
    ensure(names.length===1,ext)
    const layer={ext,title,file:names[0][0],n:idx+1}
    if(ext==='G1'||ext==='G2'||!full&&ext==='GBL'){
      ensure(plane?.net===(ext==='G2'?'3V3':'GND'),'平面网络不符。')
      const {regions,lines}=pourGeometry(names[0][1])
      ensure(regions.length===plane.regions,'平面区域数量不符。')
      // Group the stroked edges by aperture. G36/G37 coordinates remain in
      // bottom-left Gerber coordinates including the zero-width hole bridges.
      const apertures=new Map()
      for(const {a,b,width} of lines){
        if(!apertures.has(width))apertures.set(width,[])
        apertures.get(width).push(path([a,b]))
      }
      layer.plane={net:plane.net,area:plane.areaMm2,spokes:plane.thermalSpokes,
        shapes:regions.map(paths=>paths.map(points=>path(points)+'Z').join('')),
        strokes:[...apertures].map(([width,rows])=>[width,rows.join('')])}
    }
    return layer
  })
  const pos=p=>[p.x,mm(h-p.y)]
  const pads=b.components.flatMap(c=>c.pads.map(p=>({
    ref:c.ref+'.'+p.number,name:p.name??'',part:c.source.mpn,net:p.net??'NC@'+c.ref+'.'+p.number,
    at:pos(p),w:p.width??p.diameter,h:p.height??p.diameter,drill:p.drill||0
  })))
  const vias=b.vias.map((p,i)=>({ref:'VIA.'+(i+1),net:p.net,at:pos(p),drill:p.drill,w:p.diameter,h:p.diameter,via:true}))
  const routes=b.traces.map(t=>{
    const pts=t.points.map(([x,y])=>[x,mm(h-y)])
    const length=pts.slice(1).reduce((d,[x,y],i)=>d+Math.hypot(x-pts[i][0],y-pts[i][1]),0)
    return {net:t.net,layer:t.layer==='top'?1:layers.length,w:t.width,d:path(pts),length:mm(length),segments:pts.length-1}
  })
  const segments=routes.reduce((s,r)=>s+r.segments,0)
  ensure(m.ipcPins===pads.length&&m.ipcVias===vias.length&&m.segments===segments,'IPC 焊盘、过孔或铜线段数不符。')
  ensure(stats.parts===b.components.length&&stats.pins===pads.length,'IPC 或 BOM 有遗漏。')
  for(const p of pads){
    const row=map.get(p.ref)
    ensure(row&&(p.net.startsWith('NC@')?'N/C':p.net)===row.net&&
      p.at.every((x,i)=>Math.abs(x-row.at[i])<=.0011),'IPC 与板图不同 '+p.ref)
  }
  const circuits={stats,groups,profile:profile.key,source:sum(source),bom:sum(bom)}
  return {id:v.id,circuits,w,h,r:b.cornerRadiusMm,model:v.spec.mcu,version:proof.version,segments,layers,pads:[...pads,...vias],routes,
    holes:b.holes.map(p=>({at:pos(p),drill:p.drill})),gerber:m.hashes['gerber.zip'],ipc:m.hashes['test.ipc']}
}

export function foilPage(v,files,proof){
  const data=foilModel(v,files,proof)
  return Buffer.from(load('foil.html').replace('/*BOARD*/',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
    .replace('/*SCRIPT*/',()=>load('foil.mjs')))
}
