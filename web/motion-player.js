// Same self-contained player in the local workbench and the offline report.
;(()=>{
  const get=id=>document.getElementById(id)
  const {dual,samples}=JSON.parse(get('samples').textContent)
  const chart=get('chart'),ctx=chart.getContext('2d'),seek=get('seek')
  const channels=dual?[0,1]:[0],color=['#55e1bf','#ffb580']
  const sec=n=>(n/1000).toFixed(3)+' s'
  const buttons=[...document.querySelectorAll('[data-case]')]
  const names=['等待心跳','等待按键','确认脉冲','已使能']
  const reasons={2:'通信超时',5:'回路断开',7:'A 轴无反馈',8:'B 轴无反馈'}
  let rows,events,stop,end,max,switchAt,selected,playing=false,at=0,rate=1,clock=0,frame,w,h,left,right
  function draw(row){
    const px=t=>left+(right-left)*t/end
    const text=(label,x,y,align='right',ink='#aecac8')=>{
      ctx.fillStyle=ink
      ctx.font='11px Consolas, monospace'
      ctx.textAlign=align
      ctx.textBaseline='middle'
      ctx.fillText(label,x,y)
    }
    const line=(x,y,a,b,c)=>{
      ctx.lineWidth=1;ctx.strokeStyle=c
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(a,b);ctx.stroke()
    }
    const a=19,b=h*.61,c=b+26,d=h-24
    ctx.clearRect(0,0,w,h)
    ctx.fillStyle='#f6997519';ctx.fillRect(px(stop),a,right-px(stop),d-a)
    const n=w<520?4:8
    for(let i=0;i<=n;i++){
      const x=px(i*end/n)
      line(x,a,x,d,'#2a484c')
      text((end*i/1000/n).toFixed(2),x,h-8,'center')
    }
    text('s',w-1,h-8)
    for(const [isRpm,top,base,limit] of [[true,a,b,max],[false,c,d,100]]){
      const py=v=>(top+base)*.5-(base-top)*.5*v/limit
      text(isRpm?'rpm':'PWM %',left,top-11,'left')
      for(const val of [limit,0,-limit]){
        line(left,py(val),right,py(val),val?'#2a484c':'#547175')
        text(val,left-8,py(val))
      }
      for(const ref of isRpm?[true,false]:[false]){
        for(const i of channels){
          const value=r=>ref?r[1+i]:r[(isRpm?3:5)+i]/10
          ctx.strokeStyle=color[i];ctx.lineWidth=ref?1.4:2.05;ctx.lineJoin='round'
          ctx.setLineDash(ref?[5,5]:[])
          ctx.globalAlpha=ref ? .74 : 1
          ctx.beginPath()
          let previous
          for(const r of rows){
            const x=px(r[0]),y=py(value(r))
            if(previous===undefined)ctx.moveTo(x,y)
            else if(ref)ctx.lineTo(x,previous)
            ctx.lineTo(x,y);previous=y
          }
          ctx.stroke()
          ctx.globalAlpha=1;ctx.setLineDash([])
          if(!ref){
            ctx.fillStyle=color[i];ctx.beginPath();ctx.arc(px(row[0]),py(value(row)),4,0,2*Math.PI);ctx.fill()
          }
        }
      }
    }
    ctx.setLineDash([4,4])
    line(px(switchAt),a,px(switchAt),d,'#95b9b8')
    line(px(stop),a,px(stop),d,'#ffab8c')
    ctx.setLineDash([])
    const label=selected===0?'换向':selected===1?'断开':'断反馈'
    text(label,px(switchAt)-5,a-11,'right','#d2e8e5')
    text('停驱',px(stop)+3,a-11,'left','#ffb795')
    line(px(row[0]),a,px(row[0]),d,'#fffffff0')
  }

  function show(t){
    at=Math.max(0,Math.min(end,t))
    const row=rows.findLast(r=>r[0]<=at)
    const [ms,,,,,,,state,reason,go,contact,clk]=row
    seek.value=at
    get('clock').textContent=sec(ms)
    for(const i of channels){
      get('speed'+i).textContent=(row[3+i]/10).toFixed(1)
      get('cmd'+i).textContent=row[i+1]
      get('pwm'+i).textContent=(row[5+i]/10).toFixed(1)+'%'
    }
    get('state').textContent=reason?(contact&&reason===5?'待重新确认':reasons[reason]):names[state]
    get('state').classList.toggle('fault',!!reason)
    get('contact').textContent=contact?'闭合':'断开'
    get('gate').textContent='GO '+go+'　·　CLK '+clk+'　·　'+(go?'许可打开':'驱动禁用')
    const now=events.findLastIndex(e=>e[0]<=ms)
    ;[...get('events').children].forEach((btn,i)=>btn.setAttribute('aria-current',String(i===now)))
    draw(row)
  }
  function resize(){
    const scale=Math.min(devicePixelRatio||1,3)
    w=chart.clientWidth;h=chart.clientHeight
    left=w<520?36:45;right=w-24
    chart.width=Math.round(w*scale);chart.height=Math.round(h*scale)
    ctx.setTransform(scale,0,0,scale,0,0)
    show(at)
  }
  function pause(){
    playing=false
    cancelAnimationFrame(frame)
    get('play').textContent=at>=end?'重播':'播放'
  }
  function jump(t){show(t);pause()}
  function play(now){
    if(!playing)return
    show(at+Math.max(0,now-clock)*rate)
    clock=now
    if(at>=end)return pause()
    frame=requestAnimationFrame(play)
  }
  function select(k){
    pause()
    selected=k
    rows=samples[k]
    max=Math.ceil(Math.max(...rows.flatMap(r=>[Math.abs(r[1]),Math.abs(r[2]),Math.abs(r[3])/10,Math.abs(r[4])/10]))/10+.25)*10
    end=rows.at(-1)[0]
    seek.max=end
    stop=rows.find(r=>r[8])[0]
    switchAt=k===0?1880:1800
    events=[[0,'零速心跳'],[339,'确认脉冲'],[520,'给定速度']]
    if(k===0){
      const coast=rows.find(r=>r[0]>=1880&&!r[5])[0]
      const negative=rows.find(r=>r[5]<0)[0]
      events.push([1880,'请求反转'],[coast,'输出归零'],[negative,'反向输出'],[3960,'最后一帧'],[stop,'断联停驱'])
      get('title').textContent='换向先撤去输出，通信超时后停驱'
      get('explain').textContent='A 轴收到反转指令后逐步降到零，占空比保持为零约 '+(negative-coast)+' ms，等待计数静默后才反向。'+
        (dual?'B 轴继续按原指令运行。':'')+'最后一帧发出 '+(stop-3960)+' ms 后，驱动许可撤销。'
    }else if(k===1){
      events.push([1800,'触点断开'],[1880,'触点重合'],[end,'仍未重启'])
      get('title').textContent='重新闭合触点后，驱动保持禁用'
      get('explain').textContent='模拟常闭回路断开 80 ms，同时上位机退回零速心跳。锁存器模型撤销许可。接回后没有新的按键确认，GO 一直为 0。这里没有模拟真实触点抖动或传播延迟。'
    }else{
      const axis=dual?'B':'A'
      events.push([1800,axis+' 轴计数停更'],[stop,'无反馈停驱'])
      get('title').textContent=axis+' 轴反馈消失，'+(dual?'两轴一起':'控制器')+'停驱'
      get('explain').textContent='从 1.800 s 起冻结 '+axis+' 轴计数，'+(stop-1800)+' ms 后撤销许可。超时计时从最后一个有效计数开始。曲线归零仅说明控制器读不到速度。'
    }
    get('events').replaceChildren(...events.map(([time,label])=>{
      const btn=document.createElement('button'),timeLabel=document.createElement('small')
      timeLabel.textContent=sec(time);btn.append(timeLabel,label)
      btn.onclick=()=>jump(time)
      return btn
    }))
    buttons.forEach((btn,i)=>btn.setAttribute('aria-pressed',String(i===k)))
    jump(k===0?1500:k===1?2100:stop)
  }
  buttons.forEach((btn,i)=>btn.onclick=()=>select(i))
  get('play').onclick=()=>{
    if(playing)return pause()
    if(at>=end)show(0)
    playing=true
    get('play').textContent='暂停'
    clock=performance.now()
    frame=requestAnimationFrame(play)
  }
  get('rate').onclick=()=>{
    rate=rate===1 ? .5 : rate===.5 ? .25 : 1
    get('rate').textContent=rate+'×'
  }
  seek.oninput=()=>jump(+seek.value)
  chart.onclick=e=>jump((e.clientX-chart.getBoundingClientRect().left-left)/(right-left)*end)
  w=chart.clientWidth;h=chart.clientHeight;left=40;right=w-24
  select(0)
  new ResizeObserver(resize).observe(chart)
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()})
})()
