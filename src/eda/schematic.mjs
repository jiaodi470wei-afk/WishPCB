import { document, id } from './records.mjs';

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

function pinLayout(component) {
  const n = component.pads.length;
  if (n === 2 && ['resistor', 'button', 'led', 'capacitor', 'photoresistor'].includes(component.kind)) {
    const pins = component.pads.map(pad => {
      // 正向电流从左至右，D1 的 1 脚（阴极）在右。
      const side = (pad.number === '1') === (component.kind === 'led') ? 1 : -1;
      return { ...pad, x: side * 40, y: 0, side };
    });
    return { pins, radius: 20, top: ['led','photoresistor'].includes(component.kind) ? 28 : 16, discrete: true };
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

function symbolBody(doc, { partId, kind }, { radius, top, discrete }) {
  function path(key, points, closed = false) {
    doc.add('POLY', id(partId, key), {
      ...base, ...style, partId, closed, fillColor: '', strokeWidth: 1.5,
      points: points.map(([x, y]) => ({ x, y })),
    });
  }
  if (discrete && kind === 'led') {
    path('anode', [[-10, -11], [-10, 11], [10, 0]], true);
    path('cathode', [[10, -11], [10, 11]]);
    path('left', [[-20, 0], [-10, 0]]);
    path('right', [[10, 0], [20, 0]]);
    for (const x of [-4, 5]) {
      path('ray' + x, [[x, 11], [x + 12, 23]]);
      path('arrow' + x, [[x + 6, 23], [x + 12, 23], [x + 12, 17]]);
    }
  } else if (discrete && kind === 'capacitor') {
    path('terminal1', [[-20,0],[-4,0]]);
    path('plate1', [[-4,12],[-4,-12]]);
    path('terminal2', [[20,0],[4,0]]);
    path('plate2', [[4,12],[4,-12]]);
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
      ...base, partId, display: true, x, y, length: 20, rotation: side > 0 ? 180 : 0,
      color: null, pinShape: 'NONE',
    });
    attr(doc, pinId, 'Pin Number', number, {
      partId, x: x - side * 10, y: y + 6, fontSize: 8, align: 'CENTER_MIDDLE',
    });
    const label = discrete
      ? (c.kind === 'led' ? { x: side * 25, y: -9, align: 'CENTER_MIDDLE' } : {})
      : { x: x - side * 26, y, align: side > 0 ? 'RIGHT_MIDDLE' : 'LEFT_MIDDLE' };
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

function place(sheet, c, index, { radius, top, pins }) {
  const [x, y] = position(c, index);
  const parent = sheet.add('COMPONENT', id('schematic', c.ref), {
    ...base, x, y, locked: c.locked ?? false, rotation: 0, isMirror: false, partId: c.partId, attrs: c.attrs,
  });
  const hidden = {
    'Unique ID': c.unique, Device: c.device, Symbol: c.symbol, Footprint: c.packageId,
    Value: c.value, 'Add into BOM': 'yes', 'Convert to PCB': 'yes',
  };
  for (const [k, v] of Object.entries(hidden)) attr(sheet, parent, k, v);
  attr(sheet, parent, 'Designator', c.ref, { x: x - radius, y: y + top + 12, fontWeight: true });
  attr(sheet, parent, 'Name', c.value, { x: x - radius + 28, y: y + top + 12 });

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

export function schematic(components, ids) {
  const config = document('SCH', ids.sch, {
    title: 'Schematic1', board: ids.board, source: '', zIndex: 1,
  });
  const sheet = document('SCH_PAGE', ids.sheet, {
    title: 'P1', schematic: ids.sch, source: '', zIndex: 1,
  });
  sheet.add('CANVAS', 'CANVAS', { originX: 0, originY: 0, yAxisDirection: 'up' });
  const symbols = components.map((c, i) => {
    const layout = pinLayout(c);
    place(sheet, c, i, layout);
    return makeSymbol(c, layout);
  });
  return { config: String(config), symbols, sheet };
}
