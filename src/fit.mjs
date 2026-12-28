import {assemblyGraphics} from './eda/artwork.mjs'

// 一套按毫米排版的顶视图。浏览器使用中文 SVG，PDF 用内置字体，避免依赖本机字体或浏览器打印缩放。
const n=v=>+v.toFixed(5)
const dark='#142b3a',blue='#145e78',quiet='#4a626d',faint='#beced3',copper='#ac542b'
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const size=(s,max)=>Math.min(s,max)
function drawing(board,page){
  const {widthMm:w,heightMm:h,components,holes}=board
  const items=[]
  const path=(points,stroke=dark,width=.2)=>items.push({points,stroke,width})
  const line=(a,b,x,y,stroke,width)=>path([[a,b],[x,y]],stroke,width)
  const circle=(x,y,r,stroke=dark,width=.16,fill=null)=>items.push({x,y,r,stroke,width,fill})
  const text=(x,y,en,s=3,color=dark,bold=false,cn=en)=>items.push({x,y,en:String(en),cn:String(cn),s,color,bold})
  const pads=components.flatMap(c=>c.pads)
  const surface=pads.filter(p=>p.smd).length
  const padLabel=surface?(pads.length-surface)+' PTH + '+surface+' SMD':pads.length+' PTH'
  const wide=page===420,layout=board.stm32?.surface
  const top=layout?47:47+(100-h)*.17,left=(page-w)/2
  const legends=assemblyGraphics(board)
  text(15,18,'WISHPCB',5.7,blue,true)
  text(53,18,'Component fit check',5.4,dark,true,'器件与孔位核对')
  text(page-52,18,'1 : 1    /    '+(wide?'A3':'A4')+'    /    mm',3.45,dark,true)
  line(15,22,page-15,22,blue,.55)
  text(15,28,'TOP VIEW    |    '+components[0].value+'    |    '+w+' x '+h+' mm    |    '+padLabel+'    /    '+holes.length+' NPTH',3.25,quiet,true,
    '元件面顶视     /     '+components[0].value+'     /     '+w+' × '+h+' mm     /     '+(surface?padLabel:pads.length+' 个焊孔')+'     /     '+holes.length+(layout?' 个非金属化孔':' 个安装孔'))
  text(15,34,'Print at actual size (100%). Disable fit-to-page. Check the 50 mm scale before comparing parts.',3,quiet,false,
    '打印时选择实际大小（100%），关闭适应页面。先量下方 50 mm 标尺，再核对实物。')
  const rect=(x,y,w,h,stroke,width)=>path([[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]],stroke,width)
  const r=board.cornerRadiusMm??0
  if(r){
    items.push({x:left,y:top,w,h,r,stroke:dark,width:.18})
    text(left+w-15,top-5.35,'4x R'+r,2.65,quiet,true,'4× R'+r)
  }else rect(left,top,w,h,dark,.18)
  const span=(x1,y1,x2,y2)=>{
    line(x1,y1,x2,y2,quiet,.14)
    for(const [x,y] of [[x1,y1],[x2,y2]])line(x-.8,y+.8,x+.8,y-.8,quiet,.16)
  }
  span(left,top-4,left+w,top-4)
  span(left-4,top,left-4,top+h)
  text(page/2-String(w).length*.84,top-5.35,w,2.85,quiet)
  text(left-7-String(h).length*1.7,top+h/2+1,h,2.85,quiet)
  for(const hole of holes){
    const x=left+hole.x,y=top+hole.y
    circle(x,y,hole.drill/2,dark,.13)
    line(x-1.8,y,x+1.8,y,quiet,.11)
    line(x,y-1.8,x,y+1.8,quiet,.11)
  }
  for(const c of components){
    if(layout&&c.kind==='pot'){
      const x=left+c.x,y=top+c.y
      circle(x,y,3,blue,.15)
      line(x-1,y,x+1,y,blue,.15)
      line(x,y-1,x,y+1,blue,.15)
    }
    const g=legends.get(c.ref)
    for(const s of g.paths){
      if(s.circle)circle(left+s.circle[0],top+s.circle[1],s.circle[2],quiet,.12)
      else path(s.points.map(([x,y])=>[left+x,top+y]),quiet,Math.min(s.width,.16))
    }
    if(g.label)text(left+g.label.x-.38*c.ref.length,top+g.label.y+.41,c.ref,1.2,dark,true)
    for(const t of g.labels){
      if(!['K','1','4','5','8','USB-C','HOLD','KEY','TEMP'].includes(t.value))continue
      text(left+t.x-.35*t.value.length,top+t.y+.37,t.value,1.06,quiet,true)
    }
    for(const pad of c.pads){
      const x=left+pad.x,y=top+pad.y,r=pad.diameter/2
      const first=pad.number==='1'
      if(pad.smd){
        rect(x-pad.width/2+.04,y-pad.height/2+.04,pad.width-.08,pad.height-.08,first?copper:blue,.08)
        continue
      }
      circle(x,y,r,first?copper:blue,.09,first?copper:blue)
      // 白色圆孔的边界恰为设计钻径。十字标出中心，颜色标出 1 脚。
      circle(x,y,pad.drill/2,'#ffffff',0,'#ffffff')
      line(x-.19,y,x+.19,y,quiet,.07)
      line(x,y-.19,x,y+.19,quiet,.07)
    }
  }
  const ruler=top+h+11
  for(let i=0;i<=50;i++)line(15+i,ruler,15+i,ruler-(i%10===0?3.5:i%5===0?2.5:1.45),dark,.16)
  line(15,ruler,65,ruler,dark,.2)
  text(68,ruler,'50 mm',3,blue,true)
  circle(95,ruler-1,.82,copper,.1,copper)
  text(98,ruler,'Pin 1',3,quiet,false,'1 脚')
  // The centres move inwards for larger mounting holes and corner radii.
  // Exclude locating pins and unplated holes belonging to components.
  const mounts=holes.filter(p=>!p.owner).slice(0,4)
  const pitch=k=>n(Math.max(...mounts.map(p=>p[k]))-Math.min(...mounts.map(p=>p[k])))
  text(117,ruler,'H1-H4    /    '+mounts[0].drill+' mm    /    '+pitch('x')+' x '+pitch('y')+' mm',3,quiet,false,
    '安装孔    '+mounts[0].drill+' mm    /    中心距    '+pitch('x')+' × '+pitch('y')+' mm')
  const rowY=ruler+14
  const instrument=components[0].feature==='instrument'
  const panel=instrument||!!board.stm32||!!board.core||components[0].feature==='panel'
  if(layout){
    const ports=components.filter(c=>/^(J|SW|RV)\d+$/.test(c.ref)).sort((a,b)=>a.y-b.y||a.x-b.x)
    const columns=wide?3:1,span=(page-24)/columns,per=Math.ceil(ports.length/columns)
    const step=Math.min(6.5,(255-rowY)/(per+.5))
    for(let column=0;column<columns;column++){
      const offset=15+column*span
      const col=[0,13,46,66,86,102]
      const labels=['位号','面板 / 端子','基准 X','基准 Y','孔径','首脚']
      ;['Ref','Part / port','Origin X','Origin Y','Drill','Pin 1'].forEach((v,i)=>text(offset+col[i],rowY,v,2.7,blue,true,labels[i]))
      line(offset,rowY+1.3,offset+span-6,rowY+1.3,blue,.28)
      ports.slice(column*per,(column+1)*per).forEach((c,i)=>{
        const y=rowY+step*(i+1)+.6
        const name=c.kind==='button'?c.pads[0].net:c.value
        const data=[c.ref,name,n(c.x),n(h-c.y),c.pads[0].drill,c.pads[0].net??'NC']
        data.forEach((v,j)=>text(offset+col[j],y,v,Math.min(2.7,step*.67,((col[j+1]??span-6)-col[j]-1)/(String(v).length*.61)),j?dark:blue,!j))
      })
    }
    if(wide){
      text(216,28,'PANEL  /  1:1     +    Shaft center     /    Full component list in assembly-check.csv',3.3,blue,true,
        '面板安装核对     /     十字为旋钮轴心     /     全部位号与 1 脚坐标见 assembly-check.csv')
      text(216,34,'Do not use as a cutout drawing. Verify travel and connector access with parts fitted.',3,quiet,false,
        '仅供位置核对。请用样件核实旋帽、按键行程、接口插拔和机壳开孔。')
    }
  }else{
    const col=[15,29,65,118,138,157,174]
    const head=['Ref','Part / port','Footprint','X','Y','Drill','Pin 1']
    const zh=['位号','型号 / 端口','封装','X','Y','孔径','1 脚网络']
    head.forEach((value,i)=>text(col[i],rowY,value,3,blue,true,zh[i]))
    line(15,rowY+2,195,rowY+2,blue,.3)
    const step=Math.min(7.4,(256-rowY)/(components.length+.4))
    for(const [i,c] of components.entries()){
      const y=rowY+step*(i+1)+.6
      const values=[c.ref,c.value,c.footprint,n(c.x),n(h-c.y),c.mount==='SMD'?'SMD':c.pads[0].drill,c.pads[0].net??c.pads[0].name+' (NC)']
      values.forEach((v,j)=>{
        const w=(col[j+1]??196)-col[j]-1.5
        text(col[j],y,v,panel?Math.min(2.86,step*.68,w/(String(v).length*.61)):size(2.86,w/(String(v).length*.61)),j===0?blue:dark,j===0)
      })
      const gap=panel?Math.min(1.66,step*.34):1.66
      line(15,y+gap,195,y+gap,faint,.13)
    }
  }
  text(15,264,'XY = footprint origin from bottom left. Drill sizes are nominal. Compare actual outlines and lead pitch.',2.85,quiet,false,
    '表中坐标取板框左下角为原点，Y 向上。孔径为设计值。请核对实物外形、引脚跨距和线束顺序。')
  if(board.stm32?.drive){
    const d=board.stm32.drive
    text(15,270,'J1 logic only. J13 dry NC loop. J14 +'+d.motorV+'V / GND. J15 A1 / A2.'+(d.axes===2?' J16 B2 / B1.':'')+' C45 negative stripe up.',2.85,dark,true,
      'J1 只供逻辑。J13 接常闭触点。J14 左 +'+d.motorV+' V 右 GND。J15 左 A1 右 A2。'+(d.axes===2?'J16 左 B2 右 B1。':'')+'C45 负极带朝上。')
  }else if(board.stm32?.hub?.external5V){
    text(15,270,'J1 USB bridge only. J4 right pin +5V, left GND. Do not join positive rails. D5 stripe right. SWD VTref only.',2.85,dark,true,
      'J1 仅供通信桥。J4 右侧 1 脚接 5 V，左侧接地，禁止并接两路正端。D5 条纹向右。J2 首脚仅作电压参考。')
  }else if(board.stm32?.usbLink){
    text(15,270,'J1 USB-B faces right, pin 1 = VBUS, 2 = D-, 3 = D+, 4 = GND. SWD pin 1 = VTref only. J3 open for Flash boot.',2.85,dark,true,
      'J1 USB-B 右出，1 脚 VBUS、2 脚 D-、3 脚 D+、4 脚地。J2 首脚仅供电压参考，正常启动时 J3 断开。')
  }else if(board.core){
    text(15,270,'U1 pin 1 at upper left. J1 pin 1 = '+board.core.inputV+' V. Check polarity and the J2 pinout.',2.85,dark,true,
      'U1 左上为 1 脚。J1 首脚接稳压 '+board.core.inputV+' V。按接口表核对 J2 引脚与极性。')
  }else if(board.stm32){
    text(15,270,'U1 pin 1 at upper left. J1 pin 1 = '+board.stm32.inputV+' V, pin 2 = GND. SWD pin 1 = VTref only. J3 open for Flash boot.',2.85,dark,true,
      'U1 的 1 脚在左上方。J1 的 1 脚接稳压 '+board.stm32.inputV+' V，2 脚接地。J2 首脚仅供电压参考，正常启动时 J3 断开。')
  }else if(instrument){
    const hasFan=components.some(c=>c.ref==='U4')
    text(15,270,hasFan?'U1 USB-C up. J4 = external 5V / GND. J5 = fan + / switched return. C5 positive lead up.':
      'U1 USB-C up. XIAO socket row spacing 15.24 mm. I2C headers = GND, 3V3, SDA, SCL. Verify terminal order.',2.85,dark,true,
      hasFan?'U1 的 USB-C 朝上。J4 为外接 5 V 与地。J5 为风扇正极与受控负极。C5 上正下负。':
      'U1 的 USB-C 朝上。主控座排距 15.24 mm。I²C 排针自上而下为 GND、3V3、SDA、SCL。')
  }else if(panel){
    text(15,270,'J1 pin 1 = +5V, pin 2 = GND. LED pin 1 = K. B3F-6020 switch pitch 5 mm. Check the two-pin variant.',2.85,dark,true,
      'J1 的 1 脚接稳压 5 V，2 脚接地。灯的 1 脚为阴极。按键用两脚 B3F-6020，跨距 5 mm。')
  }else if(components.some(c=>c.kind==='thermometer')){
    text(15,270,'U2   /   Flat side down on this drawing. GND, DQ, 3V3 from left. Form the middle lead 1.27 mm toward the flat side.',2.85,dark,true,
      'U2 平面朝图下方。从左到右为 GND、DQ、3V3，中脚向平面侧预弯 1.27 mm。')
  }else if(components[0].kind==='comparator'){
    const ntc=components.some(c=>c.kind==='thermistor')
    text(15,270,'U1 notch up. J1 = +5V / GND. D1 pin 1 = K. '+(ntc?'R2 form to 2.54 mm. Keep bead off PCB.':'R2 pitch 3.4 mm. Shield from D1.'),2.85,dark,true,
      'U1 缺口向上。J1 的 1 脚接正 5 V、2 脚接地。D1 的 1 脚为阴极。'+(ntc?'R2 预弯至 2.54 mm，珠体离板。':'R2 跨距 3.4 mm，避开 D1 光线。'))
  }else if(components[0].kind==='timer'){
    text(15,270,'U1 notch up.   J1 pin 1 = +5V, pin 2 = GND.   D1 pin 1 = K.   C4 pin 1 = positive.',2.85,dark,true,
      'U1 缺口向上。J1 的 1 脚接正 5 V、2 脚接地。D1 的 1 脚为阴极。C4 的 1 脚为正极。')
  }else{
    const passive=components[0].kind==='upstream'
    text(15,270,passive?'J0 host   /   GND, 3V3, SDA, SCL from top. Use 3.3 V only.':'U1 USB-C faces up. Verify the module pinout and clearances against the actual part.',2.85,dark,true,
      passive?'J0 外接主机，从上往下为 GND、3V3、SDA、SCL。只接 3.3 V。':'U1 的 USB-C 朝图上方。请按实物核对引脚定义及板边净空。')
  }
  line(15,276,page-15,276,blue,.35)
  text(15,282,'ASSEMBLY REFERENCE    /    Verify the physical parts before ordering. Use the checked Gerber for manufacturing.',2.83,blue,true,
    '仅供装配核对。下单前检查实物和板厂规则，制造使用已复验的原生光绘文件。')
  return items
}

