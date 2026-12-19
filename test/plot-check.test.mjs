import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkPlane,checkInk } from '../src/eda/plot-check.mjs'

// 用最小公制 Gerber 构造物理故障，不依赖 GUI 或个人工程文件。
const header='%FSLAX45Y45*%\n%MOMM*%\n%ADD10C,0.25*%\n'
const point=([x,y],d)=>'G01X'+Math.round(x*1e5)+'Y'+Math.round(y*1e5)+'D0'+d+'*\n'
const line=(a,b)=>point(a,2)+point(b,1)
const rect=(x1,y1,x2,y2)=>'G36*\n'+point([x1,y1],2)+[[x2,y1],[x2,y2],[x1,y2],[x1,y1]].map(p=>point(p,1)).join('')+'G37*\n'
function copper({right=6.8,endpoint=6.7,extra='',second=true,count=3}={}){
  return header+'G04 Copper Areas: '+count+'*\nG04 Copper Start*\n'+rect(1,1,right,9)+extra+'G54D10*\n'+
    line([8,3],[endpoint,3])+(second?line([8,7],[endpoint,7]):'')+'G04 Copper End*\nM02*\n'
}
function board(){
  return {widthMm:12,heightMm:10,ground:{keepouts:[]},holes:[],traces:[],components:[
    {ref:'U1',body:{x:6.5,y:2,width:4,height:6},pads:[
      {net:'GND',number:'1',x:8,y:7,diameter:1},
      {net:'GND',number:'2',x:8,y:3,diameter:1},
      {net:'3V3',number:'3',x:10,y:5,diameter:1}]}]}
}
test('实心区域加两根热焊线才能计入地铜，显式地线不能掩盖断开的桥',()=>{
  const b=board()
  const {plain,plane}=checkPlane(b,copper())
  assert.ok(!plain.includes('G36'))
  assert.equal(plane.thermalSpokes,2)
  assert.equal(plane.regions,1)
  assert.equal(plane.groundPads,2)
  assert.ok(plane.areaMm2>46)
  assert.throws(()=>checkPlane(b,copper({second:false,count:2})),/U1.2 缺少/)
  assert.throws(()=>checkPlane(b,copper({count:7})),/图元数/)
  b.traces.push({net:'GND',width:.4,layer:'bottom',points:[[8,7],[6.5,7]]})
  assert.throws(()=>checkPlane(b,copper({endpoint:7.2})),/热焊线没有接入/)
})
test('覆铜不得侵入异网孔、走线、安装孔或天线区，拒绝孤岛',()=>{
  assert.throws(()=>checkPlane(board(),copper({right:9.55})),/非地焊盘 U1.3/)
  assert.throws(()=>checkPlane(board(),copper({extra:rect(9,8,10,9),count:4})),/孤立/)
  const b=board()
  b.traces.push({net:'KEY',layer:'bottom',width:.3,points:[[9,2],[6.9,2]]})
  assert.throws(()=>checkPlane(b,copper()),/KEY/)
  b.traces[0].layer='top'
  assert.equal(checkPlane(b,copper()).plane.groundPads,2)
  b.ground.keepouts=[{name:'H1',x:1.8,y:2.2,circle:2.24}]
  assert.throws(()=>checkPlane(b,copper()),/安装孔 H1/)
  b.ground.keepouts=[{name:'RF',x:1.8,y:2.2,width:3,height:2}]
  assert.throws(()=>checkPlane(b,copper()),/天线/)
})
test('实际丝印需要封装轮廓和文字，并避让开窗与板边',()=>{
  const ink=(x=7)=>header+'G04 Text Start*\nG54D10*\n'+
    line([x,3],[x,4])+line([7,4],[8,4])+line([7,5],[8,5])+
    'G04 Text End*\nG04 PolygonModel Start*\n'+line([6,2],[10,2])+line([6,6],[10,6])+line([6,2],[6,6])+'M02*\n'
  const b=board()
  const result=checkInk(b,ink())
  assert.equal(result.textSegments,3)
  assert.ok(result.minMaskGapMm>.07)
  assert.throws(()=>checkInk(b,ink(8)),/开窗/)
  assert.throws(()=>checkInk(b,ink(.1)),/边距/)
  assert.throws(()=>checkInk(b,ink().replace('PolygonModel','Other')),/缺少/)
})
test('拒绝空铜区、错误单位、未闭合的轮廓和未知极性',()=>{
  for(const data of ['M02*',copper().replace('MOMM','MOIN'),'%LPC*%\n'+copper(),copper().replace('G36*','%LPC*%\nG36*'),
    copper().replace('G01X100000Y100000D01*','G01X150000Y100000D01*')]){
    assert.throws(()=>checkPlane(board(),data))
  }
})
