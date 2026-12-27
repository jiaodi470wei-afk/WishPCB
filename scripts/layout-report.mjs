// Standalone report. The comparison does not modify the artifact or start EDA.
import {mkdir,writeFile} from 'node:fs/promises'
import {loadDesign,readFiles} from '../src/store.mjs'
import {nativeReport} from '../src/bundle.mjs'
import {compareLayout,compareFacts,comparisonPage} from '../src/auto/layout-compare.mjs'

if(process.argv.length!==3)throw Error('用法 node scripts/layout-report.mjs <工程版本号>')
const v=await loadDesign(process.argv[2])
const sets=compareLayout(v,await readFiles(v))
const html=comparisonPage(v,sets,await nativeReport(v))
const file='artifacts/layout-'+v.id+'.html'
await mkdir('artifacts',{recursive:true})
await writeFile(file,html)
console.log(JSON.stringify({id:v.id,file,metrics:compareFacts(sets)},null,2))
