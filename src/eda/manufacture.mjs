import {planeNet} from '../stack.mjs'
import {outlinePath,radiusOf} from '../outline.mjs'
import { inflateRawSync, crc32 } from 'node:zlib'
import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { segments } from './records.mjs'
import { checkInk,checkPlane } from './plot-check.mjs'

// 仅解析本机专业版的双层与四层板导出格式，不将压缩包中的路径用作磁盘路径。
const files=['gerber.zip','test.ipc','pick.tsv','bom.tsv']
const hash=b=>createHash('sha256').update(b).digest('hex')
const requireMatch=(ok,message)=>{if(!ok)throw new Error(message)}
const zipError='原生 Gerber 压缩包不完整或格式不受支持'
export function unpackPlots(data,binary=false){
  const result=new Map()
  const end=data.length-22
  requireMatch(end>=0&&data.readUInt32LE(end)===0x06054b50,zipError)
  let pos=data.readUInt32LE(end+16),limit=12*1024*1024
  const count=data.readUInt16LE(end+10)
  requireMatch(count>0&&count<=64,zipError)
  for(let i=0;i<count;i++){
    requireMatch(pos+46<=end&&data.readUInt32LE(pos)===0x02014b50,zipError)
    const method=data.readUInt16LE(pos+10),checksum=data.readUInt32LE(pos+16)
    const length=data.readUInt32LE(pos+20),size=data.readUInt32LE(pos+24)
    const nameLength=data.readUInt16LE(pos+28),offset=data.readUInt32LE(pos+42)
    const name=data.subarray(pos+46,pos+46+nameLength).toString('utf8')
    requireMatch(!result.has(name)&&!/[\\/:\0]/.test(name)&&!name.includes('..')&&
      [0,8].includes(method)&&size<=limit&&offset+30<=end&&data.readUInt32LE(offset)===0x04034b50,zipError)
    const start=offset+30+data.readUInt16LE(offset+26)+data.readUInt16LE(offset+28)
    requireMatch(data.subarray(offset+30,offset+30+data.readUInt16LE(offset+26)).toString()===name&&start+length<=end,zipError)
    const compressed=data.subarray(start,start+length)
    const content=method===8?inflateRawSync(compressed,{maxOutputLength:Math.max(1,size)}):compressed
    requireMatch(content.length===size&&crc32(content)===checksum,zipError)
    limit-=size
    result.set(name,binary?content:content.toString())
    pos+=46+nameLength+data.readUInt16LE(pos+30)+data.readUInt16LE(pos+32)
  }
  requireMatch(pos===end,zipError)
  return result
}
const mm=n=>Math.round(n*1000)
const sameRows=(a,b)=>JSON.stringify(a.sort())===JSON.stringify(b.sort())
const segment=(a,b,w)=>[...[a,b].sort(),mm(w)]
const roundMacro='%AMRoundRect*1,1,$1,$2,$3*1,1,$1,$4,$5*1,1,$1,0-$2,0-$3*1,1,$1,0-$4,0-$5*20,1,$1,$2,$3,$4,$5,0*20,1,$1,$4,$5,0-$2,0-$3,0*20,1,$1,0-$2,0-$3,0-$4,0-$5,0*20,1,$1,0-$4,0-$5,$2,$3,0*4,1,4,$2,$3,$4,$5,0-$2,0-$3,0-$4,0-$5,$2,$3,0*%'
function copper(text){
  const aperture=new Map()
  const flashes=[],lines=[]
  requireMatch(text.includes('%FSLAX45Y45*%')&&text.includes('%MOMM*%')&&/M02\*\s*$/.test(text),'未识别的原生光绘格式')
  let last,tool
  for(const line of text.split(/\r?\n/)){
    let match
    if((match=line.match(/^%ADD(\d+)C,([\d.]+)\*%$/)))aperture.set(match[1],Number(match[2]))
    else if(line===roundMacro)continue
    else if((match=line.match(/^%ADD(\d+)R,([\d.]+)X([\d.]+)\*%$/)))aperture.set(match[1],['R',mm(+match[2]),mm(+match[3])])
    else if((match=line.match(/^%ADD(\d+)RoundRect,([\d.]+)X-([\d.]+)X([\d.]+)X([\d.]+)X([\d.]+)\*%$/))){
      requireMatch(text.includes(roundMacro)&&+match[3]===+match[5]&&+match[4]===+match[6],'阻焊圆角光圈偏移或缺少宏定义')
      aperture.set(match[1],['Mask',mm(+match[2]),mm(2*match[3]),mm(2*match[4])])
    }
    else if((match=line.match(/^G54D(\d+)\*$/)))tool=aperture.get(match[1])
    else if((match=line.match(/^G01X(-?\d+)Y(-?\d+)D0([123])\*$/))){
      const p=[Math.round(Number(match[1])/100),Math.round(Number(match[2])/100)]
      requireMatch(!!tool,'Gerber 光圈缺失')
      if(match[3]==='3')flashes.push([...p,...(Array.isArray(tool)?tool:[mm(tool)])])
      if(match[3]==='1'){
        requireMatch(!!last&&typeof tool==='number','Gerber 缺少起点或使用了非圆形走线光圈')
        lines.push(segment(last,p,tool))
      }
      last=p
    }else if(line.trim()&&!/^(G04 |G75\*|%FS|%MO|M02\*)/.test(line))throw new Error('光绘指令超出当前回读范围')
  }
  return {flashes,lines}
}
// 专业版的 GKO 使用绝对坐标和相对圆心。逐段检查单一闭合路径，不能把
// 圆弧当直线、缺失段、重复描边、反向大圆弧或只移动光圈当成合格板框。
export function inspectOutline(board,text){
  const path=outlinePath(board),tools=new Map()
  let n=0,tool,multi=false,format=false,metric=false,end=false,arcs=0
  const match=ok=>requireMatch(ok,'原生板框不符，请核对四边、圆角半径和轮廓闭合。')
  for(const row of text.split(/\r?\n/)){
    if(!row.trim()||/^G04 [^*]*\*$/.test(row))continue
    let m
    match(!end)
    if(row==='%FSLAX45Y45*%'){match(!format);format=true;continue}
    if(row==='%MOMM*%'){match(!metric);metric=true;continue}
    if(row==='G75*'){multi=true;continue}
    if(row==='M02*'){end=true;continue}
    if((m=row.match(/^%ADD(\d+)C,(\d+(?:\.\d+)?)\*%$/))){
      match(!tools.has(m[1]));tools.set(m[1],+m[2]);continue
    }
    if((m=row.match(/^G54D(\d+)\*$/))){tool=tools.get(m[1]);match(tool===.1);continue}
    m=row.match(/^G0([12])X(-?\d+)Y(-?\d+)(?:I(-?\d+)J(-?\d+))?D0([12])\*$/)
    match(m&&metric&&format&&tool===.1&&n<path.length&&m[6]===(n?'1':'2'))
    const expected=path[n++],arc=expected.length===4
    match(arc ? multi&&m[1]==='2'&&m[4]!=null : m[1]==='1'&&m[4]==null)
    match(expected.every((v,k)=>Math.round(v*1e5)===Number(m[k+2])))
    if(arc)arcs++
  }
  match(end&&n===path.length)
  return {cornerRadiusMm:radiusOf(board),arcs,lines:n-1-arcs,closed:true}
}

