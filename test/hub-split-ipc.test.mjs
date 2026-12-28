import test from 'node:test'
import assert from 'node:assert/strict'
import {families} from '../src/hub/catalog.mjs'
import {parameters,poses,hubSpec} from '../src/hub/config.mjs'
import {hubProfile,hubSources} from '../src/hub/firmware.mjs'
import {place} from '../src/stm32/layout.mjs'
import {testCircuits,CircuitError} from '../src/hub/circuit-test.mjs'

// Construct only the unchanged circuitry from the legacy board. The split
// section is specified independently of the new placement and export code.
// Emit anonymous nets and grouped BOM rows, including a second TXU0202 at U11.
function fixture(split,layerCount=4){
  const links=[{type:'uart',level:1.8},{type:'422',terminationOhm:100},{type:'can',terminationOhm:0}]
  const r=parameters({auto:true,hub:true,links,layerCount,tidy:false})
  const d=families.find(m=>m.model==='STM32F072C8T6')
  const s=hubSpec(r,d,layerCount,{cornerRadiusMm:3},poses(r)[0])
  const b=place(s),profile=hubProfile(s),program=hubSources(b,s)['firmware/board.h']
  const base=Object.fromEntries(b.components.map(c=>[c.ref,{mpn:c.source.mpn,nets:c.pads.map(p=>p.net),smd:c.pads[0].smd}]))
  if(split){
    profile.external5V=true
    base.J4={mpn:'B2B-XH-A(LF)(SN)',nets:['EXT5V','GND']}
    base.D5={mpn:'B240A-13-F',smd:true,nets:['VIN_SAFE','EXT5V']}
    base.U10.nets=['VIN_SAFE','GND','VIN_SAFE','RISE',null,'5V']
    base.U9.nets=['USB_P','USB_N','GND',null,'VBUS','BR_TX','BR_RX','USB_V3']
    base.U8={mpn:'TXU0202DCUR',smd:true,nets:['BR_TX','GND','3V3','RX1','TX1','3V3','VBUS','BR_RX']}
    base.C22.nets=['GND','VBUS']
    base.C23.nets=['USB_V3','GND']
    base.C25.nets=['GND','VIN_SAFE']
    base.C27={mpn:'CC0603KRX7R9BB104',smd:true,nets:['3V3','GND']}
    base.C28={mpn:'CC0603KRX7R9BB104',smd:true,nets:['VBUS','GND']}
    for(const [i,signal] of ['TX1','RX1','BR_RX','BR_TX'].entries())
      base['R'+(10+i)]={mpn:'RC0603FR-0747KL',smd:true,nets:[signal,i<2?'3V3':'VBUS']}
  }
  return function run(edit=()=>{}){
    const parts=structuredClone(base),fw=structuredClone(profile)
    edit(parts,fw)
    const aliases=new Map(),bom=new Map(),ipc=[]
    for(const [ref,c] of Object.entries(parts)){
      if(!bom.has(c.mpn))bom.set(c.mpn,[])
      bom.get(c.mpn).push(ref)
      for(const [i,net] of c.nets.entries()){
        if(net&&!aliases.has(net))aliases.set(net,'N'+(aliases.size+10))
        ipc.push((c.smd?'327':'317')+(aliases.get(net)??'N/C')+'  '+ref+'    -'+(i+1)+
          (c.smd?'   PA01':'   D1000PA00')+'X '+(ipc.length+1)*100+'Y 10500X1200Y0300R000 S2')
      }
    }
    const list=['\ufeffQuantity\tManufacturer Part\tDesignator',
      ...[...bom].map(([mpn,refs])=>[refs.length,mpn,refs.join(',')].join('\t'))]
    return testCircuits({
      'native/test.ipc':Buffer.from(['P  VER   IPC-D-356A','P  UNITS  CUST 1',...ipc.reverse(),'999'].join('\r\n')),
      'native/bom.tsv':Buffer.from(list.join('\r\n'),'utf16le'),
      'firmware/board.h':Buffer.from(program)
    },fw)
  }
}

const rails=['J1.1','J4.1','D5.1','U10.6','J2.1','U9.8','J2.4']
const lines=['U1.30','U1.31','U9.7','U9.6']
const passives=['C9','C22','C23','C24','C25','C27','C28','R10','R11','R12','R13']
const pairs=list=>list.flatMap((a,i)=>list.slice(i+1).map(b=>[a,b]))
const endpoints=(a,b)=>[a,b].sort().join('|')

