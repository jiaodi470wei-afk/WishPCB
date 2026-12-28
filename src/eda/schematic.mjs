import { document, id } from './records.mjs';
import { drawSheet } from './drawing.mjs';

// 原理图本地坐标按 0.01 英寸计，Y 正向朝上。引脚和导线共用同一个端点计算。
const base = { yAxisDirection: 'up', locked: false, zIndex: 1 };
const style = { fillColor: null, strokeColor: null, strokeStyle: null, strokeWidth: null, fillStyle: null };
const textStyle = {
  ...base, rotation: 0, color: null, fillColor: null, fontFamily: null, fontSize: 10,
  underline: false, italic: false, fontWeight: false, strikeout: false, align: 'LEFT_MIDDLE',
};

function attr(doc, parentId, key, value, position = {}) {
  doc.add('ATTR', id(parentId, key), {
    ...textStyle, x: null, y: null, parentId, key, value, keyVisible: false,
    valueVisible: position.x != null, ...position,
  });
}

import {hubSymbol} from '../hub/sheet.mjs'
import {meterSymbol} from '../rail/symbols.mjs'
import {captureSymbol,shuntSymbol} from '../capture/symbols.mjs'
import {surfaceSymbol,rotaryBody} from '../console/symbols.mjs'
import {driveSymbol,driveBody} from '../drive/symbols.mjs'

