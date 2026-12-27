import {regulator,headerSource,passiveSource} from './catalog.mjs'
import {sourceFor} from '../sourcing.mjs'

export {mm,body,smd,th,passive,header,button,ldo}
const mm=x=>Math.round(x*1000)/1000
const body=(x,y,w,h)=>({x:mm(x-w/2),y:mm(y-h/2),width:mm(w),height:mm(h)})
const smd=(n,name,net,x,y,width,height)=>({number:String(n),name,net,x:mm(x),y:mm(y),width,height,smd:true,drill:0})
const th=(n,name,net,x,y,drill=1.02)=>({number:String(n),name,net,x:mm(x),y:mm(y),drill,diameter:1.75})
const chipSizes={'0603':[1.6,.8,1.5,.85,.95],'0805':[2,1.25,1.9,1,1.4],'1206':[3.2,1.6,2.8,1.3,1.8]}

function passive(ref,value,x,y,net1,net2,vertical=false){
  const kind={C:'capacitor',R:'resistor',D:'led'}[ref[0]]
  const size=value==='10uF'?'1206':value==='4.7uF'?'0805':'0603'
  const [w,h,pitch,a,b]=chipSizes[size]
  const pads=[net1,net2].map((net,i)=>{
    const off=(i-.5)*pitch
    return smd(i+1,kind==='led'?['K','A'][i]:String(i+1),net,x+(vertical?0:off),y+(vertical?off:0),vertical?b:a,vertical?a:b)
  })
  const price=kind==='led'?.12:size==='1206'?.45:size==='0805'?.2:kind==='resistor'?.03:.08
  return {ref,value,x:mm(x),y:mm(y),kind,pads,price,body:body(x,y,vertical?h:w,vertical?w:h),
    footprint:ref[0]+'_'+size+(vertical?'_V':'_H'),source:passiveSource(kind,value)}
}

function header({ref,label,signals},x,y,vertical=false){
  const pads=signals.map((net,i)=>th(i+1,net,net,x+(vertical?0:2.54*i),y+(vertical?2.54*i:0)))
  const len=signals.length*2.54
  x=mm((x+pads.at(-1).x)/2);y=mm((y+pads.at(-1).y)/2)
  return {ref,value:label,kind:'header',x,y,pads,pitchAxis:vertical?'y':'x',price:mm(.15+signals.length*.08),
    body:body(x,y,vertical?2.54:len,vertical?len:2.54),footprint:'HDR_1x'+signals.length+'_P2.54_'+(vertical?'V':'H'),
    source:headerSource(signals.length)}
}
function button(ref,x,y,net){
  return {ref,x,y,kind:'button',value:'B3F-6020',price:1.65,footprint:'SW_6x6_P5.00',body:body(x,y,6,6),
    pads:[th(1,'1',net,x-2.5,y,1.05),th(2,'2','GND',x+2.5,y,1.05)],source:sourceFor({kind:'button'})}
}

function ldo(x,y){
  const rows=[['VIN','5V',-1.2,-.95],['GND','GND',-1.2,0],['EN','5V',-1.2,.95],['NC',null,1.2,.95],['VOUT','3V3',1.2,-.95]]
  return {ref:'U2',kind:'ldo',value:'AP2112K-3.3',source:regulator,x,y,price:1.4,body:body(x,y,1.6,3),
    footprint:'SOT-25_P0.95',pads:rows.map(([name,net,a,b],i)=>smd(i+1,name,net,x+a,y+b,.8,.55))}
}
