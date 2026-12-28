import {editorStackMatches,totalMm} from '../stack.mjs'
import {matchPours} from './planes.mjs'
import { matchesOutline } from '../outline.mjs'
import { componentLocked, id, segments, traceLocked } from './records.mjs'

// 此函数由 EDA 的 invoke 运行。保持自包含，工程路径只通过 __CLI__.args 传入。
export async function inspectEditor(eda, args) {
  const env = eda.sys_Environment
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  // 客户端刚启动时会先上报 ONLINE，再加载用户已有的本地运行模式。
  const modeDeadline = Date.now() + 12000
  while (!env.isHalfOfflineMode() && !env.isOfflineMode() && Date.now() < modeDeadline) await sleep(250)
  if (!env.isHalfOfflineMode() && !env.isOfflineMode()) throw new Error('本地工程接口不可用')
  if (!args.path) return await eda.sys_FileSystem.getProjectsPaths()

  const project = eda.dmt_Project
  const normalized = path => path?.replaceAll(String.fromCharCode(92), '/')
  if (args.expectedRoot !== undefined) {
    const roots = await eda.sys_FileSystem.getProjectsPaths()
    if (!Array.isArray(roots) || typeof roots[0] !== 'string' || !roots[0] ||
        normalized(roots[0]) !== normalized(args.expectedRoot)) throw new Error('本地工程目录已切换')
  }
  const matches = info => normalized(info?.uuid) === args.path
  const end = Date.now() + (args.viewOnly ? 20000 : 45000)
  let board
  let projectId
  let attempted = false
  let mismatch = false
  if (args.viewOnly && !args.sessionPathVerified) throw new Error('未确认编辑副本路径')
  while (Date.now() < end) {
    const state = await project.getReadyState()
    const info = await project.getCurrentProjectInfo()
    if (state === 'ready' && info?.uuid && info.data?.[0]?.pcb) {
      const target = await project.getProjectInfo(args.path)
      const current = await project.getProjectInfo(info.uuid)
      // 本地文件可能有两种标识。路径和内部 UUID 不同的情况下，额外要求
      // CLI 会话路径精确匹配，客户端也确认指定路径就绪且仍是当前工程。
      const identified = matches(info) || matches(current) || target?.uuid === info.uuid
      const alias = !identified && args.sessionPathVerified === true && matches(target) &&
        current?.uuid === info.uuid && /^[a-f0-9]{64}$/i.test(info.uuid) &&
        await project.waitForReady(args.path, 2000) && await project.getReadyState(args.path) === 'ready' &&
        (await project.getCurrentProjectInfo())?.uuid === info.uuid
      if (identified || alias) {
        board = info.data[0]
        projectId = info.uuid
        break
      }
      mismatch = true
    }
    if (args.viewOnly && mismatch)
      throw new Error('当前窗口已经切换工程')
    // 部分版本的 open --path 只建立会话。只在新建的空白窗口显式打开同一份副本。
    if (!attempted && !mismatch && !info?.uuid && state === 'notLoaded' && Date.now() > end - 19000) {
      const target = await project.getProjectInfo(args.path)
      if (matches(target) && !(await project.getCurrentProjectInfo())?.uuid) {
        attempted = true
        await project.openProject(target.uuid)
        await project.waitForReady(undefined, 1800)
      }
    }
    await sleep(250)
  }
  if (!board && mismatch) throw new Error('当前工程不是验证副本')
  const page = board?.schematic?.page?.[0]?.uuid
  if (!board || page !== args.sheet || board.pcb.uuid !== args.pcb) throw new Error('验证工程树未就绪')

  async function openDoc(uuid) {
    const editor = eda.dmt_EditorControl
    const tab = await editor.openDocument(uuid)
    if (!tab || !await editor.waitForDocumentReady(tab, args.viewOnly ? 16000 : 30000)) throw new Error('画布未就绪')
    return tab
  }
  if (args.viewOnly) {
    // 只展开可编辑图页。显示操作不触发检查、导出、保存或关闭窗口。
    const editor = eda.dmt_EditorControl
    const ensureCurrent = async () => {
      const info = await project.getCurrentProjectInfo()
      if (info?.uuid !== projectId || info.data?.[0]?.schematic?.page?.[0]?.uuid !== page ||
        info.data[0].pcb?.uuid !== args.pcb) throw new Error('编辑副本已切换')
    }
    for (const uuid of [page, args.pcb]) {
      await ensureCurrent()
      const tab = await openDoc(uuid)
      await ensureCurrent()
      if (!await editor.activateDocument(tab)) throw new Error('图页未激活')
      try { await editor.zoomToAllPrimitives?.(tab) } catch { /* 旧版可手动适应画布 */ }
    }
    await ensureCurrent()
    return {sheet:page,pcb:args.pcb}
  }
  async function netlist(api) {
    const file = await api.getNetlistFile('WishPCB', 'JLCEDA')
    if (!file) throw new Error('未导出网表')
    return JSON.parse(await file.text()).components
  }
  async function copper() {
    const pours=(await eda.pcb_PrimitivePour.getAll()).map(p=>[p.getState_PrimitiveId(),
      p.getState_Net(),p.getState_Layer(),p.getState_PreserveSilos()])
    const fills=(await eda.pcb_PrimitivePoured.getAll()).map(p=>[p.getState_PourPrimitiveId(),
      p.getState_Layer(),p.getState_PourFills().length])
    return {pours,fills}
  }
  if(args.rebuildOnly){
    // 只在新建的、隐藏的临时工程上执行。普通读取和用户可见副本不写入任何图元。
    const tab=await openDoc(args.pcb)
    if(!args.sessionPathVerified||!await eda.dmt_EditorControl.activateDocument(tab)||
      (await project.getCurrentProjectInfo())?.uuid!==projectId)throw new Error('未确认铺铜副本')
    const state=await copper()
    const expected=args.planes??[['GND',2]]
    if(state.pours.length!==expected.length||expected.some(([net,layer])=>!state.pours.some(r=>r[1]===net&&r[2]===layer&&r[3]===false)))
      throw new Error('铺铜网络、层别或孤岛设置不符')
    await eda.pcb_PrimitivePour.rebuildAllCopperRegions()
    // Rebuild may settle after the first document update, especially
    // on large inner pours. Require complete source and live geometry
    // from the same temporary project before leaving the session.
    const deadline=Date.now()+22000
    do{
      await sleep(350)
      if((await project.getCurrentProjectInfo())?.uuid!==projectId)throw new Error('铺铜期间验证副本已切换')
      const source=await eda.sys_FileManager.getDocumentSource()
      const rows=source.split('\n').filter(s=>s.startsWith('{"type":"POURED"'))
      if(rows.length!==expected.length)continue
      const live=await copper()
      if(!expected.every(([,layer])=>live.fills.some(([,l,n])=>l===layer&&n>0)))continue
      return {...live,...(args.planes?{records:rows,stack:await eda.pcb_Layer.getStackup()}:{record:rows[0]})}
    }while(Date.now()<deadline)
    throw new Error('专业版未能重建全部铜区')
  }
  const outputs={}
  async function capture(name,produce){
    if(!args.manufacturing)return
    try {
      const file=await produce()
      if(!file||file.size>4*1024*1024)return
      const bytes=new Uint8Array(await file.arrayBuffer())
      let data=''
      for(let i=0;i<bytes.length;i+=8192)data+=String.fromCharCode(...bytes.subarray(i,i+8192))
      outputs[name]=btoa(data)
    }catch{outputs[name]=null}
  }
  await openDoc(page)
  const stable = await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 28000 })
  if (!stable.ok) throw new Error('原理图尚未完成同步')
  const sch = await netlist(eda.sch_ManufactureData)
  const erc = await eda.sch_Drc.check(true, false, true)
  await capture('schematic.png',()=>eda.sch_ManufactureData.getPngFile('WishPCB',{width:1800}))
  await capture('schematic.pdf',()=>eda.sch_ManufactureData.getExportDocumentFile('WishPCB','PDF'))
  const tab=await openDoc(board.pcb.uuid)
  if(args.manufacturing||args.ground){
    if(!await eda.dmt_EditorControl.activateDocument(tab))throw new Error('未能激活 PCB')
  }
  const ground=args.ground?await copper():undefined
  const stack=args.multilayer?await eda.pcb_Layer.getStackup():undefined
  // 从编辑器当前打开的 PCB 回读实际板框，不能只验证本地源文件。
  const outlines=[],vias=[]
  if(args.ground||args.manufacturing){
    const source=await eda.sys_FileManager.getDocumentSource()
    for(const line of source.split('\n')){
      if(line.startsWith('{"type":"VIA"')){
        const [h,body]=line.split('||')
        vias.push([JSON.parse(h).id,JSON.parse(body.trim().replace(/\|$/,''))])
      }
      if(!line.startsWith('{"type":"POLY"'))continue
      const poly=JSON.parse(line.split('||')[1].trim().replace(/\|$/,''))
      if(poly.polyType==='BOARD_OUTLINE'||poly.layerId===11)outlines.push(poly)
    }
  }
  const pcb = await netlist(eda.pcb_ManufactureData)
  const drc = await eda.pcb_Drc.checkDetailed()
  const components = (await eda.pcb_PrimitiveComponent.getAll()).map(c => [
    c.getState_Designator(), c.getState_UniqueId(), c.getState_X(), c.getState_Y(),
    c.getState_Rotation(), c.getState_PrimitiveLock(),
  ])
  const pads = (await eda.pcb_PrimitivePad.getAll()).map(p => [
    p.getState_PrimitiveId(), p.getState_Net(), p.getState_PadNumber(), p.getState_X(), p.getState_Y(),
    p.getState_Metallization(), p.getState_Hole(), p.getState_PrimitiveLock(), p.getState_Layer(), p.getState_Pad(), p.getState_Rotation(),
  ])
  const lines = (await eda.pcb_PrimitiveLine.getAll()).filter(l => [1, 2].includes(l.getState_Layer())||l.getState_Layer()>=15&&l.getState_Layer()<=46).map(l => [
    l.getState_PrimitiveId(), l.getState_Net(), l.getState_Layer(), l.getState_StartX(),
    l.getState_StartY(), l.getState_EndX(), l.getState_EndY(), l.getState_LineWidth(), l.getState_PrimitiveLock(),
  ])
  await capture('gerber.zip',()=>eda.pcb_ManufactureData.getGerberFile('WishPCB'))
  await capture('test.ipc',()=>eda.pcb_ManufactureData.getIpcD356AFile('WishPCB'))
  await capture('pick.tsv',()=>eda.pcb_ManufactureData.getPickAndPlaceFile('WishPCB','csv','mm'))
  await capture('bom.tsv',()=>eda.pcb_ManufactureData.getBomFile('WishPCB','csv'))
  await capture('pcb.png',async()=>{
    const editor=eda.dmt_EditorControl
    await editor.zoomToAllPrimitives(tab)
    await sleep(400)
    return await editor.getCurrentRenderedAreaImage()
  })
  return { outputs, sch, pcb, erc, drc, components, pads, lines, outlines, vias, ground, stack, runtime: env.getEditorCurrentVersion() }
}

