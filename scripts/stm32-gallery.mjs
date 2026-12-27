// Produce an offline, self-contained collection from immutable native-verified snapshots.
// Only the public example prompts are accepted. Never walk a workspace directory recursively.
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {loadDesign,readFiles} from '../src/store.mjs'
import {bundle} from '../src/bundle.mjs'
import {guide} from '../src/guide.mjs'
import {archive} from '../src/zip.mjs'
import {projectView} from '../src/eda/view.mjs'
import {pcb,schematic} from '../web/board.js'
import {releasedJtag} from '../src/stm32/catalog.mjs'
import {examples,summary} from './stm32-benchmark.mjs'

const ids=process.argv.slice(2)
if(!ids.length||ids.length>examples.length)throw Error('用法 node scripts/stm32-gallery.mjs 版本ID [其他示例版本ID ...]')
const escape=s=>String(s).replace(/[<>&"']/g,c=>'&#'+c.charCodeAt(0)+';')
const digest=b=>createHash('sha256').update(b).digest('hex')
const names={core:'标准核心板',economy:'低成本采集板',expansion:'多接口开发板',locked:'锁线追加 PWM',
  dense:'紧凑 GPIO 扩展',logger:'七天温度记录',longer:'升级为两周记录',spi1:'SPI1 引脚重排',full:'多接口温度记录',bare:'极简 SWD 核心板',north:'高密度排针重排'}
const html=await readFile(new URL('../web/stm32.html',import.meta.url),'utf8')
const files={},rows=[],sections=[],nav=[]
const put=(path,body)=>{
  if(!/^[\p{L}0-9_./-]+$/u.test(path)||path.includes('..')||path.startsWith('/')||files[path])throw Error('无效或重复文件名')
  files[path]=Buffer.isBuffer(body)?body:Buffer.from(body)
}
const designs=await Promise.all(ids.map(id=>loadDesign(id)))
for(const v of designs){
  const entry=examples.find(e=>e.prompt===v.prompt)
  if(!entry||!v.spec.stm32||rows.some(r=>r.name===entry.name))throw Error('仅打包公开的 STM32 示例，每个场景限一个版本。')
  const {name}=entry,number=String(rows.length+1).padStart(2,'0'),key=number+'-'+name
  const base=entry.parent?designs.find(p=>p.id===v.parent):null
  if(entry.parent&&(!base||base.prompt!==examples.find(p=>p.name===entry.parent).prompt))throw Error('请同时提供匹配的父版。')
  const {proof,zipped}=await bundle(v,{requireNative:true})
  const data=await readFiles(v),view=projectView(v.board,data)
  const facts=summary(v)
  const {manufacturing:m}=proof
  const {device,clock,ports}=v.board.stm32
  const sub=key+'/',zip=key+'.zip'
  const svg={pcb:pcb(v.board,'all','',null,'',view),sch:schematic(v.board,'','',view),
    gnd:pcb(v.board,'bottom','',null,'GND',view),outline:pcb(v.board,'outline','','','',view)}
  for(const [file,body] of Object.entries(svg))put(sub+file+'.svg',body)
  // Link the contact map to the same verified package, PDF and data tables as the cards.
  const map=guide(v,data,{archive:zip}).replaceAll('../打开愿板.html','../index.html#'+name)
    .replaceAll('../workspace/'+v.id+'/','').replaceAll('../artifacts/native-'+v.id+'/','')
    .replaceAll('../工程包/'+zip,zip)
  put(sub+'guide.html',map)
  put(sub+zip,zipped)
  for(const path of ['procurement.csv','pinout.csv','mcu-pins.csv','report.md','fit-check.pdf'])put(sub+path,data[path])
  for(const path of ['schematic.pdf','pcb.png']){
    const b=await readFile(join('artifacts','native-'+v.id,path))
    if(digest(b)!==m.hashes[path])throw Error('原生图纸有变化')
    put(sub+path,b)
  }
  const code=escape(device.model)
  const parent=entry.parent?'<a class="parent" href="#'+entry.parent+'">查看父版</a>':''
  const count=facts.locked?' · 保留 '+facts.locked+' 条锁线':''
  const label=names[name]
  const a=facts.accessories,shared=releasedJtag(v.board.stm32)
  const rerouted=facts.pinStrategy?.startsWith('north:')?facts.pinStrategy.slice(6):''
  nav.push('<a href="#'+name+'" data-target="'+name+'"><span>'+number+'</span><div><b>'+label+'</b><small>'+code.slice(5)+' · '+clock.sysMHz+' MHz</small></div></a>')
  const info=(k,val)=>'<div><dt>'+k+'</dt><dd>'+val+'</dd></div>'
  sections.push([
    '<article id="'+name+'" '+(rows.length?'hidden':'')+'>',
    '<div class="meta"><span>'+code+'　/　Cortex-'+device.core+'</span>'+parent+'</div>',
    '<h1>'+label+'</h1>',
    '<p class="input">'+escape(v.prompt)+'</p>',
    '<div class="layout"><div class="canvas">',
    '<div class="switches">'+[['pcb','PCB'],['sch','原理图'],['gnd','底层 GND'],['outline','板框层'],['native','嘉立创原图']].map(([type,text],i)=>
      '<button type="button" data-src="'+sub+(type==='native'?'pcb.png':type+'.svg')+'" aria-pressed="'+(i===0)+'">'+text+'</button>').join('')+'</div>',
    '<a class="drawing" target="_blank" href="'+sub+'pcb.svg"><img alt="'+label+' 图纸" src="'+sub+'pcb.svg"></a>',
    '<div class="viewnote">点击图纸可放大查看<span>双层 · FR-4 · '+facts.dimensions[0]+' × '+facts.dimensions[1]+' mm · R'+facts.dimensions[2]+'</span></div></div>',
    '<section class="card"><h2>选型与约束</h2><dl>',
    info('J1 输入',facts.supply+' V'+(facts.supply===5?' → 3.3 V':' 直供')),
    info('安装孔','4 × Ø'+facts.drillMm+' mm'),
    info('Flash / SRAM',device.flashKB+' / '+device.ramKB+' KB'),
    info('主频',clock.source+' · '+clock.sysMHz+' MHz'),
    info('器件 / 焊盘',facts.parts+' / '+facts.pins),info('网络 / 过孔',facts.nets+' / '+facts.vias),
    info('单板物料估算','¥'+facts.unit.toFixed(2)),
    ...(a?.records?[info('EEPROM',a.capacityKB+' KB'),info('记录 / 容量',a.records+' / '+a.slots+' 条')]:[]),
    '</dl><h2>专业版回读</h2>',
    '<div class="proof">ERC '+proof.ercCount+'　 DRC '+proof.drcCount+'</div>',
    '<p>地铜 '+m.plane.regions+' 个区域，'+m.plane.groundVias+' 个地过孔。网表、板框、焊盘与光绘已核对。'+(count?count.slice(3)+'。':'')+'</p>',
    '<a class="primary" href="'+sub+zip+'" download>下载可编辑工程 ZIP ↓</a></section></div>',
    '<section class="sheet"><h2>图纸与接线</h2><div class="links">'+
      [['schematic.pdf','原理图 PDF'],['guide.html','网络追踪与接线'],['fit-check.pdf','1∶1 装配图'],['pinout.csv','排针表'],['mcu-pins.csv','芯片引脚表'],['procurement.csv','备料表'],['report.md','设计报告']]
        .map(([p,t])=>'<a href="'+sub+p+'" target="_blank">'+t+' ↗</a>').join('')+'</div>',
    '<p>'+escape(v.selection.reason)+'</p>',
    ...(rerouted&&ports.some(p=>p.ref==='J11'&&p.signals.includes(rerouted))?['<p>为避开走线拥堵，'+escape(rerouted)+' 分给上侧 J11 排针。</p>']:[]),
    ...(shared.length?['<p>'+shared.join('、')+' 复位时用于 JTAG。自检程序释放这些脚作为 GPIO，保留 SWD。复位期间请勿外部强驱。</p>']:[]),
    '<div class="ports">'+ports.map(p=>'<span><b>'+p.ref+'</b> '+escape(p.label)+'</span>').join('')+'</div></section>',
    '<section class="sheet"><h2>打开与试制</h2><p>先解压本页的工程 ZIP，在嘉立创 EDA 专业版本地工程模式中打开 WishPCB/WishPCB.eprj3。原理图为 P1，双层板为 PCB1。J2 首脚只接下载器参考电压，正常启动时 J3 断开。所有信号用 3.3 V 电平。</p>',
    '<p>自检源码见 firmware/BUILD.md。'+(a?.records?'默认只读 EEPROM，温度为板上局部读数。':'')+'原生制造文件在 native/gerber.zip，fab 仅供预览。尚未实物验证，请先核对料号、焊盘方向、供电与机械尺寸。物料估算不含板费、贴装及运费。</p>',
    '<small>嘉立创 EDA 专业版 '+escape(proof.version)+'　·　'+v.id+'　·　ZIP SHA-256 '+digest(zipped)+'</small></section></article>'
  ].join('\n'))
  rows.push({...entry,...facts,id:v.id,zip:sub+zip,sha256:digest(zipped),verified:proof.checkedAt})
}
put('index.html',html.replace('[[NAV]]',()=>nav.join('')).replace('[[CASES]]',()=>sections.join('')).replace('[[COUNT]]',String(rows.length)))
put('projects.json',JSON.stringify(rows,null,2)+'\n')
const packed=archive(files)
const name='WishPCB-STM32-'+digest(packed).slice(0,10)
const dest=join('artifacts',name)
async function save(p,b){
  await mkdir(dirname(p),{recursive:true})
  try{await writeFile(p,b,{flag:'wx'})}
  catch(e){if(e.code!=='EEXIST'||!(await readFile(p)).equals(b))throw e}
}
for(const [p,b] of Object.entries(files))await save(join(dest,p),b)
await save(dest+'.zip',packed)
console.log(JSON.stringify({folder:dest,file:dest+'.zip',sha256:digest(packed),size:packed.length,designs:rows.length}))
