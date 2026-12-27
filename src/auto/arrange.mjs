import {mm,header,passive} from '../stm32/parts.mjs'
import {sensorRows} from './sensors.mjs'

// Linear connector bank, driver beside VIN, inputs on the operator edge.
// Stack optional interfaces on the open right edge, with a connector-width
// gap between housings and a reserve for the sensor at the bottom of that edge.
const sidePorts=['J6','J8','J10','J7']
const gap=4.9
function sideSpan(s){
  const banks=[s.spi?5:0,s.pwm,s.gpio,s.adc].filter(Boolean)
  return banks.reduce((n,p)=>n+p*2.54,0)+Math.max(0,banks.length-1)*gap
}
export function rowFit(s){
  return s.tidy&&!s.keepPlacement&&s.controller==='wch'&&!s.expander&&s.gpio<=8&&sensorRows(s)<=1&&sideSpan(s)<=27
}

export function rowSize(s){
  const headers=2+4+(s.uart1?3:0)+(s.i2c?4:0)
  const width=Math.max(s.buzzer?55:sensorRows(s)?50:41,Math.ceil(16+headers*2.54+2*(1+Number(s.uart1)+Number(s.i2c))))
  const height=Math.max(s.buzzer?38:36,Math.ceil(8.5+sideSpan(s)+(sensorRows(s)?16.25:7)))
  return {width,height}
}

export function arrangeRow(s,parts,ports){
  const {widthMm:w,heightMm:h}=s
  const index=new Map(parts.map(c=>[c.ref,c]))
  const get=id=>index.get(id)
  function move(id,x,y){
    const c=get(id)
    if(!c)return
    const a=x-c.x,b=y-c.y
    for(const p of [c,c.body,...c.pads]){p.x=mm(p.x+a);p.y=mm(p.y+b)}
  }
  function group(ids,anchor,x,y){
    const c=get(anchor)
    if(!c)return
    const a=x-c.x,b=y-c.y
    for(const id of ids)if(get(id))move(id,get(id).x+a,get(id).y+b)
  }
  function rotate(id){
    const c=get(id)
    if(!c)return
    for(const p of c.pads){p.x=mm(2*c.x-p.x);p.y=mm(2*c.y-p.y)}
    c.footprint+='_R180'
  }
  // The terminal order remains the one exported to the netlist and firmware.
  const bank=['J1','J4','J2','J5'].map(id=>ports.find(p=>p.ref===id)).filter(Boolean)
  const span=bank.reduce((sum,p)=>sum+(p.signals.length-1)*2.54,0)
  const pitch=(w-18-span)/(bank.length-1)
  let at=9
  for(const p of bank){
    if(p.ref!=='J1')Object.assign(get(p.ref),header(p,mm(at),3))
    at+=(p.signals.length-1)*2.54+pitch
  }
  rotate('J2')
  const side=sidePorts.map(id=>ports.find(p=>p.ref===id)).filter(Boolean)
  const reserve=sensorRows(s)?16.25:7
  let y=mm(8.5+Math.min(4,(h-reserve-8.5-sideSpan(s))/2))
  for(const p of side){
    Object.assign(get(p.ref),header(p,w-3,y,true))
    if(p.ref==='J6')move('R2',w-10.5,mm(y+2.54))
    y=mm(y+2.54*(p.signals.length-1)+gap)
  }
  const center=Math.round((s.buzzer?w*.51:w*.46)*2)/2
  const row=Math.round(h/2)
  group(['U1','C1','C7','R1','C8'],'U1',center,row)
  move('R1',s.buzzer&&Math.abs(center-8.25-20.25)<=1.25?20.25:center-8.25,row-1.75)
  move('C1',center-4.875,row+3.125)
  Object.assign(get('C8'),passive('C8','100nF',center-5.5,row-.25,'GND','NRST',true))
  rotate('C8')
  move('C7',center+1.375,row+5.625)
  group(['U2','C9','C10','R7','D2'],'U2',10.2,9.75)
  if(s.buzzer){
    // Keep the positive terminal towards the input. A 180-degree rotation
    // (never a mirror) puts the MOSFET drain toward BZ1 and gate toward U1.
    const bx=9,by=row+1
    move('BZ1',bx,by)
    move('D3',bx-6.5,by)
    move('C17',bx-1.4,13.5)
    move('Q1',bx+7.75,by+2.5)
    move('R10',bx+11.25,by+3.5)
    move('R11',bx+11.25,by+5.5)
    rotate('Q1')
    rotate('R10')
  }
  const edge=h-7.25
  const mid=Math.max(18,center-5.5)
  move('SW1',mid-8,edge)
  move('SW2',mid+8,edge)
  if(h<40&&get('R8')){
    Object.assign(get('R8'),passive('R8','10K',center-4.25,edge-4.125,s.rail,'KEY_N'))
  }else move('R8',center,edge-4.75)
  move('R6',mid+1.625,edge)
  move('D1',mid-1.625,edge)
  rotate('R6')
  rotate('SW1')
  if(s.i2c){
    const j=get('J5')
    const axis=Math.round(j.pads[0].x*8)/8+.75
    Object.assign(get('R5'),passive('R5','4K7',axis,8.5,s.rail,'SCL'))
    Object.assign(get('R4'),passive('R4','4K7',axis,10.5,s.rail,'SDA'))
  }
  const sx=Math.round((w-9)*8)/8,sy=h-11.5
  group(['U8','R13','C19','C20','C21'],'U8',sx,sy)
  group(['U5','C15'],'U5',sx,row)
  group(['U6','C16'],'U6',w-11,row)
  group(['U3','C13','R9'],'U3',sx,row)
  group(['U4','C14'],'U4',sx,row)
}
