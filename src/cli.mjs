import { join } from 'node:path'
import { generate, listDesigns, loadDesign, readFiles, examples, root } from './store.mjs'
import { Conflict } from './planner.mjs'

const [command = 'help', ...args] = process.argv.slice(2)
async function make(prompt, parent = null) {
  const v = await generate({prompt, parent, provider:process.env.WISH_PROVIDER || 'local'})
  console.log(v.id, v.parsed.source, v.parsed.model || '', v.changes.join('，'))
  console.log('单板估算 ¥' + v.bom.unit.toFixed(2), v.checks.length + ' 项检查通过。' + v.eda.detail)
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
  } else {
    console.log('node src/cli.mjs demo | new "需求" | revise <版本号> "改版要求" | list | inspect <版本号>')
    if (command !== 'help') process.exitCode = 1
  }
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