function svg(items,page){
  const rows=items.map(t=>{
    if(t.en!=null)return '<text x="'+n(t.x)+'" y="'+n(t.y)+'" font-size="'+n(t.s)+'" font-weight="'+(t.bold?700:400)+'" fill="'+t.color+'">'+esc(t.cn)+'</text>'
    const style=' stroke="'+t.stroke+'" stroke-width="'+n(t.width)+'" fill="'+(t.fill??'none')+'"/>'
    if(t.w)return '<rect x="'+n(t.x)+'" y="'+n(t.y)+'" width="'+n(t.w)+'" height="'+n(t.h)+'" rx="'+n(t.r)+'"'+style
    return t.points?'<polyline points="'+t.points.map(([x,y])=>n(x)+','+n(y)).join(' ')+'"'+style:
      '<circle cx="'+n(t.x)+'" cy="'+n(t.y)+'" r="'+n(t.r)+'"'+style
  })
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+page+'mm" height="297mm" viewBox="0 0 '+page+' 297" font-family="Arial, Microsoft YaHei, sans-serif" stroke-linejoin="round">\n<title>愿板 · 1∶1 装配与孔位核对</title>\n<rect width="'+page+'" height="297" fill="white"/>\n'+rows.join('\n')+'\n</svg>\n'
}

