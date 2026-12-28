// Generate a matched offline project folder, optionally with an ARM build.
import {resolve,dirname,join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {loadDesign} from '../src/store.mjs'
import {desktopKit} from '../src/hub/desk.mjs'
const [id,...opts]=process.argv.slice(2)
try{
  if(!/^v[1-9]\d{0,5}-[\da-f]{12}$/.test(id??'')||opts.some(s=>s!=='--firmware'&&s!=='--book'&&!s.match(/^--out=.+$/))
    ||opts.filter(s=>s.startsWith('--out=')).length>1)
    throw Error('用法为 node scripts/hub-desk.mjs 工程ID [--firmware] [--book] [--out=新目录]')
  const kit=await desktopKit(await loadDesign(id),{firmware:opts.includes('--firmware'),book:opts.includes('--book')})
  const dest=resolve(opts.find(x=>x.startsWith('--out='))?.slice(6)??join('artifacts',kit.filename.slice(0,-4)))
  await mkdir(dirname(dest),{recursive:true})
  await mkdir(dest)
  for(const [name,data]of Object.entries(kit.files)){
    const target=join(dest,name)
    await mkdir(dirname(target),{recursive:true})
    await writeFile(target,data,{flag:'wx'})
  }
  await writeFile(join(dest,kit.filename),kit.packed,{flag:'wx'})
  console.log(JSON.stringify({folder:dest,page:join(dest,'index.html'),id,pack:kit.pack,book:kit.book,firmware:kit.image,archive:kit.filename}))
}catch(e){
  console.error(e.code==='EEXIST'?'输出目录或文件已经存在，请选择新的交付目录。':e.message)
  process.exitCode=1
}
