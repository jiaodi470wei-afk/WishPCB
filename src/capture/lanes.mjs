import {series,tvs,bias,damp} from './catalog.mjs'

// Pre-route complete probe chains in channel order. The generic lane()
// checks every copper primitive before acceptance. If the escape cannot
// be reserved, the normal obstacle-aware router gets the remaining nets.
export function captureLanes(b,{lane,pad,point},mode){
  const t=b.stm32.capture
  const xy=key=>point(pad(key))
  for(const {ref,i} of t.io){
    lane(ref+'.1',tvs(i)+'.1',[],.25)
    lane(tvs(i)+'.1',series(i)+'.2',[],.25)
    lane(series(i)+'.1',bias(i)+'.1',[],.2)
  }
  const [x,y]=xy('U1.7')
  const [u,v]=xy('Y1.1'),[r,z]=xy('Y1.3')
  lane('U1.5','Y1.3',[[r+(y-1-z)+1.375,y-1],[r+1.375,z]],.2)
  lane('Y1.3','C11.2',[],.2)
  lane('U1.6','Y1.1',[[u+(y-.5-v),y-.5]],.2)
  lane('Y1.1','C12.1',[],.2)
  lane('U1.7','C8.1',[[x-1.375,y],[x-1.5,y-.125]],.18)
  lane('C8.1','R1.2',[],.2)
  lane('R1.2','SW1.1',[],.2)
  // Enter the bridge RX land directly. Its neighbouring TX land is
  // reached through the free 0.67 mm channel, without swapping layers.
  if(mode!==7){
    const [a0,a1]=xy('U1.30'),[m,n]=xy('U9.7'),[u0,u1]=xy('U9.6')
    const turn=m-18.25,level=a1+1
    if(turn>a0+2)lane('U1.30','U9.7',[[turn-1,a1],[turn,level],[m-n+level+.5,level],[m,n-.5]])
    const mid=m+.625,low=u1+1.25,high=a1-1.75
    const end=low+.625
    if(turn>a0+2)lane('U1.31','U9.6',[[turn-1.375,a1-.5],[turn-.125,high],
      [m-.625-(n-2-high),high],[m-.625,n-2],[m,n-2],[mid,n-1.375],[mid,low],[m,end],[u0+.625,end],[u0,low]])
  }
  if(t.armKey)lane('SW2.1','R8.2')
  if(t.indicator)lane('D1.2','R6.2')
  // Start on the three side-facing lands and leave the corner of
  // the QFP clear. Every remaining data land faces the connector row.
  for(const {i} of t.io){
    const a='U1.'+(10+i),z=damp(i)+'.1'
    const [sx,sy]=xy(a),[ex,ey]=xy(z)
    if(sx===ex){lane(a,z);continue}
    if(i<3&&ex<sx-2){
      const u=sx-2.625+i*.5-(mode===3?.5:0)
      const d=Math.min(u-ex,ey-sy)
      if(d>0&&d<=ey-sy&&u-ex<=ey-sy)lane(a,z,[[u,sy],[ex,sy+d]])
    }else if(i>=3){
      const first=sy+4+(7-i)*.75+(mode===3?.75:0)
      const dy=ey-first,dx=Math.abs(ex-sx)
      if(dy<1.5)continue
      if(dx<=dy)lane(a,z,[[sx,first],[ex,first+dx]])
      else{
        const last=Math.min(dy-.625,1+Math.max(0,i-5)*.875)
        const sign=Math.sign(ex-sx)
        lane(a,z,[[sx,first],[sx+sign*(dy-last),ey-last],[ex-sign*last,ey-last]])
      }
    }
  }
}
