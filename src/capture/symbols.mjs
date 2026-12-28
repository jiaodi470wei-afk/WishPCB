export function captureSymbol(c,symbol){
  // The two-pin probe symbol follows signal flow, not physical rotation.
  if(c.kind==='header'&&/^J2[0-7]$/.test(c.ref)&&/^CH\d$/.test(c.value))
    return symbol(35,25,i=>[1,10-i*20])
  if(c.kind==='line-esd')return {...symbol(20,16,i=>[i?1:-1,0]),discrete:true}
  if(c.kind!=='receiver')return
  const n=c.pads.length
  if(n===5)return symbol(55,55,i=>[[-1,-40],[-1,0],[1,-40],[1,0],[1,40]][i])
  if(n===6)return symbol(55,130,i=>[[-1,100],[1,-40],[-1,-100],[1,-100],[1,40],[1,100]][i])
  return symbol(60,110,i=>i<10?[-1,90-i*20]:[1,(i-10)*20-90])
}

export function shuntSymbol(path){
  // Bidirectional protection, cathodes facing one another.
  path('a',[[-14,-10],[-14,10],[0,0]],true)
  path('b',[[14,-10],[14,10],[0,0]],true)
  path('k',[[-4,6],[-4,10],[0,10],[0,-10],[4,-10],[4,-6]])
  path('l',[[-20,0],[-14,0]])
  path('r',[[14,0],[20,0]])
}
