import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { audit, reference } from './audit.mjs'
import { pcb } from '../web/board.js'

const report=await reference()
const designs=await audit(report)
const items=report.tasks
const station=items.find(r=>r.task.id==='station')
const esc=v=>String(v).replace(/[<>"'&]/g,c=>'&#'+c.charCodeAt(0)+';')
const labels=['光照与姿态扩展板','RP2040 按键灯板','登山板测温湿度与气压','保留旧线，追加 OLED 接口','USB-C 向右移动 3 mm','撤回显示屏，恢复原板图','新建明暗感应板','追加红灯，电流上限 2 mA','电流上限降到 1 mA','锁定 R1、D1 和已有走线','电流上限再降至 0.6 mA','保留锁定对象，新增按键']
const source='https://github.com/jiaodi470wei-afk/WishPCB'
const table=items.map((r,i)=>{
  const n=r.native
  const result=r.ok?'通过':'按预期拒绝'
  return '<tr><td>'+String(i+1).padStart(2,'0')+'</td><td>'+labels[i]+'</td>'+
    '<td class="mono">'+esc(r.ok?r.boardSha256.slice(0,12):r.task.reject)+'</td>'+
    '<td>'+(n?n.pinCount+' / '+n.traceSegments:'—')+'</td><td>'+(n?n.ercCount+' / '+n.drcCount:'—')+'</td><td>'+
    (n?'¥'+r.unit.toFixed(2):'—')+'</td><td class="'+(r.ok?'ok':'blocked')+'">'+result+'</td></tr>'
}).join('')
const layout=await readFile(new URL('../web/brief.html',import.meta.url),'utf8')
const values={
  repo:source, code:report.git.slice(0,7), version:esc(report.version), model:esc(report.hostModelDeclared),
  date:esc(report.startedAt.slice(0,10)), editor:esc(station.native.version),
  board:pcb(designs.get('key').board), prompt:esc(station.request.prompt),
  intent:esc(JSON.stringify(station.request.intent,null,2)), table,
  price:station.unit.toFixed(2), chosen:esc(station.parts.join('  +  ')),
  alternatives:designs.get('station').selection.alternatives.map(a=>'<p>'+esc(a.models)+' <b>¥'+a.unit.toFixed(2)+'</b></p>').join('')
}
const html=layout.replace(/\[\[(\w+)\]\]/g,(_,key)=>{
  if(!Object.hasOwn(values,key))throw new Error('未知字段 '+key)
  return values[key]
})
await mkdir('artifacts',{recursive:true})
await writeFile('artifacts/WishPCB-report.html',html)
console.log('已从公开验收记录复算 12 步，报告为 artifacts/WishPCB-report.html')