function pdf(items,page){
  const pt=v=>n(v*72/25.4)
  const xy=(x,y)=>pt(x)+' '+pt(297-y)
  const rgb=color=>color.slice(1).match(/../g).map(s=>n(parseInt(s,16)/255)).join(' ')
  const stream=['1 j']
  for(const t of items){
    if(t.en!=null){
      const str=t.en.replace(/[^\x20-\x7e]/g,'?').replace(/[()\\]/g,'\\$&')
      stream.push(rgb(t.color)+' rg BT /F'+(t.bold?2:1)+' '+pt(t.s)+' Tf '+xy(t.x,t.y)+' Td ('+str+') Tj ET')
      continue
    }
    stream.push(rgb(t.stroke)+' RG '+pt(t.width)+' w')
    if(t.fill)stream.push(rgb(t.fill)+' rg')
    if(t.w){
      const {x,y,r}=t,k=r*.55228475,b=y+t.h,a=x+t.w
      const arc=(i,j,u,v,s,t)=>xy(i,j)+' '+xy(u,v)+' '+xy(s,t)+' c'
      stream.push(xy(x+r,y)+' m',xy(a-r,y)+' l',arc(a-r+k,y,a,y+r-k,a,y+r),
        xy(a,b-r)+' l',arc(a,b-r+k,a-r+k,b,a-r,b),
        xy(x+r,b)+' l',arc(x+r-k,b,x,b-r+k,x,b-r),
        xy(x,y+r)+' l',arc(x,y+r-k,x+r-k,y,x+r,y),'h')
    }else if(t.points)stream.push(t.points.map(([x,y],i)=>xy(x,y)+(i?' l':' m')).join(' '))
    else{
      const {x,y,r}=t,k=.55228475*r
      stream.push(xy(x+r,y)+' m')
      for(const points of [[[r,k],[k,r],[0,r]],[[-k,r],[-r,k],[-r,0]],[[-r,-k],[-k,-r],[0,-r]],[[k,-r],[r,-k],[r,0]]])
        stream.push(points.map(([a,b])=>xy(x+a,y+b)).join(' ')+' c')
      stream.push('h')
    }
    stream.push(t.fill?(t.width?'B':'f'):'S')
  }
  const content=stream.join('\n')+'\n'
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+pt(page)+' '+pt(297)+'] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    ...['Helvetica','Helvetica-Bold'].map(font=>'<< /Type /Font /Subtype /Type1 /BaseFont /'+font+' >>'),
    '<< /Length '+content.length+' >>\nstream\n'+content+'endstream']
  let data='%PDF-1.4\n'
  const offsets=['0000000000 65535 f ']
  objects.forEach((s,i)=>{
    offsets.push(String(data.length).padStart(10,'0')+' 00000 n ')
    data+=(i+1)+' 0 obj\n'+s+'\nendobj\n'
  })
  return Buffer.from(data+'xref\n0 '+offsets.length+'\n'+offsets.join('\n')+'\ntrailer\n<< /Root 1 0 R /Size '+offsets.length+' >>\nstartxref\n'+data.length+'\n%%EOF\n','ascii')
}

export function fitWidth(board){
  return board.stm32?.surface&&(board.widthMm>172||board.heightMm>100||
    board.components.filter(c=>/^(J|SW|RV)\d+$/.test(c.ref)).length>18)?420:210
}
export function fitCheck(board){
  const page=fitWidth(board)
  const items=drawing(board,page)
  return {'fit-check.svg':svg(items,page),'fit-check.pdf':pdf(items,page)}
}
