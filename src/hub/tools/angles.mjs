// +X right, +Y up, as seen from the component side. Library poses are
// relative to each MPN's WishPCB drawing. The machine may use another zero.
const quarter=a=>Number.isInteger(a)&&a>=0&&a<360&&a%90===0
function groupParts(parts){
  const groups=new Map(),refs=new Set()
  for(const c of parts){
    if(c.mount==='THT')continue
    if(c.mount!=='SMD'||!c.mpn||!/^[A-Z]+\d+$/.test(c.ref)||!quarter(c.pose?.ccw)||refs.has(c.ref))
      throw Error('贴片记录缺失、重复或角度无效')
    refs.add(c.ref)
    const group=groups.get(c.mpn)??[]
    if(group.length&&(c.supplier!==group[0].supplier||c.pkg!==group[0].pkg||c.pads.length!==group[0].pads.length))
      throw Error('同料号的物料编号、封装或脚数不一致 '+c.ref)
    group.push(c)
    groups.set(c.mpn,group)
  }
  const natural=(a,b)=>a.ref.localeCompare(b.ref,'en',{numeric:true})
  const records=[...groups.values()].map(list=>{
    list.sort(natural)
    const sample=list[0],mixed=list.some(c=>c.pose.ccw!==sample.pose.ccw)
    return {sample,mixed,list}
  })
  return records.sort((a,b)=>Number(b.mixed)-Number(a.mixed)||Number(b.sample.important)-Number(a.sample.important)||natural(a.sample,b.sample))
}
function samePackage(group){
  const from=group.sample
  // Do not accept a nominal angle that cannot reconstruct every physical
  // pin, its number and aperture from another copy of this same part.
  for(const c of group.list){
    const diff=(c.pose.ccw-from.pose.ccw+360)%360
    for(const [i,p] of from.pads.entries()){
      let x=p.x-from.x,y=from.y-p.y,w=p.w,h=p.h
      for(let turn=0;turn<diff;turn+=90)[x,y,w,h]=[-y,x,h,w]
      const q=c.pads[i]
      if(![x-(q.x-c.x),y-(c.y-q.y),w-q.w,h-q.h].every(v=>Math.abs(v)<.0011)||q.number!==p.number||p.name!==q.name)
        throw Error(c.ref+' 与同料号 '+from.ref+' 的焊盘旋转不符')
    }
  }
}
const mm3=x=>x.toFixed(3)
const rotateBy=(c,base)=>(c.pose.ccw-base.pose.ccw+360)%360
function reviewCsv(board,groups){
  const rows=[['工程','位号','制造商料号','立创编号','外形','X mm','Y mm','原生封装角 °','愿板零位 1 脚 ΔX mm','愿板零位 1 脚 ΔY mm','设计角 CCW °','1 脚方向','同料样件','相对样件 CCW °','用途','原生贴装表 SHA-256']]
  for(const g of groups){
    samePackage(g)
    for(const c of g.list)rows.push([board.id,c.ref,c.mpn,c.supplier,c.pkg,...c.mid.map(mm3),c.angle,
      ...c.pose.origin.map(mm3),c.pose.ccw,c.side,g.sample.ref,rotateBy(c,g.sample),'顶面设计核对，机台角度待校准',board.pickSha256])
  }
  return '\ufeff'+rows.map(row=>row.map(v=>'"'+String(v).replace(/^[=+@]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n'
}
function machineCsv(board,calibration){
  const groups=groupParts(board.parts)
  if(!groups.length||calibration.size!==groups.length)throw Error('请先逐个料号核对贴片库中样件的角度')
  const rows=['Designator,Mid X,Mid Y,Layer,Rotation']
  for(const g of groups){
    samePackage(g)
    const sample=calibration.get(g.sample.ref)
    if(!quarter(sample))throw Error('样件角度未核对 '+g.sample.ref)
    for(const c of g.list){
      const ccw=(rotateBy(c,g.sample)+sample)%360
      if(c.mid.length!==2||!c.mid.every((v,i)=>Number.isFinite(v)&&v>0&&v<(i?board.height:board.width)))
        throw Error('中心坐标无效 '+c.ref)
      rows.push([c.ref,...c.mid.map(v=>mm3(v)+'mm'),'Top',ccw].join(','))
    }
  }
  if(rows.length!==board.stats.smd+1)throw Error('贴片总数与原生坐标不符')
  return rows.join('\r\n')+'\r\n'
}
export {groupParts,reviewCsv,machineCsv,rotateBy}
