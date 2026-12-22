import {test} from 'node:test'
import assert from 'node:assert/strict'
import {plan,checkDesign,Conflict} from '../src/planner.mjs'
import {parseWish,validateReply} from '../src/intent.mjs'
import {buildEda} from '../src/eda/index.mjs'
import {projectView} from '../src/eda/view.mjs'
import {instrumentFacts} from '../src/instrument.mjs'
import {assemblyGraphics,boardGraphics} from '../src/eda/artwork.mjs'
import {bringup} from '../src/bringup.mjs'
import {channelRegion} from '../web/board.js'

const intent=async(text,parent)=>(await parseWish(text,{isRevision:!!parent,prior:parent?.spec,provider:'local'})).intent
const wish=async(text,parent)=>plan(await intent(text,parent),parent)
const part=(v,ref)=>v.board.components.find(p=>p.ref===ref)
const nets=(v,ref)=>part(v,ref).pads.map(p=>p.net)
const quad='四路电压采集板，前两路 0–5 V，后两路 0–3.3 V'
const air='做无线四路直流电压温湿度记录仪，量程分别为5、3.3、1.8、2.5V，带 OLED、照度、实时时钟和温控风扇，5分钟记录一次，保存一周。'

test('依据无线、路数、指定器件与成本切换 ADC 方案，型号数字不并入路数',async()=>{
  for(const [text,cpu,count,ext] of [
    ['WiFi '+quad,'c3',4,true], [quad+'，预算40元','rp2040',4,false],
    ['无线双路0-5V电压采集','c3',2,false],
    ['ESP32-C3 四路直流输入 5、3.3、2.5、1.8V','c3',4,true],
    ['RP2040 4路 0-3.3V 电压采集','rp2040',4,false],
    ['XIAO RP2040用MCP3204-CI/P，双路0到5V直流采集','rp2040',2,true],
    ['ESP32-C3加一个MCP3204，测两路3.3V','c3',2,true],
    ['MCP3204 三路0-5V直流采集','rp2040',3,true],
    ['12-bit ADC，RP2040 一路0到3.3V电压采集','rp2040',1,true],
    ['双路直流采集0到5V，ADC外置，带Wi-Fi','c3',2,true]
  ]){
    const v=await wish(text)
    assert.deepEqual([v.spec.cpu,v.spec.inputs,!!v.spec.externalAdc],[cpu,count,ext],text)
    assert.equal(!!part(v,'U5'),ext)
    assert.equal(!!part(v,'C6'),ext)
    const files=bringup(v.board,v.spec)
    assert.equal(files['firmware/main.py'].includes('class MCP3204Channel'),ext)
    assert.equal(!!files['firmware/receive.py'],!!v.spec.wifi)
    if(ext)assert.deepEqual(nets(v,'U5').slice(0,4),[1,2,3,4].map(i=>i>count?null:'ADC'+i))
  }
  await assert.rejects(wish('无线'+quad+'，预算40元'),/最低物料估算为 ¥62.93/)
  for(const msg of ['无线'+quad+'，只用片内ADC','ESP32-C3 '+quad+'，不要外置ADC',
    '无线'+quad+'，用MCP3204-BI/P',quad+'，用MCP3208',quad+'，16位ADC',quad+'，外置ADC 16位',quad+'，独立ADC十六比特',quad+'，同时采样',
    quad+'，MCP3204和片内ADC',quad+'，外接ADS1115',quad+'，指定RP2040且必须联网'])
    await assert.rejects(wish(msg),Conflict,msg)
  const explicit=quad+'，使用外置ADC'
  const parsed=await intent(explicit)
  assert.throws(()=>plan(validateReply({...parsed,externalAdc:false},explicit)),Conflict)
  const a=await wish('双路0-5V电压采集，带 Wi-Fi，板框110×80mm')
  await assert.rejects(wish('再加一路0到5V直流输入',a),/父版已用/)
  await assert.rejects(wish('改用外置ADC',a),/父版已用/)
})

