import { readFileSync } from 'node:fs'

const code=readFileSync(new URL('../firmware/bringup.py',import.meta.url),'utf8').replaceAll('\r','').trimEnd()

export function bringup(board){
  const parts=board.components
  const controller=parts.find(c=>c.kind==='controller')
  if(!controller)return {}
  // 仅使用已定义的 GPIO 名称和数字，不把用户的需求原文写进代码。
  const pins=Object.fromEntries(controller.pads.filter(p=>p.net&&/^GPIO\d+$/.test(p.name))
    .map(p=>[p.net,Number(p.name.slice(4))]))
  const expected=Object.fromEntries(parts.filter(c=>c.kind==='header')
    .map(c=>[c.value,Number.parseInt(c.address,16)]))
  const main='\n\n\nPINS = '+JSON.stringify(pins)+'\nEXPECTED = '+JSON.stringify(expected)+
    '\n\nif __name__ == "__main__":\n    run(PINS, EXPECTED)\n'
  return {'firmware/main.py':code+main}
}
