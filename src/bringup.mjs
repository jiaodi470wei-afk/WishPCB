import {coreFiles} from './auto/kit.mjs'
import {stmFiles} from './stm32/kit.mjs'
import {instrumentFiles} from './instrument-kit.mjs'
import { readFileSync } from 'node:fs'

const code=readFileSync(new URL('../firmware/bringup.py',import.meta.url),'utf8').replaceAll('\r','').trimEnd()

export function bringup(board,spec={}){
  if(spec.auto)return coreFiles(board,spec)
  if(spec.stm32)return stmFiles(board,spec)
  if(spec.instrument)return instrumentFiles(board,spec,code)
  const parts=board.components
  const controller=parts.find(c=>c.kind==='controller')
  if(!controller)return {}
  // 仅使用已定义的 GPIO 名称和数字，不把用户的需求原文写进代码。
  const pins=Object.fromEntries(controller.pads.filter(p=>p.net&&/^GPIO\d+$/.test(p.name))
    .map(p=>[p.net,Number(p.name.slice(4))]))
  const expected=Object.fromEntries(parts.filter(c=>c.kind==='header')
    .map(c=>[c.value,Number.parseInt(c.address,16)]))
  if(spec.alarmC!=null&&(!Number.isFinite(spec.alarmC)||spec.alarmC< -10||spec.alarmC>85||
      pins.ONEWIRE==null||pins.LED_OUT==null||pins.LIGHT_ADC!=null))throw new Error('高温提示的阈值或 GPIO 配置无效')
  const main='\n\n\nPINS = '+JSON.stringify(pins)+'\nEXPECTED = '+JSON.stringify(expected)+
    '\nALARM_C = '+(spec.alarmC??'None')+'\nSTRICT = '+(spec.alarmStrict?'True':'False')+
    '\n\nif __name__ == "__main__":\n    run(PINS, EXPECTED, ALARM_C, STRICT)\n'
  return {'firmware/main.py':code+main}
}
