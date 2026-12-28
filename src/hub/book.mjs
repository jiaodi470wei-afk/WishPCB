// Render only from the checked, in-memory engineering archive. No project
// paths or user-controlled command arguments cross the process boundary.
import {execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {statSync} from 'node:fs'
import {delimiter,isAbsolute,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const script=fileURLToPath(new URL('../../scripts/hub-book.py',import.meta.url))
const isFile=path=>{try{return isAbsolute(path)&&statSync(path).isFile()}catch{return false}}

function interpreter(){
  const fixed=process.env.WISH_BOOK_PYTHON
  if(fixed)return isFile(fixed)?fixed:null
  const names=process.platform==='win32'?['python.exe']:['python3','python']
  for(const dir of (process.env.PATH??'').split(delimiter)){
    // Avoid launching the Microsoft Store alias.
    if(!isAbsolute(dir)||/[\\/]WindowsApps[\\/]?$/i.test(dir))continue
    for(const name of names){
      const path=join(dir,name)
      if(isFile(path))return path
    }
  }
  return null
}

export function matchBook(bytes,v,proof){
  const pos=bytes.indexOf(10)
  assert.ok(pos>0&&pos<2048)
  const note=JSON.parse(bytes.subarray(0,pos)),data=bytes.subarray(pos+1)
  assert.ok(data.subarray(0,5).toString()==='%PDF-'&&data.subarray(-20).toString().trimEnd().endsWith('%%EOF'))
  assert.equal(note.id,v.id)
  assert.equal(note.source,proof.manufacturing.hashes['schematic.pdf'])
  assert.equal(note.sha256,createHash('sha256').update(data).digest('hex'))
  assert.equal(note.pads,proof.manufacturing.ipcPins)
  assert.equal(note.parts,v.board.components.length)
  const nets=new Set(v.board.components.flatMap(c=>c.pads.map(p=>p.net)).filter(Boolean))
  assert.ok(nets.size===note.nets&&note.labels>=note.nets&&note.minPt>=5&&note.links>=note.labels&&note.pages>=10)
  return {data,note,state:'included'}
}

export async function printBook(zipped,v,proof,mode){
  if(!mode)return {state:'off'}
  const python=interpreter()
  if(python)try{
    const bytes=await new Promise((resolve,reject)=>{
      const child=execFile(python,['-I','-B','-X','utf8',script,'--pipe'],
        {encoding:'buffer',windowsHide:true,timeout:60000,maxBuffer:32*1024*1024},
        (error,result)=>error?reject(error):resolve(result))
      child.stdin.on('error',()=>{}) // execFile reports early termination.
      child.stdin.end(zipped)
    })
    return matchBook(bytes,v,proof)
  }catch(e){
    if(mode==='auto')return {state:e.code===77?'unavailable':'skipped'}
    if(e.code!==77)throw new Error('A4 图册校验失败，请用 scripts/hub-book.py --check 核对原图。')
  }
  if(mode==='auto')return {state:'unavailable'}
  throw new Error('A4 图册需要可用的 Python 和 PyMuPDF。可设置 WISH_BOOK_PYTHON 为解释器的绝对路径。')
}
