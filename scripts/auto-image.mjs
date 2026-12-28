// Package one verified design. No programmer or device access.
// Surface programs implement live I/O and optional scene storage.
// Enabling environmental logging always requires a separate command.
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {mkdir,writeFile,readFile}from 'node:fs/promises'
import assert from 'node:assert/strict'
import {compile} from './auto-firmware.mjs'
import {readFiles,loadDesign} from '../src/store.mjs'
import {nativeReport} from '../src/bundle.mjs'
import {releaseFiles} from '../src/hub/release.mjs'
import {hubProfile} from '../src/hub/firmware.mjs'
import {meterProfile} from '../src/rail/firmware.mjs'
import {profileFor} from '../src/capture/firmware.mjs'
import {archive} from '../src/zip.mjs'

const sha=data=>createHash('sha256').update(data).digest('hex')

export const selfTest=v=>packageImage(v,false)
export const buildForWorkspace=(v,dir)=>packageImage(v,false,dir)
export const recorder=v=>packageImage(v,true)

async function packageImage(v,record,dir){
  const a=v.spec.accessories
  if(record)assert.ok(v.spec.auto&&a?.records&&!v.spec.parameters&&!v.spec.expander,
    '此板不具备独立的环境记录存储，不能生成记录版。')
  const proof=await nativeReport(v,dir)
  assert.ok(v.spec.auto&&proof?.ok&&proof.manufacturing?.ok,'固件包仅用于已完成原生复验的自动选型工程。')
  const files=releaseFiles(v,await readFiles(v,dir))
  const {artifact:{file,payload},compiler,mcu,sourceSha256,builds}=await compile(v,files,{image:true,record})
  const [build]=builds
  assert.ok(builds.length===1&&build.mode===(record?'record':'default'))
  const name=v.id+'-'+mcu+'-'+(record?'record-':'')+file
  const port=v.spec.stm32?'SWD':v.spec.controller==='avr'?'ISP':'WCH SWIO'
  const manifest={project:v.id,mcu,port,compiler,file:name,supply:v.spec.inputV,logic:v.spec.logicV,sourceSha256,
    gerberSha256:proof.manufacturing.hashes['gerber.zip'],pinoutSha256:sha(files['pinout.csv']),
    fileSha256:sha(payload),...build,
    ...(v.spec.hub?{hub:hubProfile(v.spec),channelMapSha256:sha(files['channel-map.csv']),viewerSha256:sha(files['firmware/link.html'])}:{}),
    ...(v.spec.meter?{meter:meterProfile(v.spec),channelMapSha256:sha(files['channel-map.csv']),viewerSha256:sha(files['firmware/rail.html']),...(v.spec.meter.record?{writes:'U4 on trigger'}:{})}:{}),
    ...(v.spec.capture?{capture:{...profileFor(v.spec),ring:v.spec.capture.ring},channelMapSha256:sha(files['channel-map.csv']),viewerSha256:sha(files['firmware/logic.html'])}:{}),...(record?{writes:'U4',intervalS:a.intervalS,slots:a.slots,defines:['ENABLE_LOG=1']}:{})}
  const notes=[
    '# 愿板 · '+mcu+(record?' 环境记录版（启用 U4 循环写入）':v.spec.hub?' 通信调试台固件':v.spec.meter?' 功耗测量固件':v.spec.capture?' 时序采样固件':v.spec.surface?' 操作与测试固件':' 上电自检'),'',
    '仅适用于工程 '+v.id+'。请逐项核对实物、接口电平和 pinout.csv。下载器使用 '+port+'。程序未经实物验证。','',
    (record?'本包只开启 ENABLE_LOG=1。烧录运行后会写入 U4，满片后覆盖最老记录。请先用只读自检包检查硬件，确认 U4 专用、空白或已有备份。':'本包只含默认配置的用户程序映像。')+'核对 manifest.json 中版本、料号和 fileSha256，再阅读 BUILD.md。不要跨版本或跨主控使用。','',
    v.spec.hub?.external5V?'- 主板 J4 需稳压限流 5.00 V ±2%，逻辑 3.3 V。元件朝上，USB-B 朝右时，J4 右正左地。J1 只供通信侧，两路共地，正极不可并接。断开 USB、外设、下载器，先脱机核对线束和极性，再单独给 J4 限流上电。D5 无法防止经共地形成的反接短路。':
    '- J1 稳压 '+v.spec.inputV+' V，逻辑 '+v.spec.logicV+' V。断开外设、负载及下载器供电，检查短路和极性后独立限流上电。不同目标的引脚顺序可能不同。',
    '- 不包含擦写脚本。请先备份目标程序，核对设备和 Flash 起始地址。勿更改熔丝、选项字节或写入主控内部 EEPROM。',
    v.spec.hub?'- 打开 link.html，核对本板配置码。按 channel-map.csv 接线，仅连接低压共地台架。默认只听，请先核对线路、终端跳帽和各口电平再许可发送。':
    v.spec.meter?'- 用桌面浏览器打开 rail.html。仅共地限流正直流，右侧 IN+ 接电源正极，左侧 OUT+ 接负载正极。J10 只接参考地。'+(v.spec.meter.record?'布防后触发会写入 U4，请先备份并核对配置码。':''):
    v.spec.capture?'- 桌面浏览器打开 logic.html。输入接线参见 channel-map.csv，共地低压，先供电后接探头。'+(v.spec.capture.testHz?'J12 上电输出校验方波，不可接被测板输出。':''):
    v.spec.surface?'- 固件按通道表实际运行。'+(v.spec.surface.scenes?'长按场景键会写入 U4，请使用专用器件或先备份。':'')+(v.spec.surface.logicOutputs||v.spec.surface.analogOutputs?'上电即可能产生输出，先断开负载。':''):
    v.spec.drive?'- 只读固件保持驱动禁用，仅上报反馈、按键和许可状态。J1 只供逻辑，请断开 J14 和负载。电脑端 drive.py 默认只读，使用 115200 8N1。':
    record?'- 通电后先扫描 U4，每 '+a.intervalS+' 秒写入一次环境读数和报警位，共 '+a.slots+' 个槽。时间为相对开机秒，不包含关机时间。'+(v.spec.adc?'模拟量只实时上报，不占存储槽。':'')+'掉电时最后一次写入可能丢失，读写异常后停止记录。':
    '- 默认不写入参数或环境日志，不生成上电测试 PWM。若有串口 PWM 控制，发指令前断开负载。按需求修改时请从原工程源码重新编译。',
    '- 文件 SHA-256 为 '+manifest.fileSha256+'。AVR 的 fileSha256 对应 HEX 文本，imageSha256 对应解码后的程序字节。',''
  ].join('\n')
  const packed=archive({[name]:payload,
    ...(v.spec.hub?{'channel-map.csv':files['channel-map.csv'],'transceiver-options.csv':files['transceiver-options.csv'],'link.html':files['firmware/link.html']}:{}),
    ...(v.spec.meter?{'channel-map.csv':files['channel-map.csv'],'measurement-options.csv':files['measurement-options.csv'],'rail.html':files['firmware/rail.html']}:{}),
    ...(v.spec.capture?{'channel-map.csv':files['channel-map.csv'],'logic.html':files['firmware/logic.html']}:{}),
    ...(v.spec.surface?{'channel-map.csv':files['channel-map.csv'],...(files['firmware/console.py']?{'console.py':files['firmware/console.py']}:{})}:{}),
    ...(v.spec.drive?{'drive.py':files['firmware/drive.py']}:{}),
    ...(record?Object.fromEntries(['readlog.py','read_usb.py'].filter(f=>files['firmware/'+f]).map(f=>[f,files['firmware/'+f]])):{}),'README.md':Buffer.from(notes),
    'manifest.json':Buffer.from(JSON.stringify(manifest,null,2)+'\n'),
    'pinout.csv':files['pinout.csv'],'mcu-pins.csv':files['mcu-pins.csv'],'BUILD.md':files['firmware/BUILD.md']})
  const sha256=sha(packed)
  return {packed,manifest,sha256,filename:'WishPCB-'+v.id+'-'+mcu+(record?'-recorder-':v.spec.hub?'-link-':v.spec.meter?'-rail-':v.spec.capture?'-logic-':v.spec.surface?'-surface-':'-selftest-')+sha256.slice(0,12)+'.zip'}
}

export async function exportImages(ids,create,emit=report=>console.log(JSON.stringify(report))){
  if(!ids.length)throw new Error('请在脚本名后提供工程版本号。')
  await mkdir('artifacts',{recursive:true})
  for(const id of ids){
    const {packed,manifest,sha256,filename}=await create(await loadDesign(id))
    const file='artifacts/'+filename
    try{await writeFile(file,packed,{flag:'wx'})}
    catch(e){if(e.code!=='EEXIST'||!packed.equals(await readFile(file)))throw e}
    emit({id,file,sha256,mcu:manifest.mcu,mode:manifest.mode})
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await exportImages(process.argv.slice(2),selfTest)
