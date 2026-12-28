// Build the wiring view from the saved component and pad coordinates.
// Drawing and firmware must agree on each physically exposed pin.
import {isJL} from './connection.mjs'

export function pinMap(board,ports){
  const {widthMm:w,heightMm:h,cornerRadiusMm:r}=board
  const parts=board.components.map(c=>{
    const pads=c.pads.map(({number:n,x,y,net,drill,diameter,width,height})=>
      [n,x,y,net,drill??0,diameter??width,diameter??height])
    const {body:b}=c
    return {ref:c.ref,kind:isJL(c)?'terminal':c.kind,box:[b.x,b.y,b.width,b.height],pads}
  })
  const seek=ref=>parts.find(c=>c.ref===ref)
  const exposed=new Set(['J2','J3'])
  const rows=[...ports].sort((a,b)=>a.slot-b.slot)
  if(!rows.length||rows.length>4)throw Error('接线卡未找到可用端口。')
  const inspect=(ref,expected)=>{
    const c=seek(ref)
    const reverse=ref==='J4'||ref==='J2'&&c?.pads[0][1]>c?.pads.at(-1)[1]
    if(!c||c.pads.length!==expected.length||c.pads.some(([n,x,y,net,d],j)=>
      ![x,y,d].every(Number.isFinite)||Number(n)!==j+1||d<=0||net!==expected[j]||y!==c.pads[0][2]||j&&(reverse?x>=c.pads[j-1][1]:x<=c.pads[j-1][1])))
      throw Error('接线卡针序与板上焊盘不一致 '+ref)
    exposed.add(ref)
    return c
  }
  inspect('J2',['3V3','SWDIO','SWCLK','GND','NRST'])
  inspect('J3',['3V3','BOOT0'])
  if(board.stm32?.hub?.external5V)inspect('J4',['EXT5V','GND'])
  let end=0
  for(const [i,e]of rows.entries()){
    const nets=e.wires.map(k=>k==='GND'?k:'P'+(e.i+1)+'_'+k)
    const c=inspect(e.jack,nets)
    if(e.slot!==i||c.pads[0][1]<=end||e.jack!=='J'+(11+e.i))throw Error('接线卡与实际口序不符 '+e.jack)
    end=c.pads.at(-1)[1]
    if(e.jumper){
      const pre='P'+(e.i+1)+'_'
      const first={can:'L',485:'A',422:'B',uart:'JTX'}[e.type]
      inspect(e.jumper,[pre+first,pre+(e.type==='uart'?'TX':'TERM')])
    }
  }
  const nets=new Set(parts.filter(c=>exposed.has(c.ref)).flatMap(c=>c.pads.map(p=>p[3])))
  const paths=board.traces.filter(t=>nets.has(t.net)).map(t=>[t.net,t.layer,t.width,t.points])
  const vias=board.vias.filter(t=>nets.has(t.net)).map(t=>[t.net,t.x,t.y,t.diameter,t.drill])
  return {w,h,r,parts,paths,vias,holes:board.holes.map(q=>[q.x,q.y,q.drill])}
}