function drills(text){
  const tools=new Map(),points=[]
  requireMatch(text.includes('METRIC')&&text.includes('M30'),'钻孔格式不符')
  let tool
  for(const line of text.split(/\r?\n/)){
    let match
    if((match=line.match(/^T(\d+)C([\d.]+)/)))tools.set(match[1],mm(Number(match[2])))
    else if((match=line.match(/^T(\d+)$/)))tool=tools.get(match[1])
    else if((match=line.match(/^X([\d.]+)Y([\d.]+)$/)))points.push([mm(Number(match[1])),mm(Number(match[2])),tool])
  }
  return points
}
export {rows as readNativeTable}
function rows(file){
  requireMatch(file.readUInt16LE(0)===0xfeff,'未知的原生表格编码')
  return file.subarray(2).toString('utf16le').trim().split(/\r?\n/).slice(1)
    .map(line=>line.split('\t').map(s=>s.replace(/^"|"$/g,'')))
}

export function inspectFabrication(board,raw){
  const z=unpackPlots(raw['gerber.zip'])
  const available=ext=>{
    const entries=[...z].filter(([name])=>name.endsWith(ext))
    requireMatch(entries.length===1&&entries[0][1].length>0,'原生制版文件缺层 '+ext)
    return entries[0][1]
  }
  const pads=board.components.flatMap(c=>c.pads.map(p=>({...p,ref:c.ref})))
  const xy=p=>[mm(p.x),mm(board.heightMm-p.y)]
  const smd=pads.filter(p=>p.smd),through=pads.filter(p=>!p.smd),vias=board.vias??[]
  const rect=p=>[...xy(p),'R',mm(p.width),mm(p.height)]
  const masked=p=>[...xy(p),'Mask',80,mm(p.width),mm(p.height)]
  const drill=p=>[...xy(p),mm(p.drill)]
  const expected=p=>[...xy(p),mm(p.diameter??p.drill)]
  const holes=drills(available('NPTH_Through.DRL'))
  const plated=drills(available('_PTH_Through.DRL'))
  requireMatch(sameRows(holes,board.holes.map(drill))&&sameRows(plated,[...through,...vias].map(drill)),'钻孔位置、孔径或金属化状态不符')
  if(vias.length){
    const viaFile=available('_PTH_Through_Via.DRL')
    requireMatch(viaFile.includes(';TYPE=PLATED')&&sameRows(drills(viaFile),vias.map(drill)),'过孔钻孔位置、孔径或金属化状态不符')
  }
  if(smd.length){
    const paste=copper(available('.GTP'))
    requireMatch(!paste.lines.length&&sameRows(paste.flashes,smd.map(rect)),'顶层锡膏开窗不符')
    requireMatch(![...z.keys()].some(n=>n.endsWith('.GBP')),'本版无底层贴片，不应有底层锡膏')
  }
  const outline=inspectOutline(board,available('.GKO'))
  let total=0,plane,powerPlane,legend
  const inner=[...z.keys()].filter(n=>/\.G\d+$/i.test(n))
  requireMatch(inner.length===(board.stackup?2:0),'制板文件内层数量与工程叠层不符')
  if(board.stackup){
    const lands=[...through,...vias].map(expected)
    for(const [layer,net] of [[15,'GND'],[16,planeNet(board)]]){
      const n=layer-14
      const file=available('.G'+n)
      requireMatch(file.includes('G04 Layer: InnerLayer'+n+'*')&&file.includes('G04 Layer Configs: 1,15,16,2,'),'内层编号或层序错误')
      const split=checkPlane(board,file,layer,net)
      const {flashes,lines}=copper(split.plain)
      requireMatch(!lines.length&&(sameRows(flashes,[...lands,...board.holes.map(expected)])||sameRows(flashes,lands)),
        '内层 '+net+' 有额外走线、孤立焊盘或缺失孔环')
      if(layer===15)plane=split.plane
      else powerPlane=split.plane
    }
  }
  for(const [layer,ext,mask] of [['top','.GTL','.GTS'],['bottom','.GBL','.GBS']]){
    const rawCopper=available(ext)
    const split=board.ground&&!board.stackup&&layer==='bottom'?checkPlane(board,rawCopper):null
    if(split)plane=split.plane
    const {flashes,lines}=copper(split?.plain??rawCopper)
    // 专业版的铜层在非金属化孔位置会额外闪画与钻径同大的圆。
    const top=layer==='top'?smd:[]
    const lands=[...[...through,...vias].map(expected),...top.map(rect)]
    requireMatch(sameRows(flashes,[...lands,...board.holes.map(expected)])||sameRows(flashes,lands),ext+' 焊盘或过孔铜环不符')
    const traces=[...segments(board.traces.filter(t=>t.layer===layer))].map(({trace,x1,y1,x2,y2})=>
      segment(xy({x:x1,y:y1}),xy({x:x2,y:y2}),trace.width))
    requireMatch(sameRows(traces,lines),ext+' 铜线不符')
    const solder=copper(available(mask))
    const openings=[...[...through,...board.holes].map(p=>[...xy(p),mm((p.diameter??p.drill)+.1)]),...top.map(masked)]
    requireMatch(!solder.lines.length&&sameRows(solder.flashes,openings),mask+' 阻焊开窗不符')
    total+=lines.length
  }
  if(board.artwork)legend=checkInk(board,available('.GTO'))
  else if(board.components.some(c=>c.kind))available('.GTO')
  const records=raw['test.ipc'].toString().split(/\r?\n/)
  const ipcSmd=records.filter(s=>s.startsWith('327')).map(s=>{
    const m=s.match(/^327(\S+)\s+(\S+)\s*-(\d+)\s+PA01X\s*(\d+)Y\s*(\d+)X(\d+)Y(\d+)R000 S2\s*$/)
    requireMatch(m,'IPC-D-356A 贴片记录不符')
    return [m[2],m[3],m[1],+m[4],+m[5],'R',+m[6],+m[7]]
  })
  requireMatch(sameRows(ipcSmd,smd.map(p=>[p.ref,p.number,p.net??'N/C',...rect(p)])),'贴片测试网表不符')
  const ipcVias=[]
  const ipc=records.filter(s=>s.startsWith('317')).flatMap(s=>{
    const v=s.match(/^317(\S+)\s+VIA\s+-\s+D(\d+)PA00X\s*(\d+)Y\s*(\d+)X(\d+)Y\s+S3\s*$/)
    if(v){ipcVias.push([v[1],+v[2],+v[3],+v[4],+v[5]]);return []}
    const m=s.match(/^317(\S+)\s+(\S+)\s*-(\d+)\s+D(\d+)PA00X\s*(\d+)Y\s*(\d+)X(\d+)Y/)
    requireMatch(m,'IPC-D-356A 测试点格式不符')
    return [[m[2],m[3],m[1],+m[4],+m[5],+m[6],+m[7]]]
  })
  requireMatch(sameRows(ipcVias,vias.map(v=>[v.net,mm(v.drill),...expected(v)])),'过孔测试网表不符')
  requireMatch(sameRows(ipc,through.map(p=>[p.ref,p.number,p.net??'N/C',mm(p.drill),...expected(p)])),'测试网表不符')
  const pick=rows(raw['pick.tsv']),bom=rows(raw['bom.tsv'])
  const refs=board.components.map(c=>c.ref)
  requireMatch(sameRows(pick.map(row=>row[0]),[...refs])&&sameRows(bom.flatMap(row=>row[3].split(/[,，]\s*/)),[...refs]),'位号清单不符')
  for(const c of board.components){
    const row=pick.find(r=>r[0]===c.ref)
    const near=(v,n)=>v.endsWith('mm')&&Math.abs(Number.parseFloat(v)-n)<=.011
    // Mid 为焊盘阵列中心，Ref 为封装参考点。SuperMini 的两者沿 Y 相差 0.64 mm。
    const mid=key=>{
      const axis=c.pads.map(p=>p[key])
      return (Math.min(...axis)+Math.max(...axis))/2
    }
    requireMatch(row[2]===c.footprint&&near(row[3],mid('x'))&&near(row[4],board.heightMm-mid('y'))&&
      near(row[5],c.x)&&near(row[6],board.heightMm-c.y)&&
      near(row[7],c.pads[0].x)&&near(row[8],board.heightMm-c.pads[0].y)&&
      +row[9]===c.pads.length&&row[10]==='T'&&+row[11]===0&&row[12]===(c.mount==='SMD'?'Yes':'No'),c.ref+' 贴装坐标不符')
    const item=bom.find(r=>r[3].split(/[,，]\s*/).includes(c.ref))
    requireMatch(item[4]===c.footprint&&item[5]===c.value,c.ref+' 原生 BOM 不符')
    if(c.source){
      requireMatch(Number(item[1])===item[3].split(/[,，]\s*/).length,c.ref+' 原生 BOM 用量不符')
      requireMatch(item[6]===c.source.mpn&&item[7]===c.source.maker,c.ref+' 原生 BOM 制造商或料号不符')
    }
  }
  return {ok:true,plated:plated.length,nonPlated:holes.length,segments:total,ipcPins:ipc.length+ipcSmd.length,components:refs.length,
    ...(smd.length?{smd:smd.length,paste:smd.length,vias:vias.length,ipcVias:ipcVias.length}:{}),
    ...(board.cornerRadiusMm!==undefined?{outline}:{}),...(plane?{plane}:{}),...(powerPlane?{powerPlane}:{}),...(legend?{legend}:{})}
}

