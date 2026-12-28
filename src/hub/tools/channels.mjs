// Runs both in Node tests and in a standalone, offline library. Only use
// ordered port tuples from the audit, never the original free-text request.
export function channelQuery(text,names=[]){
  const tests=[]
  const kind=word=>word==='UART'||word==='TTL'?'uart':word.replace(/^RS[\s-]*/,'').toLowerCase()
  const bus='(?:RS[ -]*)?(?:485|422|232)|CAN|TTL|UART'
  const sep=String.raw`(?:\s*(?:->|→|>|、|,)\s*|\s+)`
  const order=new RegExp('(?:^|[ ,，、+])(?:从左到右|从左至右|左起|口序)[:为是 ]*('+
    '(?:'+bus+')(?:'+sep+'(?:'+bus+')){0,3})(?=$|[ ,，、+])','g')
  const tokens=names.map(k=>k.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).sort((a,b)=>b.length-a.length)
  const qualify='(?:'+[...tokens,'P[1-4]','J1[1-4]',bus].join('|')+')'
  const rule=new RegExp('(^|[ ,，、+与和及])('+qualify+')'+
    String.raw`\s*(?:的)?(?:速率|波特率)?\s*(?:[:=@]|设为|用|跑|为|是)?\s*(\d+(?:\.\d+)?)\s*([KM]?)(?:BIT\/S|BPS|波特|BAUD)?(?:\s*(8[ENO][12]))?(?=$|[ ,，、+与和及])`,'g')
  const specs=[]
  const rest=text.normalize('NFKC').toUpperCase()
    .replace(order,(_,list)=>{
      const sequence=[...list.matchAll(new RegExp(bus,'g'))].map(m=>kind(m[0])).join('/')
      tests.push(({ports})=>ports.slice().sort((a,b)=>a[5]-b[5]).map(p=>p[0]).join('/')===sequence)
      return ' '
    })
    .replace(rule,(full,before,tag,value,unit,format)=>{
      if(!unit&&+value<1200)return full
      const rate=Math.round(+value*(unit==='M'?1e6:unit==='K'?1000:1))
      specs.push({tag,rate,format})
      return ' '
    })
  if(specs.length)tests.push(({ports,endpoints})=>{
    // Two explicitly repeated buses must match two different connectors.
    function assign(i,taken){
      if(i===specs.length)return true
      const {tag,rate,format}=specs[i]
      return ports.some(([type,speed,,frame],k)=>{
        if((taken&(1<<k))||speed!==rate||format&&format!==frame)return false
        if(!(endpoints?.[k]===tag||tag==='P'+(k+1)||tag==='J'+(k+11)||kind(tag)===type))return false
        return assign(i+1,taken|(1<<k))
      })
    }
    return specs.length<=ports.length&&assign(0,0)
  })
  return {rest,accept:info=>tests.every(fn=>fn(info))}
}
