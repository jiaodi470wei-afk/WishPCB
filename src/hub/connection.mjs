// The JL102-350 drawing gives a 10 mm body, 4.30 mm to the pin row
// from one side. Reserve the larger 5.70 mm offset on BOTH sides. Also
// retain 2.03 mm beyond the outer pins in the recommended PCB view.
import {body,mm,th} from '../stm32/parts.mjs'
import {part} from '../stm32/catalog.mjs'

const url='https://atta.szlcsc.com/upload/public/pdf/source/20211215/7BA840BF590AC1A99F838B65E5C01DDA.pdf'
export const hardware=[
  [3,'JL102-35003G01','C2917332',1.45],
  [4,'JL102-35004G01','C2917333',1.95],
  [5,'JL102-35005G01','C2917334',2.35]
].map(([n,mpn,lcsc,price])=>({n,price,source:part('JILN',mpn,
  n+' 位螺钉式，3.50 mm 脚距，成品孔径 1.10 mm。进线面朝下板边，螺钉朝板内。',url,lcsc)}))

export const screw=e=>e.connector==='screw'
export const socketName=e=>screw(e)?'3.5 mm 螺钉端子':'2.54 mm 排针'
export const usesBlocks=t=>t.links.some(screw)
export const shiftRows=t=>usesBlocks(t)?6:0
export const isJL=c=>/^JL102-3500[345]G01$/.test(c.source?.mpn)
export const widthFor=n=>mm((n-1)*3.5+4.06)

export function terminal({ref,label,signals},first,y){
  const n=signals.length,catalog=hardware.find(k=>k.n===n)
  if(!catalog)throw Error('只支持 3 至 5 位的螺钉式接线端子。')
  const x=mm(first+1.75*(n-1))
  const pads=signals.map((net,i)=>({...th(i+1,net,net,first+i*3.5,y,1.10),diameter:2}))
  return {ref,value:label+' TB',kind:'header',x,y,pads,pitchAxis:'x',price:catalog.price,
    body:body(x,y,widthFor(n),11.4),footprint:'JL102_1x0'+n+'_P3.50',source:catalog.source}
}
