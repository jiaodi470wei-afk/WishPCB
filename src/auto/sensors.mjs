import {copper,gap} from '../stm32/geometry.mjs'
import {auxiliaryParts} from '../stm32/peripherals.mjs'
import {mm,body,smd,th,passive} from '../stm32/parts.mjs'
import {humidityPart,isSht} from './climate.mjs'
import {tiltParts} from './tilt.mjs'
import {parts} from './catalog.mjs'

function als(x,y){
  const nets=['SCL','3V3','GND','SDA']
  return [{ref:'U5',kind:'als',value:'VEML7700',source:parts.light,x,y,price:6.35,
    footprint:'VEML7700_TOP_P1.27',body:body(x,y,6.8,3),
    pads:nets.map((n,i)=>smd(i+1,i===1?'VDD':n,n,x+(i-1.5)*1.27,y+1,.7,1.6))},
    passive('C15','100nF',x+.125,y+3.125,'3V3','GND')]
}
function sht(s,cx,y){
  // Sensirion SHT4x DS 7.3 figures 17/18. Pin 1 is at top left.
  // Align the central exclusion and four escape points with the 1/8 mm routing grid.
  const x=Math.round(cx*8)/8
  const p=humidityPart(s)
  return [{ref:'U6',kind:'humidity',value:p.model,source:p.source,x,y,price:p.unit,
    footprint:'SHT4x_DFN4_1.5x1.5_P0.80',body:body(x,y,1.5,1.5),
    pads:[['SDA','SDA',-.7,-.4],['SCL','SCL',-.7,.4],['VDD','3V3',.7,.4],['VSS','GND',.7,-.4]]
      .map(([name,net,a,b],i)=>smd(i+1,name,net,x+a,y+b,.5,.3))},
    passive('C16','100nF',x+2.125,y,'GND','3V3',true)]
}
function dht(x,y){
  return [{ref:'U6',kind:'humidity',value:'DHT20',source:parts.humidity,x,y,price:6.82,
    footprint:'DHT20-SIP4-P2.54',body:body(x,y,13.2,6.4),
    pads:['3V3','SDA','GND','SCL'].map((n,i)=>({...th(i+1,i?'SDA GND SCL'.split(' ')[i-1]:'VDD',n,x+(i-1.5)*2.54,y,.95),diameter:1.7}))},
    passive('C16','100nF',x-3.125,y+4.5,'3V3','GND')]
}
function sounder(x,y){
  // Positive to 5 V, never source coil current through a GPIO. D3 cathode at +5 V.
  const mosX=x-7.75,mosY=y+1.375
  return [
    {ref:'BZ1',kind:'buzzer',value:'5V ACTIVE',x,y,source:parts.buzzer,price:3.3,body:body(x,y,9.6,9.6),
      footprint:'CMI-9605IC_P5.00',pads:['5V','BZ_N'].map((n,i)=>({...th(i+1,i?'NEG':'POS',n,x,y+(i?2.5:-2.5),.8),diameter:2}))},
    {ref:'Q1',kind:'nmos',value:'AO3400A',source:parts.mos,x:mosX,y:mosY,price:.36,
      footprint:'SOT-23_P0.95',body:body(mosX,mosY,1.6,3),
      pads:[['G','GATE',-1.15,-.95],['S','GND',-1.15,.95],['D','BZ_N',1.15,0]].map(([name,n,a,b],i)=>smd(i+1,name,n,mosX+a,mosY+b,1,.65))},
    {ref:'D3',kind:'schottky',value:'1N5819HW',source:parts.clamp,x:x+6.5,y,price:.22,
      footprint:'SOD-123_V',body:body(x+6.5,y,1.8,2.85),pads:['5V','BZ_N'].map((n,i)=>smd(i+1,i?'A':'K',n,x+6.5,y+(i?1.575:-1.575),.95,.9))},
    passive('C17','10uF',x-7.75,y-2.875,'GND','5V'),
    passive('R10','330R',x-11.25,y+.375,'BEEP','GATE'),
    passive('R11','100K',x-11.25,y+2.375,'GATE','GND')
  ]
}

export function sensorRows(s){
  return Number(!!s.tilt)+Number(!!s.humidity)+Number(!!s.light)+Number(!!s.accessories?.thermometer)+Number(!!s.accessories?.memory)
}

export function sensorParts(s){
  const {widthMm:w,heightMm:h}=s,items=[]
  const add=(...elements)=>items.push(...elements)
  const sx=mm(w-15.75)
  let row=10
  if(s.tilt){add(...tiltParts(s.tiltPart,sx,row));row+=10}
  // A DFN with left-only escapes cannot sit between two packages that
  // need both bus lines on their right. Finish this stack at the DFN.
  const endDfn=s.tidy&&s.humidity&&s.light&&isSht(s)
  if(s.humidity&&!endDfn){add(...(isSht(s)?sht(s,sx,row):dht(sx,row)));row+=isSht(s)?7.5:10.5}
  if(s.light){add(...als(sx,row));row+=9}
  if(endDfn){add(...sht(s,sx,row));row+=7.5}
  const aux=auxiliaryParts(s,passive)
  for(const [u,group] of [['U3',['U3','C13','R9']],['U4',['U4','C14']]]){
    const ic=aux.find(c=>c.ref===u)
    if(!ic)continue
    const dx=sx-ic.x,dy=row-ic.y
    for(const c of aux.filter(c=>group.includes(c.ref))){
      for(const p of [c,c.body,...c.pads]){p.x=mm(p.x+dx);p.y=mm(p.y+dy)}
      add(c)
    }
    row+=9
  }
  if(s.buzzer)add(...sounder(mm(w-14),mm(h-14)))
  return items
}

// Inspect continuous segments, including the round trace ends and drilled vias.
// The package may extend 0.8 mm from its centre. Only four land strips are allowed.
export function climateClear(board){
  const sensor=board.components.find(c=>c.ref==='U6')
  if(!sensor||sensor.footprint!=='SHT4x_DFN4_1.5x1.5_P0.80')return false
  const {x,y}=sensor
  const rect=(a,b,u,v)=>({rect:true,x:x+a,y:y+b,u:x+u,v:y+v,r:0})
  const top=[rect(-.45,-.8,.45,.8),rect(-.8,-.8,.8,-.55),rect(-.8,-.25,.8,.25),rect(-.8,.55,.8,.8)]
  const bottom=rect(-1,-1,1,1)
  const zone=board.ground?.keepouts?.find(k=>k.name==='U6')
  if(!zone||zone.x!==x-1.125||zone.y!==y-1.125||zone.width!==2.25||zone.height!==2.25)return false
  return copper(board).every(o=>
    (!(o.layers&2)||gap(bottom,o)>0)&&(!(o.layers&1)||o.kind==='smd'&&o.ref.startsWith('U6.')||top.every(t=>gap(t,o)>.001)))
}