export async function storeFabrication(dir,id,board,outputs){
  const raw=Object.fromEntries(files.map(n=>[n,Buffer.from(outputs?.[n]??'','base64')]))
  const checked=inspectFabrication(board,raw)
  const image=Buffer.from(outputs?.['schematic.png']??'','base64')
  const pdf=Buffer.from(outputs?.['schematic.pdf']??'','base64')
  if(image.length>32&&image.subarray(0,8).toString('hex')==='89504e470d0a1a0a')
    raw['schematic.png']=image
  const pcb=Buffer.from(outputs?.['pcb.png']??'','base64')
  if(pcb.length>32&&pcb.subarray(0,8).toString('hex')==='89504e470d0a1a0a')raw['pcb.png']=pcb
  if(pdf.subarray(0,5).toString()==='%PDF-'&&pdf.subarray(-64).toString().includes('%%EOF'))
    raw['schematic.pdf']=pdf
  if(board.artwork)requireMatch(raw['pcb.png']&&raw['schematic.png']&&raw['schematic.pdf'],'原生 PCB 图、原理图或 PDF 缺失，请重新检查')
  const folder=join(dir,'native-'+id)
  await mkdir(folder,{recursive:true})
  const hashes={}
  for(const n of Object.keys(raw)){
    await writeFile(join(folder,n),raw[n])
    hashes[n]=hash(raw[n])
  }
  return {...checked,hashes}
}

