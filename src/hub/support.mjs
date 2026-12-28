// Shared mechanical planning for the four circular supports. Locations are
// chosen before routing; the final check uses the actual pads, vias and bodies.
import {cornerInset,mounting} from '../stm32/mechanics.mjs'
import {linkParts} from '../auto/usb.mjs'
import {supportRadius} from './mount.mjs'
const item='(?:(?:尼龙|绝缘|塑料|圆形|平){0,2}垫(?:圈|片)|螺(?:丝|钉)头(?:部)?|支承面)'
const mm='(?:MM|毫米|CM|厘米)'
const change='(?:需要|需|要求|按|要|用|支持|容纳|留|预留|为|设为|保持|改为|改成|改到|做到|取|:|=){0,3}'
const size='[ΦØ⌀]?(\\d+(?:\\.\\d+)?)('+mm+')'
const margin='(?:径向|单边|单侧|每侧|每边|周围|四周)(?:净空|间隙|间距|余量|安全余量|预留|留出|留有|留|至少|为|再|各|保留|需要|要求|要|的|改为|改到|:|=){0,5}'
export function readSupport(text,put,issues,old){
  if(!new RegExp(item+'|垫圈|垫片').test(text)&&!old?.supportMm){
    if(/(?:径向|单侧|单边|每侧).{0,6}\d+(?:\.\d+)?(?:MM|CM|厘米|毫米)/.test(text))
      issues.add('需要给出明确的圆形支承外径才能约束单侧余量。')
    return text
  }
  if(/(?:螺丝|螺钉|螺栓|螺纹|垫圈|垫片)?M[2-5](?:\.\d+)?(?=的?[螺垫孔]|[,。]|$)/.test(text))
    issues.add('请直接指定孔径和绝缘支承外径，不能用螺纹型号推断装配配合。')
  if(/(?:去掉|移除|不要|不考虑|不装|不留|不用|取消|无需|无需考虑|并非|不支持).{0,8}(?:垫[片圈]|螺(?:丝|钉)头|支承面)/.test(text))
    issues.add('请写实际需要的支承外径，取消支承约束请从无此约束的版本重新设计。')
  let asked=0
  const set=(k,n,u)=>{
    const v=Number((Number(n)*(u==='CM'||u==='厘米'?10:1)).toFixed(6))
    put(k,v)
    if(k==='supportMm')asked++
    return ','
  }
  const assign=(_,n,u)=>set('supportMm',n,u)
  if(/(?:金属|铁|钢|铜)(?:平|制|的)?垫[片圈]|弹簧垫圈|齿形垫圈|内径|沉头|沉孔/.test(text))
    issues.add('只能核对绝缘圆形支承外径，不能保证金属接触、内径或沉孔。')
  const area=text
    .replace(new RegExp(item+'(?:的)?(?:外径|直径|头径|尺寸)?'+change+size,'g'),assign)
    .replace(new RegExp('(?:外径|直径|头径)?'+change+size+'(?:外径|直径|的){0,2}'+item,'g'),assign)
    .replace(new RegExp('(?:'+item+'(?:的)?)?'+margin+size,'g'),(_,n,u)=>set('supportMarginMm',n,u))
  if(/(?:径向|单边|单侧|每侧|每边|四周|周围|安全间隙|安全余量|净空|余量|留量).{0,8}(?:\d|MM|毫米|CM|厘米)|\d(?:MM|毫米|CM|厘米)(?:的)?(?:径向|安全间隙|余量|净空|留量)/.test(area))
    issues.add('请给明确的单侧余量和单位，例如“单侧预留 0.25 mm”。')
  if(new RegExp(item+'|垫圈|垫片').test(area)||!asked&&!old?.supportMm)
    issues.add('请给圆形绝缘支承外径和单位，例如“垫圈外径 7 mm，单侧预留 0.25 mm”。')
  return area
}

export function supportPlan(r,corner,w,h,base){
  const normal=cornerInset(r.drillMm,corner)
  if(!r.supportMm){
    const inset=base?mounting(base.spec).inset:normal
    if(inset<normal||inset>cornerInset(r.drillMm,6)||!Number.isInteger(8*inset))
      throw Error('圆角与安装孔冲突。')
    // An unusually large corner fillet can shift the mounting point
    // inward even without a specified washer. Respect the component
    // keepout used by the standard STM32 mechanical check.
    const minY=Math.max(12.5,inset+6+(r.drillMm>2.7?3:2.5))
    const y=base?base.spec.usbCenterY??12.5:minY
    if(y<minY||y>18||!Number.isInteger(8*y))throw Error('原 USB 位置与角孔的空间冲突。')
    return {mountingInsetMm:inset,...(y>12.5?{usbCenterY:y}:{})}
  }
  const target=r.supportMm/2+r.supportMarginMm
  // Top-right corner constrains the USB shell and plated retention tabs.
  // All four mounting points use the same inset. Keep USB differential
  // geometry intact by shifting J1, D4, U9 and the local power group together.
  const required=Math.max(target,r.drillMm>2.7?3:2.5)
  const shellGap=(inset,y)=>{
    const socket=linkParts({widthMm:w},y)[0]
    const outer=socket.body.y-inset
    const pads=socket.pads.map(p=>Math.hypot(w-inset-p.x,p.y-inset)-p.diameter*(p.number==='1'?Math.SQRT2:1)/2)
    return Math.min(outer,...pads)
  }
  const shape={w,h,r:corner}
  const valid=(i,y)=>i>=normal&&i<=6&&Number.isInteger(8*i)&&y>=12.5&&y<=18&&Number.isInteger(8*y)
    &&supportRadius(shape,{x:i,y:i})>=target-1e-7&&shellGap(i,y)>=required-1e-7
  if(base){
    const i=mounting(base.spec).inset,y=base.spec.usbCenterY??12.5
    if(!valid(i,y))throw Error('原孔位或锁定的 USB 接口无法容纳指定支承面。请新建工程以重新分配角孔和 USB 区域。')
    return {mountingInsetMm:i,usbCenterY:y}
  }
  for(let i=normal;i<=6;i+=.125){
    if(supportRadius(shape,{x:i,y:i})<target-1e-7)continue
    for(let y=12.5;y<=18;y+=.125)if(valid(i,y))return {mountingInsetMm:i,usbCenterY:y}
  }
  throw Error('目前的板框、圆角和 USB 安装区域无法容纳指定外径和余量。')
}
