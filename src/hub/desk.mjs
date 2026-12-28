// Offline handoff for any checked communications design. Preserve the
// original engineering archive and expose exactly those files next to it.
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {bundle} from '../bundle.mjs'
import {root} from '../store.mjs'
import {archive} from '../zip.mjs'
import {unpackPlots} from '../eda/manufacture.mjs'
import {coreFirmware} from '../auto/firmware.mjs'
import {hubProfile} from './firmware.mjs'
import {printBook} from './book.mjs'
import {benchData} from './bench.mjs'
import {fitPolicy,fitScene} from './fit-view.mjs'

const hash=x=>createHash('sha256').update(x).digest('hex')
const source=name=>readFileSync(new URL('./tools/'+name,import.meta.url),'utf8')
const html=source('desk.html'),client=source('desk-ui.mjs')
const bytes=x=>Buffer.isBuffer(x)?x:Buffer.from(x)
const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const safe=x=>JSON.stringify(x).replaceAll('<','\\u003c')
const okPath=p=>p.length<2048&&p.split('/').every(t=>/^[\w-][\w.-]*$/.test(t)&&!t.endsWith('.')&&
  !/^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)/i.test(t))

export function checkDeskFirmware(v,sources,image){
  const content=unpackPlots(image.packed,true)
  const manifest=JSON.parse(content.get('manifest.json').toString('utf8'))
  const sum=hash(image.packed),id=v.id,mcu=v.spec.mcu
  const matches=(a,b)=>content.has(a)&&sources[b]&&bytes(sources[b]).equals(content.get(a))
  assert.ok(image.filename==='WishPCB-'+id+'-'+mcu+'-link-'+sum.slice(0,12)+'.zip'&&image.sha256===sum)
  assert.deepEqual(manifest,image.manifest)
  assert.ok(manifest.project===id&&manifest.mcu===mcu&&manifest.port==='SWD'&&manifest.mode==='default')
  assert.ok(manifest.supply===v.spec.inputV&&manifest.logic===v.spec.logicV)
  assert.deepEqual(manifest.hub,JSON.parse(JSON.stringify(hubProfile(v.spec))))
  const generated=coreFirmware(v.board,v.spec)
  const files=Object.keys(generated).sort().map(path=>{
    assert.ok(path.startsWith('firmware/')&&bytes(sources[path]).equals(bytes(generated[path])),path)
    return [path.slice('firmware/'.length),hash(sources[path])]
  })
  assert.equal(manifest.sourceSha256,hash(JSON.stringify(files)))
  assert.ok(manifest.file===id+'-'+mcu+'-app.bin'&&hash(content.get(manifest.file))===manifest.fileSha256)
  const app=content.get(manifest.file)
  assert.ok(manifest.imageSha256===manifest.fileSha256&&app.includes(Buffer.from(manifest.hub.key,'ascii')))
  for(const [file,key]of [['native/gerber.zip','gerberSha256'],['pinout.csv','pinoutSha256'],
    ['firmware/link.html','viewerSha256'],['channel-map.csv','channelMapSha256']]){
    assert.equal(hash(sources[file]),manifest[key])
  }
  for(const f of ['channel-map.csv','transceiver-options.csv','pinout.csv','mcu-pins.csv'])assert.ok(matches(f,f))
  assert.ok(matches('link.html','firmware/link.html')&&matches('BUILD.md','firmware/BUILD.md'))
  assert.equal(content.size,9)
  return manifest
}

