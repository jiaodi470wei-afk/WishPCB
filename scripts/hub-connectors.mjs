// One ordered set of ports per front-end multiset. Exercise every choice of
// screw terminal / pin header on those ports. No MCU or MPN in the inputs.
// This local sweep does not open an editor or issue a manufacturing receipt.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {readFile} from 'node:fs/promises'
import {allCircuits} from './hub-options.mjs'
import {expectations} from './hub-variants.mjs'
import {parsed,inspect} from './hub-matrix.mjs'
import {validateReply} from '../src/intent.mjs'
import {plan} from '../src/planner.mjs'
import {makeSilk} from '../src/stm32/silk.mjs'
import {panelClearance} from '../src/hub/frame.mjs'
import {mountModel} from '../src/hub/mount.mjs'
import {verifyLand} from '../src/hub/lands.mjs'

export const countFor={can:3,485:3,422:5,232:3,direct:3,shifted:4}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')

export function* assignments(){
  for(const row of allCircuits()){
    for(let mask=0;mask<2**row.types.length;mask++){
      const modes=row.types.map((_,i)=>(mask>>i)&1?'screw':'header')
      const clause=modes.map((x,i)=>'P'+(i+1)+'用'+(x==='screw'?'螺钉端子':'排针')).join('，')
      const prompt=row.prompt+'按输入顺序从左到右排列。'+clause+'。'
      yield {...row,prompt,modes,mask}
    }
  }
}

export async function verifyAssignment(row){
  let optimized=false
  const solve=async request=>{
    const intent=await parsed(request)
    assert.deepEqual(validateReply(intent,request.prompt,false),intent)
    assert.equal(intent.ordered,true)
    assert.equal(intent.tidy,optimized)
    assert.deepEqual(intent.links.map(e=>e.connector),row.modes)
    return plan(intent)
  }
  let p
  try{p=await solve({...row,prompt:row.prompt.replace('优化布局布线','常规布局')})}
  catch(e){
    if(e.constructor.name!=='Conflict'&&e.name!=='Conflict')throw e
    optimized=true
    p=await solve(row)
  }
  const {spec,board:b}=p,r=inspect(row,p)
  assert.deepEqual(r.schemes,expectations(row))
  assert.deepEqual(r.missing,[])
  assert.deepEqual(spec.hub.io.map(e=>e.slot),row.types.map((_,i)=>i))
  const jacks=row.types.map((_,i)=>b.components.find(c=>c.ref==='J'+(11+i)))
  const m=mountModel({id:'test',spec,board:b})
  assert.deepEqual(m.contacts,[])
  assert.ok(panelClearance(b).ok)
  const silk=makeSilk(b)
  const tests=m.accessTests??[]
  for(const [i,c]of jacks.entries()){
    const screw=row.modes[i]==='screw',n=countFor[row.types[i]]
    assert.equal(c.source.mpn,screw?'JL102-3500'+n+'G01':'TSW-10'+n+'-07-G-S')
    assert.ok(verifyLand(c))
    assert.ok(!i||jacks[i-1].x<c.x)
    assert.equal(c.pads.length,n)
    const group=silk.get(c.ref)
    const check=tests.filter(t=>t.ref===c.ref)
    assert.equal(check.length,screw?n:0)
    assert.equal(group.labels.length,n)
    for(const [j,pad]of c.pads.entries()){
      const L=group.labels[j]
      assert.ok(Math.abs(L.x-pad.x)<1e-5&&L.y>pad.y)
      if(!screw)continue
      const {points:a}=group.paths[j+2]
      assert.ok(a.length===4&&Math.abs((a[0][0]+a[3][0])/2-pad.x)<1e-5)
      const line=check[j]
      assert.ok(line.spare>=0&&line.ref!==line.nearest)
      assert.deepEqual([line.net,line.pin,line.radius],[pad.net,pad.number,2])
    }
  }
  const spare=tests.length?Math.min(...tests.map(t=>t.spare)):null
  const item={key:row.id,mask:row.mask,mcu:r.mcu,optimized,parts:r.parts,pins:r.pins,nets:r.nets,
    unit:r.unit,tools:tests.length,spare,mm:r.mm,bends:r.bends,vias:r.signalVias,
    skew:r.pairSkew,busVias:r.busVias,sha256:digest(JSON.stringify([spec,b]))}
  return item
}

// Compact summaries bind each group to its detailed, ordered route records.
// Compare re-solved groups without committing full copies of the boards.
export function summarize(records){
  const byId=Map.groupBy(records,r=>r.key)
  const groups=[]
  for(const t of allCircuits()){
    const count=2**t.types.length,list=byId.get(t.id)
    assert.equal(list?.length,count)
    assert.deepEqual(list.map(r=>r.mask),Array.from({length:count},(_,i)=>i))
    for(const x of list){
      const expected=t.types.reduce((n,type,i)=>n+((x.mask>>i)&1)*countFor[type],0)
      assert.ok(x.busVias===0&&x.skew<=.1&&x.tools===expected)
      assert.ok(expected?Number.isFinite(x.spare)&&x.spare>=0:x.spare===null)
      assert.ok(/^[a-f0-9]{64}$/.test(x.sha256))
    }
    const sum=k=>list.reduce((n,x)=>n+x[k],0)
    const max=k=>Math.max(...list.map(x=>x[k]))
    groups.push({key:t.id,count,optimized:sum('optimized'),models:[...new Set(list.map(x=>x.mcu))],
      parts:sum('parts'),pins:sum('pins'),tools:sum('tools'),minSpare:Math.min(...list.slice(1).map(r=>r.spare)),
      maxSkew:max('skew'),maxSignalVias:max('vias'),sha256:digest(JSON.stringify(list))})
  }
  assert.equal(records.length,groups.reduce((n,g)=>n+g.count,0))
  assert.equal(new Set(records.map(t=>t.sha256)).size,records.length)
  return groups
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const arg=(name,d)=>process.argv.find(x=>x.startsWith('--'+name+'='))?.split('=')[1]??d
  if(arg('summary')){
    const raw=await readFile(arg('summary'),'utf8')
    const groups=summarize(raw.replace(/^\uFEFF/,'').trim().split(/\r?\n/).map(line=>JSON.parse(line)))
    if(process.argv.includes('--compare')){
      assert.deepEqual(groups,JSON.parse(await readFile(new URL('../docs/hub-connectors-20.json',import.meta.url),'utf8')))
      console.log('端口接头组合与布线记录一致。')
    }else console.log(JSON.stringify(groups,null,2))
  }else{
    const from=Number(arg('from',1)),through=Number(arg('through',1154))
    assert.ok(Number.isInteger(from)&&Number.isInteger(through)&&1<=from&&from<=through&&through<=1154)
    for(const row of assignments()){
      if(row.id<from||row.id>through)continue
      try{console.log(JSON.stringify(await verifyAssignment(row)))}
      catch(e){console.error(row.id,row.mask,row.prompt);throw e}
    }
  }
}