function matchesBoard(board, netlist) {
  if (!netlist || Object.keys(netlist).length !== board.components.length) return false
  return board.components.every((c, i) => {
    const uid = id('unique', c.ref)
    const { props, pinInfoMap } = netlist[uid] ?? {}
    return props?.Designator === c.ref && props['Unique ID'] === uid && props['Channel ID'] === '$1I' + (i + 1)
      && props.Device === id('device', c.ref) && props.Footprint === id('footprint', c.ref)
      && Object.keys(pinInfoMap ?? {}).length === c.pads.length
      && c.pads.every(p => pinInfoMap[p.number]?.number === String(p.number) && pinInfoMap[p.number].net === (p.net ?? ''))
  })
}

function geometry(board, raw) {
  const rows = new Map(raw.components.map(([ref, ...values]) => [ref, values]))
  const pads = new Map(raw.pads.map(([key, ...values]) => [key, values]))
  const lines = new Map(raw.lines.map(([key, ...values]) => [key, values]))
  const near = (mil, mm) => Number.isFinite(mil) && Math.abs(mil * 0.0254 - mm) <= 0.0013
  const at = (x, y, point) => near(x, point.x) && near(y, board.heightMm - point.y)
  function checkPad(key, p, plated, locked) {
    const [net, number, x, y, metal, hole, lock, layer, shape, rotation] = pads.get(key) ?? []
    if(p.smd)return net === (p.net ?? '') && number === String(p.number) && at(x,y,p)
      && metal === false && hole === null && lock === locked && layer === 1 && rotation === 0
      && shape?.[0] === 'RECT' && near(shape[1],p.width) && near(shape[2],p.height) && shape[3]===0
    return net === (p.net ?? '') && number === String(p.number ?? '') && at(x, y, p) && metal === plated
      && hole?.[0] === 'ROUND' && near(hole[1], p.drill) && lock === locked
  }
  if (raw.components.length !== board.components.length ||
    raw.pads.length !== board.components.flatMap(c => c.pads).length + board.holes.length) return false
  for (const h of board.holes) if (!checkPad(id('npth', h.id), h, false, true)) return false
  for (const c of board.components) {
    const [uid, x, y, angle, locked] = rows.get(c.ref) ?? []
    if (uid !== id('unique', c.ref) || !at(x, y, c) || angle !== 0 || locked !== componentLocked(c)) return false
    for (const p of c.pads) {
      const key = id('component', c.ref) + id(id('footprint', c.ref), String(p.number))
      if (!checkPad(key, p, true, locked)) return false
    }
  }
  const vias=new Map(raw.vias??[])
  if((raw.vias?.length??0)!==(board.vias?.length??0))return false
  for(const via of board.vias??[]){
    const v=vias.get(id('via',via.id))
    if(!v||v.netName!==via.net||v.viaType!=='NORMAL'||!at(v.centerX,v.centerY,via)
      ||!near(v.viaDiameter,via.diameter)||!near(v.holeDiameter,via.drill)||v.locked!==(via.locked??false))return false
  }
  let count = 0
  for (const { key, trace: t, x1, y1, x2, y2 } of segments(board.traces)) {
    const [net, layer, ax, ay, bx, by, width, locked] = lines.get(key) ?? []
    if (net !== t.net || layer !== (t.layer === 'top' ? 1 : 2) || !near(width, t.width)
      || !at(ax, ay, { x: x1, y: y1 }) || !at(bx, by, { x: x2, y: y2 })
      || locked !== traceLocked(t)) return false
    count++
  }
  return raw.lines.length === count
}