test('逐脚核对外置 ADC、数字接口、分压、丝印、去耦和双图，故意错接应拦截',async()=>{
  const v=await wish(air)
  const {board:b,spec:s}=v, f=instrumentFacts(b,s)
  assert.equal(s.externalAdc,true)
  const u=part(v,'U5')
  assert.equal(u.source.mpn,'MCP3204-CI/P')
  assert.equal(u.source.lcsc,'C636799')
  assert.deepEqual(u.pads.map(p=>p.name),['CH0','CH1','CH2','CH3','NC','NC','DGND','CS','DIN','DOUT','CLK','AGND','VREF','VDD'])
  assert.deepEqual(nets(v,'U5'),['ADC1','ADC2','ADC3','ADC4',null,null,'GND','SPI_CS','SPI_MOSI','SPI_MISO','SPI_CLK','GND','3V3','3V3'])
  assert.deepEqual(nets(v,'C6'),['3V3','GND'])
  assert.deepEqual(nets(v,'R6'),['3V3','SPI_CS'])
  assert.deepEqual(nets(v,'R7'),['3V3','SPI_MISO'])
  const legs=f.legs.filter(l=>l.from.startsWith('U5.'))
  assert.equal(legs.length,3)
  assert.ok(legs.every(l=>l.mm<10))
  assert.ok(f.spi.clk<42&&Object.values(f.spi).every(mm=>mm>0&&mm<65))
  assert.equal(f.count,2016)
  assert.equal(f.capacity,2048)
  for(const t of b.traces){
    if(t.net.startsWith('SPI_'))assert.ok(t.points.every(([x])=>x>u.x))
    if(/^(?:IN|ADC)[1-4]$/.test(t.net))assert.ok(t.points.every(([x])=>x<u.x))
  }
  const view=projectView(b,buildEda(b))
  v.view=view
  assert.equal(view.terminals.nets,19)
  assert.equal(view.terminals.pins,126)
  const silk=boardGraphics(b,assemblyGraphics(b))
  assert.deepEqual(silk.labels.filter(l=>l.value.endsWith('MAX')).map(l=>l.value),['5VMAX','3V3MAX','1V8MAX','2V5MAX'])
  const inside=([x,y,w,h],ref)=>{
    const [a,b,c,d]=view.sheet.groups.find(q=>q.ref===ref).bounds
    return a>=x&&b>=y&&c<=x+w&&d<=y+h
  }
  assert.ok(inside(channelRegion(v,'ADC4',true),'J14'))
  assert.ok(inside(channelRegion(v,'ADC4',true,true),'U5'))
  for(const signal of ['SPI_CS','SPI_CLK','SPI_MISO','SPI_MOSI']){
    assert.ok(inside(channelRegion(v,signal,true),'U5'))
    assert.ok(inside(channelRegion(v,signal,true,true),'U1'))
    const [x,y,w,h]=channelRegion(v,signal,false)
    for(const t of b.traces.filter(t=>t.net===signal))
      assert.ok(t.points.every(([a,b])=>a>=x&&a<=x+w&&b>=y&&b<=y+h))
  }
  for(const [key,edit] of [
    ['converter',q=>part(q,'U5').pads[12].net='GND'],
    ['converter',q=>part(q,'R7').pads[1].net='SPI_MOSI'],
    ['converter',q=>part(q,'C6').value='100nF'],
    ['cpu',q=>part(q,'U1').pads[6].net='ADC1'],
    ['serial',q=>q.board.traces.find(t=>t.net==='SPI_CLK').points[1][0]=u.x-1]
  ]){
    const broken=structuredClone(v)
    edit(broken)
    assert.equal(checkDesign(broken.board,s).find(c=>c.id===key).ok,false,key)
  }
})

