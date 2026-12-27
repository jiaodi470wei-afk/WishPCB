import {mm,body,smd,passive} from '../stm32/parts.mjs'
import {parts} from './catalog.mjs'

// No fixed board variant. A candidate can use timer pins or an I²C bank.
// Use a dedicated output-enable pin, pulled up independently of firmware.
export const bankHeight=s=>!s.expander?0:s.buzzer||s.humidity&&s.light||s.accessories?22:12
export function pwmBank(s){
  if(!s.pwm)return null
  const hz=s.pwmHz??200
  if(hz<24||hz>1525)throw new Error('PCA9685 内部时钟支持约 24 至 1525 Hz 的公共频率。')
  const divider=Math.round(25000000/(4096*hz))
  return {model:'PCA9685PW,118',address:0x40,count:s.pwm,bits:12,requestedHz:hz,
    prescale:divider-1,actualHz:+(25000000/(4096*divider)).toFixed(2)}
}
export function describeBank(b){
  return b.count+' 路独立占空比，12 位，所有通道共用频率。目标 '+b.requestedHz+' Hz，按 25 MHz 标称时钟、预分频值 '+
    b.prescale+' 估计为 '+b.actualHz+' Hz。仅作逻辑输出。'
}
export function extraPorts(s,port){
  const group=(start,n)=>Array.from({length:n},(_,i)=>'PWM'+(start+i))
  port('J8','PWM A',['GND',...group(1,Math.min(s.pwm,8))])
  if(s.pwm>8)port('J12','PWM B',[...group(9,s.pwm-8),'GND'])
}
const usedLeft=s=>(s.uart2?8.15:0)+(s.gpio?(Math.min(s.gpio,8)+1)*2.54+1.5:0)
const usedRight=s=>s.spi?16.75:0
const span=s=>(s.pwm+(s.pwm>8?1:0))*2.54+(s.pwm>8?1.27:0)
export const bankWidth=s=>Math.ceil(17+usedLeft(s)+usedRight(s)+Math.max(span(s),13))
export function bankLocation(s){
  const l=8.5+usedLeft(s),r=s.widthMm-8.5-usedRight(s)
  const x=mm((r+l-span(s))/2)
  const middle=s.pwm>8?x+8*2.54+1.905:x+span(s)/2
  return {x:Math.min(s.widthMm-12,mm(middle)),y:s.heightMm-14,
    J8:[x,s.heightMm-3],J12:[mm(x+24.13),s.heightMm-3]}
}
export function bankParts(s){
  if(!s.expander)return []
  const {x,y}=bankLocation(s),rail=s.rail
  // SOT361-1, fig. 2. Ay=7.20 By=4.50, 1.35 x 0.40 mm lands.
  const pins=[]
  for(let i=0;i<5;i++)pins.push(['A'+i,'GND'])
  const led=n=>['LED'+n,n<s.pwm?'PWM'+(n+1):null]
  for(let i=0;i<8;i++)pins.push(led(i))
  pins.push(['VSS','GND'])
  for(let i=8;i<16;i++)pins.push(led(i))
  pins.push(['OE','OE_N'],['A5','GND'],['EXTCLK','GND'],['SCL','SCL'],['SDA','SDA'],['VDD',rail])
  const pads=pins.map(([name,net],i)=>smd(i+1,name,net,x+(i<14?-2.925:2.925),y+((i<14?i:27-i)-6.5)*.65,1.35,.4))
  return [{ref:'U7',value:'PCA9685PW',kind:'pwm-bank',source:parts.pwm,price:7.4,x,y,
    body:body(x,y,4.4,9.7),footprint:'TSSOP-28_4.4x9.7_P0.65',pads},
    passive('C18','100nF',x+4.875,y-3.475,rail,'GND',true),
    passive('R12','10K',x+5.125,y-.975,'OE_N',rail)]
}
