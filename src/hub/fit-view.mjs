import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {mountModel} from './mount.mjs'
import {envelopeStep} from './step.mjs'
import {makeSilk} from '../stm32/silk.mjs'

const source=f=>readFileSync(new URL('./tools/'+f,import.meta.url),'utf8')
const template=source('fit.html'),renderer=source('fit-render.mjs'),script=source('fit.mjs')
// Keep single-supply archives byte-compatible, including the inline CSP.
const variant=(text,split)=>text.replace(/^ *\/\* XH \*\/\r?\n([\s\S]*?)^ *\/\* END XH \*\/\r?\n/gm,(_,block)=>{
  const [power,legacy='']=block.split(/^ *\/\* USB \*\/\r?\n/m)
  return split?power:legacy
})
export function fitPolicy(html){
  const page=html.toString('utf8')
  const digest=tag=>{
    const blocks=page.split('<'+tag+'>')
    if(blocks.length!==2)throw Error('预览页结构不一致。')
    const text=blocks[1].split('</'+tag+'>')[0].replace(/\r\n?/g,'\n')
    return createHash('sha256').update(text).digest('base64')
  }
  return "default-src 'none';style-src 'sha256-"+digest('style')+"';script-src 'sha256-"+digest('script')+"';base-uri 'none';object-src 'none';form-action 'none'"
}
export function fitScene(v){
  const m=mountModel(v),b=v.board
  const body=envelopeStep(v,m)
  const endpoints=[...v.spec.hub.io].sort((a,b)=>a.slot-b.slot).map(e=>({
    code:'P'+(e.i+1),ref:'J'+(e.i+11),label:({232:'RS-232',422:'RS-422',485:'RS-485',can:'CAN',uart:'TTL'})[e.type],
    peer:e.peer??'',rate:e.type==='can'?e.rate/1000+'k':e.rate+' '+e.format
  }))
  const padMap=makeSilk(b)
  const silk=[...padMap].map(([ref,s])=>({paths:s.paths,labels:[
    ...s.labels,...(s.label?[{...s.label,value:ref,size:.82}]:[])
  ]}))
  const traces=b.traces.map(({layer,points,width,net})=>({layer,points,width,net}))
  const vias=m.vias.map((p,i)=>({...p,drill:b.vias[i].drill}))
  const model={...m,mcu:v.spec.mcu,layers:v.spec.layerCount,endpoints,traces,silk,vias,
    ...(v.spec.hub.supportMm?{support:{diameter:v.spec.hub.supportMm,margin:v.spec.hub.supportMarginMm}}:{}),
    stepSha256:createHash('sha256').update(body).digest('hex')}
  return {model,body,draw:variant(renderer,m.xh)}
}
export function fitFiles(v){
  const {model,body,draw}=fitScene(v)
  const page=variant(template,model.xh).replace('/*MODEL*/',()=>JSON.stringify(model).replaceAll('<','\\u003c'))
    .replace('/*RENDER*/',()=>draw).replace('/*SCRIPT*/',()=>variant(script,model.xh))
    .replace('/*FILE*/',()=>body.toString('ascii'))
  return {'fit-3d.html':Buffer.from(page.replace('/*POLICY*/',()=>fitPolicy(page))),'mechanical/board-fit.step':body}
}