function pinLayout(component) {
  const n = component.pads.length;
  if(component.feature==='stm32'||component.feature==='core'){
    const symbol=(radius,top,map)=>({radius,top,pins:component.pads.map((pad,i)=>{
      const [side,y]=map(i)
      return {...pad,x:side*(radius+20),side,y}
    })})
    if(component.feature==='stm32'){
      const custom=hubSymbol(component,symbol)??meterSymbol(component,symbol)??captureSymbol(component,symbol)??surfaceSymbol(component,symbol)??driveSymbol(component,symbol)
      if(custom)return custom
    }
    if(component.feature==='core'&&component.kind==='mcu'){
      const left=component.pads.map((p,i)=>[p,i]).filter(([p])=>/^(V|GND|AVCC|AREF)/.test(p.name)||/^(SWIO|NRST|MOSI|MISO|SCK)$/.test(p.net)).map(([,i])=>i)
      const rest=component.pads.map((_,i)=>i).filter(i=>!left.includes(i))
      left.push(...rest.splice(0,n/2-left.length))
      return symbol(100,n*6.25+10,i=>[left.includes(i)?-1:1,Math.round((n/2-1)*2.5)*5-25*(left.includes(i)?left:rest).indexOf(i)])
    }
    if(component.kind==='usb-b')return symbol(40,100,i=>[1,[60,25,-5,-35,-60,-85][i]])
    if(component.kind==='usb-esd'&&n===3)return symbol(55,45,i=>[[-1,15],[-1,-15],[1,0]][i])
    if(component.kind==='usb-esd')return symbol(55,75,i=>[[1,25],[1,-35],[1,-5],[-1,-5],[-1,60],[-1,25]][i])
    if(component.kind==='usb-uart')return symbol(60,75,i=>[[-1,-5],[-1,25],[-1,-35],[1,-35],[1,60],[1,-5],[1,25],[-1,60]][i])
    if(component.kind==='load-switch')return symbol(55,58,i=>[[-1,40],[-1,-40],[-1,0],[1,-40],[1,0],[1,40]][i])
    if(component.kind==='accelerometer'){
      // Supply pins on the left, bus and unused signal pins on the right.
      // Symbol order is independent of the numbered, top-view LGA land pattern.
      const supply=[1,7,6,2,4,5,12],signals=[13,14,8,9,3,11,10]
      return symbol(65,85,i=>{
        const j=supply.indexOf(i+1)
        return j<0?[1,60-20*signals.indexOf(i+1)]:[-1,[65,45,5,-15,-35,-55,-75][j]]
      })
    }
    if(component.kind==='pwm-bank'){
      const left=[28,27,26,23,25,1,2,3,4,5,24,14]
      const right=[6,7,8,9,10,11,12,13,15,16,17,18,19,20,21,22]
      return symbol(105,200,i=>{
        const k=right.indexOf(i+1)
        return k<0?[-1,165-30*left.indexOf(i+1)]:[1,185-20*k-(k>=8?70:0)]
      })
    }
    if(component.kind==='nmos')return {...symbol(35,35,i=>[[-1,0],[1,-30],[1,30]][i]),discrete:true}
    if(component.kind==='humidity'||component.kind==='als')
      return symbol(55,60,i=>({SDA:[-1,30],SCL:[-1,-30],'3V3':[1,40],GND:[1,-40]})[component.pads[i].net])
    if(component.kind==='isp')return symbol(40,n*10+5,i=>[-1,(n-1)*10-20*i])
    if(component.kind==='mcu'){
      // Power/boot/debug on the left. GPIO groups follow port order on the right.
      const left=[1,48,24,36,9,8,23,35,47,7,44,20,5,6,2,3,4,34,37,38,39,40,41,29]
      const right=[10,11,12,13,14,15,16,17,18,19,21,22,25,26,27,28,30,31,32,33,42,43,45,46]
      return symbol(100,250,i=>left.includes(i+1)?[-1,230-left.indexOf(i+1)*20]:[1,230-right.indexOf(i+1)*20])
    }
    if(component.kind==='header')return symbol(35,n*10+5,i=>[component.ref==='J1'?1:-1,(n-1)*10-20*i])
    if(component.kind==='soic')return symbol(55,65,i=>i<4?[-1,45-i*30]:[1,(i-4)*30-45])
    if(component.kind==='ldo')return symbol(45,55,i=>[[-1,35],[-1,-35],[-1,0],[1,-35],[1,35]][i])
    if(component.kind==='crystal')return symbol(40,50,i=>[[1,25],[1,-25],[-1,25],[-1,-25]][i])
  }
  if(component.feature==='instrument'){
    // 每个逻辑符号保留实物脚号。把电源与地分置两端，给本地去耦、地址脚和上下拉留出直连空间。
    const symbol=(radius,top,map)=>({radius,top,pins:component.pads.map((pad,i)=>{
      const [side,y]=map(i)
      return {...pad,x:side*(radius+20),side,y}
    })})
    if(component.kind==='transceiver')return symbol(60,82,i=>[i<4?-1:1,[65,25,-15,-65,-65,-15,25,65][i]])
    if(component.ref==='J6')return symbol(40,80,i=>[1,65-i*65])
    if(component.ref==='J7')return symbol(40,42,i=>[-1,30-i*60])
    if(component.kind==='converter')return symbol(60,85,i=>[i<7?-1:1,[70,45,20,-5,-25,-45,-70,-50,-30,-10,20,-70,50,70][i]])
    if(component.kind==='memory')return symbol(60,75,i=>[[-1,60],[-1,20],[-1,-20],[1,-60],[1,20],[1,-20],[-1,-60],[1,60]][i])
    if(component.kind==='humidity')return symbol(55,85,i=>[-1,[70,20,-70,-20][i]])
    if(component.kind==='thermometer')return symbol(55,85,i=>[-1,[-70,0,70][i]])
    if(component.kind==='sink')return symbol(60,85,i=>[i<8?-1:1,(i<8?70-i*20:(i-8)*20-70)])
    if(component.kind==='terminal')return symbol(40,70,i=>[component.ref==='J5'?-1:1,i?-55:55])
  }
  if(component.kind==='thermometer'){
    const pins=component.pads.map(p=>({...p,x:-70,y:(+p.number-2)*80,side:-1}))
    return {pins,radius:50,top:94}
  }
  if(component.kind==='comparator'){
    const rows=[[1,45],[-1,65],[-1,25],[1,-90],[-1,-65],[-1,-25],[1,-45],[1,90]]
    const pins=component.pads.map(p=>{
      const [side,y]=rows[+p.number-1]
      return {...p,x:side*95,y,side}
    })
    return {pins,radius:75,top:105}
  }
  if(component.kind==='timer'){
    const rows=[[-1,-60],[1,0],[1,-60],[-1,20],[-1,-20],[1,30],[1,60],[-1,60]]
    const pins=component.pads.map(p=>{
      const [side,y]=rows[+p.number-1]
      return {...p,x:side*80,y,side}
    })
    return {pins,radius:60,top:76}
  }
  if (n === 2 && ['resistor', 'button', 'led', 'capacitor', 'photoresistor','thermistor','polar','schottky','diode','buzzer'].includes(component.kind)) {
    const pins = component.pads.map(pad => {
      // 正向电流从左至右，D1 的 1 脚（阴极）在右。
      const side = (pad.number === '1') === (component.kind === 'led'||component.kind==='diode'||component.flipSymbol===true) ? 1 : -1;
      return { ...pad, x: side * 40, y: 0, side };
    });
    return { pins, radius: 20, top: ['led','photoresistor','thermistor'].includes(component.kind) ? 28 : 16, discrete: true };
  }
  const dual = n > 8;
  const rows = dual ? Math.ceil(n / 2) : n;
  const radius = dual ? 80 : 40;
  const pins = component.pads.map((pad, i) => {
    const side = dual && i < rows ? 1 : -1;
    let row = dual && side < 0 ? n - 1 - i : i;
    if (dual && component.kind === 'controller') {
      // 主控两排引脚与实物顶视方向一致。
      const physicalSide = pad.x > component.x ? 1 : -1;
      row = component.pads.filter(p => p.x === pad.x && p.y < pad.y).length;
      return { ...pad, x: physicalSide * (radius + 20), y: (rows - 1) * 10 - 20 * row, side: physicalSide };
    }
    return { ...pad, x: side * (radius + 20), y: (rows - 1) * 10 - 20 * row, side };
  });
  return { pins, radius, top: 10 * rows + 5 };
}

