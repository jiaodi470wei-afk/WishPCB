import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, readdir, realpath } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { generate, loadDesign, readFiles, examples } from '../src/store.mjs'
import { bundle } from '../src/bundle.mjs'
import { projectView } from '../src/eda/view.mjs'
import { plan } from '../src/planner.mjs'
import { validateReply } from '../src/intent.mjs'
import { measures } from '../src/metrics.mjs'

const run=promisify(execFile)
const sha=data=>createHash('sha256').update(data).digest('hex')
const json=data=>JSON.stringify(data,null,2)+'\n'
const verifier=fileURLToPath(new URL('./verify-native.mjs',import.meta.url))
const cases=[
  ['pulse','做一块 5 V 纯硬件闪灯板，每秒闪两次，50×35 mm，预算 10 元。'],
  ['slower','闪烁频率改为 1 Hz，板框和孔位保持不变。','pulse'],
  ['hold','增加一个按键，按住常亮。','slower'],
  ['freeze','锁定 R2、R3、C1，锁定全部现有走线。','hold'],
  ['conflict','把闪烁频率改为 8 Hz。','freeze'],
  ['budget','做一块 5 V 红灯闪烁板，2 Hz，尺寸 54×34 mm，单板预算 6.10 元。'],
  ['thermometer',examples[8]],
  ['alert',examples[9]],
  ['retune','把高温报警阈值改为 32 ℃，保留器件和安装孔。','alert'],
  ['ambient',examples[7]],
  ['bus','无主控 I²C 扩展板，检测姿态、光照，带实时时钟，45×32 mm，预算25元。'],
  ['weather',examples[3]],
  ['rp2040','用 RP2040 做明暗感应，天黑亮红灯，用 DS18B20 测温，加按键，65×45 mm。'],
  ['combined','用 ESP32-C3 做一块 Wi-Fi 监测板，板载测温、光敏、红灯和按键，外接 OLED、时钟和气压传感器，尺寸 76×48mm，单板预算 90 元。']
]
const busCases=[
  ['base','给小车做无主控 I²C 扩展板，测环境光，还要感知车身倾斜，55 × 35 mm，预算 20 元。'],
  ['pullups','增加 I²C 板载上拉电阻，板框和安装孔保持不变。','base'],
  ['restore','移除 I²C 板载上拉，其他保持不变。','pullups'],
  ['monitor','做一个桌面数显温度计，超过 30 ℃ 亮红灯，带 I²C 板载上拉，60 × 40 mm。']
]
const sizingCases=[
  ['bike','给自行车做一块紧凑型无主控扩展板，测光照和姿态，预算 20 元。'],
  ['desk','做一个紧凑型数显温度计，高于 30 ℃ 亮红灯，预算 50 元。'],
  ['mini','做一块 5 V 独立闪灯板，每秒闪两次，按住常亮，越小越好。'],
  ['gauge','给桌面仪表做板载测温、明暗感应、按键和红灯，外接 OLED、实时时钟和姿态模块，带 I²C 板载上拉，预算 99 元。'],
  ['fixed-width','用 RP2040 做紧凑型温度计，板宽 40 mm。']
]
const analogCases=[
  ['dusk',examples[11]],
  ['dusk-tuned','把光敏门限改为 22 kΩ，保持板框和安装孔。','dusk'],
  ['dusk-fixed','锁定 R3、R4、R5、R6、R7。','dusk-tuned'],
  ['conflict','把光敏门限改为 7 kΩ。','dusk-fixed'],
  ['heat',examples[12]],
  ['heat-tuned','亮灯温度改为 40 ℃，熄灯温度改为 35 ℃。','heat'],
  ['daylight',examples[13]],
  ['chill',examples[14]]
]
const args=process.argv.slice(2),onlyBus=args.includes('--bus'),onlySizing=args.includes('--sizing')
const panels=[
  ['logic',examples[15]],
  ['fourth','再加一路独立按键点亮绿灯，保留板框、安装孔和已有走线。','logic'],
  ['trim','把第四路的电流上限改为 1 mA，灯换成红色。','fourth'],
  ['held','锁定 D4、R4 和所有现有走线。','trim'],
  ['conflict','把第四路改成黄灯。','held'],
  ['three',examples[16]],
  ['any',examples[17]],
  ['power',examples[18]],
  ['ten','5 V 按键逻辑板，第一路三个按键任选一个按下点亮绿灯，第二路三个按键同时按下亮红灯，第三路按住亮黄灯，第四路按住亮红灯，第五路按住亮黄灯，第六路按住亮绿灯。']
]
const instruments=[
  ['logger',examples[19]],
  ['archive','保存时间延长到两天，保留原有走线和安装孔。','logger'],
  ['clock-light','再加实时时钟和光照检测，原来的线路保持不变。','archive'],
  ['conflict','锁定 U3，再把保存时长改成 48 小时。','logger'],
  ['cooler',examples[20]],
  ['cooler-tuned','开启温度改为 38 ℃，关闭温度改为 32 ℃，保留原板。','cooler'],
  ['single','采集一路 0 到 5 V 直流电压，板宽 70 mm，每 10 秒输出一次。'],
  ['second','再增加一路 0 到 5 V 直流输入，保持板框、孔位和现有走线。','single'],
  ['dual',examples[21]],
  ['range','两路直流输入的量程改为 0 至 3.3 V。','dual'],
  ['cold-store',examples[23]],
  ['lux',examples[24]],
  ['greenhouse',examples[22]]
]
const fitCases=[
  ['probe','做一块带 OLED 的温度记录仪，每 5 分钟记录一次，留存一周，单板预算 80 元。'],
  ['fitted','做一块带 OLED 的温度记录仪，板框 45 × 50 mm，每 5 分钟记录一次，留存一周，单板预算 80 元。'],
  ['compact-log','做一块带 OLED 的紧凑型温度记录仪，每 5 分钟记录一次，留存一周，单板预算 80 元。'],
  ['lowest','做一块带 OLED 的温度记录仪，每 5 分钟记录一次，留存一周，单板预算 80 元，成本优先。'],
  ['short-fan','给机箱做温控风扇，35 度开、30 度关，含启动电流不超过 75 mA，带 OLED，板框 65 × 50 mm。']
]
const channelCases=[
  ['pair','做一块双路直流电压采集板，第一路 0 到 5 V，第二路 0 到 3.3 V，带 OLED，每 5 分钟记录一次，留存一天。'],
  ['pair-tuned','只把第二路量程改成 0 到 1.8 V，保留第一路和所有走线。','pair'],
  ['triple','做一台三路 0 到 5 V 直流记录仪，板框 95 × 65 mm，配 OLED，每 5 分钟记录一次，保留两天。'],
  ['fourth','再加一路 0 到 3.3 V 直流输入，原器件和走线不动。','triple'],
  ['mixed','做个四路直流采集板，量程分别为 0–5 V、0–3.3 V、0–1.8 V 和 0–2.5 V，带 OLED 和实时时钟，每分钟记录一次，保存一天，预算 85 元。'],
  ['tune','锁定第三路的量程，只把第四路量程改为 0 到 5 V，其余不动。','mixed'],
  ['conflict','第三路量程改成 0 到 2.5 V。','tune'],
  ['thermal','用 DS18B20 测温，采集四路 0–5 V 直流电压，加 OLED 和实时时钟，每 5 分钟记录一次，保存一周。'],
  ['telemetry','无线直流采集板，第一路 0 到 1.8 V、第二路 0 到 5 V，带 OLED，单板预算 55 元。'],
  ['combine','给育苗箱做块四路直流采集板，第一路 0–5 V，第二路 0–3.3 V，第三路 0–1.8 V，第四路 0–2.5 V，记录温湿度和光照，配 OLED 和实时时钟，每 5 分钟记录一次，保留一周。35 ℃ 开、30 ℃ 关，外接 5 V 两线风扇，含启动电流不超过 80 mA。'],
  ['expand','双路 0–5 V 直流采集，带 OLED 和时钟，板框 95 × 75 mm，每分钟记录一次，保存一天。'],
  ['grow3','再加一路 0–3.3 V 直流输入。','expand'],
  ['grow4','再加一路 0–1.8 V 直流输入。','grow3']
]
const spiCases=[
  ['wireless','做块 Wi-Fi 四路电压采集板，前两路 0–5 V，后两路 0–3.3 V，单板预算 70 元。'],
  ['rack','给实验架做一台无线电压记录仪，三路量程分别为 5、3.3、1.8 V，配 OLED 和实时时钟，每分钟记录一次，保留一天，板框 110 × 75 mm。'],
  ['more','再加一路 0–2.5 V 直流输入，保持原有走线。','rack'],
  ['calibrate','锁定第三路的量程，把第四路改为 0–5 V，保留原有走线和安装孔。','more'],
  ['conflict','第三路量程改为 0 到 3.3 V。','calibrate'],
  ['air','给温室做一台 Wi-Fi 温湿度记录仪，采集四路直流电压，量程分别为 5、3.3、1.8、2.5 V，外接 OLED、照度和时钟，每五分钟记录一次，保留一周，35 ℃ 开、30 ℃ 关，风扇外供 5 V，含启动电流 80 mA，预算 120 元。'],
  ['external','用 XIAO RP2040 和 MCP3204 测两路直流电压，第一路 0 到 1.8 V，第二路 0 到 5 V，带 OLED。'],
  ['sensor','带 DS18B20 的无线四路 0–5 V 直流采集板，加一块 OLED 屏。'],
  ['direct','四路电压采集板，前两路 0–5 V，后两路 0–3.3 V，单板预算 40 元。']
]
const signalCases=[
  ['mix-field','做个无线四路采集仪，第一路 4–20 mA，第二路 0 到 10 V，第三路 0–20 mA，第四路 0 到 5 V，接 OLED 和实时时钟，每五分钟记录一次，保留一周，单板预算 100 元。'],
  ['mix-desk','前两路 4-20mA，后两路 0-10V，四路直流采集板。'],
  ['mix-fan','给温室做一台 Wi-Fi 温湿度记录仪，两路 4–20 mA 和两路 0–10 V，外接 OLED、光照和时钟，每五分钟记录一次，保留一周，35 ℃ 开、30 ℃ 关，风扇外供 5 V，含启动电流 80 mA，预算 120 元。'],
  ['mix-radio','双路 WiFi 采集，第一路 4–20mA，第二路 0–10V。'],
  ['mix-one','四路4到20毫安电流采集。'],
  ['mix-rack','做一块两路0-10V的电压记录仪，带 OLED 和外置ADC，每分钟一次存一天，板框 115×80mm。'],
  ['mix-more','再加两路4-20mA的电流输入。','mix-rack'],
  ['mix-retune','锁定第三路量程，第四路改成0到20毫安，第二路量程改为0–5V。','mix-more'],
  ['conflict','第三路改成0-20mA。','mix-retune'],
  ['mix-volts','给测试架做单路 0–5 V 电压记录仪，配 OLED，每分钟一次，保存一天，板框 85 × 60 mm。'],
  ['mix-ten','把第一路量程改到 0–10 V，保留原有走线。','mix-volts'],
  ['mix-small','做 4–20 mA 电流表，带 OLED 显示和 DS18B20 测温，单板预算 70 元。']
]
const wiredCases=[
  ['wire-air','做一块 RS-485 温湿度采集从站，站号 7，9600 bps，8E1，终端用跳线，预算 60 元。'],
  ['wire-id','把站号改成 23，波特率改为 19200，用 8N2，锁定全部走线。','wire-air'],
  ['wire-line','做个两线半双工 RS485 采集板，一路 4–20 mA、一路 0–10 V，站号 12，作为中间节点，不装终端电阻。'],
  ['wire-end','在总线末端做 Modbus RTU 照度记录仪，站号 5，固定 120 Ω 终端，外接实时时钟和 OLED，每五分钟一次，保留一周。'],
  ['wire-desk','给实验台做一个台式温湿度记录仪，每分钟一次，保留一天，板框 100×75 mm。'],
  ['wire-add','增加 RS-485，从站地址 19，波特率 9600，跳线选择 120 欧终端，原器件和走线都保留。','wire-desk'],
  ['wire-rack','用 RS-485 读取两路 0–10 V 电压，外置 ADC，带 OLED，每分钟记录一次，保存一天，站号 35，板框 120×85 mm。'],
  ['wire-grow','再加两路 4–20 mA 电流输入。','wire-rack'],
  ['wire-trim','锁定第三路量程，把第二路改到 0–5 V，第四路改成 0–20 mA，站号改为 36。','wire-grow'],
  ['conflict','把第三路改成 0–20 mA。','wire-trim'],
  ['wire-probe','做一块 RS485 采集板，四路 0–10 V，DS18B20 测温，OLED、实时时钟和风扇，每分钟记录一次，保留一天，站号 8。'],
  ['wire-spi','做个 RS-485 从站，站号 31，固定 120 欧终端，三路采集 4–20 mA、0–10 V、0–20 mA，加外置 ADC、温湿度、OLED 和时钟，记录一天，预算 165 元。'],
  ['wire-climate','给温室试验台做 Modbus RTU 采集从站，要求总线空闲保护，站号 21，四路输入 4–20 mA、0–10 V、0–20 mA、0–3.3 V，板载温湿度，外接光照、OLED 和时钟，每五分钟记录一次，保留一周，35 ℃ 开风扇、30 ℃ 关，外供 5 V，含启动电流 80 mA，预算 230 元。']
]
const wired=args.includes('--wired')
const mixed=args.includes('--signals')
const spi=args.includes('--spi')
const channels=args.includes('--channels')
const compareFit=args.includes('--fit')
const instrument=args.includes('--instrument')||compareFit||channels||spi||mixed||wired
const panel=args.includes('--panel'),analog=args.includes('--analog')
if([onlyBus,onlySizing,analog,panel,args.includes('--instrument'),compareFit,channels,spi,mixed,wired].filter(Boolean).length>1)throw new Error('请分开运行 --bus、--sizing、--analog、--panel、--instrument、--fit、--channels、--spi 、--signals 和 --wired。')
const suite=wired?wiredCases:mixed?signalCases:spi?spiCases:channels?channelCases:compareFit?fitCases:instrument?instruments:panel?panels:analog?analogCases:onlyBus?busCases:onlySizing?sizingCases:cases
const model=args.find(a=>/^--host-model=(?!sk-|gh[pousr]_)[a-z0-9][a-z0-9._/-]{0,79}$/i.test(a))
const arg=args.filter(a=>!['--bus','--sizing','--analog','--panel','--instrument','--fit','--channels','--spi','--signals','--wired','--stdin',model].includes(a))
if(args.includes('--tasks')){
  console.log(json(suite.map(([label,prompt,from])=>({label,prompt,from}))))
  process.exit(0)
}
if(args.includes('--stdin')!==!!model)throw new Error('宿主验证需要 --stdin 和 --host-model=名称，一起提供。')
let responses
if(model){
  if(process.stdin.isTTY)throw new Error('请通过标准输入传入每条需求的 JSON 意图对象')
  let data=''
  process.stdin.setEncoding('utf8')
  for await(const s of process.stdin){
    data+=s
    if(data.length>32768)throw new Error('输入过长')
  }
  responses=JSON.parse(data.replace(/^\uFEFF/,''))
  assert.deepEqual(Object.keys(responses).sort(),suite.map(c=>c[0]).sort())
  const planned=new Map()
  for(const [key,prompt,from] of suite){
    const parent=planned.get(from)
    const intent=validateReply(responses[key],prompt,!!from,parent?.spec)
    if(instrument){
      assert.deepEqual(intent,responses[key],key+' 宿主回答与明确约束不一致')
      if(key==='conflict')assert.throws(()=>plan(intent,parent),channels||spi||mixed||wired?/第 3 路量程已锁定/:/U3 已锁定/)
      else planned.set(key,plan(intent,parent))
    }
  }
}
if(arg.length>1||arg.length&&!/^--resume=board-lab-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z$/.test(arg[0]))
  throw new Error('用法 node scripts/board-lab.mjs [--bus 或 --sizing 或 --analog 或 --panel 或 --instrument 或 --fit 或 --channels 或 --spi 或 --signals 或 --wired] [--resume=board-lab-时间戳]')
