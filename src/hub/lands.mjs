// Cross-check the released land patterns independently of the placement
// routines. Coordinates here are component-side, +Y down. A library part may
// be rotated in 90-degree steps. Reversing the pin order is not a rotation.
// These are the project's pad dimensions, not universal assembly offsets.
const smd=(x,y,w,h)=>({x,y,w,h})
const hole=(x,y,drill,d)=>({x,y,drill,d})
const array=(n,f)=>Array.from({length:n},(_,i)=>f(i))
const dual=(total,pitch,span,width,length)=>{
  const side=total/2
  const row=array(side,i=>smd((i-(side-1)/2)*pitch,span/2,width,length))
  return [...row,...row.map(p=>({...p,x:-p.x,y:-p.y}))]
}
const pair=(pitch,w,h)=>[smd(-pitch/2,0,w,h),smd(pitch/2,0,w,h)]
const rotate=(p)=>p.drill?{...p,x:-p.y,y:p.x}:{x:-p.y,y:p.x,w:p.h,h:p.w}
function quad(){
  let side=array(12,i=>smd(-4.25,(i-5.5)*.5,1.2,.3))
  const pins=[]
  for(let i=0;i<4;i++){
    pins.push(...side)
    side=side.map(p=>rotate(rotate(rotate(p))))
  }
  return pins
}
function library(code){
  if(code==='B2B-XH-A(LF)(SN)')return ['XH 1 × 2',[hole(1.25,0,1,1.8),hole(-1.25,0,1,1.8)],'EXT5V GND']
  if(code==='B240A-13-F')return ['SMA',pair(4,2.5,1.7),'K A']
  if(/^STM32F(?:030|072|103)C[8B]T6$/.test(code))return ['LQFP-48',quad()]
  if(/^JL102-3500[345]G01$/.test(code)){
    const n=Number(code.at(-4))
    return ['JL102 1 × '+n,array(n,i=>hole((i-(n-1)/2)*3.5,0,1.10,2))]
  }
  if(/^TSW-10[2-5]-07-G-S$/.test(code)){
    const n=Number(code[6])
    return ['TSW 1 × '+n,array(n,i=>hole((i-(n-1)/2)*2.54,0,1.02,1.75))]
  }
  if(code==='USB-B01')return ['SOF-G006',[
    hole(-6.91,-1.25,.92,1.50),hole(-6.91,1.25,.92,1.50),
    hole(-4.91,1.25,.92,1.50),hole(-4.91,-1.25,.92,1.50),
    hole(-2.2,-6.02,2.3,3.05),hole(-2.2,6.02,2.3,3.05)],'VBUS D- D+ GND SH1 SH2']
  if(code==='B3F-6020')return ['B3F',[hole(-2.5,0,1.05,1.75),hole(2.5,0,1.05,1.75)]]
  if(code==='X32258MOB4SI')return ['3225',[[-1,1],[1,1],[1,-1],[-1,-1]].map(([x,y])=>smd(1.1*x,.85*y,1.4,1.2)),'OUT GND IN GND']
  if(code==='LTST-C190KRKT')return ['LED 0603',pair(1.5,.85,.95),'K A']
  if(/^[RC]C0603/.test(code))return ['0603',pair(1.5,.85,.95)]
  if(/^CC0805/.test(code))return ['0805',pair(1.9,1,1.4)]
  if(/^CC1206/.test(code))return ['1206',pair(2.8,1.3,1.8)]
  if(/^RC1206/.test(code)||code==='PS06W2F1000T5E')return ['1206',pair(2.75,1.25,1.75)]
  if(code==='AP2112K-3.3TRG1')return ['SOT-25',dual(6,.95,2.4,.55,.8).filter((_,i)=>i!==4),'VIN GND EN NC VOUT']
  if(code==='TPS22918DBVR')return ['DBV-6',dual(6,.95,2.7,.6,1.1),'VIN GND ON CT QOD VOUT']
  if(code==='USBLC6-2SC6')return ['SOT23-6',dual(6,.95,2.3,.6,1.2),'IO1 GND IO2 IO2 VBUS IO1']
  if(code==='TPD2E2U06QDBZRQ1'||code==='ESD2CAN24DBZRQ1'){
    const [w,h]=code.startsWith('TPD')?[.6,1.3]:[.62,1.05]
    return ['DBZ-3',[smd(-.95,1.05,w,h),smd(.95,1.05,w,h),smd(0,-1.05,w,h)],'IO1 IO2 GND']
  }
  const soic=dual(8,1.27,5.4,.6,1.55)
  if(code==='CH340N')return ['SOP-8',soic,'UD+ UD- GND RTS# VCC TXD RXD V3']
  if(code==='TCAN330DR')return ['D-8',soic,'TXD GND VCC RXD SHDN CANL CANH S']
  if(code==='TCAN332DR')return ['D-8',soic,'TXD GND VCC RXD NC5 CANL CANH NC8']
  if(/^THVD[12]4[15]0DR$/.test(code))return ['D-8',soic,'R RE_N DE D GND A B VCC']
  if(['THVD1452DR','SN65HVD1470DR'].includes(code))return ['D-14',dual(14,1.27,5.4,.6,1.55),'NC1 R RE_N DE D GND1 GND2 NC8 Y Z B A VCC1 VCC2']
  if(/^TRSF?3221EIPWR$/.test(code))return ['PW-16',dual(16,.65,5.8,.4,1.5),'EN_N C1P VP C1M C2P C2M VM RIN ROUT INVALID DIN FORCEON DOUT GND VCC OFF_N']
  if(code==='TXU0202DCUR')return ['DCU-8',dual(8,.5,3.1,.3,.85),'B2 GND VCCA A2Y A1 OE VCCB B1Y']
  if(code==='TXU0101DBVR')return ['DBV-6',dual(6,.95,2.6,.6,1.1),'VCCA GND A BY OE VCCB']
  throw Error('未登记的封装 '+code)
}

const near=(x,y)=>Math.abs(x-y)<.00051
function matches(c,pads){
  return pads.every((p,i)=>{
    const a=c.pads[i]
    return String(a.number)===String(i+1)&&near(p.x,a.x-c.x)&&near(p.y,a.y-c.y)&&
      (p.drill?!a.smd&&c.mount==='THT'&&near(p.drill,a.drill)&&near(p.d,a.diameter):
        a.smd&&c.mount==='SMD'&&!a.drill&&near(p.w,a.width)&&near(p.h,a.height))
  })
}
export function verifyLand(c){return landPose(c).name}
export function landPose(c){
  const [name,shape,names]=library(c.source.mpn)
  if(shape.length!==c.pads.length||names&&c.pads.map(p=>p.name).join(' ')!==names)
    throw Error(c.ref+' 的引脚数或编号顺序不符')
  let pads=shape
  for(let i=0;i<4;i++){
    if(matches(c,pads))return {name,ccw:(360-90*i)%360,origin:[shape[0].x,-shape[0].y]}
    if(c.source.mpn==='USB-B01'||c.source.mpn.startsWith('JL102-'))break // USB on the right, screw terminals along the bottom
    pads=pads.map(rotate)
  }
  throw Error(c.ref+' 的焊盘、脚距或方向不符，不能镜像封装')
}
