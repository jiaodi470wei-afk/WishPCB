const $=id=>document.getElementById(id)
const put=(tag,parent,text,cls)=>{
  const e=document.createElement(tag)
  if(text!=null)e.textContent=text
  if(cls)e.className=cls
  parent.append(e)
  return e
}
const label=(id,text)=>{$(id).textContent=text}
document.title=data.id+' · 首板上下电检查'
label('version',data.id)
label('info',data.mcu+'　·　'+data.w+' × '+data.h+' mm　·　配置码 '+data.profile)
label('verified','IPC 回读　'+data.pads.length+' 个焊盘')
label('sourceHash','本版 IPC 文件 SHA-256　'+data.hash)
const board=$('board'),buttons=new Map(),details=new Map()
const svg=(name,attrs,parent=board)=>{
  const node=document.createElementNS('http://www.w3.org/2000/svg',name)
  for(const [k,v]of Object.entries(attrs))node.setAttribute(k,String(v))
  parent.append(node)
  return node
}
const rect=(x,y,width,height,rx,fill)=>svg('rect',{x,y,width,height,rx,fill})
const disk=(x,y,r,fill,parent)=>svg('circle',{cx:x,cy:y,r,fill},parent)
const line=(x1,y1,x2,y2,stroke,weight,parent)=>svg('line',{x1,y1,x2,y2,stroke,'stroke-width':weight},parent)
board.setAttribute('viewBox',[-4,-2,data.w+10,data.h+4].join(' '))
rect(0,0,data.w,data.h,data.radius,'#0b6054')
for(const [x,y,w,h,id] of data.shapes){
  const fill=id==='J1'?'#9cbdbf':id.startsWith('J')?'#153c40':/^(U|SW)/.test(id)?'#162c32':'#254946'
  rect(x,y,w,h,Math.min(.35,h/4),fill)
  if(/^(J|U|SW)/.test(id)&&w>4&&h>=2.5){
    const baseline=id==='J1'?y+h/2+.55:y-.7
    svg('text',{x:x+w/2,y:baseline,fill:id==='J1'?'#042727':'#ddf6e5','font-family':'Consolas,monospace',
      'font-size':1.54,'text-anchor':'middle','font-weight':'bold'}).textContent=id
  }
}
for(const [x,y,d]of data.holes)disk(x,y,d/2,'#eef5f1')
for(const [x,ay,w,h,d]of data.pads){
  const y=data.h-ay
  if(d){
    disk(x,y,w/2,'#e7c37d')
    disk(x,y,d/2,'#102e33')
  }else rect(x-w/2,y-h/2,w,h,.08,'#a9c8bd')
}
const mark=svg('g',{id:'selectedProbe'})
function choose(ref){
  const p=data.probes[ref],x=p.at[0],y=data.h-p.at[1]
  mark.replaceChildren()
  const dir=x>data.w/2?-1:1,dy=y>data.h/2?-1:1
  const left=x+dir*22-11,top=y+dy*15-3.35
  line(x,y,x+dir*15,y+dy*15,'#ffd16d',.34,mark)
  const ring=disk(x,y,2.25,'#e7c73d33',mark)
  ring.setAttribute('stroke','#ffda54')
  ring.setAttribute('stroke-width','.53')
  disk(x,y,.7,'#ffed79',mark)
  svg('rect',{x:left,y:top,width:22,height:6.7,rx:1.25,fill:'#ffe299'},mark)
  svg('text',{x:left+11,y:top+4.62,fill:'#142f34','font-family':'Consolas,monospace',
    'font-size':3.52,'font-weight':'bold','text-anchor':'middle'},mark).textContent=ref
  for(const [name,btn]of buttons)btn.setAttribute('aria-pressed',String(ref===name))
  label('selected',ref+'　·　'+p.net)
  label('coords','X '+p.at[0].toFixed(3)+'　Y '+p.at[1].toFixed(3)+' mm')
  label('hint',details.get(ref))
}
function button(parent,ref,caption,description){
  const element=put('button',parent,caption)
  if(caption!==ref)put('code',element,ref)
  element.dataset.probe=ref
  element.title=description
  element.onclick=()=>choose(ref)
  details.set(ref,description)
  buttons.set(ref,element)
}
for(const [name,ref,desc]of data.core)button($('points'),ref,name,desc)
for(const port of data.ports){
  const section=put('article',$('ports'),null,'port '+port.kind)
  put('h3',section,port.title+'　'+port.jack)
  put('strong',section,port.status)
  put('p',section,port.guide)
  const chips=put('div',section,null,'chips flex')
  for(const ref of port.points){
    const hint=port.tag+' · '+port.status+'　'+(port.kind==='direct'?'仅在双方供电正常时检查。':'按实际电路和线序核对。')
    button(chips,ref,ref,hint)
  }
}
choose(data.core[0][1])
const items=new Map(),checks=new Map()
const {fields,actions}=worksheet(data.ports,data.external5V)
$('loadNote').hidden=!data.ports.some(p=>p.load||p.driver)
for(const [key,name,where,unit]of fields){
  const wrap=put('label',$(/^(rms|vcc|vod)P\d+$/.test(key)?'drivers':'readings'))
  put('span',wrap,name+' ')
  put('small',wrap,where)
  const row=put('div',wrap,null,'field')
  const field=put('input',row)
  field.id='read-'+key
  field.inputMode=key==='declared'?'numeric':'decimal'
  field.autocomplete='off'
  field.maxLength=24
  field.placeholder='待测'
  field.setAttribute('aria-label',name+' '+unit)
  field.oninput=update
  put('span',row,unit)
  if(key.startsWith('rms')){
    const toggle=put('button',wrap,'已断开','unplug')
    toggle.id='open-'+key
    toggle.type='button'
    toggle.setAttribute('aria-pressed','false')
    toggle.onclick=e=>{
      e.preventDefault()
      field.disabled=!field.disabled
      toggle.setAttribute('aria-pressed',String(field.disabled))
      toggle.textContent=field.disabled?'改为接入':'已断开'
      field.value=field.disabled?'断开':''
      update()
    }
  }
  items.set(key,field)
}
for(const [key,name,detail]of actions){
  const wrap=put('label',$('probes')),area=put('span',wrap,name)
  put('small',area,detail)
  const field=put('select',wrap)
  field.id='step-'+key
  field.setAttribute('aria-label',name)
  for(const [value,desc]of [['','待测'],['ok','已核对'],['fail','异常']])put('option',field,desc).value=value
  field.onchange=update
  checks.set(key,field)
}
const values=group=>Object.fromEntries([...group].map(([k,e])=>[k,e.value]))
function update(){
  const status=screen(values(items),values(checks),data.ports,data.external5V)
  for(const e of checks.values())e.dataset.result=e.value
  label('budget',status.limit==null?'请在主机读取 USB 配置描述符。':'配置声明 '+status.limit+' mA。实际可用电流还受主机分配限制。')
  if(status.heat){
    const {watts,tj}=status.heat
    label('heat',tj==null?'等待稳压器压差、3V3 负载和环境温度读数。':'U2 损耗约 '+watts.toFixed(3)+' W，估算结温 '+tj.toFixed(1)+' ℃。实际温升须另测。')
  }
  const total=fields.length+checks.size
  $('dissipation').replaceChildren()
  for(const entry of status.thermal)put('p',$('dissipation'),entry.detail)
  label('count','已记录 '+(Object.keys(status.readings).length+[...checks.values()].filter(s=>s.value).length)+' / '+total)
  $('result').dataset.kind=status.issues.length?'fail':status.review.length?'review':'unset'
  label('state',status.state)
  $('messages').replaceChildren()
  for(const message of [...status.issues,...status.review])put('li',$('messages'),message)
  label('note',status.missing.length?'尚有 '+status.missing.length+' 项待测。':'以上仅按填写数据筛查。')
  return status
}
update()
$('print').onclick=()=>window.print()
$('download').onclick=()=>{
  const status=update()
  const table=[['工程','配置码','项目','测点或工况','单位','读数或结论'],
    ...fields.map(([key,name,where,unit])=>[data.id,data.profile,name,where,unit,
      status.readings[key]??(items.get(key).value.trim()?'输入无效':'待测')]),
    ...actions.map(([key,name,detail])=>[data.id,data.profile,name,detail,'',status.steps[key]]),
    ...(status.heat?[['U2 估算损耗','W',status.heat.watts],['U2 估算结温','℃',status.heat.tj]].map(([title,unit,value])=>
      [data.id,data.profile,title,'按 184 ℃/W 估算',unit,value==null?'待测':+value.toFixed(3)]):[]),
    ...status.thermal.map(p=>[data.id,data.profile,p.tag+' '+p.ref+' 功率估算','按阻值下偏 1% 初算','mW',+(p.power*1000).toFixed(2)]),
    ...data.ports.map(p=>[data.id,data.profile,p.title,p.jack,p.status,p.guide]),
    ...Object.values(data.probes).map(p=>[data.id,data.profile,p.ref,p.net,'mm','X '+p.at[0]+', Y '+p.at[1]]),
    [data.id,data.profile,'筛查状态',status.state,'',[...status.issues,...status.review].join(' ')],
    [data.id,data.profile,'IPC','SHA-256','',data.hash]]
  const encode=v=>'"'+String(v).replaceAll('"','""')+'"'
  const csv='\ufeff'+table.map(row=>row.map(encode).join(',')).join('\r\n')+'\r\n'
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
  a.download='WishPCB-'+data.id+'-power.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
