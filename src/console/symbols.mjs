export function surfaceSymbol(c,symbol){
  const table=(r,h,items)=>symbol(r,h,i=>items[i])
  if(c.kind==='usb-midi')return table(70,130,[
    [-1,90],[1,90],[1,60],[1,30],[-1,115],[-1,-5],[-1,25],[-1,-35],[-1,-65],[-1,-95],
    [-1,60],[-1,-115],[1,-15],[1,-35],[1,-55],[1,-75],[1,-95],[1,-115],[1,115],[1,5]
  ])
  if(c.kind==='inverter'||c.kind==='buffer')return table(50,65,[[-1,50],[-1,0],[-1,-50],[1,0],[1,50]])
  if(c.kind==='din')return symbol(50,95,i=>[-1,[75,50,25,0,-25,-50,-75][i]])
  if(c.kind==='io-bank')return symbol(70,130,i=>i<12?[-1,110-i*20]:[1,(i-12)*20-110])
  if(c.kind==='dac')return symbol(65,90,i=>i<5?[-1,70-i*35]:[1,(i-5)*35-70])
  if(c.kind==='pot')return {...table(35,50,[[-1,-15],[1,10],[-1,35],[-1,-35],[1,-35]]),discrete:true}
}

export function rotaryBody(path){
  path('ccw',[[-35,-15],[-8,-15],[-8,-10]])
  path('cw',[[-35,35],[-8,35],[-8,30]])
  path('film',[[-14,30],[-2,30],[-2,-10],[-14,-10],[-14,30]])
  path('wiper',[[35,10],[4,10]])
  path('arrow',[[0,10],[8,6],[8,14]],true)
  path('case',[[-35,-35],[35,-35]])
  path('tab1',[[-19,-35],[-12,-28]])
  path('tab2',[[-7,-35],[0,-28]])
  path('tab3',[[5,-35],[12,-28]])
}
