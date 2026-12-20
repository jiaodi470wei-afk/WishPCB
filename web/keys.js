// 同一份触点连通检查用于工作台与离线复验。只读取焊盘网络和实际按键状态。
export const colors={red:'红',yellow:'黄',green:'绿'}
export const modes={key:'独立',all2:'两键同时',all3:'三键同时',any2:'两键任选',any3:'三键任选',on:'常亮'}
export const validChannel=s=>typeof s==='string'&&/^(?:red|green|yellow)\/(?:key|any[23]|all[23]|on)$/.test(s)

export function describeChannels(values){
  let index=0
  return values.map((value,i)=>{
    if(!validChannel(value))throw new Error('通道须指定红、黄或绿灯及按键逻辑')
    const [color,mode]=value.split('/')
    const count=mode==='key'?1:mode==='on'?0:Number(mode.at(-1))
    const keys=Array.from({length:count},()=>'SW'+(++index))
    return {id:i+1,color,mode,keys,count,name:colors[color]+'灯 · '+modes[mode]}
  })
}

export function contactGraph(board){
  const pairs=c=>['1','2'].map(n=>c.pads.find(p=>p.number===n)?.net)
  const components=board.components,byRef=new Map(components.map(c=>[c.ref,c]))
  const [supply,ground]=pairs(byRef.get('J1'))
  const switches=components.filter(c=>c.kind==='button').map(c=>[c.ref,...pairs(c)])
  const leds=components.filter(c=>c.kind==='led').map(c=>{
    const [k,a]=pairs(c),ref='R'+c.ref.slice(1)
    const [from,to]=pairs(byRef.get(ref))
    return {ref:c.ref,k,a,from,to}
  })
  // 接点是双向的。逐次求闭包，直到不再有新网络接通。电阻不能当导线。
  return pressed=>{
    const high=new Set([supply])
    for(let n=0;n<switches.length;n++){
      const size=high.size
      for(const [ref,a,b] of switches)if(pressed.has(ref)){
        if(high.has(a))high.add(b)
        if(high.has(b))high.add(a)
      }
      if(high.size===size)break
    }
    const lit=leds.filter(d=>d.k===ground&&d.a===d.to&&high.has(d.from)).map(d=>d.ref)
    const short=high.has(ground)||leds.some(d=>high.has(d.a))
    return {high,lit,short}
  }
}
