import { componentLocked, document, id, segments, traceLocked } from './records.mjs';
import { addGround, boardGraphics, drawGraphics, assemblyGraphics } from './artwork.mjs';

// 嘉立创 PCB 文件统一使用 mil。画布和制造文件以左下角为原点，封装以器件中心为原点。
const mil = mm => Number((mm / 0.0254).toFixed(6));
const base = { groupId: 0, locked: false, zIndex: -1 };
const net = {
  netType: null, specialColor: null, retLine: true, differentialName: null,
  isPositiveNet: false, equalLengthGroupName: null,
};
const layers = [
  [1, 'TOP', '#e7584a'], [2, 'BOTTOM', '#3286ef'],
  [3, 'TOP_SILK', '#ffdd66'], [4, 'BOT_SILK', '#68cd57'],
  [5, 'TOP_SOLDER_MASK', '#90008c'], [6, 'BOT_SOLDER_MASK', '#9900dd'],
  [7, 'TOP_PASTE_MASK', '#888888'], [8, 'BOT_PASTE_MASK', '#990000'],
  [9, 'TOP_ASSEMBLY', '#65bcb3'], [10, 'BOT_ASSEMBLY', '#5555ff'],
  [11, 'OUTLINE', '#ff55ef'], [12, 'MULTI', '#ced1d5'],
];

function canvas(doc, board = false, enhanced = false, profile) {
  doc.add('CANVAS', 'CANVAS', {
    originX: 0, originY: 0, unit: 'mm', gridXSize: 5, gridYSize: 5, snapXSize: 5, snapYSize: 5,
    gridType: 'GRID', multiGridType: 'NONE', highlightValue: 0.5, layerBrightness: 'NORMAL',
  });
  const stack = profile ? [...layers,...profile.layers.filter(l=>l.id>2).map(l=>[l.id,l.net?'SIGNAL':'SUBSTRATE',
    l.id===15?'#198c6d':l.id===16?'#a161ca':'#927d59'])] : board ? [...layers, [361, 'SUBSTRATE', '#927d59']] : layers;
  for (const [layerId, layerType, color] of stack) {
    const ink = enhanced && ({1:'#F26549',2:'#22587E',3:'#FFE399',11:'#D256A7',12:'#FFE1A4'})[layerId] || color;
    doc.add('LAYER', [layerId], {
      layerId, layerType, layerName: profile?.layers.find(l=>l.id===layerId)?.name??layerType.replaceAll('_', ' '),
      use: true, show: layerId<15, locked: false,
      activeColor: ink, activateTransparency: 1, inactiveColor: ink, inactiveTransparency: enhanced ? .9 : .5,
    });
  }
  if (board) {
    const physical=profile?profile.layers.map(l=>[l.id,l.zIndex,l.id>=361?'FR4':'Copper',l.mm,l.id>=361?4.5:1]):[
      [1, 1000, 'Copper', 0.035, 1], [361, 1001, 'FR4', 1.53, 4.5], [2, 9000, 'Copper', 0.035, 1],
    ];
    for (const [layer,zIndex,material,mm,permittivity] of physical) {
      doc.add('LAYER_PHYS', [layer], {
        material, thickness: mil(mm), permittivity, lossTangent: layer >= 361 ? 0.02 : 0,
        isKeepIsland: true, zIndex,
      });
    }
  }
  doc.add('ACTIVE_LAYER', 'ACTIVE_LAYER', { layerId: 1 });
  doc.add('NET', [''], net);
}

function pad(centerX, centerY, { number, drill, diameter, smd, width, height }, plated) {
  if (smd) return {
    ...base, layerId: 1, netName: '', num: number, centerX, centerY, padAngle: 0,
    hole: null, defaultPad: { padType: 'RECT', width: mil(width), height: mil(height), radius: 0 },
    specialPad: [], padOffsetX: 0, padOffsetY: 0, relativeAngle: 0, plated: false, padType: 'NORMAL',
    topSolderExpansion: mil(.04), bottomSolderExpansion: null,
    topPasteExpansion: 0, bottomPasteExpansion: null, connectMode: null,
    spokeSpace: null, spokeWidth: null, spokeAngle: null, padLen: 0,
  };
  const size = mil(plated ? diameter : drill);
  return {
    ...base, layerId: 12, netName: '', num: number ?? '', centerX, centerY, padAngle: 0,
    hole: { holeType: 'ROUND', width: mil(drill), height: mil(drill) },
    defaultPad: { padType: 'ELLIPSE', width: size, height: size },
    specialPad: [], padOffsetX: 0, padOffsetY: 0, relativeAngle: 0, plated, padType: 'NORMAL',
    topSolderExpansion: mil(0.05), bottomSolderExpansion: mil(0.05),
    topPasteExpansion: null, bottomPasteExpansion: null, connectMode: null,
    spokeSpace: null, spokeWidth: null, spokeAngle: null, padLen: 0, locked: !plated,
  };
}

function attribute(doc, parentId, key, value, x = null, y = null, large = false) {
  doc.add('ATTR', parentId + id('attr', key), {
    ...base, parentId, layerId: 3, x, y, key, value, keyVisible: false, valueVisible: x !== null,
    fontFamily: 'default', fontSize: large==='small' ? mil(.82) : large ? 44 : 34, strokeWidth: large==='small'?mil(.135):large ? 6.2 : 5, bold: false, italic: false,
    origin: 'CENTER_MIDDLE', angle: 0, reverse: false, expansion: 0, mirror: false,
  });
}

