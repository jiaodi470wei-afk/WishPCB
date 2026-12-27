import {families} from '../src/auto/catalog.mjs'
import {parameters,surfaceSpec,options} from '../src/console/config.mjs'
import {checkMixed,costing} from '../src/stm32/check.mjs'
import {place} from '../src/stm32/layout.mjs'
import {surfaceFirmware} from '../src/console/firmware.mjs'
import {toolchain} from '../src/auto/firmware.mjs'
import {pathToFileURL} from 'node:url'

// Demand combinations, not a catalogue of schematics. This quick pass
// checks resources and mechanical fit. It never claims copper or ERC.
export function *combinations(){
  for(const host of ['serial','midi','none']){
    for(let n=1;n<=12;n++){
      yield {host,keys:n,indicators:n}
      yield {host,keys:n,indicators:n,scenes:4}
      if(n<=8)yield {host,keys:n,logicOutputs:n,indicators:n}
    }
    for(let n=1;n<=8;n++){
      yield {host,contacts:n,indicators:n}
      yield {host,contacts:n,logicOutputs:n,indicators:n}
      yield {host,keys:n,contacts:n,indicators:Math.min(12,n*2),logicOutputs:n}
    }
    for(let n=1;n<=10;n++){
      if(host!=='none'){
        yield {host,knobs:n}
        yield {host,analogInputs:n}
      }
      for(const scenes of [0,3]){
        if(host==='none'&&n>4)continue
        yield {host,knobs:n,keys:n,indicators:n,scenes,pickup:scenes>0,analogOutputs:host==='none'?n:0}
      }
    }
    for(let n=1;n<=4;n++){
      yield {host,knobs:n,analogOutputs:n}
      yield {host,knobs:n,analogOutputs:n,analogInputs:n,scenes:2,pickup:true,keys:n,indicators:n}
      if(host!=='none'){
        yield {host,analogOutputs:n}
        yield {host,analogInputs:n,analogOutputs:n,contacts:n,logicOutputs:n,indicators:n}
      }
    }
  }
  for(let n=1;n<=8;n++)for(const din of [false,true])for(const scenes of [0,4]){
    yield {host:'midi',knobs:n+2,keys:n,indicators:n,master:true,crossfade:true,pickup:true,scenes,din}
    if(din)yield {host:'none',knobs:n,keys:n,indicators:n,din,scenes}
  }
  for(let n=1;n<=8;n++){
    for(const keyMode of ['momentary','pulse','first','radio']){
      if(n<2&&['first','radio'].includes(keyMode))continue
      yield {host:'none',keys:n,indicators:n,logicOutputs:n,keyMode,...(keyMode==='pulse'?{pulseMs:150}:{})}
    }
    yield {host:'midi',keys:n,indicators:n,din:true,keyMode:'momentary',noteBase:36}
    for(const host of ['serial','none'])yield {host,analogInputs:n,indicators:n,logicOutputs:n,windowLowMv:1200,windowHighMv:2100}
  }
  for(let n=1;n<=8;n++){
    yield {host:'serial',contacts:n,indicators:n,logicOutputs:n,independent:true}
    yield {host:'serial',contacts:n,indicators:n,logicOutputs:n,analogInputs:4,analogOutputs:4,
      independent:true,idleMs:500,reportMs:50}
    yield {host:'midi',contacts:n,indicators:n,keyMode:'momentary',noteBase:48,din:true}
    yield {host:'none',contacts:n,indicators:n,keyMode:'momentary',noteBase:36,din:true}
  }
  for(let n=1;n<=4;n++){
    yield {host:'serial',analogOutputs:n,idleMs:1500}
    yield {host:'serial',knobs:n,keys:n,scenes:n,indicators:n,flashKB:96}
  }
}
export function fit(conditions){
  const r=parameters({auto:true,surface:true,...conditions})
  const reasons=new Set()
  for(const d of families.filter(d=>d.family==='st'))for(const pose of options(r)){
    try{
      const spec=surfaceSpec(r,d,4,{cornerRadiusMm:3},pose)
      const board=place(spec)
      const bad=checkMixed(board,true)
      if(bad.length){reasons.add(bad[0].detail);continue}
      if(costing(board,spec).unit>r.budgetCny){reasons.add('超出预算');break}
      surfaceFirmware(board,spec,toolchain(spec))
      return {chip:d.model,count:spec.surface.banks.length}
    }catch(e){reasons.add(e.message);break}
  }
  throw Error([...reasons].join(' / '))
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const tally={},errors=[]
  for(const req of combinations()){
    try{
      const {chip,count}=fit(req)
      const k=chip+' / '+count
      tally[k]=(tally[k]??0)+1
    }catch(e){errors.push({req,reason:e.message})}
  }
  console.log(JSON.stringify({placed:Object.values(tally).reduce((a,b)=>a+b,0),failed:errors.length,tally}))
  for(const e of errors)console.log(JSON.stringify(e))
  if(errors.length)process.exitCode=1
}
