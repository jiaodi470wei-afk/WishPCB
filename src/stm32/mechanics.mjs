export const mountingDrills=[2.2,2.5,2.7,3,3.2]
export const drillMessage='四个等径非金属化安装孔可选 '+mountingDrills.join('、')+' mm。请填写孔径，勿直接用螺纹型号代替。'

// Read hole dimensions before board dimensions. “4×Φ3.2” is a count and a diameter.
export function readMounting(text,put,issues){
  let s=text.replace(/(?:固定螺丝|安装螺丝|安装|固定|螺丝|螺钉|定位|机械)孔/g,'安装孔')
  if(!/安装孔|孔径|[ΦØ⌀]|NPTH/.test(s))return s
  if(/(?:不装|不留|移除|取消|不要|无需|不需要|不加|不用|删除|去掉|无)(?:任何|所有|全部|4个)?(?:安装孔|NPTH)/.test(s))issues.add('需要保留四个非金属化安装孔。')
  const count=n=>{if(n!==undefined&&Number(n)!==4)issues.add(drillMessage)}
  const diameter=(n,u)=>{
    const value=Number(n)*(u==='CM'||u==='厘米'?10:1)
    if(!mountingDrills.includes(value))issues.add(drillMessage)
    else put('drillMm',value)
    return ''
  }
  if(/M\d(?:\.\d+)?(?:的)?安装孔|安装孔(?:配|用|为|按)?M\d|沉孔|沉头|长圆孔|槽孔|孔距|孔间距|镀铜孔|(?<!非)金属化安装孔|孔中心|安装孔(?:到|距|离)/.test(s))issues.add(drillMessage)
  s=s.replace(/NPTH/g,'安装孔').replace(/非金属化安装孔/g,'安装孔')
    .replace(/(?:四角|四个角|4角|4个角)(?:上)?(?:各|每角)(?:开|放|留|有|加|打)?1(?:个|处)/g,'4个')
    .replace(/安装孔(?=\d+(?:\.\d+)?(?:MM|毫米|CM|厘米)?(?:X|×|\*|V|MHZ|路|组))/g,'安装孔,')
    .replace(/(\d+)(?:个|处|X|×|\*)(?:等径)?(?=安装孔|[ΦØ⌀]|直径|[0-9.]+(?:MM|毫米)(?:的)?安装孔)/g,(_,n)=>{count(n);return ''})
    .replace(/安装孔(?:数量)?(?:改为|为|共|要|留)?(\d+)(?:个|处)/g,(_,n)=>{count(n);return '安装孔'})
    .replace(/(?:安装孔(?:的)?(?:直径|孔径)?|孔径|直径|[ΦØ⌀])(?:改为|改成|调整为|设为|为|是|用|取|:|=)?[ΦØ⌀]?(-?\d+(?:\.\d+)?)(MM|毫米|CM|厘米)?/g,
      (_,n,u)=>diameter(n,u))
    .replace(/(-?\d+(?:\.\d+)?)(MM|毫米|CM|厘米)(?:的)?安装孔/g,(_,n,u)=>diameter(n,u))
  if(/(?:孔径|[ΦØ⌀]|直径)(?!不变|保持|不动|锁定)/.test(s))issues.add(drillMessage)
  return s
}

// The circular keepout is larger than the drill. At a rounded corner
// the closest point lies on the diagonal, not on either straight edge.
// Round inward to the routing grid and never reduce the normal clearance.
export function cornerInset(drill,radius){
  const ordinary=drill>2.7?3.25:3
  const required=drill/2+.93+.32
  if(radius<=ordinary||radius-Math.SQRT2*(radius-ordinary)>=required-1e-7)return ordinary
  return Math.ceil((radius-(radius-required)/Math.SQRT2)*8-1e-8)/8
}

export function mounting(spec){
  const drill=spec.drillMm??2.7
  // Keep the first SWD pin clear of the larger mounting hardware.
  return {drill,inset:(spec.surface||spec.capture||spec.meter||spec.hub)&&spec.mountingInsetMm!=null?spec.mountingInsetMm:drill>2.7?3.25:3,swd:drill>2.7?8:7.5}
}
