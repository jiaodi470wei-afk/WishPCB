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
  const dual = n > 8;
  const rows = dual ? Math.ceil(n / 2) : n;
  const radius = dual ? 80 : 40;
  const pins = component.pads.map((pad, i) => {
    const side = dual && i < rows ? 1 : -1;
    const row = dual && side < 0 ? n - 1 - i : i;
    return { ...pad, x: side * (radius + 20), y: (rows - 1) * 10 - 20 * row, side };
  });
  return { pins, radius, top: 10 * rows + 5 };
}

function makeSymbol(c, { pins, radius, top }) {
  const { partId, symbol } = c;
  const doc = document('SYMBOL', symbol, {
    title: c.value, description: c.footprint, tags: [], source: '', docType: 2,
  });
  doc.add('CANVAS', 'CANVAS', { originX: 0, originY: 0, yAxisDirection: 'up' });
  doc.add('PART', partId, { title: '' });
  doc.add('RECT', id(partId, 'body'), {
    ...base, ...style, partId, dotX1: -radius, dotY1: top, dotX2: radius, dotY2: -top,
    radiusX: 0, radiusY: 0, rotation: 0,
  });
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
    attr(doc, pinId, 'Pin Name', name || number, {
      partId, x: x - side * 26, y, align: side > 0 ? 'RIGHT_MIDDLE' : 'LEFT_MIDDLE',
    });
    attr(doc, pinId, 'Pin Type', 'Undefined', { partId });
    if (!net) attr(doc, pinId, 'NO_CONNECT', 'yes', { partId });
  }
  return doc;
}

function place(sheet, c, index, { radius, top, pins }) {
  const x = index ? 530 + Math.floor((index - 1) / 2) * 260 : 170;
  const y = index ? 280 - ((index - 1) % 2) * 170 : 200;
  const parent = sheet.add('COMPONENT', id('schematic', c.ref), {
    ...base, x, y, rotation: 0, isMirror: false, partId: c.partId, attrs: c.attrs,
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
