export function benchLanes(t,{lane,pad,point},mode){
  const xy=key=>point(pad(key))
  const [x,y]=xy('U1.7')
  const [u,v]=xy('Y1.1'),[r,z]=xy('Y1.3')
  lane('U1.5','Y1.3',[[r+(y-1-z)+1.375,y-1],[r+1.375,z]],.2)
  lane('Y1.3','C11.2',[],.2)
  lane('U1.6','Y1.1',[[u+(y-.5-v),y-.5]],.2)
  lane('Y1.1','C12.1',[],.2)
  lane('U1.7','C8.1',xy('C8.1')[1]===y?[]:[[x-1.375,y],[x-1.5,y-.125]],.18)
  lane('C8.1','R1.2',[],.2)
  lane('R1.2','SW1.1',[],.2)
  // Enter the bridge RX land directly. Its neighbouring TX land is
  // reached through the free 0.67 mm channel, without swapping layers.
  if(mode!==7){
    const [a0,a1]=xy('U1.30'),[m,n]=xy('U9.7'),[u0,u1]=xy('U9.6')
    const turn=m-18.25,level=a1+1
    if((t.rails||t.links)&&turn>a0+2){
      // A shared horizontal escape from the MCU. Test two ways to get
      // past the reversed pin order at the opposite end. Avoid the two
      // bypass caps and their local return vias without moving USB.
      if([3,5].includes(mode)){
        const onset=m-15.25,exit=m-9.5,end=n+1.875
        const rise=exit-onset+a1
        lane('U1.30','U9.7',[[onset,a1],[exit,rise],[exit,end-2.5],[exit+2.5,end],[m-1,end],[m,end-1]])
        const high=a1-.5
        lane('U1.31','U9.6',[[u0-(n-1.625-high),high],[u0,n-1.625]])
      }else{
        lane('U1.30','U9.7',[[m-n+a1+.875,a1],[m,n-.875]])
        const mid=m+.625,low=u1+1.25,high=a1-.5
        const end=low+.625
        lane('U1.31','U9.6',[[m-.875-(n-2.125-high),high],[m-.875,n-2.125],[m,n-2.125],
          [mid,n-1.5],[mid,low],[m,end],[u0+.625,end],[u0,low]])
      }
    }else if(turn>a0+2){
      lane('U1.30','U9.7',[[turn-1,a1],[turn,level],[m-n+level+.5,level],[m,n-.5]])
      const mid=m+.625,low=u1+1.25,high=a1-1.75
      const end=low+.625
      lane('U1.31','U9.6',[[turn-1.375,a1-.5],[turn-.125,high],
        [m-.625-(n-2-high),high],[m-.625,n-2],[m,n-2],[mid,n-1.375],[mid,low],[m,end],[u0+.625,end],[u0,low]])
    }
  }
  if(t.armKey){
    const [x,y]=xy('SW2.1'),[u,v]=xy('R8.2')
    lane('SW2.1','R8.2',x===u?[]:[[x,v+x-u]])
  }
  if(t.indicator)lane('D1.2','R6.2')
}