const name=arg.length?arg[0].slice(9):'board-lab-'+new Date().toISOString().replaceAll(':','-')
const folder=resolve('artifacts',name)
const dir=join(folder,'workspace')
await mkdir(resolve('artifacts'),{recursive:true})
if(!arg.length)await mkdir(folder)
if(await realpath(folder)!==folder)throw new Error('请使用独立的本地验收目录')
console.log(name)
const complete=new Map(),rows=[]
async function save(target,data){
  try{await writeFile(target,data,{flag:'wx'})}
  catch(e){if(e.code!=='EEXIST'||!(await readFile(target)).equals(Buffer.from(data)))throw e}
}
async function verify(v){
  const source=join(folder,'artifacts','native-'+v.id+'.json')
  if(arg.length){
    try{return await bundle(v,{dir,requireNative:true})}catch{/* 缺少有效记录，重新检查。 */}
  }
  try{await run(process.execPath,[verifier,v.id],{cwd:folder,windowsHide:true,timeout:240000})}
  catch(e){
    const r=await readFile(source,'utf8').then(JSON.parse,()=>null)
    throw new Error(v.id+' 未通过原生复验。'+(r?.manufacturing?.detail??e.stderr??'请检查客户端'))
  }
  return bundle(v,{dir,requireNative:true})
}
for(const [label,prompt,from] of suite){
  const parent=complete.get(from)
  const request={prompt,parent:parent?.id??null,provider:responses?'host':'local',hostIntent:responses?.[label]}
  if(label==='conflict'){
    const before=await readFiles(parent,dir)
    const list=(await readdir(dir)).sort()
    await assert.rejects(generate(request,{dir}),channels||spi||mixed||wired?/第 3 路量程已锁定/:instrument?/U3 已锁定/:panel?/D4 的型号已锁定/:analog?/锁定条件/:/锁定的定时元件/)
    assert.deepEqual((await readdir(dir)).sort(),list)
    assert.deepEqual(await readFiles(parent,dir),before)
    rows.push({label,prompt,parent:parent.id,rejected:true,unchanged:true})
    console.log(label,'按预期拦截，父版文件未改变')
    continue
  }
  const stage=join(folder,label+'.id')
  const last=arg.length?await readFile(stage,'utf8').then(s=>s.trim(),e=>{if(e.code!=='ENOENT')throw e}):null
  const v=last?await loadDesign(last,dir):await generate(request,{dir})
  await save(stage,v.id+'\n')
  assert.equal(v.prompt,prompt)
  assert.equal(v.parent,request.parent)
  assert.equal(v.parsed.source,request.provider)
  if(responses)assert.deepEqual(v.parsed.intent,validateReply(responses[label],prompt,!!parent,parent?.spec))
  assert.ok(v.eda.ok&&v.copper?.filled&&v.checks.every(c=>c.ok),'请连接处于本地工程模式的嘉立创 EDA 后重新生成')
  assert.deepEqual(plan(validateReply(v.parsed.intent,prompt,!!parent,parent?.spec),parent,{schema:v.schema??2}).board,v.board)
  const files=await readFiles(v,dir)
  const view=projectView(v.board,files)
  assert.equal(view.plane.length,v.copper.parts)
  assert.ok(files['fit-check.pdf']&&files['fit-check.svg'])
  const metrics=measures(v)
  if(instrument){
    assert.equal(v.spec.instrument,true)
    assert.ok(files['firmware/main.py']&&files['firmware/README.md'])
    assert.equal(view.terminals.pins,v.board.components.reduce((sum,c)=>sum+c.pads.length,0))
    if(v.spec.logging)assert.ok(metrics.capacity.value>=metrics.logRecords.value)
    if(parent){
      assert.deepEqual(v.board.holes,parent.board.holes)
      assert.deepEqual(v.board.traces.slice(0,parent.board.traces.length),parent.board.traces)
      for(const old of parent.board.components){
        const c=v.board.components.find(p=>p.ref===old.ref)
        assert.equal(c.x,old.x);assert.equal(c.y,old.y)
        for(const p of old.pads)if(p.net)assert.deepEqual(p,c.pads.find(n=>n.number===p.number))
      }
      const changed=parent.board.components.filter(p=>v.board.components.find(q=>q.ref===p.ref).value!==p.value).map(p=>p.ref)
      if(label==='archive'){assert.deepEqual(changed,['U3']);assert.equal(v.spec.memory,'24LC512')}
      if(label==='clock-light')assert.ok(v.spec.clock&&v.spec.light)
      if(label==='cooler-tuned'){
        assert.deepEqual(v.board,parent.board)
        assert.notEqual(v.files['firmware/main.py'],parent.files['firmware/main.py'])
        for(const f of Object.keys(v.files).filter(n=>n.startsWith('WishPCB/')||n==='BOM.csv'))assert.equal(v.files[f],parent.files[f])
      }
      if(label==='second')assert.equal(v.board.components.length-parent.board.components.length,4)
      if(label==='range')assert.ok(changed.length>=2&&changed.every(ref=>/^R[12][12]$/.test(ref)))
    }
    if(wired){
      const {spec:s,board:b}=v
      const port=ref=>b.components.find(c=>c.ref===ref)?.pads.map(p=>p.net)
      assert.equal(!!s.rs485,label!=='wire-desk')
      assert.equal(!!files['firmware/poll.py'],!!s.rs485)
      if(s.rs485){
        const cfg=JSON.parse(JSON.parse(files['firmware/main.py'].toString().match(/^CONFIG = json\.loads\((.+)\)$/m)[1]))
        assert.equal(s.cpu,'rp2040')
        assert.equal(s.rsPart,s.idleSafe?'MAX3072EEPA+':'MAX3485EBN')
        assert.deepEqual(port('U6'),['RS_RX','RS_EN','RS_EN','RS_TX','GND','RS_A','RS_B','3V3'])
        assert.deepEqual(port('J6'),['RS_B','RS_A','GND'])
        assert.deepEqual(port('J7'),s.termination==='jumper'?['RS_A','TERM_A']:undefined)
        assert.equal(!!port('R50'),s.termination!=='none')
        assert.deepEqual([cfg.pins.RS_TX,cfg.pins.RS_RX,cfg.pins.RS_EN],[0,1,2])
        assert.deepEqual([cfg.station,cfg.baud,cfg.framing],[s.station,s.baud,s.framing])
        assert.ok(metrics.rsDelta.value<=5&&metrics.rsA.value<=24&&metrics.rsB.value<=24)
        if(s.externalAdc)assert.deepEqual([cfg.pins.SPI_MOSI,cfg.pins.SPI_MISO],[26,4])
        if(label==='wire-probe')assert.equal(cfg.pins.DQ,4)
      }
      if(label==='wire-id'){
        assert.deepEqual(v.board,parent.board)
        for(const f of Object.keys(v.files).filter(n=>n.startsWith('WishPCB/')||n==='BOM.csv'))assert.equal(v.files[f],parent.files[f])
        for(const f of ['firmware/main.py','firmware/poll.py'])assert.notEqual(v.files[f],parent.files[f])
      }
      if(label==='wire-add')assert.equal(v.board.components.length,parent.board.components.length+8)
      if(label==='wire-grow')assert.equal(v.board.components.length,parent.board.components.length+8)
      if(label==='wire-trim')assert.deepEqual(s.lockedRanges,[3])
    }
    if(mixed){
      const s=v.spec,get=ref=>v.board.components.find(c=>c.ref===ref)
      const nets=ref=>get(ref).pads.map(p=>p.net)
      const samples=s.signals??s.rangesV??Array(s.inputs).fill(s.rangeV)
      for(const [j,scale] of samples.entries()){
        const n=j+1,current=typeof scale==='string'
        assert.deepEqual(nets('J1'+n),['IN'+n,'GND'])
        assert.deepEqual(nets('R'+n+'1'),['IN'+n,'ADC'+n])
        assert.deepEqual(nets('R'+n+'2'),[(current?'IN':'ADC')+n,'GND'])
        assert.deepEqual(nets('C1'+n),['ADC'+n,'GND'])
        if(s.inputMarkings)assert.equal(get('J1'+n)[current?'currentMa':'rangeV'],scale)
        else{
          // 旧款单量程端子没有新增的铭牌字段，按原版物料、指标和固件核验。
          assert.equal(label,'mix-volts')
          assert.equal(metrics.rangeV.value,5)
          assert.deepEqual([get('R11').value,get('R12').value],['12K','15K'])
          assert.equal(s.memory,'24LC256')
        }
        assert.ok(files['firmware/main.py'].includes('in'+n+(current?'_ua':'_mv')))
        if(current){
          assert.equal(metrics['shunt'+n].value,s.cpu==='c3'&&!s.externalAdc?100:120)
          assert.ok(metrics['power'+n].value<84)
        }
      }
      if(label==='mix-fan')assert.ok(s.fan&&s.air&&s.wifi&&s.light&&s.clock&&view.terminals.pins===126)
      if(label==='mix-more')assert.equal(parent.board.traces.length,48)
      if(['mix-retune','mix-ten'].includes(label)){
        assert.deepEqual(v.board.traces,parent.board.traces)
        assert.ok(v.changes.some(t=>t.includes('先导出历史')))
      }
      if(label==='mix-retune')assert.deepEqual(s.lockedRanges,[3])
      if(label==='mix-ten')assert.equal(s.memory,'24LC512')
    }
    if(spi){
      const s=v.spec
      const get=ref=>v.board.components.find(c=>c.ref===ref)
      assert.equal(s.cpu,['direct','external'].includes(label)?'rp2040':'c3')
      assert.equal(!!s.externalAdc,label!=='direct')
      assert.equal(!!files['firmware/receive.py'],s.wifi)
      if(s.externalAdc){
        assert.equal(get('U5').source.mpn,'MCP3204-CI/P')
        assert.equal(get('U5').pads.length,14)
        assert.ok(metrics.clockTrace.value<42&&metrics.spiTrace.value<65)
        for(let i=1;i<=s.inputs;i++){
          assert.equal(get('U5').pads[i-1].net,'ADC'+i)
          assert.equal(get('C1'+i).pads[0].net,'ADC'+i)
        }
        assert.ok(files['firmware/main.py'].includes('MCP3204Channel'))
      }else assert.ok(!get('U5')&&!files['firmware/main.py'].includes('MCP3204Channel'))
      if(label==='rack')assert.equal(s.inputs,3)
      if(label==='more'){
        assert.deepEqual(s.rangesV,[5,3.3,1.8,2.5])
        assert.equal(v.board.components.length,parent.board.components.length+4)
      }
      if(label==='calibrate'){
        assert.deepEqual(s.lockedRanges,[3])
        assert.deepEqual(v.board.traces,parent.board.traces)
        assert.deepEqual(parent.board.components.filter(p=>get(p.ref).value!==p.value).map(p=>p.ref),['R41','R42'])
      }
      if(label==='air')assert.ok(s.fan&&s.air&&s.logging&&s.clock&&s.light&&s.wifi&&view.terminals.pins===126)
      if(label==='sensor')assert.equal(get('U1').pads[10].net,'DQ')
    }
    if(channels){
      const s=v.spec
      assert.equal(s.cpu,label==='telemetry'?'c3':'rp2040')
      assert.equal(s.inputs,label.startsWith('pair')||['telemetry','expand'].includes(label)?2:['triple','grow3'].includes(label)?3:4)
      for(let n=1;n<=s.inputs;n++){
        const c=v.board.components.find(c=>c.ref==='J1'+n)
        if(s.inputMarkings)assert.equal(c.rangeV,s.rangesV?.[n-1]??s.rangeV)
        assert.equal(c.pads[0].net,'IN'+n)
        assert.ok(metrics['adcLength'+n].value<24)
      }
      if(label==='fourth')assert.deepEqual(s.rangesV,[5,5,5,3.3])
      if(label==='thermal'){
        assert.equal(v.board.components[0].pads[13].net,'DQ')
        assert.match(v.selection.choices.find(c=>c.ref==='U2').reason,/U1\.D6/)
      }
      if(label==='expand')assert.equal(s.memory,'24LC256')
      if(label.startsWith('grow')){
        assert.equal(s.memory,'24LC512')
        assert.deepEqual(s.rangesV,[5,5,3.3,1.8].slice(0,s.inputs))
        assert.equal(v.changes.some(t=>t.includes('先导出历史')),label==='grow3')
      }
      if(label==='tune')assert.deepEqual(s.lockedRanges,[3])
      if(label==='combine')assert.ok(s.fan&&s.clock&&s.air&&s.light&&view.terminals.pins===106)
      if(parent){
        const old=parent.board.components
        const changed=old.filter(c=>v.board.components.find(q=>q.ref===c.ref).value!==c.value).map(c=>c.ref)
        assert.deepEqual(changed,label==='tune'?['R41','R42']:label==='pair-tuned'?['R21','R22']:label==='grow3'?['U3']:[])
        if(label==='fourth'||label.startsWith('grow'))assert.equal(v.board.components.length,old.length+4)
      }
    }
    if(compareFit){
      const sizing=v.selection.sizing
      assert.equal(v.spec.sensor,label==='probe'?'DS18B20':'DHT20')
      if(label!=='short-fan'){
        assert.equal(v.spec.memory,'24LC256')
        assert.equal(v.spec.intervalS,300)
        assert.equal(v.spec.historyHours,168)
      }
      if(label==='fitted'||label==='short-fan'){
        assert.deepEqual([v.spec.widthMm,v.spec.heightMm],[label==='fitted'?45:65,50])
        assert.ok(sizing.attempts.some(a=>a.models.includes('DS18B20')&&!a.trials.at(-1).ok))
      }
      if(label==='compact-log')assert.ok(sizing.compact&&sizing.attempts.length>1&&v.spec.widthMm*v.spec.heightMm<=2250)
      if(label==='lowest')assert.ok(sizing.costFirst&&v.spec.cpu==='c3'&&!v.spec.wifi&&v.bom.unit<complete.get('probe').bom.unit)
    }
    if(label==='greenhouse')assert.ok(v.spec.wifi&&v.spec.fan&&v.spec.inputs===2&&v.board.components.length===25&&view.terminals.pins===90)
  }
  if(panel){
    assert.equal(v.spec.controller,'panel')
    const switches=v.board.components.filter(c=>c.kind==='button').length
    assert.equal(metrics.states.value,2**switches)
    assert.ok(!files['firmware/main.py']&&files['procurement.csv']&&v.board.components.every(c=>c.source?.mpn))
    assert.equal(files['truth-table.csv'].toString().trim().split(/\r?\n/).length,2**switches+1)
    assert.equal(view.terminals.pins,2*v.board.components.length)
    assert.equal(view.terminals.nc,0)
    if(parent){
      assert.deepEqual(v.board.holes,parent.board.holes)
      assert.deepEqual(v.board.components.slice(0,parent.board.components.length).map(c=>c.pads),parent.board.components.map(c=>c.pads))
      // 明确要求锁定全部走线时，仅允许锁标识从 false 变为 true。几何、网络、端点和层仍须逐条一致。
      const retained=label==='held'?parent.board.traces.map(t=>({...t,locked:true})):parent.board.traces
      assert.deepEqual(v.board.traces.slice(0,retained.length),retained)
      if(label!=='fourth')assert.equal(v.board.traces.length,retained.length)
    }
    if(label==='fourth')assert.equal(v.board.traces.length-parent.board.traces.length,6)
    if(label==='trim')assert.deepEqual(v.board.components.filter((c,i)=>c.value!==parent.board.components[i].value).map(c=>c.ref),['R4','D4'])
    if(label==='held')assert.ok(v.board.traces.every(t=>t.locked))
    if(label==='ten')assert.equal(metrics.states.value,1024)
  }
  if(analog){
    assert.equal(v.spec.controller,'lm393')
    assert.ok(files['procurement.csv']&&v.board.components.every(c=>c.source?.mpn))
    assert.equal(view.terminals.pins,38)
    assert.equal(view.terminals.nets,['dark','cold'].includes(v.spec.trigger)?8:9)
    assert.ok(!files['firmware/main.py']&&metrics.sinkMa.value<4&&metrics.band.value>=32)
    if(parent){
      assert.deepEqual(v.board.traces,parent.board.traces)
      assert.deepEqual(v.board.components.map(c=>c.pads),parent.board.components.map(c=>c.pads))
      assert.equal(v.copper.source,'identical-geometry')
      assert.equal(v.files['BOM.csv']===parent.files['BOM.csv'],label==='dusk-fixed')
    }
  }
  if(onlySizing){
    const {widthMm,heightMm}=v.spec
    const {trials,compact,fixedWidth}=v.selection.sizing
    assert.deepEqual(trials.at(-1),{widthMm,heightMm,ok:true})
    assert.ok(trials.slice(0,-1).every(t=>!t.ok&&t.reason))
    if(label==='gauge')assert.ok(!compact&&widthMm*heightMm>50*35)
    else assert.ok(compact&&widthMm*heightMm<50*35)
    if(label==='fixed-width')assert.ok(fixedWidth&&trials.every(t=>t.widthMm===40))
  }
  if(label==='slower'){
    assert.deepEqual(parent.board.traces,v.board.traces)
    assert.deepEqual(parent.board.components.map(c=>c.pads),v.board.components.map(c=>c.pads))
    assert.ok(Math.abs(metrics.nominalHz.value-1)<=.03)
    assert.equal(v.copper.source,'identical-geometry')
  }
  if(label==='hold')assert.ok(v.spec.button&&parent.board.traces.every(t=>v.board.traces.some(n=>n.id===t.id)))
  if(label==='freeze')assert.ok(v.board.traces.every(t=>t.locked)&&v.board.components.filter(c=>['R2','R3','C1'].includes(c.ref)).every(c=>c.locked))
  if(label==='budget')assert.ok(v.bom.unit<=6.1&&v.board.components.some(c=>c.ref==='C1'&&c.value==='220nF'))
  if(label==='retune'){
    assert.deepEqual(v.board,parent.board)
    assert.equal(v.spec.alarmC,32)
    assert.equal(v.spec.alarmStrict,true)
    assert.notEqual(v.files['firmware/main.py'],parent.files['firmware/main.py'])
    for(const f of Object.keys(v.files).filter(n=>n.startsWith('WishPCB/')||n==='BOM.csv'))assert.equal(v.files[f],parent.files[f])
  }
  if(label==='bus')assert.equal(v.board.components.find(c=>c.value==='MPU6050').address,'0x69')
  if(label==='pullups'){
    assert.equal(v.spec.pullups,true)
    assert.deepEqual(v.board.components.slice(0,parent.board.components.length),parent.board.components)
    assert.deepEqual(v.board.traces.slice(0,parent.board.traces.length),parent.board.traces)
    assert.equal(v.board.traces.length,parent.board.traces.length+6)
    assert.equal(v.delta,.19)
  }
  if(label==='restore'){
    const original=complete.get('base')
    assert.deepEqual(v.board,original.board)
    assert.deepEqual(v.bom,original.bom)
    for(const [f,digest] of Object.entries(original.files))
      if(f!=='report.md'&&f!=='selection.json')assert.equal(v.files[f],digest,f)
  }
  if(v.spec.thermometer)assert.ok(files['firmware/main.py'].includes('"ONEWIRE":'+(v.spec.controller==='xiao'?4:1)))
  const {proof,zipped}=await verify(v)
  const {plane,legend}=proof.manufacturing
  const zip=label+'.zip'
  await save(join(folder,zip),zipped)
  const nets=[...new Set(v.board.components.flatMap(c=>c.pads.map(p=>p.net)).filter(Boolean))]
  rows.push({label,prompt,id:v.id,parent:v.parent,title:v.title,unit:v.bom.unit,parts:v.board.components.length,nets,
    pins:proof.pinCount,segments:proof.traceSegments,erc:proof.ercCount,drc:proof.drcCount,plane,legend,
    ...(spi?{cpu:v.spec.cpu,externalAdc:!!v.spec.externalAdc,spiClockMm:metrics.clockTrace?.value??null}:{}),
    ...(wired?{rsPart:v.spec.rsPart??null,station:v.spec.station??null,baud:v.spec.baud??null,
      framing:v.spec.framing??null,termination:v.spec.termination??null,line:[metrics.rsA?.value,metrics.rsB?.value],
      branch:metrics.rsTerm?.value??null,rail:metrics.rail.value}:{}),
    ...(mixed||wired?{cpu:v.spec.cpu,externalAdc:!!v.spec.externalAdc,signals:v.spec.signals??null}:{}),
    ...(channels||spi||mixed||wired?{inputs:v.spec.inputs,rangesV:v.spec.rangesV??null,rangeV:v.spec.rangeV??null,routes:v.board.traces.length}:{}),
    ...(compareFit?{sensor:v.spec.sensor,cpu:v.spec.cpu,layouts:v.selection.sizing.attempts?.length??1}:{}),
    ...(onlySizing||compareFit||channels||spi||mixed||wired?{widthMm:v.spec.widthMm,heightMm:v.spec.heightMm,trials:v.selection.sizing.trials.length}:{}),
    version:proof.version,checkedAt:proof.checkedAt,sha256:sha(zipped),zip})
  console.log(label,v.id,'ERC',proof.ercCount,'DRC',proof.drcCount,'GND',plane.groundPads,'热焊',plane.thermalSpokes,'最小丝印间距',legend.minMaskGapMm)
  complete.set(label,v)
}
await save(join(folder,'index.json'),json({source:responses?'host':'local',
  ...(responses?{hostModelDeclared:model.slice(13),responses}:{}),cases:rows}))