function footprint(c, legend) {
  const doc = document('FOOTPRINT', c.packageId, {
    title: c.footprint, description: c.value, tags: [], source: '',
  });
  canvas(doc, false, !!legend?.labels);
  for (const p of c.pads) {
    doc.add('PAD', p.padId, pad(mil(p.x - c.x), mil(c.y - p.y), p, true));
  }
  if (legend?.labels) {
    drawGraphics(doc,c.packageId,legend,x=>mil(x-c.x),y=>mil(c.y-y));
  } else if (legend) {
    legend.paths.forEach(({ points, width }, i) => {
      for (let n = 1; n < points.length; n++) {
        const [x1, y1] = points[n - 1], [x2, y2] = points[n];
        doc.add('LINE', id('silk', c.packageId, i, n), {
          ...base, layerId: 3, netName: '', width: mil(width),
          startX: mil(x1 - c.x), startY: mil(c.y - y1), endX: mil(x2 - c.x), endY: mil(c.y - y2),
        });
      }
    });
  } else if (c.body) {
    const { x, y, width, height } = c.body;
    doc.add('POLY', id('body', c.packageId), {
      ...base, layerId: 3, netName: '', width: mil(0.15), polyType: 'NORMAL',
      path: ['R', mil(x - c.x), mil(c.y - y), mil(width), mil(height), 0, 0],
    });
  }
  attribute(doc, '', 'Footprint', c.packageId);
  attribute(doc, '', 'Designator', c.ref.replace(/\d+$/, '?'));
  return doc;
}

function place(doc, c, yUp, index, legend) {
  const x = mil(c.x), y = yUp(c.y);
  const parent = doc.add('COMPONENT', c.physicalId, {
    ...base, layerId: 1, x, y, angle: 0, footprintPrimitives: true, locked: componentLocked(c),
    attrs: {
      // 单页原理图按器件顺序分配通道。PCB 导入变更会同时比对该标识和 Unique ID。
      'Channel ID': '$1I' + (index + 1), 'Reuse Block': '', 'Group ID': '',
      DeviceName: c.attrs.DeviceName, Devices: '[]', Footprints: '[]', 'Unique ID': c.unique,
    },
  });
  attribute(doc, parent, 'Footprint', c.packageId);
  const label = legend ? legend.label : { x: c.x, y: c.pads.length > 8 ? c.y : (c.body?.y ?? c.y) - 1 };
  attribute(doc, parent, 'Designator', c.ref, label ? mil(label.x) : null, label ? yUp(label.y) : null, ['stm32','core'].includes(c.feature)?'small':!!legend?.labels);
  attribute(doc, parent, 'Device', c.device);
  for(const [key,value] of Object.entries(c.sourcing??{}))attribute(doc,parent,key,value);
  for (const p of c.pads) {
    doc.add('PAD_NET', [parent, p.number, p.padId], { padNet: p.net || '', padLen: 0 });
  }
}

export function pcb(board, components, ids) {
  const doc = document('PCB', ids.pcb, {
    title: 'PCB1', source: '', board: ids.board, parent: '', zIndex: 1,
  });
  const yUp = y => mil(board.heightMm - y);
  canvas(doc, true, !!board.artwork,board.stackup);
  const names = new Set(components.flatMap(c => c.pads.map(p => p.net)).filter(Boolean));
  for (const name of names) doc.add('NET', [name], net);
  doc.add('POLY', id('outline'), {
    ...base, locked: true, layerId: 11, netName: '', width: mil(0.1), polyType: 'BOARD_OUTLINE',
    path: ['R', 0, yUp(0), mil(board.widthMm), yUp(0), 0, mil(board.cornerRadiusMm ?? 0)],
  });
  for (const hole of board.holes) {
    doc.add('PAD', id('npth', hole.id), pad(mil(hole.x), yUp(hole.y), hole, false));
  }
  for (const v of board.vias ?? []) {
    if (!names.has(v.net)) throw new Error('过孔缺少网络 ' + v.net);
    doc.add('VIA', id('via', v.id), {
      ...base, locked: v.locked ?? false, netName: v.net, ruleName: '',
      centerX: mil(v.x), centerY: yUp(v.y), viaDiameter: mil(v.diameter), holeDiameter: mil(v.drill),
      viaType: 'NORMAL', topSolderExpansion: null, bottomSolderExpansion: null,
      unusedInnerLayers: [], propagationDelay: 0,
    });
  }
  const legend = assemblyGraphics(board);
  if (board.artwork && legend) {
    drawGraphics(doc,ids.pcb,boardGraphics(board,legend),mil,yUp);
  }
  if (board.ground) addGround(doc,board);
  components.forEach((c, index) => place(doc, c, yUp, index, legend?.get(c.ref)));
  for (const t of board.traces) {
    if (!names.has(t.net)) throw new Error(`未找到走线网络 ${t.net} 的焊盘`);
    if (!['top', 'bottom'].includes(t.layer)) throw new Error(`未知走线层 ${t.layer}`);
  }
  for (const { key, trace: t, x1, y1, x2, y2 } of segments(board.traces)) {
    doc.add('LINE', key, {
      ...base, locked: traceLocked(t), netName: t.net,
      layerId: t.layer === 'top' ? 1 : 2, width: mil(t.width),
      startX: mil(x1), startY: yUp(y1), endX: mil(x2), endY: yUp(y2),
    });
  }
  return { footprints: components.map(c => footprint(c, legend?.get(c.ref))), pcb: doc };
}
