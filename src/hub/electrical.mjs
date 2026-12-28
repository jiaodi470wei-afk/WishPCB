// Compare only IC limits at the specified test load. A wider receiver
// rating does not change the voltage, insulation or protection of the board.
// References and test conditions are documented in engineering-20.md.
export const limits={
  THVD1410DR:{cm:15,rise:[250,460,680]},
  THVD1450DR:{cm:15,rise:[1,3,6]},
  THVD2410DR:{cm:25,rise:[240,280,600]},
  THVD2450DR:{cm:25,rise:[null,5,7]},
  THVD1452DR:{cm:15,rise:[1,3,6]},
  SN65HVD1470DR:{cm:7,rise:[100,400,750]}
}
export const criteria=['cmV','slowEdge','edgeNs']
export const qualified=e=>criteria.some(key=>Object.hasOwn(e,key))
export const requestedEdge=e=>Math.max(e.edgeNs??0,e.slowEdge?100:0)
export function electricalParams(e){
  if(!qualified(e))return {}
  if(!['485','422'].includes(e.type))throw Error('缓边沿选型仅支持 RS-485 和 RS-422。')
  if('cmV' in e&&(e.type!=='485'||!Number.isFinite(e.cmV)||e.cmV<=0||e.cmV>25))
    throw Error('仅支持按 RS-485 收发器的对称共模输入范围选型，最大 ±25 V。')
  if('slowEdge' in e&&e.slowEdge!==true)throw Error('缓边沿要求请传 true，取消条件请移除该字段。')
  if('edgeNs' in e&&(!Number.isInteger(e.edgeNs)||e.edgeNs<1||e.edgeNs>1000))
    throw Error('差分输出最短上升和下降时间请按正整数 ns 给出。')
  return Object.fromEntries(criteria.filter(k=>Object.hasOwn(e,k)).map(k=>[k,e[k]]))
}
export function electricalReason(e,part){
  if(!qualified(e))return ''
  const p=limits[part]
  if(!p)return '缺少此收发器的电气限值'
  if(e.cmV>p.cm)return '共模输入仅覆盖 ±'+p.cm+' V，要求 ±'+e.cmV+' V'
  const ns=requestedEdge(e)
  if(ns&&!p.rise[0])return '数据表未保证最短上升和下降时间'
  if(ns&&ns>p.rise[0])return '差分输出边沿最短 '+p.rise[0]+' ns，要求至少 '+ns+' ns'
  return ''
}
export function requestedText(e){
  const specs=[]
  if(e.cmV)specs.push('收发器共模 ±'+e.cmV+' V')
  if(e.slowEdge)specs.push('缓边沿')
  if(e.edgeNs)specs.push('差分边沿 ≥ '+e.edgeNs+' ns')
  return specs.join('，')
}
export function conditions(e){
  if(!qualified(e))return ''
  const p=limits[e.part],ns=requestedEdge(e)
  if(!p)return '未收录此收发器的电气条件。'
  const cm=e.cmV?'收发器共模输入要求覆盖 ±'+e.cmV+' V，器件覆盖 ±'+p.cm+' V。':''
  const rise=ns?'差分输出上升与下降时间下限要求 '+ns+' ns，器件下限 '+p.rise[0]+' ns（54 Ω，50 pF）。':''
  return cm+rise
}
export const limitsNote='上述限值只用于选收发器。全板仍限共地、低压、短线联调。端接电阻、接头和 PCB 不具备相同的耐压或故障保护，需实测波形与干扰。'
