import { join } from 'node:path'
import { generate, listDesigns, loadDesign, readFiles, examples, root } from './store.mjs'
import { openEditable, probeConnection } from './eda/client.mjs'
import { Conflict } from './planner.mjs'

const [command = 'help', ...args] = process.argv.slice(2)
async function make(prompt, parent = null) {
  const v = await generate({prompt, parent, provider:process.env.WISH_PROVIDER || 'local'})
  console.log(v.id, v.parsed.source, v.parsed.model || '', v.changes.join('，'))
  console.log('单板估算 ¥' + v.bom.unit.toFixed(2), v.checks.length + ' 项检查通过。' + v.eda.detail)
  if(v.copper)console.log(v.copper.detail)
  console.log(join(root, v.id, 'WishPCB', 'WishPCB.eprj3'))
  return v
}
try {
  if (command === 'demo') {
    const first = await make(examples[0])
    const light = await make(examples[1], first.id)
    try {
      await make(examples[2], light.id)
      throw new Error('未拦截移动请求')
    } catch (e) {
      if (!(e instanceof Conflict) || !e.message.includes('USB-C 接口固定')) throw e
      await readFiles(light)
      console.log('冲突已拦截，原文件校验一致。' + e.message)
    }
  } else if (command === 'new') await make(args.join(' '))
  else if (command === 'revise') await make(args.slice(1).join(' '), args[0] ?? '')
  else if (command === 'list') console.table((await listDesigns()).versions)
  else if (command === 'inspect') {
    const v = await loadDesign(args[0])
    await readFiles(v)
    console.log(JSON.stringify(v, null, 2))
  } else if (command === 'open') {
    if (args.length !== 1) throw new Error('用法 node src/cli.mjs open <版本号>')
    const v = await loadDesign(args[0])
    const files = await readFiles(v)
    const status = await probeConnection()
    if (!status.local) throw new Error(status.detail)
    const {folder,name,tabsReady} = await openEditable(v,files)
    console.log('嘉立创本地工程目录下的可编辑副本', join(folder,name))
    console.log(tabsReady ? '已打开原理图 P1 和 PCB1。' : '未确认图页就绪，请在该副本的工程树双击 P1 和 PCB1。')
  } else {
    console.log('node src/cli.mjs demo | new "需求" | revise <版本号> "改版要求" | list | inspect <版本号> | open <版本号>')
    if (command !== 'help') process.exitCode = 1
  }
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
