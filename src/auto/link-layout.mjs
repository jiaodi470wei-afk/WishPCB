import {mm,passive,header} from '../stm32/parts.mjs'
import {bankLocation} from './pwm.mjs'
import {linkParts} from './usb.mjs'

// Allocate horizontal space by package, including bypass and a routing aisle.
// Air and light stay on the edge opposite the load switch and regulator.
function sensorBays(s){
  return [
    [s.light,'U5',['C15'],10],
    [s.humidity,'U6',['C16'],s.humidityPart==='DHT20'?16:8],
    [s.tilt,'U8',['C19','C20','C21','R13'],15],
    [s.thermometer,'U3',['C13','R9'],14],
    [s.accessories?.memory||s.eeprom||s.logging||s.parameters&&!s.parameters.internal,'U4',['C14'],12]
  ].filter(([yes])=>yes)
}
function bayWidth(s){return sensorBays(s).reduce((a,b)=>a+b[3],0)}
export function linkSize(s){
  const outs=(s.uart2?9:0)+(s.spi?17:0)+(s.gpio?(s.gpio+1)*2.54+2:0)+(!s.expander&&s.pwm?(s.pwm+1)*2.54+2:0)
  const width=Math.ceil(Math.max(s.buzzer?74:70,40+bayWidth(s)+(s.powerLed?4:0),20+outs))
  const height=Math.ceil(Math.max(52,s.adc*3.25+37)+(s.uart3?8:0)+(s.tilt||s.humidityPart==='DHT20'?4:0))
  return {width,height}
}

export function linkOrigin(s,h){
  return {x:Math.round((s.widthMm-9)/2)+(s.placement?.x??0),
    y:Math.round((Math.min(h,55)+8)/2)+(s.placement?.y??0)}
}

export function arrangeLink(s,h,parts,ports){
  const {widthMm:w,heightMm:all}=s
  const index=new Map(parts.map(c=>[c.ref,c]))
  const move=(id,x,y,group=[])=>{
    const c=index.get(id)
    if(!c)return
    const dx=x-c.x,dy=y-c.y
    for(const item of [c,...group.map(name=>index.get(name)).filter(Boolean)]){
      for(const t of [item,item.body,...item.pads]){t.x=mm(t.x+dx);t.y=mm(t.y+dy)}
    }
  }
  const flip=(...ids)=>{
    for(const id of ids){
      const c=index.get(id)
      if(!c)continue
      for(const p of c.pads){p.x=mm(c.x*2-p.x);p.y=mm(c.y*2-p.y)}
      c.footprint+='_R180'
    }
  }
  const {x,y}=index.get('U1'),side=mm(Math.round(Math.min(h,56)/2)-10.5)
  const add=(...rows)=>parts.push(...rows)
  add(...linkParts(s,side))
  move('U2',w-28,side-2.5)
  move('C9',w-24.75,side-2.5)
  move('C10',w-31.25,side-2.5)
  flip('U2','C9','C10','SW1')
  move('R7',w-21,5.75,['D2'])
  move('SW1',8.5,y-4)
  if(s.tidy){
    move('C1',x-6,y-4.5)
    if(s.placement?.boot){
      move('R2',x-(s.placement?.keyNorth?1.875:1.5),y-9.25)
      flip('R2')
    }else move('R2',x,y-9.25)
  }
  // A second row keeps the debug pair clear of the switch body.
  if(s.placement?.keyNorth){
    const dx=s.placement.keyNorth
    move('SW2',x+dx,y-14.75)
    move('R8',x+dx-2.5,y-9.25)
  }else{
    move('SW2',x+8,y-9)
    move('R8',x+3.25,y-9)
  }
  move('D1',16.25,y-4,['R6'])
  if(s.tidy)flip('R6','D1')
  const crystal=!!index.get('Y1')
  if(!crystal){
    flip('C8')
    move('C8',x-9,y-2)
    move('R1',x-11.25,y-2)
  }
  const pull=s.tidy?(s.placement?.pull??1):0
  move('R4',x-5.25+pull,15)
  move('R5',x-3+pull,15)
  move('BZ1',w-22,h-10.5,['D3','C17','Q1','R10','R11'])
  const bays=sensorBays(s)
  if(s.tidy&&s.placement?.air&&s.humidity&&s.light)bays.splice(0,2,bays[1],bays[0])
  let start=3.5+(s.uart3?5:0)
  const pace=Math.min(s.tidy?(s.placement?.pitch??0):3,Math.max(0,(w-36-start-bayWidth(s))/Math.max(1,bays.length-1)))
  for(const [,id,refs,width] of bays){
    const center=id==='U8'?width-3:id==='U4'?4.5:width/2
    move(id,Math.round((start+center)*8)/8,id==='U5'&&s.tidy?10:10.5,refs)
    start+=width+pace
  }
  // Orient the debug and boot interfaces as a single row. ADC grounds
  // start the left bank. Additional free-I/O rows grow along the south edge.
  const pitch=s.placement?.bankPitch??3.25
  const first=mm(h-9-Math.max(0,s.adc-1)*pitch)
  const anchors={
    J2:[w-33+(s.placement?.swd??0),3],J3:s.placement?.boot?[x-12,y-11.5]:[s.tidy?x-3.29:x-4,3],J5:[s.placement?.busX??(s.placement?.air?12.69:10),3],
    J7:[3,mm(first-2.54),true],J13:[3,8.5,true]
  }
  let a=8.5
  for(const id of ['J9','J10','J11','J6','J8']){
    const port=ports.find(p=>p.ref===id)
    if(!port)continue
    anchors[id]=[mm(a),all-3]
    a+=port.signals.length*2.54+2
  }
  if(s.expander)Object.assign(anchors,bankLocation(s))
  for(const p of ports)if(p.ref!=='J1'){
    const c=header(p,...anchors[p.ref])
    if(p.ref==='J2'&&s.tidy||p.ref==='J5'&&s.placement?.air){
      for(const a of c.pads)a.x=mm(2*c.x-a.x)
      c.footprint+='_R180'
    }
    add(c)
  }
  for(let i=0;i<s.adc;i++){
    const y=mm(first+pitch*i)
    add(passive('R'+(20+i),'1K',10,y,'IN'+i,'AIN'+i),
      passive('C'+(30+i),'100nF',13,y+.75,'AIN'+i,'GND',true))
  }
}

// Candidate placements trade a short local boot strap against an edge
// jumper. Only consider moving a sensor when that sensor is populated.
export function linkOptions(s,base){
  if(!s.usbLink||!s.tidy)return [undefined]
  if(base)return [base.spec.placement]
  const options=[undefined,{boot:true,pull:2}]
  if(s.light&&s.humidity)options.push({boot:true,air:true,busX:9,pull:2},
    {boot:true,air:true,busX:14.125,pull:2},{air:true,busX:12.69,pitch:1.375})
  else if(s.i2c)options.push({boot:true,air:true,busX:10.75,pull:1},{x:1,boot:true,pitch:1.375})
  else options.push({x:-1,boot:true})
  // A continuous corridor between the north key and the regulator. For a
  // populated analogue bank also try the header's pitch, not just fanout.
  const lane={boot:true,pull:2,swd:-5,...(s.userKey?{keyNorth:4}:{}),...(s.adc?{bankPitch:2.54}:{})}
  if(s.i2c)Object.assign(lane,{air:true,busX:7.75})
  options.push(lane)
  if(s.i2c||s.adc)options.push({...lane,...(s.i2c?{busX:9.5}:{}),swd:-4})
  return options
}