test('外置 ADC 在原工程接通闲置 CH3，再单独修改第四路量程，拒绝触碰锁定值',async()=>{
  const a=await wish('无线电压记录仪，三路量程分别为5、3.3、1.8V，配 OLED 和实时时钟，每分钟记录一次，保留一天，板框110×75mm。')
  const old=structuredClone(a)
  const b=await wish('再加一路0到2.5V直流输入，保留走线',a)
  assert.deepEqual(a,old)
  assert.equal(a.board.traces.length,59)
  assert.equal(a.board.components.length,24)
  assert.deepEqual(b.board.traces.slice(0,59),a.board.traces)
  assert.equal(nets(a,'U5')[3],null)
  assert.equal(nets(b,'U5')[3],'ADC4')
  for(const p of a.board.components){
    const q=part(b,p.ref)
    assert.deepEqual([p.x,p.y,p.body,p.footprint],[q.x,q.y,q.body,q.footprint])
    for(const pad of p.pads)if(pad.net)assert.deepEqual(q.pads.find(k=>k.number===pad.number),pad)
  }
  const c=await wish('锁定第三路量程，第四路改为0到5V，保留原走线和安装孔',b)
  assert.deepEqual(c.spec.rangesV,[5,3.3,1.8,5])
  assert.deepEqual(c.spec.lockedRanges,[3])
  assert.equal(c.board.traces.length,66)
  assert.deepEqual(c.board.traces,b.board.traces)
  assert.deepEqual(c.board.holes,a.board.holes)
  assert.deepEqual(b.board.components.filter(p=>part(c,p.ref).value!==p.value).map(p=>p.ref),['R41','R42'])
  const current=structuredClone(c)
  await assert.rejects(wish('第三路改为0到3.3V',c),/第 3 路量程已锁定/)
  assert.deepEqual(c,current)
})

test('预留 SPI 后从两路扩到四路并加时钟，原总线和锁定的第一路不变',async()=>{
  const a=await wish('做个 Wi-Fi 无线数据记录仪，外置 ADC，测两路直流电压，分别为 0–2.048 V 和 0–5 V，采集温湿度，带一个 OLED。每 2 分钟记录一次，留 2 天。板框 115 × 80 mm，单板 110 元内。')
  const b=await wish('锁定第一路量程，增加两路 0 到 3.3 V 直流输入，再加实时时钟，原有走线、板框和孔位不动。',a)
  assert.equal(a.spec.memory,'24LC256')
  assert.equal(b.spec.memory,'24LC512')
  assert.deepEqual(b.spec.rangesV,[2.048,5,3.3,3.3])
  assert.deepEqual(b.spec.lockedRanges,[1])
  assert.ok(b.spec.clock&&b.spec.wifi&&b.spec.externalAdc)
  assert.deepEqual(nets(a,'U5').slice(0,4),['ADC1','ADC2',null,null])
  assert.deepEqual(nets(b,'U5').slice(0,4),['ADC1','ADC2','ADC3','ADC4'])
  assert.deepEqual(b.board.traces.slice(0,54),a.board.traces)
  assert.equal(b.board.traces.length,72)
  assert.deepEqual(b.board.holes,a.board.holes)
  for(const p of a.board.components){
    const q=part(b,p.ref)
    assert.deepEqual([p.x,p.y,p.body,p.footprint],[q.x,q.y,q.body,q.footprint])
  }
  assert.ok(b.changes.some(c=>c.includes('先导出历史')))
  for(const v of [a,b]){
    const files=bringup(v.board,v.spec)
    assert.equal(files['firmware/receive.py'].includes('in4_mv'),v===b)
    assert.equal(files['firmware/main.py'].includes('in4_mv'),v===b)
    assert.equal(instrumentFacts(v.board,v.spec).count,1440)
    projectView(v.board,buildEda(v.board))
  }
  await assert.rejects(wish('把第一路改成0到3.3V。',b),/第 1 路量程已锁定/)
})
