import test from 'node:test'
import assert from 'node:assert/strict'
import {landPose} from '../src/hub/lands.mjs'
import {groupParts,rotateBy,machineCsv,reviewCsv} from '../src/hub/tools/angles.mjs'

// Component-side coordinates of four LEDs. Negative board y is up.
// The native per-footprint angle is 0 in all four orientations.
function board(){
  const parts=[[1,-.75,0],[11,0,.75],[12,.75,0],[13,0,-.75]].map(([n,dx,dy],i)=>{
    const x=12+i*3,y=10+i
    const c={ref:'D'+n,mpn:'LTST-C190KRKT',pkg:'LED 0603',supplier:'C94869',mount:'SMD',
      x,y,mid:[x,50-y],angle:0,pads:['K','A'].map((name,j)=>({
        name,number:j+1,x:x+(j?-dx:dx),y:y+(j?-dy:dy),w:dx?.85:.95,h:dx?.95:.85
      }))}
    c.pose=landPose({...c,source:{mpn:c.mpn},pads:c.pads.map(p=>({...p,smd:true,width:p.w,height:p.h}))})
    return c
  })
  return {parts:[{ref:'J1',mount:'THT'},...parts.reverse()],width:80,height:50,stats:{smd:4}}
}
test('通信台 · 轴向与极性从焊盘推导，左、下、右、上对应逆时针 0 / 90 / 180 / 270°',()=>{
  const b=board(),groups=groupParts(b.parts),[g]=groups
  assert.equal(groups.length,1)
  assert.ok(g.mixed)
  assert.equal(g.sample.ref,'D1')
  assert.deepEqual(g.list.map(t=>rotateBy(t,g.sample)),[0,90,180,270])
  assert.equal(reviewCsv(b,groups).trim().split('\r\n').length,5)
  assert.deepEqual(machineCsv(b,new Map([['D1',270]])).trim().split('\r\n'),[
    'Designator,Mid X,Mid Y,Layer,Rotation','D1,12.000mm,40.000mm,Top,270',
    'D11,15.000mm,39.000mm,Top,0','D12,18.000mm,38.000mm,Top,90','D13,21.000mm,37.000mm,Top,180'])
})
test('通信台 · 样件机台角度不能默认填零，缺项、错件或镜像不得导出',()=>{
  const b=board()
  for(const data of [[],[['D1',null]],[['D1','']],[['D11',0]],[['D1',359]],[['D1',-90]],[['D1',0],['D11',90]]])
    assert.throws(()=>machineCsv(b,new Map(data)))
  for(const edit of [p=>p.pose.ccw=0,p=>p.pads.reverse(),p=>p.pads[1].x+=.1,p=>p.pads[0].w-=.07,
    p=>p.supplier='C000',p=>p.ref='D1',p=>p.mid[0]=-2,p=>p.mount='THT']){
    const t=board()
    edit(t.parts.find(q=>q.ref==='D11'))
    assert.throws(()=>machineCsv(t,new Map([['D1',90]])))
  }
})