export function evaluateNative(board, raw) {
  const { erc, drc } = raw
  const ercCount = Array.isArray(erc) ? erc.length : null
  const drcCount = drc?.totalCount ?? null
  const netsMatch = matchesBoard(board, raw.sch) && matchesBoard(board, raw.pcb)
  const outlineMatch=board.cornerRadiusMm===undefined||matchesOutline(board,raw.outlines)
  const geometryMatch = outlineMatch && geometry(board, raw)
  const {fills=[]}=raw.ground??{}
  const groundMatch=!board.ground||matchPours(board,raw.ground)
  const stackMatch=editorStackMatches(board,raw.stack)
  const ok = stackMatch && netsMatch && geometryMatch && groundMatch && ercCount === 0 && drcCount === 0 && drc.failedItems === 0
    && drc.state === 'passed' && Array.isArray(drc.violations) && drc.violations.length === 0
  return {
    ok, ercCount, drcCount, netsMatch, geometryMatch,
    ...(board.cornerRadiusMm!==undefined?{outlineMatch}:{}),
    ...(board.ground?{groundMatch,groundFills:fills.find(f=>f[1]===(board.stackup?15:2))?.[2]??0}:{}),
    ...(board.stackup?{stackMatch,stack:stackMatch?{copperLayers:board.stackup.count,thicknessMm:totalMm(board.stackup),
      layers:raw.stack.layers.filter(l=>['copper','dielectric'].includes(l.kind)).map(l=>[l.layerId,l.layerName,+((raw.stack.unit==='mil'?.0254:1)*l.thickness).toFixed(4)]),
      powerFills:fills.find(f=>f[1]===16)?.[2]??0}:null}:{}),
    componentCount: raw.components.length, pinCount: raw.pads.filter(p => p[5] || p[8]===1).length,
    ...(board.vias?{viaCount:raw.vias?.length??0,smdCount:raw.pads.filter(p=>p[8]===1).length}:{}),
    traceSegments: raw.lines.length, drcState: drc?.state, failedItems: drc?.failedItems,
    runtime: raw.runtime, checkedAt: new Date().toISOString(),
    erc, violations: drc?.violations,
  }
}
