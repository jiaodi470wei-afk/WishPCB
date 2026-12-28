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
  // Specific logical ports can be combined with a separate baud constraint.
  // Identify physical headers through the audited J number, not left-to-right
  // slot order. A termination jumper is never a TTL TX jumper.
  const target='(?:'+[...tokens,'P[1-4]','J1[1-4]'].join('|')+')'
  const gate=String.raw`(?:TX\s*)?(?:(?:自动)?高阻|三态|(?:手动)?跳帽|手动断开)`
  const socket='(?:螺钉端子|螺丝端子|排针)'
  const supply='(?:直连|独立供电|目标板参考)'
  const condition=new RegExp('(^|[ ,，、+与和及])('+target+')'+
    String.raw`\s*(?:的)?\s*(?:用|为|是|接|[:=@])?\s*(?:(\d+(?:\.\d+)?)\s*V\s*|((?:外部)?参考电平|REF)\s*|(?=`+gate+'|'+socket+'|'+supply+'))'+
    String.raw`(`+supply+String.raw`)?\s*(`+gate+String.raw`)?\s*(`+socket+String.raw`)?(?=$|[ ,，、+与和及])`,'g')
  const end='(?:端接|终端|终接)(?:电阻)?'
  const value=String.raw`(\d+(?:\.\d+)?)\s*(?:Ω|欧姆|欧|OHMS?)`
  const termination=new RegExp('(^|[ ,，、+与和及])('+target+')'+
    String.raw`\s*(?:的)?\s*(接收侧?|RX)?\s*(?:(?:无|取消|不装)(?:板载)?`+end+
    '|(?:'+end+String.raw`\s*)?`+value+String.raw`\s*(?:`+end+')?)(?=$|[ ,，、+与和及])','g')
  const specs=[]
  const rest=text.normalize('NFKC').toUpperCase()
    .replace(order,(_,list)=>{
      const sequence=[...list.matchAll(new RegExp(bus,'g'))].map(m=>kind(m[0])).join('/')
      tests.push(({ports})=>ports.slice().sort((a,b)=>a[5]-b[5]).map(p=>p[0]).join('/')===sequence)
      return ' '
    })
    .replace(termination,(_,before,tag,receiver,ohms)=>{
      tests.push(({ports,endpoints,terminationOhm},jacks)=>ports.some(([type],i)=>{
        if(!(endpoints?.[i]===tag||tag==='P'+(i+1)||tag==='J'+(i+11)))return false
        if(!['485','422','can'].includes(type)||receiver&&type!=='422')return false
        const load=terminationOhm?.[i]??jacks?.find(p=>p.jack==='J'+(i+11))?.terminationOhm
        return load===(ohms===undefined?0:Number(ohms))
      }))
      return ' '
    })
    .replace(condition,(_,before,tag,volts,ref,domain,mode,plug)=>{
      tests.push(({ports,endpoints,connectors,targetRef},jacks)=>ports.some(([type,,level,,part],i)=>{
        if(!(endpoints?.[i]===tag||tag==='P'+(i+1)||tag==='J'+(i+11)))return false
        if((volts||ref||domain||mode)&&type!=='uart')return false
        if(domain){
          const external=level!==3.3||!!targetRef?.includes('P'+(i+1))
          if(external===(domain==='直连'))return false
        }
        if(volts&&Number(volts)!==level||ref&&level!=='ref')return false
        if(mode&&/高阻|三态/.test(mode)!==(part==='TXU0101DBVR'))return false
        if(!plug)return true
        const jack='J'+(i+11)
        const mpn=jacks?.find(e=>e.jack===jack)?.connector??connectors?.find(e=>e.ref===jack)?.mpn
        return !!mpn&&mpn.startsWith(plug==='排针'?'TSW-':'JL102-')
      }))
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
  return {rest,accept:(info,jacks)=>tests.every(fn=>fn(info,jacks))}
}

// Check the actual minimum clearance across all four mounting holes,
// including boards whose original requests did not mention a washer.
export function fitQuery(text){
  const tests=[],dimensions={}
  let ok=true
  const assign=(k,n,u)=>{
    const v=Number((Number(n)*(/^(CM|厘米)$/.test(u)?10:1)).toFixed(6))
    if(k in dimensions&&dimensions[k]!==v)ok=false
    dimensions[k]=v
    return ' '
  }
  const rest=text.normalize('NFKC').toUpperCase()
    .replace(/(?:^|[\s,、+])(?:孔径|安装孔|钻孔|NPTH)\s*[ØΦ⌀]?\s*(\d+(?:\.\d+)?)\s*(MM|CM|毫米|厘米)(?=$|[\s,、+])/g,(_,n,u)=>assign('d',n,u))
    .replace(/(?:^|[\s,、+])(?:绝缘|尼龙)?(?:垫圈|垫片|支承面)(?:外径|直径)?\s*[ØΦ⌀]?\s*(\d+(?:\.\d+)?)\s*(MM|CM|毫米|厘米)(?=$|[\s,、+])/g,(_,n,u)=>assign('w',n,u))
    .replace(/(?:^|[\s,、+])(?:外径)?\s*[ØΦ⌀]?\s*(\d+(?:\.\d+)?)\s*(MM|CM|毫米|厘米)\s*(?:绝缘|尼龙)?(?:垫圈|垫片)(?=$|[\s,、+])/g,(_,n,u)=>assign('w',n,u))
    .replace(/(?:^|[\s,、+])(?:单边|单侧|每侧|径向)(?:预留|留|余量|间距)?\s*(\d+(?:\.\d+)?)\s*(MM|CM|毫米|厘米)(?=$|[\s,、+])/g,(_,n,u)=>assign('m',n,u))
  const {d,w,m}=dimensions
  if(d!==undefined)tests.push(q=>q?.drill===d)
  if(w!==undefined)tests.push(q=>w>q?.drill&&q.radius+1e-7>=w/2+(m??.2))
  if(m!==undefined&&w===undefined)ok=false
  return {rest,accept:q=>ok&&tests.every(test=>test(q))}
}
