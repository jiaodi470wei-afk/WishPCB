// Electrically active pins always land on the editor's 50 mil grid.
export function driveSymbol(c,symbol){
  const table=(r,h,items)=>symbol(r,h,i=>items[i])
  const right=c.kind==='screw'&&['J13','J14'].includes(c.ref)
  if(c.kind==='screw'){
    const y=c.ref==='J14'?20:c.ref==='J13'?25:30
    return symbol(45,y+15,i=>[right?1:-1,i?-y:y])
  }
  if(c.kind==='header'&&/^ENC[12]$/.test(c.value))
    return symbol(40,150,i=>[1,[135,80,-45,-130][i]])
  if(c.kind==='bridge'){
    const tb=c.pads.length===24
    const rows=tb?[
      [1,155],[1,135],[1,-90],[1,-115],[1,95],[1,75],[1,25],[1,5],[1,-140],[1,-165],[1,-35],[1,-55],
      [-1,130],[-1,110],[-1,-135],[-1,-110],[-1,-85],[-1,-170],[-1,50],[-1,85],[-1,10],[-1,-15],[-1,-40],[-1,150]
    ]:[
      [-1,50],[1,145],[1,-100],[1,85],[1,15],[1,-125],[1,-45],[-1,-140],
      [-1,-65],[-1,-90],[-1,85],[-1,145],[1,-150],[-1,110],[-1,-15],[-1,10]
    ]
    return table(95,185,rows)
  }
  if(c.kind==='latch')return table(60,70,[[-1,15],[-1,55],[1,-15],[1,-55],[1,15],[-1,-55],[-1,-15],[1,55]])
  if(c.kind==='opto')return table(55,50,[[-1,35],[-1,-35],[1,-35],[1,35]])
  if(c.kind==='schmitt')return table(50,65,[[-1,50],[-1,0],[-1,-50],[1,0],[1,50]])
  if(c.kind==='pmos')return {...table(45,30,[[-1,-45],[1,0],[-1,0]]),discrete:true}
  if(c.kind==='tvs')return {...table(20,16,[[-1,0],[1,0]]),discrete:true}
}

export function driveBody(path,kind){
  if(kind==='pmos'){
    path('gate',[[-45,-45],[0,-45],[0,-15]])
    path('plate',[[-19,-15],[19,-15]])
    for(const i of [-1,0,1])path('channel'+i,[[15*i-5,-9],[15*i+5,-9]])
    path('drain',[[-45,0],[-15,0],[-15,-9]])
    path('source',[[45,0],[15,0],[15,-9]])
    path('substrate',[[0,-9],[0,4],[15,4],[15,0]])
    path('arrow',[[0,3],[-3,-4],[3,-4]],true)
    path('body-a',[[-26,0],[-26,19],[-6,19]])
    path('diode',[[-6,12],[-6,26],[6,19]],true)
    path('bar',[[6,12],[6,26]])
    path('body-k',[[6,19],[26,19],[26,0]])
  }else if(kind==='tvs'){
    path('diode',[[10,-10],[10,10],[-10,0]],true)
    path('bar',[[-15,15],[-10,10],[-10,-10],[-5,-15]])
    path('wire1',[[-20,0],[-10,0]])
    path('wire2',[[10,0],[20,0]])
  }
}