test('通信台 · 双电源裸板逐节点比对通断，允许无极性器件互换脚号，默认 USB 供电探针不变',()=>{
  for(const layers of [2,4]){
    const legacy=fixture(false,layers),split=fixture(true,layers)
    const old=legacy()
    assert.deepEqual(old,legacy((p,f)=>f.external5V=false))
    assert.deepEqual(old.groups[0].probes.map(p=>[p.a,p.b,p.joined]),[
      ['J1.1','U10.1',true],['U10.6','U2.1',true],['U2.5','J2.1',true],['J1.4','J2.4',true],
      ['J2.1','J2.4',false],['J1.1','J1.4',false],['J1.2','U9.2',true],['J1.3','U9.1',true],
      ['J1.2','J1.3',false],['U9.6','U1.31',true],['U1.30','U9.7',true]])
    for(const {stats,groups,map} of [split(),split(parts=>passives.forEach(ref=>parts[ref].nets.reverse()))]){
      assert.deepEqual([stats.parts-old.stats.parts,stats.pins-old.stats.pins,stats.nets-old.stats.nets],[9,24,5])
      assert.equal(stats.nc,old.stats.nc)
      assert.deepEqual(groups.slice(1),old.groups.slice(1))
      const probes=groups[0].probes,byPair=new Map(probes.map(p=>[endpoints(p.a,p.b),p.joined]))
      assert.equal(byPair.size,probes.length)
      for(const {a,b,joined} of probes)assert.equal(map.get(a).net===map.get(b).net,joined,a+' '+b)
      for(const [a,b] of [...pairs(rails),...pairs(lines)])assert.equal(byPair.get(endpoints(a,b)),false)
      for(const [a,b] of [['J1.1','U9.5'],['J1.1','U8.7'],['J4.1','D5.2'],['D5.1','U10.1'],['D5.1','U10.3'],
        ['J4.2','J1.4'],['J2.1','U8.6'],['J2.1','U8.3'],['U9.6','U8.1'],['U8.4','U1.31'],
        ['U1.30','U8.5'],['U8.8','U9.7']])assert.equal(byPair.get(endpoints(a,b)),true)
      for(const ref of passives)for(const pin of ['.1','.2'])
        assert.equal(probes.filter(p=>p.joined&&[p.a,p.b].includes(ref+pin)).length,1,ref+pin)
    }
  }
})

test('通信台 · 独立输入正负极、保护二极管方向、开关和桥接芯片每个电源域均不可错接',()=>{
  const run=fixture(true)
  for(const ref of ['D5','J4'])assert.throws(()=>run(p=>p[ref].nets.reverse()),CircuitError)
  for(const [ref,pin,wrong] of [['U10',1,'VBUS'],['U10',3,'EXT5V'],['U10',6,'VIN_SAFE'],['U2',1,'VBUS'],
    ['U9',4,'GND'],['U9',5,'3V3'],['U9',8,'3V3'],['U9',6,'RX1'],['U9',7,'TX1'],
    ['U8',1,'BR_RX'],['U8',2,'3V3'],['U8',3,'VBUS'],['U8',4,'TX1'],['U8',5,'RX1'],['U8',6,'GND'],
    ['U8',7,'3V3'],['U8',8,'BR_TX'],['R10',2,'VBUS'],['R11',1,'TX1'],['R12',2,'3V3'],['R13',1,'BR_RX'],
    ['C22',2,'3V3'],['C23',1,'VBUS'],['C24',1,'EXT5V'],['C25',2,'VBUS'],['C27',1,'VBUS'],['C28',1,'3V3']])
    assert.throws(()=>run(p=>p[ref].nets[pin-1]=wrong),CircuitError,ref+'.'+pin)
  for(const [a,b] of [...pairs(['VBUS','EXT5V','VIN_SAFE','5V','3V3','USB_V3','GND']),...pairs(['TX1','RX1','BR_RX','BR_TX'])])
    assert.throws(()=>run(parts=>{
      for(const c of Object.values(parts))c.nets=c.nets.map(n=>n===a?b:n)
    }),CircuitError,a+' '+b)
})

test('通信台 · 供电配置、独立输入与各级上拉去耦必须匹配实际 BOM 和 IPC',()=>{
  const legacy=fixture(false),run=fixture(true)
  assert.throws(()=>legacy((p,f)=>f.external5V=true),CircuitError)
  assert.throws(()=>run((p,f)=>delete f.external5V),CircuitError)
  for(const x of [1,'true',null])assert.throws(()=>run((p,f)=>f.external5V=x),CircuitError)
  for(const ref of ['J4','D5','U8',...passives]){
    assert.throws(()=>run(p=>delete p[ref]),CircuitError)
    assert.throws(()=>run(p=>p[ref].nets.pop()),CircuitError)
    assert.throws(()=>run(p=>p[ref].mpn='WRONG'),CircuitError)
  }
})
