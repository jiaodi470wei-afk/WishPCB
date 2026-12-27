import {id} from './records.mjs'
import {readGround,readPlanes,pcbName} from './ground.mjs'
import {records,auditTerminals} from './terminals.mjs'

function sheetView(board,docs){
  const page=docs.get(id('sheet'))
  const attrs=(rows,parent)=>rows.filter(r=>r.kind==='ATTR'&&r.parentId===parent&&r.valueVisible&&r.x!==null)
  const border=page.find(r=>r.kind==='RECT')
  const height=border.dotY1,width=border.dotX2-border.dotX1
  const groups=[]
  function group(ref,net){
    const obj={ref,net,paths:[],labels:[],dots:[]}
    groups.push(obj)
    return obj
  }
  function geometry(obj,rows,x=0,y=0){
    const at=(a,b)=>[x+a,height-y-b]
    for(const r of rows){
      const color=r.strokeColor??(obj.ref?'#92332f':'#26485d')
      if(r.kind==='RECT'){
        const {dotX1:a,dotX2:b,dotY1:s,dotY2:t}=r
        obj.paths.push({color,width:r.strokeWidth??1.2,points:[at(a,s),at(b,s),at(b,t),at(a,t),at(a,s)]})
      }else if(r.kind==='POLY'){
        const points=r.points.map(p=>at(p.x,p.y))
        if(r.closed)points.push(points[0])
        obj.paths.push({points,color,width:r.strokeWidth??1})
      }else if(['TEXT','ATTR'].includes(r.kind)&&(r.valueVisible??true)&&r.x!=null){
        const anchor=r.align.startsWith('CENTER')?'middle':r.align.startsWith('RIGHT')?'end':'start'
        const size=r.fontSize
        obj.labels.push({at:at(r.x,r.y+(r.align.endsWith('BOTTOM')?size*.61:0)),
          anchor,text:r.value,size,bold:r.fontWeight,color:r.color??(obj.net?'#12549d':'#203f57')})
      }else if(r.kind==='PIN'){
        const a=r.rotation*Math.PI/180
        const p=at(r.x,r.y)
        obj.paths.push({points:[p,at(r.x+Math.round(Math.cos(a)*r.length),r.y+Math.round(Math.sin(a)*r.length))],color,width:1.25})
        if(rows.some(attr=>attr.parentId===r.id&&attr.key==='NO_CONNECT')){
          for(const k of [-1,1])obj.paths.push({points:[at(r.x-4,r.y-4*k),at(r.x+4,r.y+4*k)],color:'#178165',width:1})
        }
      }
    }
  }
  geometry(group(),page.filter(r=>['RECT','TEXT','POLY'].includes(r.kind)))
  for(const item of page.filter(r=>r.kind==='WIRE')){
    const label=attrs(page,item.id).find(a=>a.key==='NET')
    const g=group(null,label.value),degree=new Map()
    for(const r of page.filter(l=>l.lineGroup===item.id)){
      const points=[[r.startX,height-r.startY],[r.endX,height-r.endY]]
      g.paths.push({points,color:r.strokeColor,width:r.strokeWidth})
      for(const p of points){
        const k=p.join(',')
        degree.set(k,(degree.get(k)??0)+1)
        if(degree.get(k)===3)g.dots.push(p)
      }
    }
    geometry(g,[label])
  }
  for(const c of board.components){
    const sym=docs.get(id('symbol',c.ref))
    const pos=page.find(r=>r.kind==='COMPONENT'&&r.id===id('schematic',c.ref))
    const g=group(c.ref)
    geometry(g,sym.filter(r=>r.kind!=='ATTR'||['Pin Number','Pin Name','NO_CONNECT'].includes(r.key)),pos.x,pos.y)
    geometry(g,attrs(page,pos.id))
    const ends=g.paths.flatMap(r=>r.points)
    g.bounds=[Math.min(...ends.map(p=>p[0])),Math.min(...ends.map(p=>p[1])),Math.max(...ends.map(p=>p[0])),Math.max(...ends.map(p=>p[1]))]
    g.nets=[...new Set(c.pads.map(p=>p.net).filter(Boolean))]
  }
  return {width,height:height-border.dotY2,groups}
}