function symbolBody(doc, { partId, kind, polarized }, { radius, top, discrete, vertical }) {
  function path(key, points, closed = false) {
    // 专业版导出原理图 PNG 时不一定绘制 closed 的最后一边，显式补上回到起点的线段。
    if(closed)points=[...points,points[0]];
    doc.add('POLY', id(partId, key), {
      ...base, ...style, partId, closed, fillColor: '', strokeWidth: 1.5,
      points: points.map(([x, y]) => vertical ? {x:['thermistor','photoresistor'].includes(kind)?-y:y,y:-x} : { x, y }),
    });
  }
  if(kind==='line-esd')shuntSymbol(path)
  else if(kind==='pot')rotaryBody(path)
  else if(discrete&&['pmos','tvs'].includes(kind))driveBody(path,kind)
  else if(vertical && kind==='resistor'){
    path('body',[[-20,7],[20,7],[20,-7],[-20,-7]],true)
  } else if(discrete&&kind==='diode'){
    path('anode',[[-10,-11],[-10,11],[10,0]],true)
    path('cathode',[[15,7],[15,11],[10,11],[10,-11],[5,-11],[5,-7]])
    path('wire1',[[-20,0],[-10,0]])
    path('wire2',[[10,0],[20,0]])
  } else if(discrete&&kind==='schottky'){
    path('anode',[[10,-11],[10,11],[-10,0]],true)
    path('cathode',[[-15,7],[-15,11],[-10,11],[-10,-11],[-5,-11],[-5,-7]])
    path('wire1',[[-20,0],[-10,0]])
    path('wire2',[[10,0],[20,0]])
  } else if(discrete&&kind==='buzzer'){
    path('body',[[-14,-8],[14,-8],[14,1],[11,8],[6,11],[-6,11],[-11,8],[-14,1]],true)
    path('base',[[-15,-11],[15,-11]])
    path('pos',[[-20,0],[-14,0]])
    path('neg',[[14,0],[20,0]])
    path('plusx',[[-11,0],[-3,0]])
    path('plusy',[[-7,-4],[-7,4]])
  } else if(discrete&&kind==='nmos'){
    path('gate',[[-35,0],[-12,0]])
    path('plate',[[-12,-18],[-12,18]])
    for(const i of [-1,0,1])path('segment'+i,[[-6,i*14-5],[-6,i*14+5]])
    path('drain',[[-6,14],[12,14],[12,30],[35,30]])
    path('source',[[-6,-14],[12,-14],[12,-30],[35,-30]])
    path('bulk',[[-6,0],[12,0],[12,-14]])
    path('arrow',[[-6,0],[2,4],[2,-4]],true)
  } else if (discrete && kind === 'led') {
    path('anode', [[-10, -11], [-10, 11], [10, 0]], true);
    path('cathode', [[10, -11], [10, 11]]);
    path('left', [[-20, 0], [-10, 0]]);
    path('right', [[10, 0], [20, 0]]);
    for (const x of [-4, 5]) {
      path('ray' + x, [[x, 11], [x + 12, 23]]);
      path('arrow' + x, [[x + 6, 23], [x + 12, 23], [x + 12, 17]]);
    }
  } else if (discrete && ['capacitor','polar'].includes(kind)) {
    path('terminal1', [[-20,0],[-4,0]]);
    path('plate1', [[-4,12],[-4,-12]]);
    path('terminal2', [[20,0],[4,0]]);
    path('plate2', [[4,12],[4,-12]]);
    if(kind==='polar'||polarized){
      path('positive-a',[[-16,-16],[-8,-16]])
      path('positive-b',[[-12,-12],[-12,-20]])
    }
  } else if(discrete && kind==='thermistor'){
    path('body',[[-20,7],[20,7],[20,-7],[-20,-7]],true)
    path('ntc',[[-20,-14],[-13,-14],[13,14]])
    path('minus',[[-11,15],[-3,15]])
  } else if (discrete && kind === 'photoresistor') {
    path('body',[[-20,7],[20,7],[20,-7],[-20,-7]],true);
    for (const x of [-8,4]) {
      path('ray'+x, [[x-9,24],[x,12]]);
      path('head'+x, [[x-6,14],[x,12],[x,18]]);
    }
  } else if (discrete && kind === 'button') {
    path('left', [[-20, 0], [-12, 0], [-12, 4]]);
    path('right', [[20, 0], [12, 0], [12, 4]]);
    path('bar', [[-15, 9], [15, 9]]);
    path('actuator', [[0, 9], [0, 16]]);
  } else {
    if(kind==='comparator')for(const y of [-45,45]){
      path('comparator'+y,[[-21,y+31],[25,y],[-21,y-31]],true)
      path('negative'+y,[[-15,y+11],[-5,y+11]])
      path('positive'+y,[[-15,y-11],[-5,y-11]])
      path('vertical'+y,[[-10,y-16],[-10,y-6]])
    }
    const halfHeight = discrete ? 7 : top;
    doc.add('RECT', id(partId, 'body'), {
      ...base, ...style, partId, dotX1: -radius, dotY1: halfHeight, dotX2: radius, dotY2: -halfHeight,
      radiusX: 0, radiusY: 0, rotation: 0,
    });
  }
}