function details(v,profile,scene){
  return [...profile.ports].sort((a,b)=>a.slot-b.slot).map(p=>{
    const c=v.board.components.find(b=>b.ref===p.jack)
    const owner=scene.parts.findIndex(b=>b.ref===p.jack)+1
    assert.ok(c&&owner&&p.wires.length===c.pads.length)
    const pins=[...c.pads].sort((a,b)=>a.x-b.x).map(pad=>{
      const name=p.wires[Number(pad.number)-1]
      assert.ok(name)
      const label=({422:{A:'A+',B:'B−',Y:'Y+',Z:'Z−'},485:{A:'A+',B:'B−'}})[p.type]?.[name]??name
      return {pin:p.jack+'.'+pad.number,label,net:pad.net}
    })
    return {port:'P'+(p.i+1),owner,jack:p.jack,name:p.name,speed:p.speed,part:p.part==='3V3'?'直连 3.3 V':p.part,
      desc:p.desc,voltage:p.voltage,pins,peer:p.peer||'',tx:p.tx,rx:p.rx}
  })
}

function selectionNotes(v){
  const s=v.selection
  const row=(state,part,why,price)=>'<li><span class="choice '+(state==='选用'?'chosen':'')+'">'+state+'</span><code>'+
    esc(part)+'</code><span>'+esc(why)+'</span><small>'+esc(price==null?'—':'¥'+Number(price).toFixed(2))+'</small></li>'
  const mcu=s.candidates.map(x=>row(x.state==='selected'?'选用':x.state==='eligible'?'备选':'排除',
    x.model,x.reason,x.unit)).join('')
  const ports=s.fronts.map((list,index)=>'<h4>P'+(index+1)+'</h4><ul>'+list.map(c=>
    row(c.selected?'选用':c.reason?'排除':'备选',(c.part==='3V3'?'3.3 V 直连':c.part)+(c.count>1?' × '+c.count:''),
      c.reason||(c.selected?'匹配本端口的电气与功能要求':'通过筛选，当前未采用'),c.price)).join('')+'</ul>').join('')
  const revision=v.parent?'<h3>相对 '+esc(v.parent)+' 的变更</h3><ol>'+
    v.changes.map(message=>'<li>'+esc(message)+'</li>').join('')+'</ol>':''
  return '<div id="choices">'+revision+
    '<h3>主控如何选择</h3><p>右侧为相应整板物料估价，包含外围。未计板费及装配。</p><ul>'+mcu+'</ul>'+
    '<h3>端口如何选择</h3><p>右侧为收发电路中的芯片估价，按本端口用量计算。直连仅免去转换芯片。</p>'+ports+'</div>'
}

