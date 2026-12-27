import {combinations} from './surface-matrix.mjs'
import {plan} from '../src/planner.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {coreFirmware} from '../src/auto/firmware.mjs'
import {compile} from './auto-firmware.mjs'
import {testSurface} from './surface-test.mjs'
import {pathToFileURL} from 'node:url'

export async function routeCase(req,{build=false}={}){
  const intent={auto:true,surface:true,layerCount:4,cornerRadiusMm:3,tidy:false,...req}
  let result,retry=false
  try{result=plan(intent)}
  catch(e){if(intent.tidy)throw e;retry=true;result=plan({...intent,tidy:true})}
  const {board,spec,checks}=result
  if(!checks.every(c=>c.ok))throw Error(checks.find(c=>!c.ok).detail)
  const view=projectView(board,buildEda(board))
  const generated=coreFirmware(board,spec)
  if(!generated['firmware/board.h'])throw Error('固件缺失')
  if(build){
    await testSurface(result)
    await compile(result)
  }
  return {model:spec.mcu,parts:board.components.length,terminals:view.terminals,checks:checks.length,retry,build}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [part='0',parts='1',mode]=process.argv.slice(2)
  const filter=new Set(part.split(',').map(Number))
  for(const [i,req] of [...combinations()].entries()){
    if(!filter.has(i%Number(parts)))continue
    try{console.log(JSON.stringify({i,...await routeCase(req,{build:mode==='build'})}))}
    catch(e){console.log(JSON.stringify({i,req,failed:e.message}));process.exitCode=1}
  }
}
