// Local offline handoff. All versions must be explicit. Never enumerate
// workspace files or include a binary from another revision of a board.
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {bundle} from '../src/bundle.mjs'
import {loadDesign,readFiles} from '../src/store.mjs'
import {archive} from '../src/zip.mjs'
import {inspectionPage} from '../src/eda/review.mjs'
import {projectView} from '../src/eda/view.mjs'
import {meterProfile} from '../src/rail/firmware.mjs'
import {pcb} from '../web/board.js'
import {selfTest} from './auto-image.mjs'

const sha=b=>createHash('sha256').update(b).digest('hex')
const esc=v=>String(v).replace(/[<>&"']/g,ch=>'&#'+ch.charCodeAt(0)+';')
const theme=`
*{box-sizing:border-box}body{margin:auto;width:min(94%,1280px);color:#162f34;background:#f2f5f1;font:15px/1.62 'Microsoft YaHei UI',sans-serif}
header,footer,.summary,nav{display:flex;align-items:center;gap:14px;flex-wrap:wrap}header,footer{padding:19px 0;justify-content:space-between}
strong{color:#005d4b}mark{color:#08745d;background:#ddf3e7;padding:3px 9px;border-radius:5px}
h1,h2,h3,p{margin:.55em 0}h1{font-size:clamp(26px,3vw,38px);line-height:1.25;letter-spacing:.02em}h2{font-size:21px}h3{font-size:17px}
small,footer{color:#526763;font-size:13px}code{font-size:13px;letter-spacing:.025em}
article,.cover,aside{background:white;border:1px solid #d5e0db;border-radius:14px;padding:18px 22px}
.cover{display:grid;grid-template-columns:1fr .88fr;gap:22px;align-items:center;padding:20px 34px}
.cover svg{width:100%;max-height:354px}.cover p{color:#365350}
.summary{gap:0}.summary b{padding-right:15px;margin-right:14px;border-right:1px solid #c9ded5}.summary b:last-child{border:0;margin:0}
nav{gap:7px;margin-top:14px}a{color:#006151;font-weight:600;text-decoration:none}nav a{border:1px solid #bdd6ca;border-radius:6px;padding:6px 11px;font-size:14px}
nav a:first-child,a:hover{color:white;background:#056350;border-color:#056350}
aside{border-left:4px solid #cf8132;background:#fffbf1;padding:13px 20px;margin:16px 0}aside b{color:#8a4a0e}
section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,460px),1fr));gap:12px}
.details{display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap}summary{cursor:pointer;color:#316257;font-weight:600}
article p{overflow-wrap:anywhere}details{margin-top:10px;font-size:14px}details p{color:#3d5552}
article:target{border-color:#007962;box-shadow:0 0 0 2px #00796220}
@media(max-width:730px){.cover{display:block;padding:16px}.cover svg{margin-top:12px}article{padding:14px}nav a{padding:5px 8px}}
`
function links(o){
  return '<nav>'+[['review','图板联查'],['viewer','曲线与 CSV'],['pdf','原理图 PDF'],['map','通道表'],['bom','BOM'],['design','工程包'],['image','固件包']]
    .map(([k,label])=>'<a href="'+esc(o[k])+'">'+label+'</a>').join('')+'</nav>'
}
function info({spec:s,board:b,bom}){
  return '<div class="summary"><b>'+s.widthMm+' × '+s.heightMm+' mm · R'+s.cornerRadiusMm+'</b><b>'+s.layerCount+
    ' 层</b><b>'+b.components.length+' 个元件</b><b>¥'+bom.unit.toFixed(2)+'</b></div>'
}
export function page(rows,portable){
  const [lead]=rows,d=lead.v
  const link=r=>links(portable?r.portable:r.local)
  const cards=rows.map((row,i)=>{
    const {v,profile}=row,t=v.spec.meter
    const parent=rows.findIndex(e=>e.v.id===v.parent)
    const base=parent<0?'':'　·　来自 <a href="#'+v.parent+'">版本 '+(parent+1)+'</a>'
    const detail=t.record?'触发前 '+t.preMs/1000+' 秒，后 '+t.postMs/1000+' 秒':'仅实时上传'
    const label=v.parent?v.prompt:v.title
    return `<article id="${v.id}"><div class="details"><small>版本 ${i+1}　<code>${v.id}</code>${base}</small>
<mark>配置码 <code>${esc(profile.key)}</code></mark></div>
<h3>${esc(label)}</h3>${info(v)}
<p>${esc(v.spec.mcu)}　·　${t.channels} 路 × ${t.rate} 组/秒　·　${detail}<br>
分流　${t.io.map(e=>e.mOhm).join(' / ')} mΩ</p>${link(row)}
<details><summary>需求与逐路搭配</summary><p>${esc(v.prompt)}</p>
${t.io.map(c=>`<p>CH${1+c.i}　${c.mV/1000} V / ${c.mA} mA　·　${esc(c.part)} / ${c.mOhm} mΩ　·　${c.stepUa} µA 步进</p>`).join('')}</details></article>`
  }).join('')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>愿板 · 功耗测量工程</title><style>${theme}</style></head><body>
<header><strong>WISHPCB　 /　愿板</strong><small>功耗测量　·　${rows.length} 个已复验工程</small></header>
<div class="cover"><div><strong>主设计　/　${esc(d.spec.mcu)}</strong><h1>${esc(d.title)}</h1>${info(d)}
<p>${esc(d.prompt)}</p>${link(lead)}</div>${lead.diagram}</div>
<aside><b>两孔均为正极。</b> 接线端子朝下，右侧 IN+ 接限流电源正极，左侧 OUT+ 接负载正极。确认等电位后断电接 J10 共地参考，负极回流在板外。无隔离和切断保护。</aside>
<h2>图纸与匹配固件</h2>
<p>先点「图板联查」选通道。完整解压对应工程包，用专业版打开 <code>WishPCB/WishPCB.eprj3</code>。曲线工具初始显示合成样例。核对版本、配置码和物料后再考虑烧录。布防后会写入板载存储器。</p>
<section>${cards}</section><footer>每版均已核对 ERC、DRC 和原生制造文件。未打样，步进不代表精度。<span>样例物料估价不含 PCB 和装配。</span></footer></body></html>`
}

async function save(name,data){
  const path='artifacts/'+name
  try{await writeFile(path,data,{flag:'wx'})}
  catch(e){if(e.code!=='EEXIST'||!(await readFile(path)).equals(data))throw e}
  return name
}
export async function pack(ids){
  if(!ids.length||ids.length>16||new Set(ids).size!==ids.length||ids.some(id=>!/^v\d+-[a-f0-9]{12}$/.test(id)))
    throw Error('请列出 1 至 16 个不同的已复验功耗仪版本号。')
  const rows=[],out={},manifest=[]
  await mkdir('artifacts',{recursive:true})
  for(const id of ids){
    const v=await loadDesign(id)
    assert.ok(v.id===id&&v.spec.meter,'仅收录功耗测量工程。')
    const data=await readFiles(v),profile=meterProfile(v.spec)
    const {zipped,proof}=await bundle(v,{requireNative:true})
    const {packed,manifest:m,filename}=await selfTest(v)
    assert.deepEqual(m.meter,profile)
    assert.equal(m.viewerSha256,sha(data['firmware/rail.html']))
    assert.equal(m.channelMapSha256,sha(data['channel-map.csv']))
    assert.equal(m.gerberSha256,proof.manufacturing.hashes['gerber.zip'])
    const pdf=await readFile('artifacts/native-'+id+'/schematic.pdf')
    assert.equal(sha(pdf),proof.manufacturing.hashes['schematic.pdf'])
    const review=Buffer.from(inspectionPage(v,data))
    const name='WishPCB-'+id+'-'
    const local={design:await save(name+sha(zipped).slice(0,12)+'.zip',zipped),
      image:await save(filename,packed),review:await save(name+'review-'+sha(review).slice(0,10)+'.html',review),
      pdf:'native-'+id+'/schematic.pdf',viewer:'../workspace/'+id+'/firmware/rail.html',
      bom:'../workspace/'+id+'/BOM.csv',map:'../workspace/'+id+'/channel-map.csv'}
    const portable={design:id+'/board-'+id+'.zip',image:id+'/firmware-'+id+'.zip',review:id+'/review.html',
      pdf:id+'/schematic.pdf',viewer:id+'/rail.html',bom:id+'/BOM.csv',map:id+'/channel-map.csv'}
    const files={design:zipped,image:packed,review,pdf,viewer:data['firmware/rail.html'],bom:data['BOM.csv'],map:data['channel-map.csv']}
    for(const [key,file]of Object.entries(files))out[portable[key]]=file
    const diagram=rows.length?'':pcb(v.board,'all','',null,'',projectView(v.board,data))
    rows.push({v,profile,diagram,local,portable})
    manifest.push({id,parent:v.parent,key:profile.key,design:sha(zipped),firmware:sha(packed),gerber:m.gerberSha256})
  }
  out['index.html']=Buffer.from(page(rows,true))
  out['versions.json']=Buffer.from(JSON.stringify(manifest,null,2)+'\n')
  const zip=archive(out),name='WishPCB-RailLab-'+sha(zip).slice(0,12)
  const html=await save(name+'.html',Buffer.from(page(rows,false)))
  const file=await save(name+'.zip',zip)
  return {html:'artifacts/'+html,file:'artifacts/'+file,bytes:zip.length,sha256:sha(zip),count:rows.length}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  console.log(JSON.stringify(await pack(process.argv.slice(2))))