function makeSymbol(c, layout) {
  const { partId, symbol } = c;
  const { pins, radius, top, discrete } = layout;
  const doc = document('SYMBOL', symbol, {
    title: c.value, description: c.footprint, tags: [], source: '', docType: 2,
  });
  doc.add('CANVAS', 'CANVAS', { originX: 0, originY: 0, yAxisDirection: 'up' });
  doc.add('PART', partId, { title: '' });
  symbolBody(doc, c, layout);
  attr(doc, partId, 'Symbol', symbol, { partId });
  attr(doc, partId, 'Designator', c.ref.replace(/\d+$/, '?'), { partId, x: -radius, y: top + 12 });
  for (const { pinId, number, name, net, x, y, side } of pins) {
    doc.add('PIN', pinId, {
      ...base, partId, display: true, x, y, length: 20, rotation: layout.vertical ? (side>0?90:270) : side > 0 ? 180 : 0,
      color: null, pinShape: 'NONE',
    });
    attr(doc, pinId, 'Pin Number', number, {
      partId, x: layout.vertical ? -7 : x - side * 10, y: layout.vertical ? y+side*10 : y + 6, fontSize: 8, align: 'CENTER_MIDDLE',
    });
    const label = discrete
      ? (['led','buzzer','schottky','diode'].includes(c.kind) ? { x: side * 25, y: -9, align: 'CENTER_MIDDLE' } : {})
      : { x: x - side * (c.kind==='latch'&&name==='CLK'?39:26), y, align: side > 0 ? 'RIGHT_MIDDLE' : 'LEFT_MIDDLE' };
    attr(doc, pinId, 'Pin Name', name || number, { partId, ...label });
    attr(doc, pinId, 'Pin Type', 'Undefined', { partId });
    if (!net) attr(doc, pinId, 'NO_CONNECT', 'yes', { partId });
  }
  return doc;
}

