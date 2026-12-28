import {benchLanes} from '../auto/bench-lanes.mjs'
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
  benchLanes(t,{lane,pad,point},mode)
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
