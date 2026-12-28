import {peerLabel} from './lab-terms.mjs'
import {ids,lines,jumper,label,levelText,rateText,splitRx} from './catalog.mjs'

export function hubReview(b,escape){
  const {io}=b.stm32.hub
  const end=io.some(e=>e.connector==='screw')?'接口':'排针'
  const buttons=[],rows=[]
  const all=[...new Set(b.components.flatMap(c=>c.pads.map(p=>p.net)).filter(Boolean))]
  for(const e of [...io].sort((a,b)=>a.slot-b.slot)){
    const n='P'+(e.i+1),ref=ids(e.i),title=n+' · '+label[e.type]+peerLabel(e)
    const nets=all.filter(net=>net.startsWith(n+'_')).sort()
    const prefix=e.type==='can'?'CAN':'USART'+e.controller
    const ic=e.part==='3V3'?'':ref.u
    const link=jumper(e)?ref.link:''
    const wires=lines(e).map(k=>k.replace(/^P\d+_/,'')).join(' / ')
    const hint=rateText(e)+(e.type==='uart'?'　'+levelText(e):'')
    const eId=e.part==='3V3'?'100 Ω 直连':ref.u+(splitRx(e)?' / '+ref.rxu:'')+' '+e.part+(e.txHiZ?' · TX 门控':'')
    const text=(field,string)=>' data-'+field+'="'+escape(string)+'"'
    buttons.push('<button type="button"'+text('target',n)+text('port',ref.j)+text('lane',nets.join(' '))+
      text('protocol',title)+text('probe',ic)+text('jump',link)+text('time',hint)+
      ' aria-pressed="false">'+escape(title)+'　'+ref.j+'<span>'+escape(hint)+'</span></button>')
    rows.push('<tr data-point="'+n+'"><td>'+[title,prefix,e.tx+' / '+e.rx,e.en??'—',eId,ref.j+(e.connector==='screw'?' 螺钉式':'')+' · '+wires,
      link?link+' · '+(e.term?(e.terminationOhm??120)+' Ω':'TX'):'—',e.led?ref.led+' · '+e.led:'—'].map(escape).join('</td><td>')+'</td></tr>')
  }
  return '<div class="rails"><b>从主控追踪到'+end+'</b><p>按板上从左到右的顺序排列。点端口查看整组网络，再点单线或位号逐段核查。只接共地低压台架。TX、RX 均以本板为准。</p>'+
    '<nav aria-label="选择通信端口">'+buttons.join('')+'</nav><details><summary>主控与'+end+'对照表</summary>'+
    '<div class="rail-table"><table><thead><tr><th>端口</th><th>控制器</th><th>发送 / 接收</th><th>使能</th><th>前端</th><th>'+end+'从 1 脚起</th><th>跳帽</th><th>活动灯</th></tr></thead><tbody>'+
    rows.join('')+'</tbody></table></div></details></div><div id="wires" class="wires"></div>'
}