function position(c, index) {
  // 依位号分区。删掉中间的排针后，保留其余符号原位及原有元件顺序。
  if (c.kind === 'controller' || c.kind === 'upstream') return [170, 200];
  if (c.feature==='ambient') return [[140,-140],[380,-140],[620,-140],[860,-140]][['R2','R3','R4','C1'].indexOf(c.ref)];
  const column = ['resistor', 'led', 'button'].indexOf(c.kind);
  const number = Number(c.ref.match(/\d+$/)?.[0]);
  if (column >= 0) return [140 + column * 240, -20 - ((number || 1) - 1) * 100];
  const slot = c.kind === 'header' && number > 0 ? number : index;
  return slot ? [530 + Math.floor((slot - 1) / 2) * 260, 280 - ((slot - 1) % 2) * 170] : [170, 200];
}

function place(sheet, c, index, { radius, top, pins, vertical }, pos) {
  const [x, y] = pos?[pos.x,pos.y]:position(c, index);
  const parent = sheet.add('COMPONENT', id('schematic', c.ref), {
    ...base, x, y, locked: c.locked ?? false, rotation: 0, isMirror: false, partId: c.partId, attrs: c.attrs,
  });
  const hidden = {
    ...c.sourcing,
    'Unique ID': c.unique, Device: c.device, Symbol: c.symbol, Footprint: c.packageId,
    Value: c.value, 'Add into BOM': 'yes', 'Convert to PCB': 'yes',
  };
  for (const [k, v] of Object.entries(hidden)) attr(sheet, parent, k, v);
  const x0=vertical?x+19:x-radius, y0=vertical?y+9:y+top+12
  attr(sheet, parent, 'Designator', c.ref, { x:x0, y:y0, fontWeight: true });
  attr(sheet, parent, 'Name', c.value, { x: vertical?x0:x0+(['instrument','stm32','core'].includes(c.feature)&&c.ref.length>=3?34:c.feature==='panel'&&c.ref.length>=4?36:28), y: vertical?y-9:y0 });
  if(pos)return

  for (const pin of pins) {
    if (!pin.net) continue;
    const wire = sheet.add('WIRE', id('wire', pin.pinId), { zIndex: 2, locked: false });
    const startX = x + pin.x, startY = y + pin.y;
    const endX = startX + pin.side * 55;
    sheet.add('LINE', id(wire, 'line'), {
      ...style, yAxisDirection: 'up', lineGroup: wire, startX, startY, endX, endY: startY,
    });
    attr(sheet, wire, 'NET', pin.net, {
      x: endX - pin.side * 3, y: startY, align: pin.side > 0 ? 'RIGHT_BOTTOM' : 'LEFT_BOTTOM',
    });
  }
}