export async function readFabrication(dir,id,record){
  if(!record?.ok||!record.manufacturing?.ok)return {}
  const raw={}
  const attachments=['schematic.png','schematic.pdf','pcb.png'].filter(n=>record.manufacturing.hashes?.[n])
  for(const n of [...files,...attachments]){
    const content=await readFile(join(dir,'native-'+id,n))
    requireMatch(hash(content)===record.manufacturing.hashes[n],'原生制造文件已变化，请重新检查')
    raw['native/'+n]=content
  }
  return raw
}

// Compare two *individually checked* Pro plot archives. Pro can renumber
// apertures and emit unused definitions on every export. Keep every operation,
// replace a tool selection with its actual definition, and strip only generated
// time stamps. This comparison does not confer or reuse a native proof.
export function comparePlots(a,b){
  const first=unpackPlots(a,true),second=unpackPlots(b,true)
  function commands(name,data){
    const gerber=/^Gerber_[\w-]+\.G(?:[A-Z]{2}|\d+)$/.test(name)
    if(!gerber&&!name.endsWith('.DRL'))return hash(data)
    const defs=new Map(),steps=[]
    for(const row of data.toString('latin1').split(/\r?\n/)){
      if(/^(?:G04 EasyEDA Pro|;EasyEDA Pro Client) v[0-9.]+, \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\*?$/.test(row))continue
      const def=gerber&&row.match(/^%ADD(\d+)(.+)\*%$/)
      if(def){
        requireMatch(!defs.has(def[1]),'光圈编号重复，无法比较')
        defs.set(def[1],def[2])
        continue
      }
      const code=gerber&&row.match(/^(?:G54)?D([1-9]\d+)\*$/)
      if(code){
        requireMatch(defs.has(code[1]),'缺少使用的光圈定义')
        steps.push(['select',defs.get(code[1])])
      }else{
        if(gerber)requireMatch(!/D[1-9]\d+\*/.test(row),'无法比较内嵌的光圈切换')
        steps.push(row)
      }
    }
    return hash(JSON.stringify(steps))
  }
  const files=[...new Set([...first.keys(),...second.keys()])].sort()
  const changed=files.filter(n=>!first.has(n)||!second.has(n)||commands(n,first.get(n))!==commands(n,second.get(n)))
  return {files:files.length,changed,match:!changed.length}
}
