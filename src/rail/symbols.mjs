// Place the two force pins opposite the sense pair. Pad numbers follow
// the real packages, including the dedicated VBUS input on INA226.
export function meterSymbol(c,symbol){
  if(c.kind==='screw'&&/^CH[1-8]$/.test(c.value))return symbol(40,80,i=>[1,i?65:-65])
  if(c.kind==='fram')return symbol(55,65,i=>i<4?[-1,45-i*30]:[1,[-15,15,-45,45][i-4]])
  if(c.kind!=='current-monitor')return
  const pins={'IN+':[-1,65],'IN-':[-1,-65],VBUS:[-1,-90],A1:[-1,20],A0:[-1,-15],
    VS:[1,85],GND:[1,-85],SDA:[1,45],SCL:[1,10],ALERT:[1,-30]}
  return symbol(70,105,i=>pins[c.pads[i].name])
}
