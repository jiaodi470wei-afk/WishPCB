// 从实际焊盘网络建立两个直流工作点。这里不使用选阻时的分压或反馈公式。
// 仅适用于 5 V LM393P 指示板，不模拟传播延迟、瞬态、电容充放电或光热耦合。
const assert=(ok,reason)=>{if(!ok)throw new Error(reason)}
function solve(a){
  const n=a.length
  for(let i=0;i<n;i++){
    let pivot=i
    for(let j=i+1;j<n;j++)if(Math.abs(a[j][i])>Math.abs(a[pivot][i]))pivot=j
    assert(Math.abs(a[pivot][i])>1e-12,'存在未偏置的节点')
    const row=a[pivot]
    a[pivot]=a[i]
    a[i]=row
    const g=row[i]
    for(let k=i;k<=n;k++)row[k]/=g
    for(let j=0;j<n;j++){
      if(j===i)continue
      const f=a[j][i]
      for(let k=i;k<=n;k++)a[j][k]-=f*row[k]
    }
  }
  return a.map(row=>row[n])
}

function kohm(v){
  const fields=/^(\d+)(R|K|M)(\d*)$/.exec(v)
  assert(fields,'无法读取电阻值')
  return Number(fields[1]+'.'+fields[3])*({R:.001,K:1,M:1000})[fields[2]]
}

function circuit(board){
  const parts=Object.fromEntries(board.components.map(c=>[c.ref,c]))
  function net(ref,n){
    const name=parts[ref]?.pads.find(p=>+p.number===n)?.net
    assert(name,ref+'.'+n+' 未接入电路')
    return name
  }
  const ground=net('J1',2),supply=net('J1',1)
  const u=n=>net('U1',n)
  assert(supply!==ground&&u(8)===supply&&u(4)===ground,'比较器供电接线错误')
  const cathode=net('D1',1),anode=net('D1',2)
  assert(cathode===u(1)&&anode!==u(1),'指示灯反向或输出不匹配')
  const branches=board.components.filter(c=>c.kind==='resistor'||c.ref==='R2').map(c=>({
    p:net(c.ref,1),q:net(c.ref,2),k:c.ref==='R2'?null:kohm(c.value)
  }))
  const nodes=[...new Set([1,2,3,4,5,6,8].map(u).concat(branches.flatMap(b=>[b.p,b.q])))]
  return function point(sensor,lit){
    // 关断时输出高阻，低电平状态取 0.13 V，红灯正向压降取 1.7 V。
    const fixed=new Map([[supply,5],[ground,0]])
    if(lit){
      fixed.set(cathode,.13)
      fixed.set(anode,1.83)
    }
    const free=nodes.filter(n=>!fixed.has(n))
    const n=free.length
    const rows=free.map(()=>Array(n+1).fill(0))
    function stamp(p,q,g){
      const i=free.indexOf(p)
      if(i<0)return
      rows[i][i]+=g
      if(fixed.has(q))rows[i][n]+=fixed.get(q)*g
      else rows[i][free.indexOf(q)]-=g
    }
    for(const {p,q,k} of branches){
      const g=1/(k??sensor)
      assert(Number.isFinite(g)&&g>0,'电阻值超出范围')
      stamp(p,q,g)
      stamp(q,p,g)
    }
    const volts=solve(rows)
    const v=node=>fixed.get(node)??volts[free.indexOf(node)]
    const pin=i=>v(u(i))
    assert([2,3,5,6].every(i=>pin(i)>=-1e-8&&pin(i)<3),'输入共模范围异常')
    assert(pin(6)-pin(5)>.05,'闲置比较器输入未拉开')
    if(!lit)assert(v(anode)-v(cathode)<1,'关灯状态下红灯压差过大')
    return {out:pin(1),ref:pin(3),sense:pin(2),diff:pin(2)-pin(3)}
  }
}

export function checkDc(board,m){
  const id='dc',label='按焊盘网表复核直流门限'
  try{
    const point=circuit(board)
    const on=point(m.atOn,false),off=point(m.atOff,true)
    const residual=Math.max(Math.abs(on.diff),Math.abs(off.diff),Math.abs(on.ref-m.onV),Math.abs(off.ref-m.offV))
    assert(residual<1e-6,'直流解与标称门限不一致')
    const direction=m.parallel?1:-1
    for(const [r,lit] of [[m.atOn,false],[m.atOff,true]]){
      assert(point(r*(1-.01*direction),lit).diff<0&&point(r*(1+.01*direction),lit).diff>0,
        '门限两侧的亮灭方向相反或不切换')
    }
    const mid=Math.sqrt(m.atOn*m.atOff)
    assert(point(mid,true).diff>0&&point(mid,false).diff<0,'两门限之间没有保持区')
    return {id,label,ok:true,detail:'从电阻和引脚重新列节点方程，两个临界点的输入压差均小于 1 μV（数值残差）。'+
      '标称 OUT 关断时约 '+on.out.toFixed(3)+' V。检查了门限两侧的极性和区间内两种状态。'}
  }catch(e){
    return {id,label,ok:false,detail:e.message}
  }
}