export function deskPage(v,files,proof,pack,image,book){
  const {model,draw,body}=fitScene(v)
  assert.ok(body.equals(files['mechanical/board-fit.step']))
  const {profile}=benchData(v)
  const p=details(v,profile,model)
  const g=v.board,t=v.spec.hub,q=v.selection.routing,m=proof.manufacturing
  const netCount=new Set(g.components.flatMap(c=>c.pads.map(k=>k.net)).filter(Boolean)).size
  const button=({port,name,jack,peer,speed},i)=>'<button data-port="'+esc(port)+'" aria-controls="wiring" aria-pressed="'+(!i)+'">'+
    '<span class="tag">'+port+'</span><span><b>'+esc(name)+'</b> <small>'+esc(jack+(peer?' · '+peer:''))+
    '</small><span class="rate">'+esc(speed)+'</span></span></button>'
  const trials=(v.selection.stack?.trials??[]).filter(x=>x.q)
  if(!trials.some(x=>x.count===model.layers))trials.push({count:model.layers,q})
  const candidate=trials.map(x=>'<tr><th>'+esc(x.count)+' 层'+
    (x.count===model.layers?' · 选用':'')+'</th><td>'+esc(x.q.length)+' mm</td><td>'+esc(x.q.bends)+'</td><td>'+esc(x.q.changes)+'</td></tr>')
  const zipLink=image?'<a class="pill accent" href="project/'+esc(image.filename)+'" download>固件包 ↓</a>':''
  const heading=p.length+' 口通信调试板'
  const fields={
    bookLink:book?.data?'<a class="pill" href="schematic-A4.pdf">A4 图册 · '+esc(book.note.pages)+' 页 ↗</a>':'',
    erc:esc(proof.ercCount),drc:esc(proof.drcCount),
    heading,version:esc(v.id),chip:esc(model.mcu),size:g.widthMm+' × '+g.heightMm+' mm',radius:'R'+(g.cornerRadiusMm||0),
    layers:model.layers,price:Number(v.bom.unit).toFixed(2),parts:g.components.length,nets:netCount,
    copper:q.length,holes:g.holes.length,vias:m.ipcVias,signal:q.changes,pins:m.ipcPins,segments:m.segments,
    supply:t.external5V?'主板独立供电':'USB 单线供电',idle:t.idleMs,
    supplyHint:t.external5V?'J4 是主板电源。元件朝上、USB 朝右，J4 右正左地。板端 5.00 V ±2% 并限流，J1 只给通信侧供电。':'经 J1 供电。首测断开电脑，改用带限流与监测的 5 V 电源，禁止并接两路正端。',
    guard:profile.keyPin?'按下 SW2 后 5 秒内申请发送许可。再次按下撤销。':'使用联调页申请或撤销发送许可。',
    drivers:t.io.some(e=>e.type==='uart')?'有逻辑串口，撤销前请查对应电路。手动跳帽口仍可能输出空闲高电平。':'',
    binary:image?'已编译 · '+esc(image.manifest.flashBytes)+' B':'仅源码 · 本次未编译',zipLink,
    layerRows:candidate.join(''),key:esc(profile.key),prompt:esc(v.prompt),reason:esc(v.selection.reason),
    choices:selectionNotes(v),pack:esc(pack),ports:p.map(button).join(''),eda:esc(proof.version),
    program:'"use strict";\nconst model='+safe(model)+',ports='+safe(p)+';\n'+draw+'\n'+client
  }
  const page=html.replace(/\{\{([a-zA-Z]+)\}\}/g,(_,k)=>{
    if(!Object.hasOwn(fields,k)||fields[k]===undefined)throw Error('交付页缺字段 '+k)
    return fields[k]
  })
  // All scripts and styles are local and hash-bound. Only the exported
  // native PCB may be loaded as an external fallback image.
  return Buffer.from(page.replace('/*POLICY*/',()=>fitPolicy(page)+";img-src 'self' file:"))
}

export async function desktopKit(v,{dir=root,firmware=false,book=false}={}){
  assert.ok(v?.spec?.hub&&/^v[1-9]\d{0,5}-[a-f\d]{12}$/.test(v.id),'请选择已复验的通信板')
  const {files,zipped,proof}=await bundle(v,{dir,requireNative:true,includeFiles:true})
  const pack='WishPCB-'+v.id+'-'+hash(zipped).slice(0,12)+'.zip'
  const out={}
  const used=new Set()
  function append(path,data){
    assert.ok(okPath(path)&&!used.has(path.toLowerCase()),'不安全或重复的交付文件名')
    used.add(path.toLowerCase())
    out[path]=bytes(data)
  }
  for(const [name,data] of Object.entries(files))append('project/'+name,data)
  append('project/'+pack,zipped)
  let image
  if(firmware){
    const {buildForWorkspace}=await import('../../scripts/auto-image.mjs')
    image=await buildForWorkspace(v,dir)
    checkDeskFirmware(v,files,image)
    append('project/'+image.filename,image.packed)
  }
  const print=await printBook(zipped,v,proof,book)
  if(print.data)append('schematic-A4.pdf',print.data)
  const page=deskPage(v,files,proof,pack,image,print)
  append('index.html',page)
  append('SHA256SUMS.txt',Object.keys(out).sort().map(k=>hash(out[k])+'  '+k+'\n').join(''))
  const packed=archive(out)
  return {files:out,packed,pack,book:print.state,image:image?.filename,filename:'WishPCB-'+v.id+'-desk-'+hash(packed).slice(0,12)+'.zip'}
}