function legend(docs,board){
  const base=docs.get(id('pcb')),result={}
  const mm=n=>+(n*.0254).toFixed(5)
  function draw(rows,x,y){
    const paths=[],labels=[]
    for(const r of rows){
      if(r.layerId!==3)continue
      if(r.kind==='POLY'){
        const width=mm(r.width)
        if(r.path[0]==='CIRCLE'){
          const [,a,b,radius]=r.path
          paths.push({circle:[x+mm(a),y-mm(b),mm(radius)],width})
        }else{
          const vertices=r.path.filter(n=>typeof n==='number'),points=[]
          for(let i=0;i<vertices.length;i+=2)points.push([x+mm(vertices[i]),y-mm(vertices[i+1])])
          paths.push({points,width})
        }
      }else if(r.kind==='STRING'||(r.kind==='ATTR'&&r.valueVisible)){
        labels.push({x:x+mm(r.x),y:y-mm(r.y),size:mm(r.fontSize),value:r.text??r.value})
      }
    }
    return {paths,labels}
  }
  for(const c of board.components){
    const g=draw(docs.get(id('footprint',c.ref)),c.x,c.y)
    const attr=base.filter(r=>r.kind==='ATTR'&&r.valueVisible&&r.parentId===id('component',c.ref))
    g.labels.push(...draw(attr,0,board.heightMm).labels)
    result[c.ref]=g
  }
  result.board=draw(base.filter(r=>r.kind!=='ATTR'),0,board.heightMm)
  return result
}

function planePaths(row,h){
  if(!row)return []
  const mm=n=>+(n*.254).toFixed(5)
  const y=n=>+(h-mm(n)).toFixed(5)
  function convert(path){
    let i=0,x0=path[i++],y0=path[i++],result='M'+mm(x0)+' '+y(y0)
    while(i<path.length){
      let turn=0
      if(path[i]==='ARC'){i++;turn=path[i++]}
      else if(path[i]==='L')i++
      const a=path[i++],b=path[i++]
      if(!Number.isFinite(a)||!Number.isFinite(b))throw new Error('当前铺铜边界无法预览')
      if(turn){
        const r=mm(Math.hypot(a-x0,b-y0)/(2*Math.abs(Math.sin(turn*Math.PI/360))))
        result+='A'+r+' '+r+' 0 '+(Math.abs(turn)>180?1:0)+' '+(turn<0?1:0)+' '
      }else result+='L'
      result+=mm(a)+' '+y(b)
      x0=a;y0=b
    }
    return result
  }
  return (Array.isArray(row)?row:readGround(row)).map(p=>{
    const line=p.path[0]
    // 用原始铺铜线段的两端匹配地焊盘，避免从渲染后的 SVG 反推坐标。
    const span=!p.fill&&p.path.length===1&&line.length===5&&line[2]==='L'?
      [mm(line[0]),y(line[1]),mm(line[3]),y(line[4])]:null
    return {fill:p.fill,width:mm(p.strokeWidth)||.25,...(span?{span}:{}),
      path:p.path.map(line=>convert(line)+(p.fill?'Z':'')).join(' ')}
  })
}

export function projectView(board,files){
  if(!board.artwork)return
  const pcb=files[pcbName]
  const rows=pcb.toString().split('\n').filter(s=>s.startsWith('{"type":"POURED"'))
  const inner=board.stackup&&rows.length?readPlanes(board,rows):{}
  const sch=records(files['WishPCB/sch/Schematic1/P1.esch2']),layout=records(pcb)
  return {
    terminals:auditTerminals(board,sch,layout),
    sheet:sheetView(board,sch),
    legend:legend(layout,board),
    plane:planePaths(board.stackup?inner[15]:rows[0],board.heightMm),
    ...(board.stackup?{powerPlane:planePaths(inner[16],board.heightMm)}:{})
  }
}