export function schematic(components, ids, board) {
  const config = document('SCH', ids.sch, {
    title: 'Schematic1', board: ids.board, source: '', zIndex: 1,
  });
  const sheet = document('SCH_PAGE', ids.sheet, {
    title: 'P1', schematic: ids.sch, source: '', zIndex: 1,
  });
  sheet.add('CANVAS', 'CANVAS', { originX: 0, originY: 0, yAxisDirection: 'up' });
  const layouts=new Map(components.map(c=>{
    const analog=components[0].kind==='comparator'
    const flip=board?.stm32?.capture&&/^R[24]\d$/.test(c.ref)||board?.stm32?.surface&&c.ref==='R16'||board?.stm32?.surface&&/^R2\d$/.test(c.ref)&&Number(c.ref.slice(1))-20<board.stm32.surface.knobs||['core','stm32'].includes(c.feature)&&['R11','R12'].includes(c.ref)||c.feature==='instrument'&&(['C1','R8','R50','R51'].includes(c.ref)||(['R1','R2'].includes(c.ref)&&components.some(p=>p.ref==='U3')&&!components.some(p=>p.kind==='humidity')))
    const layout = pinLayout(((flip&&!board?.stm32?.hub?.external5V)||analog&&c.ref==='R7'||c.feature==='panel'&&c.kind==='button')?{...c,flipSymbol:true}:c);
    // 水平上拉电阻相距 40 个图纸单位，标注居中放在两个符号之间。
    if(c.feature==='instrument'&&/^R[12]$/.test(c.ref)&&components.some(p=>p.kind==='transceiver'))layout.top=8
    if(['stm32','core'].includes(c.feature)&&c.kind==='capacitor'){
      layout.vertical=true
      layout.pins=layout.pins.map(p=>({...p,x:0,side:p.net==='GND'?1:-1,y:p.net==='GND'?-40:40}))
    }
    if(board?.stm32?.hub&&c.kind==='capacitor'&&!c.pads.some(p=>p.net==='GND'))
      layout.pins=layout.pins.map(p=>({...p,x:0,side:p.number==='1'?-1:1,y:p.number==='1'?40:-40}))
    if(board?.stm32?.hub&&c.kind==='resistor'&&c.footprint==='R_1206_H')
      layout.pins=layout.pins.map(p=>({...p,x:-p.x,side:-p.side}))
    if(board?.stm32?.meter&&c.footprint==='R_2512_SENSE_H'){
      layout.vertical=true
      layout.pins=layout.pins.map(p=>({...p,x:0,side:p.number==='2'?-1:1,y:p.number==='2'?40:-40}))
    }
    if(board?.stm32?.capture&&(c.kind==='line-esd'||/^R3\d$/.test(c.ref))||
       board?.stm32?.drive&&(c.kind==='polar'||c.kind==='tvs'||c.ref==='R42'||c.ref==='C42')){
      layout.vertical=true
      layout.pins=layout.pins.map(p=>({...p,x:0,side:p.number==='1'?-1:1,y:p.number==='1'?40:-40}))
    }
    if(board?.artwork&&((c.feature==='instrument'&&(/^(C|R[1-4]2$|R5[01]$|R[567]$)/.test(c.ref)))||(c.feature==='panel'&&c.ref==='C1')||c.feature==='pullups'||(c.feature==='ambient'&&['R4','C1'].includes(c.ref))||
      (c.feature==='thermometer'&&['R5','C2'].includes(c.ref))||
      (analog&&(['R4','R5','R6','R9','C1','C2','C3'].includes(c.ref)||c.ref==='R2'&&c.pads[1].net==='GND'))||
      (components[0].kind==='timer'&&['C1','C3','C4'].includes(c.ref)))){
      layout.vertical=true
      layout.pins=layout.pins.map(p=>({...p,x:0,y:-p.x}))
    }
    return [c.ref,layout]
  }))
  const placed=board?.artwork?drawSheet(sheet,board,components,layouts,attr):null
  const symbols = components.map((c, i) => {
    const layout=layouts.get(c.ref)
    place(sheet, c, i, layout,placed?.get(c.ref));
    return makeSymbol(c, layout);
  });
  return { config: String(config), symbols, sheet };
}
