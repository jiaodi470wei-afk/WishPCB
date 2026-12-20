import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspectFabrication, storeFabrication, readFabrication } from '../src/eda/manufacture.mjs'
import { archive } from '../src/zip.mjs'

// 仅测试解析器，独立构造一个焊盘、一个非金属化孔的极小制版样本。
const board={widthMm:20,heightMm:20,holes:[{x:3,y:3,drill:2.7}],traces:[],
  components:[{x:10,y:8,ref:'J1',value:'TEST',footprint:'P',pads:[{number:'1',x:10,y:8,net:'GND',diameter:1.75,drill:1}]}]}
const gerber=s=>'%FSLAX45Y45*%\n%MOMM*%\n'+s+'\nM02*\n'
const copper=gerber('%ADD10C,1.75*%\nG54D10*\nG01X1000000Y1200000D03*')
const mask=gerber('%ADD10C,1.85*%\nG54D10*\nG01X1000000Y1200000D03*\n%ADD11C,2.8*%\nG54D11*\nG01X300000Y1700000D03*')
const drill=(d,x,y)=>'METRIC,LZ\nT01C'+d+'\nT01\nX'+x+'Y'+y+'\nM30'
const layers={
  'Top.GTL':copper,'Bottom.GBL':copper,'Top.GTS':mask,'Bottom.GBS':mask,
  'Outline.GKO':gerber('%ADD10C,0.1*%\nG54D10*\nG01X0Y0D02*\nG01X0Y2000000D01*\nG01X2000000Y2000000D01*\nG01X2000000Y0D01*\nG01X0Y0D01*'),
  'Drill_PTH_Through.DRL':drill(1,10,12),'Drill_NPTH_Through.DRL':drill(2.7,3,17)
}
const pack=obj=>archive(Object.fromEntries(Object.entries(obj).map(([n,v])=>[n,Buffer.from(v)])))
const tsv=s=>Buffer.from('\ufeffheader\n'+s,'utf16le')
const raw={
  'gerber.zip':pack(layers),'test.ipc':Buffer.from('317GND              J1    -1    D1000PA00X 010000Y 012000X1750Y         S0'),
  'pick.tsv':tsv('J1\tTEST\tP\t10mm\t12mm\t10mm\t12mm\t10mm\t12mm\t1\tT\t0\tNo'),'bom.tsv':tsv('1\t1\tTEST\tJ1\tP\tTEST')
}

test('独立核对 Gerber、Excellon、IPC-D-356A、BOM 及器件中心',()=>{
  assert.deepEqual(inspectFabrication(board,raw),{ok:true,plated:1,nonPlated:1,segments:0,ipcPins:1,components:1})
  for(const change of [
    {'Top.GTL':copper.replace('1.75','1.50')},{'Bottom.GBS':mask.replace('2.8','2.5')},
    {'Outline.GKO':layers['Outline.GKO'].replace('2000000','2000100')},
    {'Drill_PTH_Through.DRL':drill(1,12,10)},{'Drill_NPTH_Through.DRL':drill(2.7,1,17)},
    {'../output':copper}
  ])assert.throws(()=>inspectFabrication(board,{...raw,'gerber.zip':pack({...layers,...change})}))
  const offset=structuredClone(board)
  offset.components[0].y=7.36
  assert.throws(()=>inspectFabrication(offset,raw),/坐标/)
  const shifted={...raw,'pick.tsv':tsv('J1\tTEST\tP\t10mm\t12mm\t10mm\t12.64mm\t10mm\t12mm\t1\tT\t0\tNo')}
  assert.ok(inspectFabrication(offset,shifted).ok)
  for(const name of ['pick.tsv','test.ipc','bom.tsv','gerber.zip'])assert.throws(()=>inspectFabrication(board,{...raw,[name]:Buffer.from('bad')}))
})

test('带参考料号时逐行检查原生 BOM 的制造商、型号与合并数量',()=>{
  const sourced=structuredClone(board)
  sourced.components[0].source={maker:'Example',mpn:'M-1'}
  const check=row=>inspectFabrication(sourced,{...raw,'bom.tsv':tsv(row)})
  const row='1\t1\tTEST\tJ1\tP\tTEST\tM-1\tExample'
  assert.equal(check(row).ok,true)
  for(const invalid of [row.replace('M-1','M-2'),row.replace('Example','Other'),row.split('\t').slice(0,6).join('\t')])
    assert.throws(()=>check(invalid),/制造商或料号/)
  assert.throws(()=>check(row.replace('1\t1','1\t2')),/用量/)
})

test('原生资料按固定清单导出，校验失败或文件变更不能混入旧证明',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wishpcb-fab-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const encoded=Object.fromEntries(Object.entries(raw).map(([n,v])=>[n,v.toString('base64')]))
  const manufacturing=await storeFabrication(dir,'demo',board,encoded)
  const record={ok:true,manufacturing}
  assert.deepEqual(await readFabrication(dir,'demo',{ok:false,manufacturing}),{})
  assert.equal(Object.keys(await readFabrication(dir,'demo',record)).length,4)
  await writeFile(join(dir,'native-demo','test.ipc'),'modified')
  await assert.rejects(readFabrication(dir,'demo',record),/变化/)
})
