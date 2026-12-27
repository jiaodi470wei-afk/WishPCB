import {planes} from '../stack.mjs'
import {id} from './records.mjs'

export function planeSources(board){
  return board.stackup?planes(board).map(l=>({layer:l.id,pid:id('plane',String(l.id),l.net),net:l.net,name:l.name})):
    [{layer:2,pid:id('ground','bottom'),net:'GND',name:'GND-B'}]
}
export function matchPours(board,state,filled=true){
  const sources=planeSources(board)
  const pours=state?.pours,fills=state?.fills
  return Array.isArray(pours)&&pours.length===sources.length&&
    (!filled||Array.isArray(fills)&&fills.length===sources.length)&&
    sources.every(({pid,net,layer})=>pours.some(r=>r[0]===pid&&r[1]===net&&r[2]===layer&&r[3]===false)&&
      (!filled||fills.some(r=>r[0]===pid&&r[1]===layer&&r[2]>0)))
}
