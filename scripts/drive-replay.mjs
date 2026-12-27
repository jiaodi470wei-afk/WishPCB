// This is always an explicit local invocation. No compiler on the replay
// endpoint and no execution of sources from the workspace.
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {loadDesign,readFiles} from '../src/store.mjs'
import {makeReplay,replayName,replayPage} from '../src/drive/replay.mjs'
import {checkDesign} from '../src/planner.mjs'
import {testDrive} from './drive-test.mjs'

const args=process.argv.slice(2)
if(!args.length)throw Error('用法 node scripts/drive-replay.mjs 运动板版本号 [...]')
for(const id of args){
  const v=await loadDesign(id),files=await readFiles(v)
  if(!v.spec.drive||checkDesign(v.board,v.spec).some(c=>!c.ok))throw Error('请先检查本版运动控制设计。')
  const {samples}=await testDrive(v,files,{trace:true})
  const data=makeReplay(v,files,samples)
  const page=replayPage(v,samples)
  const html=join('artifacts','WishPCB-'+id+'-motion.html')
  await mkdir('artifacts',{recursive:true})
  await writeFile(join('artifacts',replayName(id)),JSON.stringify(data)+'\n')
  await writeFile(html,page)
  console.log(JSON.stringify({id,html,stopMs:samples.map(rows=>rows.find(r=>r[8])[0]),frames:samples.map(rows=>rows.length)}))
}
