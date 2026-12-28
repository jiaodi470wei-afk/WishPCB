// The shared F0/F1 sources are versioned in old projects. Specialise only
// the capture runtime. F303xC uses an AHB GPIO layout and the newer USART,
// not the F103 peripheral layout, even when the board copper is identical.
function substitute(s,match,value){
  if(s.split(match).length!==2)throw Error('需要复核时钟/串口模板。'+match)
  return s.replace(match,()=>value)
}
export function timingRuntime(device,clockHeader,platform){
  const f3=device.series==='F303'
  const ahb=f3||device.series==='F030'
  const flags={F303:+f3,AHB_GPIO:+ahb,UART_AF:f3?7:1,CAL_AF:f3?6:2}
  if(f3){
    // RM0316, RCC_CFGR[15:14] are reserved on F303xC. Leave both zero.
    clockHeader=substitute(clockHeader,'#if !F030','#if !AHB_GPIO')
    clockHeader=substitute(clockHeader,'#if F030','#if AHB_GPIO')
    clockHeader=substitute(clockHeader,'vectors[80]','vectors[112]')
    clockHeader=substitute(clockHeader,'[16 ... 79]','[16 ... 111]')
    // No legacy ADC or PWM drivers are linked into the capture build.
    platform=substitute(platform,'ST RM0360 (F030x8) / RM0008 (F103 medium density)','ST RM0316 (STM32F303xC), timing sampler only')
    platform=substitute(platform,'configure(tx,ALT,1);','configure(tx,ALT,UART_AF);')
    platform=substitute(platform,'configure(rx,F030?ALT:IN,1);','configure(rx,ALT,UART_AF);')
    platform=platform.replace(/\bF030\b/g,'AHB_GPIO')
  }
  return {flags,platform,clockHeader}
}
