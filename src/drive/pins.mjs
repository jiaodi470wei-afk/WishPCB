// No timer is shared between a quadrature counter and a motor PWM.
export function drivePins(s,bind){
  const d=s.drive,small=d.pwmTimer===1,tb=d.driver==='TB6612FNG'
  const encoder=(axis,pa,pb,timer)=>{
    bind(pa,'E'+axis+'A','TIM'+timer+'_CH1')
    bind(pb,'E'+axis+'B','TIM'+timer+'_CH2')
  }
  encoder(1,small?'PA6':'PA0',small?'PA7':'PA1',d.encoderTimers[0])
  if(d.axes===2)encoder(2,'PB6','PB7',4)
  // The interlock uses three plain GPIOs. Compare legal assignments with
  // the actual layout. The firmware derives all three pins from this map.
  const ctl=s.placement?.controls??0
  const orders=[['DRIVE_GO','PERMIT','ARM_CLK'],['PERMIT','ARM_CLK','DRIVE_GO'],
    ['ARM_CLK','PERMIT','DRIVE_GO'],['PERMIT','DRIVE_GO','ARM_CLK'],
    ['DRIVE_GO','ARM_CLK','PERMIT'],['ARM_CLK','DRIVE_GO','PERMIT']]
  if(!orders[ctl])throw Error('无效的许可引脚分配。')
  for(const [i,name] of orders[ctl].entries())bind('PA'+(i+3),name,name==='DRIVE_GO'?'GPIO_IN':'GPIO_OUT')
  const channels=small?['PA8',null,null,'PA11']:['PA6','PA7','PB0','PB1']
  const pwm=(ch,net)=>bind(channels[ch-1],net,'TIM'+d.pwmTimer+'_CH'+ch)
  if(tb){
    pwm(1,'PWM_A')
    bind(small?'PB0':'PA7','DA2','GPIO_OUT')
    bind(small?'PB1':'PB0','DA1','GPIO_OUT')
    if(d.axes===2){
      pwm(4,'PWM_B')
      bind('PB10','DB1','GPIO_OUT')
      bind('PB11','DB2','GPIO_OUT')
    }
  }else{
    pwm(1,'DA1');pwm(small?4:2,'DA2')
    if(d.axes===2){pwm(3,'DB2');pwm(4,'DB1')}
    bind('PB11','FAULT_N','GPIO_IN')
  }
}
