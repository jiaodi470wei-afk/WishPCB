'use strict'
// Shared by the workbench and the self-contained, verified ZIP. The offline
// copy uses only relative files, with no server, network or module loader.
;(async function(){
  const $=id=>document.getElementById(id)
  const esc=s=>String(s??'').replace(/["&'<>]/g,c=>'&#'+c.charCodeAt(0)+';')
  const money=x=>Number.isFinite(x)?'¥'+x.toFixed(2):'—'
  const tag=(name,body,cls='')=>'<'+name+(cls?' class="'+cls+'"':'')+'>'+body+'</'+name+'>'
  const link=(url,name,cls='')=>'<a href="'+esc(url)+'" class="'+cls+'">'+esc(name)+'</a>'
  const doc=(url,name)=>'<a href="'+esc(url)+'" rel="noopener" target="_blank">'+esc(name)+' ↗</a>'
  const groupTitle=s=>tag('h3',esc(s))
  const active=document.querySelector('main')
  const template=$('examples').content.textContent.trim()
  const offline=!!template
  let rows,groups,cardData,draw,channels,sequence=0
  const blobs=[]
  async function request(url,data){
    const r=await fetch(url,data?{method:'POST',headers:{'Content-Type':'application/json','X-WishPCB':'1'},body:JSON.stringify(data)}:{})
    const value=await r.json()
    if(!r.ok||value.error)throw Error(value.error||'本地服务不可用。')
    return value
  }
  function status(message){
    $('notice').textContent=message
    $('notice').hidden=false
    $('page').hidden=true
  }
  function imageUrl(svg){
    const blob=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}))
    blobs.push(blob)
    return blob
  }
  const sampleFor=name=>rows.find(r=>r.name===name)
  function populate(){
    const q=$('filter').value.trim().toLowerCase()
    let labels=0
    const nav=[],mobile=[]
    for(const [title,names] of groups){
      const items=names.map(sampleFor).filter(Boolean).filter(e=>
        !q||[e.label,e.prompt,e.title,e.chip,title,...(e.parts??[]).flat()].join(' ').toLowerCase().includes(q))
      if(!items.length)continue
      nav.push(groupTitle(title))
      mobile.push('<optgroup label="'+esc(title)+'">')
      for(const e of items){
        const num=String(groups.flatMap(group=>group[1]).indexOf(e.name)+1).padStart(2,'0')
        nav.push('<a href="#'+e.name+'" data-id="'+e.name+'"><span class="index">'+num+'</span><div><b>'+esc(e.label)+'</b>'+
          tag('small',esc(e.chip||'本地试排'))+'</div></a>')
        mobile.push('<option value="'+e.name+'">'+esc(e.label)+' · '+esc(e.chip||'本地试排')+'</option>')
        labels++
      }
      mobile.push('</optgroup>')
    }
    $('amount').textContent=labels+' / '+rows.length
    document.querySelector('nav').innerHTML=nav.join('')||tag('p','没有匹配的实例。')
    $('mobile').innerHTML=(offline?'':'<option value="new">写我的需求</option>')+mobile.join('')
    highlight(false)
  }
  function highlight(scroll=true){
    const name=!offline&&location.hash==='#new'?'new':sampleFor(location.hash.slice(1))?.name??rows[0].name
    for(const a of document.querySelectorAll('nav a')){
      if(a.dataset.id===name){
        a.setAttribute('aria-current','page')
        if(scroll)a.scrollIntoView({block:'nearest'})
      }else a.removeAttribute('aria-current')
    }
    $('mobile').value=name
  }
  function overview(e){
    const data=[
      ['架构与封装',e.architecture+' · '+e.package],['主频',e.clock+' MHz'],
      ['Flash / SRAM',e.flash+' / '+e.ram+' KB'],['输入 / 逻辑',e.input+' V / '+e.logic+' V'],
      ['器件 / 焊盘',e.count+' / '+e.pins],['铜线 / 过孔',e.traces+' / '+e.vias],
      ...(e.routing?[['线长 / 转角',e.routing.length+' mm / '+e.routing.bends+' 处'],['接地 / 其他过孔',e.routing.returns+' / '+(e.vias-e.routing.returns)]]:[]),
      ...(e.log?[['记录 / 容量',e.log.records+' / '+e.log.slots+' 条'],['保存间隔',e.log.seconds+' 秒']]:[]),
      ...(e.cycle?[['读数间隔',e.cycle+' 秒']]:[]),
      ['单板物料估算',money(e.unit)]
    ]
    const p=e.proof
    const proof=p?tag('div',tag('b','ERC '+p.erc+'　DRC '+p.drc+'　地铜 '+p.regions+' 区')+
      '嘉立创专业版已核对网表、板框、焊盘和制造文件。'+esc(p.segments)+' 段走线，'+esc(p.groundVias)+' 个地过孔。','proof'):
      tag('div',tag('b',e.id?'尚待原生检查':'本地试排')+(e.id?'请在工作台复验此版本。':'已完成本地布线与设计检查。生成并复验后才有原生制造文件。'),'proof trial')
    const docs=e.files?.map(([name,url])=>doc(url,name)).join('')||''
    return tag('div',tag('span','自动选用的主控','cap')+tag('h2',esc(e.chip))+
      tag('dl',data.map(([a,b])=>tag('div',tag('dt',a)+tag('dd',esc(b)))).join(''))+proof+tag('div',docs,'doclinks'),'card device')
  }
  function comparison(e){
    const labels={selected:'已选',eligible:'备选',rejected:'排除'}
    function table(cols,rows){
      return tag('div',tag('table',tag('thead',tag('tr',cols.map(c=>tag('th',c)).join('')))+
        tag('tbody',rows.map(([state,...cells])=>tag('tr',tag('td',labels[state])+cells.map(c=>tag('td',esc(c))).join(''),state==='selected'?'picked':'')).join(''))),'scroll')
    }
    const sorted=rows=>rows.sort(([a],[b])=>Object.keys(labels).indexOf(a)-Object.keys(labels).indexOf(b))
    const mcu=sorted(e.candidates.map(p=>[p.state,p.model,p.flashKB+' / '+p.ramKB,money(p.unit),(p.expander?'含 PWM 扩展。':'')+p.reason]))
    let cpu=tag('section',tag('h2','主控怎么选')+tag('p',esc(e.modelNote))+
      table(['结果','主控','Flash / RAM · KB','整板估价','判断依据'],mcu)+tag('p','备选通过资源和布局筛选。价格为样例估算，不含制板、贴装及运费。'))
    if(e.accelerometers){
      const acc=sorted(e.accelerometers.map(p=>[p.selected?'selected':p.eligible?'eligible':'rejected',p.mpn,p.lcsc,money(p.unit),p.estimate==null?'—':money(p.estimate),p.reason]))
      cpu+=tag('section',tag('h2','三轴加速度计怎么选')+table(['结果','器件','立创编号','单颗估价','整板估价','判断依据'],acc)+
        tag('p','两款均为 LGA-14，地址 0x53。限静态或缓慢变化的倾角，测量精度需在实物上标定。'))
    }
    if(e.drivers){
      const rows=sorted(e.drivers.map(d=>[d.selected?'selected':d.eligible?'eligible':'rejected',d.model,d.pkg,d.rated+' / '+d.stall+' mA',money(d.unit),d.reason]))
      cpu+=tag('section',tag('h2','电机驱动怎么选')+table(['结果','器件','封装','额定 / 堵转上限','整板估价','判断依据'],rows)+
        tag('p','这里使用本电路的每轴设计筛选上限，需按实际散热条件复核。程序默认只读，未做实物验证。'))
    }
    if(!e.climate)return cpu
    const sensors=sorted(e.climate.map(p=>[p.selected?'selected':p.eligible?'eligible':'rejected',p.model,p.mount==='smd'?'贴片':'直插',
      money(p.unit),p.reason||'典型 ±'+p.rh+' %RH / ±'+p.temp+' °C，读取间隔至少 '+p.period+' 秒']))
    return cpu+tag('section',tag('h2','温湿度传感器怎么选')+table(['结果','器件','封装','单颗估价','判断依据'],sensors)+
      tag('p','精度按室温、中等湿度下的典型值比较。实际误差还受上电自热、开孔和外壳通风影响。'))
  }

function illustrations(e){
    const tabs=Object.keys(e.art).map((label,i)=>'<button type="button" aria-pressed="'+(i===0)+'">'+esc(label)+'</button>').join('')
    return tag('div',tag('div',tabs,'strip')+'<a class="frame" target="_blank" rel="noopener"><img alt="'+esc(e.title)+' 图纸"></a>'+
      tag('div','<span>点图放大</span><span>'+esc(e.width+' × '+e.height+' mm · R'+e.radius+(e.drill?' · '+(e.holes??4)+' × Ø'+e.drill+' mm':''))+'</span>','meta'),'card art')
  }
  function switchView(e,button){
    const target=$('page').querySelector('.frame'),name=button.textContent
    const url=e.art[name]
    if(typeof url==='function')e.art[name]=imageUrl(url())
    target.href=e.art[name]
    target.querySelector('img').src=e.art[name]
    target.classList.toggle('paper',name==='原理图'||name.startsWith('原生'))
    for(const b of $('page').querySelectorAll('.strip button'))b.setAttribute('aria-pressed',b===button?'true':'false')
  }
  function related(e){
    const edits=rows.filter(r=>r.parent===e.name)
    if(!e.parent&&!edits.length)return ''
    const p=sampleFor(e.parent)
    return tag('section',tag('div',tag('h2',e.parent?'从父版改了什么':'在这个设计上继续改')+
      (p?link('#'+p.name,'← '+p.label):''),'line')+
      (e.parent?tag('ul',e.changes.map(t=>tag('li',esc(t))).join('')+
        tag('li','物料估价变化 '+(e.delta>0?'+':'')+money(e.delta)+' / 块')):'')+
      (edits.length?tag('div',edits.map(r=>link('#'+r.name,r.label+' →','button')).join(''),'doclinks'):''),'diffs')
  }

function render(e){
    const saved=e.id&&e.proof
    const tagLine=tag('span',saved?'已通过原生复验':e.id?'已生成':'本地试排','badge'+(saved?'':' wait'))+
      tag('small',esc(e.chip)+'　/　'+(e.parent?'增量改版':'从需求生成')+(e.locked?'　/　'+e.locked+' 条锁线':''))
    const buttons=e.name==='new'?generateButton:(offline?'':(e.id?link('/#'+e.id,'工作台打开','button'):'')+
      link('/?example='+e.name,e.parent?'用这条改版需求':'用这条需求',saved?'button':'button main-action'))+
      (saved?link(e.download,'下载工程 ZIP ↓','button main-action'):'')
    const lead=tag('div',tag('div',tag('div',tagLine,'flag')+tag('h1',esc(e.title)))+tag('div',buttons,'actions'),'lead')
    const desc=(e.name==='new'?'':tag('p',tag('b',e.parent?'追加要求':'一句话需求')+esc(e.prompt),'ask'))+
      tag('div',(e.features??[]).map(s=>tag('span',esc(s))).join(''),'features')
    const art=tag('div',illustrations(e)+overview(e),'layout')
    const extra=e.parts.length||e.tips.length?tag('section',tag('h2','选用的外围器件')+
      tag('div',e.parts.map(([k,t])=>tag('span',tag('b',esc(k))+esc(t))).join(''),'tags')+
      (e.tips.length?tag('div',e.tips.map(([k,t])=>tag('div',groupTitle(k)+tag('p',esc(t)))).join(''),'tips'):'')):''
    const guide=tag('section',tag('h2','接口与上电前检查')+
      tag('div',e.ports.map(([k,l,s])=>tag('div',groupTitle(k+' · '+l)+tag('p',esc(s.join('　'))))).join(''),'tips')+
      (e.drive?tag('p','J14 接 '+esc(e.drive.motorV)+' V 独立限流电源，与控制共地。J13 只接常闭干接点。上电前核对接线并先断开电机。'):'')+
      tag('p','按 1 脚起列出。'+(e.usb?'J1 使用 USB-B 数据线供电，禁止排针反供':'J1 接稳压 '+e.input+' V')+'，逻辑电平为 '+e.logic+' V。先核对极性与下载器接线，断开外部负载，再限流上电。')+
      tag('p',(e.proof?'':'生成并通过原生复验后，')+'解压工程包，在嘉立创 EDA 专业版的本地工程模式打开 WishPCB/WishPCB.eprj3。自检见 firmware/BUILD.md。原生光绘包在 native/gerber.zip。'))
    const footer=tag('footer','本地生成，尚未实物验证。请先复核料号、引脚方向、尺寸与供电。'+
      (e.proof?' 嘉立创 EDA '+esc(e.proof.version)+' · '+esc(e.id):'')+(e.sha256?'<br>ZIP SHA-256 '+esc(e.sha256):''))
    $('page').innerHTML=lead+desc+art+related(e)+extra+comparison(e)+guide+footer
    displayArt(e)
  }

  function drawings(v){
    return {
      PCB:()=>draw.pcb(v.board,'all','',null,'',v.view),
      原理图:()=>draw.schematic(v.board,'','',v.view),
      ...(v.board.stackup?(v.view?.plane?.length?{
        'L2 地铜':()=>draw.pcb(v.board,'ground','',null,'GND',v.view),
        'L3 电源':()=>draw.pcb(v.board,'power','',null,v.board.stackup.layers[4].net,v.view)
      }:{'L1 顶层':()=>draw.pcb(v.board,'top','',null,'',v.view),'L4 底层':()=>draw.pcb(v.board,'bottom','',null,'',v.view)}):
        {底层地铜:()=>draw.pcb(v.board,'bottom','',null,'GND',v.view)}),
      圆角板框:()=>draw.pcb(v.board,'outline','',null,'',v.view)
    }
  }
  function displayArt(e){
    const strip=$('page').querySelector('.strip')
    strip.onclick=ev=>{if(ev.target.matches('button'))switchView(e,ev.target)}
    switchView(e,strip.firstElementChild)
    $('notice').hidden=true
    $('page').hidden=false
    document.title=e.title+' · 愿板 WishPCB'
    active.scrollTop=0
    if(window.innerWidth<=735)window.scrollTo(0,0)
  }
  const generateButton='<button type="button" class="button main-action" id="save">生成可编辑工程</button>'
  function renderOther(v){
    const b=v.board
    const e={title:v.title||'本地试排',width:b.widthMm,height:b.heightMm,radius:b.cornerRadiusMm??0,
      drill:b.holes?.[0]?.drill,holes:b.holes?.length??0,art:drawings(v)}
    const lead=tag('div',tag('h1',esc(e.title))+generateButton,'lead')
    const items=(v.selection.choices||[]).map(p=>tag('div',groupTitle((p.ref||'')+' · '+(p.model||''))+tag('p',esc(p.reason)))).join('')
    $('page').innerHTML=lead+tag('p','已完成本地试排。单板物料估算 '+money(v.bom.unit)+'，请核对以下电路与需求。','ask')+
      illustrations(e)+tag('section',tag('h2','元件与接口')+tag('p',esc(v.selection.reason))+tag('div',items,'tips'))+
      tag('footer','试排尚未写入工程，生成后可在工作台运行原生检查。')
    displayArt(e)
  }
  // The three tiles are UI shortcuts. The planner never matches a prompt
  // against this list. Clean checkouts can show the published board drawings
  // immediately, without running three routing jobs before the first wish.
  let loadTiles
  function startingPoints(){
    const intro=document.createElement('div')
    intro.id='start-here'
    intro.hidden=true
    const items=[
      ['greenhouse','温室环境记录','CH32V003F4P6'],
      ['eight','八路模拟电压','ATmega168PA-AU'],
      ['hybrid','多路采集和控制','STM32F030C8T6']
    ]
    const tiles=items.map(([name,label,chip])=>{
      const e=sampleFor(name)
      return '<article class="start-card">'+
        '<a href="#'+name+'" class="start-drawing"><img id="board-'+name+'" alt="'+esc(label)+'的双层 PCB" decoding="async"></a>'+
        tag('div',tag('div',tag('h3',esc(label))+tag('small',esc(e.chip||chip)),'line')+
          tag('p',esc(e.prompt))+
          tag('div','<button type="button" data-sample="'+name+'">改写这句话</button>'+link('#'+name,'看图纸 ↗'),'line'),'start-copy')+
        '</article>'
    }).join('')
    intro.innerHTML=tag('div',tag('h2','从一句话到一块板')+
      tag('small','可以只写用途，也可以指定电压、路数、尺寸或让愿板自动选层。'),'start-label')+
      tag('div',tiles,'start-grid')+
      tag('p','先试排再生成，已保存的版本可以继续改。需要单线供电和传输时，写明“一根线连接电脑供电并读取数据”。只有排针串口的板子需外接电平匹配的转接器。','start-note')
    $('compose').after(intro)
    loadTiles=()=>{
      loadTiles=null
      items.forEach(([name])=>loadBoard(name))
    }
    function loadBoard(name){
      const e=sampleFor(name),img=$('board-'+name)
      const fallback=()=>{img.src='/example-'+name+'.svg'}
      if(!e.id)return fallback()
      request('/api/design/'+e.id).then(v=>{
        if(v.invalid||!v.view)return fallback()
        const svg=draw.pcb(v.board,'all','',null,'',v.view)
        img.src=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}))
      }).catch(fallback)
    }
  }
  let saving=false
  function compose(){
    startingPoints()
    $('create').hidden=false
    $('create').onclick=()=>{
      if(location.hash==='#new'){
        active.scrollTop=0
        $('wish').focus()
        if(window.innerWidth<=735)window.scrollTo(0,0)
      }
    }
    $('wish').oninput=()=>{
      if(saving)return
      $('start-here').hidden=!!$('wish').value.trim()
      ++sequence
      $('page').hidden=$('notice').hidden=true
    }
    for(const sample of document.querySelectorAll('[data-sample]')){
      sample.onclick=()=>{
        if(saving)return
        $('wish').value=sample.dataset.sample==='channels'?channels:sampleFor(sample.dataset.sample).prompt
        $('wish').oninput()
        $('wish').focus()
      }
    }
    $('compose').onsubmit=async ev=>{
      ev.preventDefault()
      const prompt=$('wish').value.trim()
      if(!prompt||saving)return $('wish').focus()
      const token=++sequence
      $('start-here').hidden=true
      $('try').disabled=true
      for(const url of blobs.splice(0))URL.revokeObjectURL(url)
      status('正在本地选型、分配引脚与布线…')
      try{
        const v=await request('/api/trial',{prompt})
        if(token!==sequence)return
        if(v.spec.auto)render({name:'new',title:v.title||'试排结果',prompt,art:drawings(v),...cardData(v)})
        else renderOther(v)
        $('save').onclick=async()=>{
          if(saving||token!==sequence||prompt!==$('wish').value.trim())return
          saving=true
          $('try').disabled=$('wish').readOnly=$('save').disabled=true
          $('save').textContent='正在生成工程…'
          try{
            const result=await request('/api/design',{prompt,provider:'local'})
            if(!/^v\d+-[a-f0-9]{12}$/.test(result.id))throw Error('请在工作台历史记录中核对生成结果。')
            const path='/#'+result.id
            if(token===sequence)location.assign(path)
            else{
              const a=document.createElement('a')
              a.href=path;a.textContent='刚生成的工程 ↗';a.className='button'
              $('create').after(a)
            }
          }catch(err){
            if(token===sequence)status(err.message+' 请修改要求或重新试排。')
          }finally{
            saving=false
            $('try').disabled=$('wish').readOnly=false
          }
        }
      }catch(err){
        if(token===sequence)status(err.message)
      }finally{if(!saving)$('try').disabled=false}
    }
  }

  async function show(){
    const item=sampleFor(location.hash.slice(1))??rows[0]
    const token=++sequence
    highlight()
    for(const url of blobs.splice(0))URL.revokeObjectURL(url)
    const own=!offline&&location.hash==='#new'
    $('compose').hidden=!own
    if(!offline)$('start-here').hidden=!own||!!$('wish').value.trim()
    if(own){
      loadTiles?.()
      $('page').hidden=$('notice').hidden=true
      document.title='写我的需求 · 愿板 WishPCB'
      active.scrollTop=0
      $('wish').focus()
      return
    }
    if(offline)return render(item)
    status(item.id?'正在读取完整工程与制造核对记录…':'正在本地分配引脚和试排走线…')
    try{
      const v=item.id?await request('/api/design/'+item.id):await request('/api/trial',{sample:item.name})
      if(token!==sequence)return
      if(v.invalid)throw Error(v.invalid)
      const info=cardData(v)
      const id=item.id,api=kind=>'/api/'+kind+'/'+id
      item.chip=info.chip
      item.parts=info.parts
      const art=drawings(v)
      const files=id?[['网络与接线',api('guide')],['装配图',api('fit-pdf')],['备料表',api('procurement')],['固件',api('firmware')]]:[]
      if(info.proof){
        art['原生 PCB']=api('pcb')
        art['原生原理图']=api('schematic')
        files.unshift(['原理图 PDF',api('schematic-pdf')])
      }
      populate()
      render({...item,...info,download:api('zip'),files,art})
    }catch(e){
      if(token!==sequence)return
      status(e.message)
      const a=document.createElement('a')
      a.href='/?example='+item.name;a.textContent='在工作台查看需求 ↗'
      $('notice').append(a)
    }
  }
  try{
    if(offline){
      const data=JSON.parse(template)
      rows=data.rows;groups=data.groups
      $('home').href='#'+rows[0].name
      $('work').hidden=true
    }else{
      const [shared,board,list,hub]=await Promise.all([import('./examples.js'),import('./board.js'),request('/api/list'),import('./hub.js')])
      channels=hub.hubChips[1][1]
      groups=shared.groups
      cardData=shared.cardData
      draw=board
      rows=shared.localVersions(list.versions).map(e=>{
        const v=list.versions.find(v=>v.id===e.id)
        return {...e,title:shared.cardTitle(e.name),chip:v?.spec.mcu,parts:v?.parts}
      })
    }
    if(!offline)compose()
    $('filter').oninput=populate
    $('mobile').onchange=()=>{location.hash=$('mobile').value}
    populate()
    window.addEventListener('hashchange',show)
    await show()
  }catch(e){status('实例载入失败。'+e.message)}
})()
