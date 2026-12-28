import {isDeepStrictEqual as same} from 'node:util'
import {createHash} from 'node:crypto'
import {interactivePlan} from '../drive/job.mjs'

// A preview may take minutes. Keep one solved board per local server, never
// accept geometry from the browser. The store still parses the full request,
// reads/checks the parent files, generates a new ID and performs normal EDA
// processing. Raw prompts, credentials and native reports are not cached.
const digest=base=>base?createHash('sha256').update(JSON.stringify(base)).digest('hex'):null
export function trialPlanner(solve=interactivePlan,now=Date.now){
  let last
  const valid=(intent,base)=>{
    if(!last)return false
    const age=now()-last.time
    if(age<0||age>15*60*1000){last=null;return false}
    return intent.hub===true&&same(last.intent,intent)&&last.base===digest(base)
  }
  return {
    async preview(intent,base){
      if(valid(intent,base))return structuredClone(last.board)
      const result=await solve(intent,base)
      if(intent.hub===true)
        last=structuredClone({time:now(),intent,base:digest(base),board:result})
      return result
    },
    async commit(intent,base){
      if(!valid(intent,base))return solve(intent,base)
      const {board}=last
      last=null
      return board
    }
  }
}
