import test from 'node:test'
import assert from 'node:assert/strict'
import {families} from '../src/hub/catalog.mjs'
import {parameters,hubSpec,poses} from '../src/hub/config.mjs'
import {place} from '../src/stm32/layout.mjs'
import {hubSources,hubProfile} from '../src/hub/firmware.mjs'
import {testCircuits,CircuitError} from '../src/hub/circuit-test.mjs'

// Unit fixtures only. Alias every net, permute IPC records and exercise the
// generated C headers without the expensive native layout and export.
// Real production files are checked in foilModel and scripts/hub-audit.
function board(links,series,overrides={}){
  const r=parameters({auto:true,hub:true,links,layerCount:4,...overrides})
  const d=families.find(o=>o.series===series)
  const s=hubSpec(r,d,r.layerCount,{cornerRadiusMm:3},poses(r)[0])
  const b=place(s),profile=hubProfile(s),parts=b.components
  const program=hubSources(b,s)['firmware/board.h']
  const aliases=new Map()
  const terminals=parts.flatMap(c=>c.pads.map(p=>{
    if(p.net&&!aliases.has(p.net))aliases.set(p.net,'N'+(aliases.size+11))
    const nm=aliases.get(p.net)??'N/C'
    return (p.smd?'327':'317')+nm+'  '+c.ref+'    -'+p.number+(p.smd?'   PA01':'   D1000PA00')+
      'X '+Math.round(p.x*1000)+'Y '+Math.round((s.heightMm-p.y)*1000)+'X1200Y0300R000 S2'
  })).reverse()
  const ipc=['P  VER   IPC-D-356A','P  UNITS  CUST 1',...terminals,'999'].join('\r\n')
  const bom=['\ufeffQuantity\tManufacturer Part\tDesignator',...parts.map(c=>'1\t'+c.source.mpn+'\t'+c.ref)].join('\r\n')
  const run=({header=program,list=bom,pads=ipc,fw=profile}={})=>testCircuits({
    'native/test.ipc':Buffer.from(pads),'native/bom.tsv':Buffer.from(list,'utf16le'),
    'firmware/board.h':Buffer.from(header)
  },fw)
  const alias=n=>{assert.ok(aliases.has(n));return aliases.get(n)}
  return {run,bom,ipc,program,profile,alias,parts}
}
const links=[{type:'can'},{type:'485'},{type:'232'},{type:'uart',level:'ref'}]
const high=()=>board(links,'F072',{txHiZ:true})

test('通信台 · 按原生焊盘号核对芯片、固件端口和功能通路，允许所有网络换名',()=>{
  const cards=[
    high(),
    board(links,'F072',{silent:false,termination:false}),
    board([{type:'uart',level:3.3}],'F030',{layerCount:2,armKey:false,activity:false,indicator:false}),
    board([{type:'uart',level:3.3}],'F030',{txHiZ:true}),
    board([{type:'422',format:'8N2'},{type:'uart',level:2.5}],'F103'),
    board([{type:'485',rate:921600,format:'8O1'},{type:'can'}],'F103'),
    board([{type:'232',rate:460800,format:'8E1'}],'F030')
  ]
  for(const {run,profile,parts}of cards){
    const {stats,groups,map}=run()
    assert.equal(stats.parts,parts.length)
    assert.equal(stats.pins,parts.reduce((n,c)=>n+c.pads.length,0))
    assert.equal(stats.ports,profile.ports.length)
    const all=groups.flatMap(g=>g.probes)
    assert.equal(all.filter(q=>q.joined).length,stats.joined)
    assert.equal(all.filter(q=>!q.joined).length,stats.separate)
    assert.equal(map.size,stats.pins)
    for(const q of all)assert.equal(q.joined,map.get(q.a).net===map.get(q.b).net)
  }
})

test('通信台 · 固件复用、使能、位速率、缓存与串口格式出错时拒绝导出',()=>{
  const {run,program,profile}=high()
  const {tx,rx,af,en}=profile.ports[0]
  const code=s=>(s[1]==='B'?16:0)+Number(s.slice(2))
  const can=[code(tx),code(rx),af,code(en)].join(',')
  function mutation(a,b){
    const header=program.replace(a,b)
    assert.notEqual(header,program)
    assert.throws(()=>run({header}),CircuitError)
  }
  mutation(can,[code(rx),code(tx),af,code(en)].join(','))
  mutation(can,[code(tx),code(rx),1,code(en)].join(','))
  mutation(can,[code(tx),code(rx),af,255].join(','))
  mutation(/#define CAN_BTR \d+u/,'#define CAN_BTR 1u')
  mutation(/#define RX_CAP \d+u/,'#define RX_CAP 2u')
  mutation(/,417,0,0\}/,',417,5120,0}')
  mutation(/,417,0,0\}/,',470,0,0}')
  mutation('TTL,','RS232,')
  mutation('STM32F072','STM32F103')
})

test('通信台 · 交换差分极性、短接参考、错接收发、失去下拉、NC 被占用和漏件都能拦截',()=>{
  const {run,bom,ipc,alias}=high()
  const drift=(who,no,net)=>{
    const re=new RegExp('^(3[12]7)\\S+(  '+who+'    -'+no+' )','m')
    const pads=ipc.replace(re,(_,a,b)=>a+alias(net)+b)
    assert.notEqual(pads,ipc)
    assert.throws(()=>run({pads}),CircuitError)
  }
  drift('J11',1,'P1_H')
  drift('J12',2,'P2_A')
  drift('U13',8,'P3_TX')
  drift('R84',2,'3V3')
  drift('U24',5,'3V3')
  drift('J14',3,'3V3')
  drift('U1',2,'GND')
  drift('U9',6,'TX1')
  drift('U10',4,'VBUS')
  drift('C52',1,'P3_VM')
  drift('Y1',1,'OSC_IN')
  const swapped=ipc.replace(/^317(\S+)(  J12    -)([12]) /gm,(_,n,r,p)=>'317'+n+r+(3-p)+' ')
  assert.notEqual(swapped,ipc)
  assert.throws(()=>run({pads:swapped}),CircuitError)
  for(const list of [bom.replace('TXU0101DBVR','TXU0202DCUR'),bom.replace('RC1206FR-07120RL','RC0603FR-07100RL'),
      bom.replace(/\r\n[^\n]+\tR84\b/,''),bom+'\r\n1\tWRONG\tJ99',bom+'\r\n1\tDUPLICATE\tU1']){
    assert.notEqual(list,bom)
    assert.throws(()=>run({list}),CircuitError)
  }
  assert.throws(()=>run({pads:ipc.replace(/^327.*\r?\n/m,'')}),CircuitError)
})