await save(join(folder,'README.md'),['# 愿板 · 多场景实机复验','',
  (responses?'使用宿主模型提取意图，型号由调用者声明。':'使用本地规则解析中文需求。')+
  '逐板在嘉立创 EDA 专业版生成地铜、复查 ERC 和 DRC，再解析光绘、钻孔、网表和物料。仅验证了软件和导出文件，未装配上电。金额为样例估算。','',
  '| 工程包 | 本次输入 | 位号 | 网络 | 接地孔 | 热焊线 | ERC / DRC | 单板估算 |',
  '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...rows.map(r=>r.rejected?'| 锁定冲突 | '+r.prompt+' | 拒绝 | 保留父版 | — | — | — | — |':
    '| ['+r.label+']('+r.zip+') | '+r.prompt+' | '+r.parts+' | '+r.nets.length+' | '+r.plane.groundPads+' | '+r.plane.thermalSpokes+
    ' | '+r.erc+' / '+r.drc+' | ¥'+r.unit.toFixed(2)+' |'),
  '','每个压缩包包含可编辑的 WishPCB/WishPCB.eprj3 和配套目录。请在副本中修改。使用 100% 打印 fit-check.pdf 并测量标尺。制造资料以 native/gerber.zip 为准。',''].join('\n'))
const rejected=rows.filter(r=>r.rejected).length
console.log('完成 '+complete.size+' 份实机复验'+(onlyBus?'和一次上拉撤销比对。':onlySizing||compareFit?'及板框试排复算。':
  rejected?'和 '+rejected+' 次冲突拦截。':'。'),name)
