// 图纸分行连续显示触点路径。由实际焊盘生成串、并联分支和端点，不用需求文字替代连接。
export function panelSheet(board,{put,connect,pen,frame,text,earth,ink,muted,accent}){
  const lanes=board.components.filter(c=>c.kind==='led').map(led=>{
    const keys=board.components.filter(c=>c.kind==='button'&&c.lane===led.lane)
    const parallel=keys.length>1&&keys.every(c=>c.pads[1].net==='5V')
    return {led,keys,parallel,height:parallel?170+(keys.length-1)*70:keys.length?170:130}
  })
  const top=lanes.reduce((a,r)=>a+r.height,255)
  frame(0,top,1040,0,true)
  pen([[0,top-65],[1040,top-65]],ink,1.15)
  text(24,top-32,'WISHPCB',23,accent,true)
  pen([[164,top-48],[164,top-16]])
  text(185,top-32,'按键指示板    /    '+lanes.length+' 路',19,ink,true)
  text(1013,top-32,'SWITCH LOGIC     /     DC 5V',13,muted,true,'RIGHT_MIDDLE')
  text(24,24,board.widthMm+' × '+board.heightMm+' mm     /     2 LAYERS     /     THT',11,muted)
  text(393,24,'LED 1 脚 K 接地，2 脚 A 经电阻接入',11,muted)
  text(1014,24,'SHEET   01 / 01',11,muted,true,'RIGHT_MIDDLE')
  const p=top-135
  put('C1',225,p)
  put('J1',390,p)
  connect('J1.1',[['J1.1',[290,p+10],[290,p+40],'C1.1']],[248,p+40])
  connect('J1.2',[['J1.2',[290,p-10],[290,p-40],'C1.2'],[[290,p-40],[290,p-50]]],[254,p-40])
  earth(290,p-50)
  text(24,p+13,'电源输入',15,ink,true)
  text(24,p-14,'J1    /    DC 5 V',12,accent,true)
  pen([[470,p+50],[470,p-50]])
  text(498,p+28,'J1 的 1 脚接稳压 5 V，2 脚接地。无反接保护。',13,ink,true)
  text(498,p,'SW 为常开触点。串联需全部按下，并联按下任意一个即可。',12,muted)
  text(498,p-27,'每颗灯单独限流。按键支路另接 4.3 kΩ 下拉电阻。',12,muted)
  let row=top-205
  for(const {led,keys,parallel,height} of lanes){
    pen([[0,row],[1040,row]])
    const i=led.lane,count=keys.length,n=String(i).padStart(2,'0')
    const y=row-65,drop=y-65
    const name=({RED:'红灯',YELLOW:'黄灯',GREEN:'绿灯'})[led.value]
    const mode=!count?'常亮':count===1?'按下点亮':parallel?'任选一键':'同时按下'
    text(24,y+15,n,16,accent,true)
    pen([[55,y+6],[55,y+24]],accent,1.6)
    text(67,y+15,name,15,ink,true)
    text(24,y-13,mode,13,muted)
    if(count>1)text(24,y-40,parallel?'OR   /   并联':'AND   /   串联',11,accent,true)
    pen([[145,row-20],[145,row-height+20]])
    const r='R'+i,load='R'+(i+10),d=led.ref
    put(r,765,y)
    put(d,905,y)
    connect(r+'.2',[[r+'.2',d+'.2']],[835,y])
    const gnd=[[d+'.1',[985,y],[985,count?drop:y-30]]]
    if(count){
      put(load,765,drop)
      gnd.push([load+'.2',[985,drop]],[[985,drop],[985,drop-14]])
    }
    connect(d+'.1',gnd,[967,y])
    earth(985,count?drop-15:y-30)
    if(!count){
      connect(r+'.1',[[r+'.1',[180,y]]],[183,y,'LEFT_BOTTOM'])
    }else{
      const junction=[640,y],gate=[[junction,r+'.1'],[junction,[640,drop],load+'.1']]
      if(parallel){
        const supply=[[[180,y],[275,y]]]
        gate.push([[515,y],junction])
        for(const [j,c] of keys.entries()){
          const h=y-70*j
          put(c.ref,390,h)
          supply.push([[275,h],c.ref+'.2'])
          gate.push([c.ref+'.1',[515,h]])
          if(j){
            supply.push([[275,h+70],[275,h]])
            gate.push([[515,h+70],[515,h]])
          }
        }
        connect(keys[0].ref+'.2',supply,[183,y,'LEFT_BOTTOM'])
        text(707,drop-26,'释放下拉',10,muted)
      }else{
        for(const [j,c] of keys.entries()){
          const x=count===1?390:count===2?300+j*190:255+j*160
          put(c.ref,x,y)
          if(j===0)connect(c.ref+'.2',[[[180,y],c.ref+'.2']],[183,y,'LEFT_BOTTOM'])
          else connect(c.ref+'.2',[[keys[j-1].ref+'.1',c.ref+'.2']],[x-(count===2?95:80),y])
        }
        gate.push([keys.at(-1).ref+'.1',junction])
      }
      connect(r+'.1',gate,[677,y])
    }
    row-=height
  }
  pen([[0,row],[1040,row]],ink,1.1)
}
