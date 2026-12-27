import {copper,clear} from '../stm32/geometry.mjs'

// Size the high-current copper independently of logic routing. Coordinates
// below are relative to device pads and the selected terminal spacing.
export function motorLanes(b,{lane,pad,point,kept,occupied}){
  const {x,y}=b.components.find(c=>c.ref==='U11')
  if(b.stm32.tidy)controlLanes(b,{pad,lane,point})
  const tb=b.stm32.drive.driver==='TB6612FNG'
  const at=id=>point(pad(id))
  const pin=n=>'U11.'+n
  // Local return vias are inside the package outline, away from solder lands.
  // The pairs of PGND pins go directly to the return copper, never via logic.
  function tap(k){
    if(kept.has('GND'))return
    const a=pin(k),[u,v]=at(a),delta=tb?([3,9].includes(k)?-.125:.125):k===13?-.5:0,end=[u+delta,y+(tb?1.75:k===13?-1.5:1.5)]
    const edge='GND|'+a,net='GND'
    const t={id:edge+'-L1',edge,net,layer:'top',points:[[u,v],...(delta?[[u,end[1]+(tb?.125:-.5)]]:[]),end],width:.4,locked:false}
    const via={id:edge+'-V1',edge,net,x:end[0],y:end[1],diameter:.65,drill:.3,locked:false}
    const shapes=copper({components:[],traces:[t],vias:[via]})
    if(shapes.some(o=>occupied.some(p=>!clear(o,p,.18))))return
    occupied.push(...shapes)
    b.traces.push(t)
    b.vias.push(via)
  }
  for(const n of tb?[3,4,9,10]:[3,6,13])tap(n)
  if(tb)for(const n of [1,5,7,11,13])lane(pin(n),pin(n+1),[],.4)
  for(const [i,n] of (tb?[1,5,8,12]:[2,4,5,7]).entries()){
    const a=pin(n),z=['J15.1','J15.2','J16.1','J16.2'][i]
    if(!pad(z))continue
    const [start]=at(a),[v]=at(z)
    const dim=!tb&&b.stm32.drive.axes===2&&(i===1||i===2)
    const u=dim?start+Math.sign(v-start)*.125:start,dy=Math.abs(v-u)
    const knee=y+((i===0||i===3)?5.75:7.5)
    lane(a,z,[...(dim?[[start,y+4.5]]:[]),[u,y+(tb?5:dim?4.625:4.5),0,.8],...(dy?[[u,knee],[v,knee+dy]]:[])],.4)
  }
  lane('J14.1','Q1.3',[],1)
  const [sx,sy]=at('Q1.2'),[tx,ty]=at('D5.1'),[bx,by]=at('C45.1')
  lane('Q1.2','C45.1',[[sx-1,sy],[sx-1-by+sy,by]],1)
  lane('D5.1','Q1.2',[[tx,sy-sx+tx]],.8)
  if(tb){
    const [r,t]=at(pin(13)),[l]=at(pin(24))
    lane(pin(13),'C45.1',[[r,t+1.5,0,1],[r+2,y],[bx-2-(by-y),y],[bx-2,by]],.4)
    lane(pin(24),pin(13),[[l,t+1.5,0,.8],[l+2,y],[r-2,y]],.4,[r,t+1.5])
    for(const [n,c,dx] of [[24,'C40.1',-1],[13,'C42.1',1]]){
      const [u,v]=at(pin(n)),[s]=at(c)
      lane(pin(n),c,[[s-dx*.5,v]],.4)
    }
    lane('C41.1','C40.1',[],.65)
  }else{
    const [u,t]=at(pin(12))
    lane(pin(12),'C42.1',[],.4)
    lane('C42.2',pin(11),[[x+1,y-4]],.24)
    lane(pin(14),'C43.2',[[x-1,y-4.5]],.24)
    lane(pin(12),'C45.1',[[u,t+1.625,0,.8],[u+1.25,y],[bx-2-(by-y),y],[bx-2,by]],.4)
    const [a,c]=at('C41.1'),[w]=at('C40.1')
    lane('C40.1','C41.1',[[a-.125,y-4]],.65)
    lane('C41.1','C44.1',[[a+1,c],[a+1.875,c-.875]],.65)
    lane('C42.1','C40.1',[[u,y-5.375],[u+.875,y-6.25],[w-1.25,y-6.25],[w,y-5]],.55)
  }
}

function controlLanes(b,{pad,lane,point}){
  const {drive:d}=b.stm32
  const tb=d.driver==='TB6612FNG'
  const cpu=b.components[0],bridge=b.components.find(c=>c.ref==='U11')
  const inNet=(c,net)=>c.ref+'.'+c.pads.find(p=>p.net===net).number
  // Put the pull-up on the straight run between each header and RC input.
  // Escape each pair in parallel before it approaches a timer input.
  for(let i=0;i<d.axes*2;i++){
    const jack='J'+(11+(i>>1))+'.'+(2+(i&1)),cap='C'+(60+i)+'.1'
    const pull='R'+(30+i)+'.2',r='R'+(34+i)+'.'
    lane(jack,pull)
    lane(pull,r+'1')
    lane(r+'2',cap)
    if(d.pwmTimer===1)continue
    const m=inNet(cpu,pad(cap).net)
    const [u,v]=point(pad(cap)),[x,y]=point(pad(m))
    if(i<2){
      const knee=u+5+i*1.75
      lane(cap,m,[[knee,v],[knee+Math.abs(y-v),y]])
    }else if(x>=u){
      const knee=v+.875+(i-2)*.625
      lane(cap,m,x===u?[]:[[u,knee],[x,knee+x-u]])
    }
  }
  lane('U12.1','R40.2')
  lane('R46.2','R47.1')
  lane('R42.1','C48.1')
  lane('U14.2','R42.1')
  const [a,k]=point(pad('U14.4')),[,f]=point(pad('U12.6'))
  lane('U14.4','U12.6',[[a,f+.5],[a-.5,f]])
  if(tb&&d.pwmTimer===3&&d.axes===2){
    // PWM channel four crosses the direction bank on L4. BOOT1 leaves
    // the remaining gap for two straight, side-by-side direction pairs.
    for(const [i,net] of ['PWM_A','DA2','DA1','DB1','DB2'].entries()){
      const a=inNet(cpu,net),z=inNet(bridge,net)
      const [u,v]=point(pad(a)),[x]=point(pad(z))
      const knee=i<3?v+2.125+i*.625:Math.max(v+7.75,bridge.y-9)+.625*(i-3)
      lane(a,z,x===u?[]:[[u,knee],[x,knee+Math.abs(x-u)]])
    }
    const a=inNet(cpu,'PWM_B'),z=inNet(bridge,'PWM_B')
    const [u,v]=point(pad(a)),[x,y]=point(pad(z))
    lane(a,z,[[u,v-1.625,1],[x,v-1.625+Math.abs(x-u)],[x,y-3.5,1]])
    const [j,k]=point(pad('U1.20')),[rx]=point(pad('R3.1'))
    lane('U1.20','R3.1',[[j,k+2.25],[rx,k+2.25+Math.abs(j-rx)]])
  }
}
