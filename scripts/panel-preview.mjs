import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { panelPreview } from '../src/panel-preview.mjs'

const html=await panelPreview(process.argv.slice(2))
const out=join('artifacts','WishPCB-keys-'+createHash('sha256').update(html).digest('hex').slice(0,12)+'.html')
await mkdir('artifacts',{recursive:true})
try{await writeFile(out,html,{flag:'wx'})}
catch(e){if(e.code!=='EEXIST'||await readFile(out,'utf8')!==html)throw e}
console.log(out)
