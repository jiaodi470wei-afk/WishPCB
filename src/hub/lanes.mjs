import {benchLanes} from '../auto/bench-lanes.mjs'
import {balanced,ids,splitRx} from './catalog.mjs'

export const busNet=n=>/^P\d+_(?:H|L|A|B|Y|Z|TERM)$/.test(n)
export const chargeNet=n=>/^P\d+_(?:C[12][PM]|V[PM])$/.test(n)

// The board router snaps endpoints to a 0.125 mm lattice. Reserve both
// halves of a bus before signal fanout and power vias. The termination resistor is in-line
// between the second jumper pin and the opposing line. No tee stub.
export function differential(e,{point,pad}){
  const {u,j,link,term,esd}=ids(e.i)
  const paths=[]
  const full=e.type==='422',can=e.type==='can'
  const xy=k=>point(pad(k))
  function down(a,z,lead){
    const [x,y]=xy(a),[v]=xy(z)
    const run=Math.abs(x-v)
    paths.push([a,z,run?[[x,y+lead],[v,y+lead+run]]:[]])
  }
  for(const i of [0,1]){
    const start=u+'.'+((full?11:6)+i)
    const port=j+'.'+((full?3:1)+i)
    const stop=can?esd+'.'+(1+i):port
    const center=i?term+'.2':link+'.1'
    if(e.term){
      down(start,center,1.75)
      down(center,stop,1.375)
    }else down(start,stop,2)
    if(can)down(stop,port,1.25)
    if(full){
      const a=u+'.'+(9+i),z=j+'.'+(1+i)
      const [x,y]=xy(a),[v,t]=xy(z)
      const left=v-(i?(e.connector==='screw'?2.875:2.375):1.75),lead=1.25
      paths.push([a,z,[[x,y+lead],[left,y+lead+(x-left)],[left,t-1.75-(v-left)],[v,t-1.75]]])
    }
  }
  if(e.term)paths.push([link+'.2',term+'.1',[]])
  return paths
}
export function hubLanes(board,ctx,mode){
  const {lane,pad,point,kept}=ctx,t=board.stm32.hub
  if(t.external5V){
    // Escape between pins 7 and 8, then approach the B side from the
    // board interior. The USB pair has a dedicated channel at the right.
    const [x,y]=point(pad('U9.6')),[u,v]=point(pad('U8.1'))
    const [rx,ry]=point(pad('R12.1'))
    const wall=u+4
    const turn=wall-(x-2)+y-3.75
    const exit=y-3.125-(x-2.25-(rx+1))
    lane('U8.1','R13.1',[[u+1.25,v-1.25]])
    lane('U8.8','R12.1',[[rx-.25,v+3]])
    lane('U9.6','U8.1',[[x,y+.375],[x+.75,y+1.125],[x+1.625,y+1.125],
      [x+1.875,y+.875],[x+1.875,y-1.25],[x-.625,y-3.75],[x-2,y-3.75],
      [wall,turn],[wall,v+3.5],[u+2,v+1.5],[u+1.5,v+1.5]])
    lane('U9.7','R12.1',[[x+1.25,y-1.25],[x-.625,y-3.125],[x-2.25,y-3.125],
      [rx+1,exit],[rx+1,ry+.5],[rx+.5,ry]])
    if(!board.stackup){
      // No plane on two-layer layouts. Fan the controller-side pins out
      // before the 3V3 tree can close the gap beside their pull-ups.
      lane('U8.4','R11.1',[[u-2.75,v-1.25]])
      lane('U8.5','R10.1',[[u-3,v+3]])
      lane('U8.3','C27.1',[[u-1,v-.875]],.22)
    }
    const [vccX,vccY]=point(pad('U8.7'))
    lane('U8.7','C28.1',[[vccX,vccY+.875]],.22)
    for(const [a,z]of [['U9.8','C23.1'],['U9.5','C22.2']]){
      const [x,y]=point(pad(a)),[u,v]=point(pad(z))
      const span=Math.abs(v-y)
      lane(a,z,span?[[x+Math.sign(u-x)*span,v]]:[],.24)
    }
  }
  const xy=k=>point(pad(k))
  for(const e of t.io){
    if(balanced(e))for(const [a,b,bends] of differential(e,ctx)){
      if(!kept.has(pad(a).net)&&!lane(a,b,bends,.22))throw Error('差分线对受阻 '+a+' → '+b)
    }
    const {led,limit,u,c,tx,rx,link,j,bias}=ids(e.i)
    if(e.type==='232'){
      for(const [p,n,k] of [[2,1,1],[4,1,2],[5,2,1],[6,2,2],[3,3,2],[7,4,2]]){
        const a=u+'.'+p,b=c(n)+'.'+k
        const [x,y]=xy(a),[v,z]=xy(b)
        if(n>2){
          const dx=Math.sign(v-x)
          lane(a,b,[[x,y-.875],[x+dx*(y-z-.875),z]],.2)
        }else{
          const run=Math.abs(x-v)
          lane(a,b,[[x,z-run-.5],[v,z-.5]],.2)
        }
      }
    }
    if(e.type==='232'&&t.tidy){
      const [x,y]=xy(u+'.13'),[r,v]=xy(j+'.1')
      const mid=x-5.5,far=y+8.375
      lane(u+'.13',j+'.1',[[x,y+1.875],[x-.75,y+2.625],[x-1.875,y+2.625],[x-2.625,y+1.875],[mid+.875,y+1.875],[mid,y+2.75],
        [mid,far],[r,far+(r-mid)]],.2)
      const [m,n]=xy(u+'.8'),[z]=xy(j+'.2')
      lane(u+'.8',j+'.2',[[m,n+.625],[m+1,n+1.625],[m+1,n+4],[z,n+4+m+1-z]],.2)
    }
    if(!t.tidy)continue
    if(e.led)lane(led+'.2',limit+'.2')
    if(e.type==='485')lane(u+'.2',u+'.3')
    if(e.type==='can'&&e.hwSilent)lane(u+'.8',bias+'.1')
    if(e.type==='uart'){
      if(e.txHiZ){
        const {rxu,gate,idle}=ids(e.i)
        lane(u+'.4',tx+'.1',[],.2)
        lane(u+'.3',bias+'.2',[],.2)
        const [ex]=xy(u+'.5'),[gx,gy]=xy(gate+'.1')
        lane(u+'.5',gate+'.1',[[ex,gy-Math.abs(ex-gx)]])
        if(splitRx(e)){
          // Give the enable a clean escape when its pad is on the opposite
          // side of a data bundle. A short crossing takes priority over
          // weaving between bypass lands. Keep normal A* if the path is busy.
          if(board.stackup&&mode!==0){
            const key='U1.'+board.stm32.pinout[e.en].number
            const [a,b]=xy(key),[v,w]=xy(u+'.5'),y=w-1.25
            const clearance=b+1.875
            if(a-v>y-clearance+3&&y-clearance>6){
              if(mode%2){
                const z=y-3.625,x=v+3.875
                const left=a-7.5,top=b-.875,exit=left+top-z
                if(exit>x+1.25)lane(key,u+'.5',[[a,top+.125],[a-.125,top],[a-1.625,top,true],[left,top,true],[exit,z],[x+.625,z],
                  [x,z+.625],[x,y-.625],[x-.625,y],[v+.625,y],[v,y+.625]],.18)
              }else lane(key,u+'.5',[[a,clearance,true],[a-(y-clearance),y],[v,y,true]],.18)
            }
          }
          lane(rxu+'.3',rx+'.1',[],.2)
          lane(rxu+'.3',idle+'.2',[],.2)
          lane(u+'.6',c(1)+'.1',[],.22)
          lane(c(1)+'.1',c(2)+'.1',[],.22)
          lane(c(2)+'.1',rxu+'.1',[],.22)
          if(mode%2===0||mode===1){
            const [cx,cy]=xy(idle+'.1'),[jx,jy]=xy(j+'.3')
            const exit=cx+1.375,turn=jy-3.5
            lane(idle+'.1',j+'.3',[[exit,cy],[exit,turn-(exit-jx)],[jx,turn]],.22)
          }
        }
      }
      for(const [a,b] of [[tx+'.2',link+'.1'],[link+'.2',j+'.1'],[rx+'.2',j+'.2']]){
        const [x,y]=xy(a),[v]=xy(b)
        lane(a,b,x===v?[]:[[x,y+1.25],[v,y+1.25+Math.abs(x-v)]],.2)
      }
    }
  }
  if(t.tidy)benchLanes(t,ctx,mode)
}
