import {humidityPart} from './climate.mjs'

// Seven-bit addresses, before the read/write bit. Refer to mounted parts,
// including optional modules in the automatic planner, in every bus summary.
export function busDevices(board,spec){
  const parts=new Set(board.components.map(c=>c.ref))
  return [['U8','0x53'],['U7','0x40'],['U5','0x10'],['U6',humidityPart(spec)?.address],
    ['U3','0x48'],['U4','0x50']].filter(([id])=>parts.has(id))
}
export function busSummary(board,spec){
  const devices=busDevices(board,spec)
  const list=devices.map(([id,address])=>id+' '+address).join('、')
  return list+(devices.some(([id])=>id==='U7')?'，另保留组地址 0x70':'')
}
