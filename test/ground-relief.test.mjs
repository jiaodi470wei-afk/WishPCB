import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blockedThermals} from '../src/layout.mjs'
import {reliefList,reliefPanel} from '../web/ground.js'

// 复现一次 ERC、DRC 均为 0 但实铺铜缺热焊的局部几何。GND 显式走线仍在顶层。
function patch(){
  return {widthMm:120,heightMm:85,ground:{keepouts:[]},
    components:[{ref:'C1',pads:[{number:'2',net:'GND',x:74.5,y:3,diameter:1.75,drill:1}]}],
    traces:[
      {net:'GND',layer:'top',width:.4,points:[[68.12,5.42],[70.1,5.42],[72.52,3],[74.5,3]]},
      {net:'RS_TX',layer:'bottom',width:.3,points:[[67.612,1.356],[70.924,1.356],[88.878,19.31]]},
      {net:'3V3',layer:'bottom',width:.4,points:[[53.066,.64],[74.148,.64],[80.19,6.682],[80.19,8]]}
    ]}
}

test('显式地线不能掩盖底层四向受阻的地焊盘',()=>{
  const b=patch(),saved=structuredClone(b)
  assert.deepEqual(blockedThermals(b).map(p=>p.id),['C1.2'])
  assert.deepEqual(b,saved)
  b.traces[1].points=[[67.612,1.356],[70.152,1.356],[88.106,19.31]]
  b.traces[2].points=[[53.066,.64],[74.91,.64],[80.19,5.92],[80.19,8]]
  assert.deepEqual(blockedThermals(b),[])
})

test('同网和顶层走线不阻拦底层热焊，移除一个障碍即可留出出口',()=>{
  for(const change of [{layer:'top'},{net:'GND'}]){
    const b=patch()
    Object.assign(b.traces[1],change)
    assert.deepEqual(blockedThermals(b),[])
  }
  const b=patch()
  b.traces.shift()
  assert.deepEqual(blockedThermals(b).map(p=>p.id),['C1.2'])
  delete b.ground
  assert.deepEqual(blockedThermals(b),[])
})

test('板边、禁铺区和非地焊盘同样不能作为热焊连接的落点',()=>{
  const b=patch(),p=b.components[0].pads[0]
  const obstacle=(x,y)=>({number:'1',net:'3V3',diameter:1.75,x,y})
  b.traces=[]
  p.x=10;p.y=1.8
  b.ground.keepouts.push({name:'H1',circle:.65,x:11.8,y:1.8},{name:'RF',x:7.2,y:1,width:1.6,height:2})
  assert.deepEqual(blockedThermals(b),[])
  b.components.push({ref:'R1',pads:[obstacle(10,3.95)]})
  assert.deepEqual(blockedThermals(b).map(p=>p.id),['C1.2'])
  b.ground.keepouts.pop()
  assert.deepEqual(blockedThermals(b),[])
})

test('局部放大图按两端坐标识别热焊线，不把普通 GND 走线或远处的线段计入',()=>{
  const d={board:patch(),view:{plane:[]}}
  assert.deepEqual(reliefList(d),[])
  assert.equal(reliefPanel(d),'')
  const plane=d.view.plane
  plane.push({fill:true,path:'M1 1L2 2Z',width:.25},{fill:false,path:'M1 1L2 2',width:.254,span:[1,1,2,2]})
  assert.equal(reliefList(d)[0].spokes.length,0)
  assert.match(reliefPanel(d),/未识别到热焊线/)
  for(const span of [[74.5,3,74.5,1.868],[73.368,3,74.5,3]]){
    const [x,y,a,b]=span
    plane.push({fill:false,span,width:.254,path:'M'+x+' '+y+'L'+a+' '+b})
  }
  assert.equal(reliefList(d)[0].spokes.length,2)
  assert.match(reliefPanel(d),/制造文件仍需复验/)
  d.native={manufacturing:{ok:true,plane:{groundPads:1,thermalSpokes:2}}}
  assert.match(reliefPanel(d),/总数一致/)
  d.native.manufacturing.plane.thermalSpokes=3
  assert.doesNotMatch(reliefPanel(d),/总数一致/)
})
