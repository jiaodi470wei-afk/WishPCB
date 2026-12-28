// Export actual board geometry, not a photograph or a bounding rectangle.
// The outline DXF deliberately contains NO switch outlines or component holes.
// A separate overlay is for fit review only. Both files share the pick origin.
import {createHash} from 'node:crypto'
import {radiusOf} from '../outline.mjs'
const tidy=n=>+n.toFixed(6)
const digest=data=>createHash('sha256').update(data).digest('hex')
const csv=rows=>Buffer.from('\ufeff'+rows.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n')
const colors={PCB_OUTLINE:7,MOUNT_NPTH:3,USB_BODY:1,HEADER_BODY:5,SWITCH_BODY:4,LAMP_BODY:6,
  PIN1_REF:2,LEAD_REF:8,USB_SHIELD:9}
export function outlineVertices(b){
  const {widthMm:w,heightMm:h}=b,r=radiusOf(b)
  if(!r)return [[0,0],[w,0],[w,h],[0,h]]
  if(!Number.isFinite(r)||r<0||2*r>=Math.min(w,h))throw Error('圆角超出板框。')
  // A CCW quarter circle from this vertex to the next. No chord approximation.
  const q=Math.tan(Math.PI/8)
  return [[r,0],[w-r,0,q],[w,r],[w,h-r,q],[w-r,h],[r,h,q],[0,h-r],[0,r,q]]
}
function accessLayer(c){
  if(c.ref==='J1')return 'USB_BODY'
  if(c.kind==='header')return 'HEADER_BODY'
  if(/^SW[12]$/.test(c.ref))return 'SWITCH_BODY'
  if(/^D(?:1|1[1-4])$/.test(c.ref))return 'LAMP_BODY'
}
export function fitModel(v){
  const b=v.board,w=b.widthMm,h=b.heightMm,r=radiusOf(b)
  if(!b.stm32?.hub||!v.spec.hub||w!==v.spec.widthMm||h!==v.spec.heightMm||r!==v.spec.cornerRadiusMm||
    ![w,h].every(n=>Number.isFinite(n)&&n>0)||b.holes.length!==4)throw Error('请使用已校验的通信板工程。')
  const holes=b.holes.map(p=>{
    if(!(p.drill>0&&p.x>0&&p.x<w&&p.y>0&&p.y<h))throw Error('安装孔尺寸或位置错误。')
    return {ref:p.id,x:p.x,y:tidy(h-p.y),d:p.drill}
  })
  const devices=b.components.filter(accessLayer).map(c=>{
    const {x,y,width,height}=c.body
    const pins=c.pads.map(p=>({n:String(p.number),net:p.net,x:p.x,y:tidy(h-p.y),d:p.drill}))
    const box=[x,h-y-height,x+width,h-y].map(tidy)
    const role=c.ref==='J4'?'主板 5 V 输入 · XH 正插':c.ref==='J1'?(v.spec.hub.external5V?'USB 通信与桥接侧供电':'通信和供电'):c.ref==='J2'?'SWD':c.ref==='J3'?'启动':
      c.ref==='SW1'?'复位':c.ref==='SW2'?'发送许可':c.ref==='D1'?'运行指示':
      c.ref.startsWith('D')?'端口活动灯':c.footprint.startsWith('JL102_')?c.value+' 螺钉端子净空':c.ref.startsWith('J2')?c.value==='TX LINK'?'发送跳帽':'终端跳帽':c.value
    return {ref:c.ref,role,layer:accessLayer(c),x:c.x,y:tidy(h-c.y),box,pins}
  })
  const usb=devices.find(p=>p.ref==='J1')
  if(!usb||tidy(usb.box[2]-w)!==2.81||devices.some(d=>!d.pins.length||d.pins[0].n!=='1'))
    throw Error('USB 接口或一脚方向待复核。')
  const plugs=devices.filter(p=>p.ref==='J4')
  if(plugs.length!==(v.spec.hub.external5V?1:0))throw Error('J4 与主板供电方式不符。')
  if(plugs.length){
    // XH, top entry, rotated 180°. The footprint origin is the hole
    // midpoint. Its housing is shifted towards +Y in the DXF frame.
    const {x,y,box,pins}=plugs[0],j=b.components.find(c=>c.ref==='J4')
    const target=[x-3.7,y-2.35,x+3.7,y+3.4].map(tidy)
    if(j.source?.mpn!=='B2B-XH-A(LF)(SN)'||j.footprint!=='XH_1x02_P2.50_R180'||
      box.some((a,i)=>a!==target[i])||pins.length!==2||pins.some((p,i)=>p.n!==String(i+1)||
        p.net!==['EXT5V','GND'][i]||p.d!==1||p.x!==tidy(x+(i?-1.25:1.25))||p.y!==y))
      throw Error('J4 的 XH 本体偏移、孔位或极性错误。')
  }
  return {w,h,r,outline:outlineVertices(b),holes,devices}
}

// ASCII DXF 2000. No third-party executables are required for export.
function renderDxf(m,overlay){
  const entities=[],layers=new Set(['0'])
  let index=128
  const handle=()=>((index++).toString(16).toUpperCase())
  function shape(kind,layer,...a){
    layers.add(layer)
    entities.push(0,kind,5,handle(),330,'1F',100,'AcDbEntity',8,layer,...a)
  }
  const loop=(l,points)=>shape('LWPOLYLINE',l,100,'AcDbPolyline',90,points.length,70,1,
    ...points.flatMap(([x,y,q])=>[10,tidy(x),20,tidy(y),...(q?[42,q]:[])]))
  const circle=(l,p,d)=>shape('CIRCLE',l,100,'AcDbCircle',10,p.x,20,p.y,30,0,40,tidy(d/2))
  loop('PCB_OUTLINE',m.outline)
  for(const p of m.holes)circle('MOUNT_NPTH',p,p.d)
  if(overlay)for(const c of m.devices){
    const [a,b,x,y]=c.box
    loop(c.layer,[[a,b],[x,b],[x,y],[a,y]])
    for(const p of c.pins){
      if(p.d)circle(c.ref==='J1'&&Number(p.n)>4?'USB_SHIELD':'LEAD_REF',p,p.d)
      if(p.n==='1')circle('PIN1_REF',p,.42)
    }
  }
  const header=[0,'SECTION',2,'HEADER',9,'$ACADVER',1,'AC1015',9,'$HANDSEED',5,'1000',
    9,'$INSUNITS',70,4,9,'$MEASUREMENT',70,1,9,'$INSBASE',10,0,20,0,30,0,
    9,'$EXTMIN',10,0,20,0,30,0,9,'$EXTMAX',10,tidy(m.w+(overlay?2.81:0)),20,m.h,30,0,0,'ENDSEC']
  const table=(name,id,rows)=>[0,'TABLE',2,name,5,id,330,0,100,'AcDbSymbolTable',70,rows.length,...rows.flat(),0,'ENDTAB']
  const tableRow=(tp,key,id,parent,sub,...details)=>[0,tp,5,id,330,parent,100,'AcDbSymbolTableRecord',100,sub,2,key,70,0,...details]
  const line=table('LTYPE','5',['ByBlock','ByLayer','Continuous'].map(k=>
    tableRow('LTYPE',k,handle(),'5','AcDbLinetypeTableRecord',3,'',72,65,73,0,40,0)))
  const layer=table('LAYER','2',[...layers].map(k=>
    tableRow('LAYER',k,handle(),'2','AcDbLayerTableRecord',62,colors[k]??7,6,'Continuous')))
  const spaces=[['1F','*Model_Space'],['1B','*Paper_Space']]
  const record=table('BLOCK_RECORD','1',[...spaces].map(([id,name])=>
    [0,'BLOCK_RECORD',5,id,330,'1',100,'AcDbSymbolTableRecord',100,'AcDbBlockTableRecord',2,name]))
  const blocks=spaces.flatMap(([id,name])=>[0,'BLOCK',5,handle(),330,id,100,'AcDbEntity',8,0,100,'AcDbBlockBegin',
    2,name,70,0,10,0,20,0,30,0,3,name,1,'',0,'ENDBLK',5,handle(),330,id,100,'AcDbEntity',8,0,100,'AcDbBlockEnd'])
  const rows=[...header,0,'SECTION',2,'TABLES',...line,...layer,...record,0,'ENDSEC',0,'SECTION',2,'BLOCKS',...blocks,
    0,'ENDSEC',0,'SECTION',2,'ENTITIES',...entities,0,'ENDSEC',0,'EOF']
  if(rows.some(n=>typeof n==='number'?!Number.isFinite(n):!/^[-_A-Za-z0-9$*]*$/.test(n)))throw Error('DXF 存在无效标记。')
  return Buffer.from(rows.map((v,i)=>i%2?v:String(v).padStart(3)).join('\r\n')+'\r\n','ascii')
}

export function mechanicalFiles(v){
  const m=fitModel(v)
  const outline=renderDxf(m,false),view=renderDxf(m,true)
  const positions=csv([
    ['位号','用途','引脚','网络','X mm','Y mm','钻孔直径 mm','主体左 X','主体下 Y','主体右 X','主体上 Y'],
    ...m.holes.map(p=>[p.ref,'非金属安装孔','','',p.x,p.y,p.d,'','','','']),
    ...m.devices.flatMap(c=>c.pins.map(p=>[c.ref,c.role,p.n,p.net??'NC',p.x,p.y,p.d||'',...c.box]))
  ])
  const guide=[
    '愿板 · '+v.id+' · 机械对接',
    '',
    '元件面朝上，从板框外接矩形左下角开始，X 向右，Y 向上，单位 mm。USB-B 插口朝右。',
    '实际板框 '+m.w+' × '+m.h+' mm，R'+m.r+'。孔位按设计值导出，未补偿刀具与加工公差。',
    'outline-mount.dxf 只含一条闭合板框 PCB_OUTLINE 和四个非金属安装孔 MOUNT_NPTH，可导入机械 CAD。',
    'access-map.dxf 叠加插座、跳帽底座、开关、指示灯的本体投影及引线位置。仅用于检查，禁止当作切割图。',
    'PIN1_REF 小圆圈只是 1 脚标记。LEAD_REF 和 USB_SHIELD 表示接插件或开关的实际通孔位置。',
    'access.csv 的 X、Y 为孔或焊盘中心，主体边界为名义封装投影。J1 向板外突出 2.81 mm。',
    ...(v.spec.hub.external5V?[
      'J1 仅给 USB 桥接侧供电，主板由 J4 单独供电，两侧共地。J4 锁扣朝上板边，右侧 1 脚接 +5 V，左侧 2 脚接 GND。',
      'J4 两孔中心距 2.50 mm，成品孔 Ø1.00 mm。塑壳中心较两孔中点向上偏 0.525 mm，插座高 7 mm，对插高约 9.8 mm。',
      '建议在 J4 塑壳四周各留 1 mm，对插后向上再预留 10 mm 直出线。请在 fit-3d.html 查看余量并按线束复测。',
      'D5 阴极条纹朝右。U8 的 1 脚在右上。STEP 的 D5 与 U8 包络含端头跨度，未单独绘制引脚。'
    ]:[]),
    '未计插头包胶、配套母座、跳帽本体、压线钳、弯线半径、按键帽、螺钉头和机壳公差，未指定外壳开孔。',
    '可用上一级 fit-check.pdf 按实际大小打印，复测 50 mm 标尺，再对照实物和厂商图纸。制板使用 native/gerber.zip。',
    '',
    'outline-mount.dxf  SHA-256 '+digest(outline),
    'access-map.dxf     SHA-256 '+digest(view),
    'access.csv         SHA-256 '+digest(positions),''
  ].join('\r\n')
  return {'mechanical/outline-mount.dxf':outline,'mechanical/access-map.dxf':view,
    'mechanical/access.csv':positions,'mechanical/README.txt':Buffer.from(guide)}
}
