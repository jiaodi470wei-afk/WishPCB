import {supplyFields} from '../sourcing.mjs'
import { createHash } from 'node:crypto';

// 固定的语义键让改版前后的元件、引脚、焊盘和网络可以逐一对照。
export function id(...keys) {
  // The editor interprets a letter followed only by digits as a native
  // channel prefix. An opaque schematic ID must never enter that grammar.
  // Keep existing IDs stable everywhere else, including PCB pads and UIDs.
  for(let attempt=0;;attempt++){
    const seed=attempt?['WishPCB','opaque',attempt,...keys]:['WishPCB',...keys]
    const token=createHash('sha256').update(JSON.stringify(seed)).digest('hex').slice(0,16)
    if(keys[0]!=='schematic'||!/^.[0-9]+$/.test(token))return token
  }
}

// 旧快照没有锁定字段，当时固定 U1、J1 和第一组扇出走线。
export const componentLocked = c => c.locked ?? (c.ref !== 'J2');
export const traceLocked = t => t.locked ?? (t.id?.startsWith('J1-') ?? false);

// 和在线回读共用拆段规则。旧工程的自定义图元 ID 用坐标生成，新增重叠段单独编号。
export function* segments(traces) {
  const seen = new Set();
  for (const trace of traces) {
    for (let i = 1; i < trace.points.length; i++) {
      const [x1, y1] = trace.points[i - 1], [x2, y2] = trace.points[i];
      if (x1 === x2 && y1 === y2) continue;
      const original = id('line', trace.net, trace.layer, x1, y1, x2, y2);
      const key = seen.has(original) ? id(original, trace.id, i) : original;
      seen.add(original);
      yield { key, trace, x1, y1, x2, y2 };
    }
  }
}

// 避免把文件格式的分隔符带入字符串，JSON 回读时仍恢复成原始值。
function encode(value) {
  return JSON.stringify(value, (_, item) => {
    if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('EDA 图元包含无效数值');
    return item;
  }).replaceAll('|', '\\u007c');
}

export function document(docType, uuid, meta) {
  const records = [];
  const used = new Set();
  function add(type, key, data) {
    const keyId = Array.isArray(key) ? JSON.stringify([type, ...key]) : key;
    if (used.has(keyId)) throw new Error(`EDA 图元标识重复 ${docType} / ${type} / ${keyId}`);
    used.add(keyId);
    records.push(encode({ type, ticket: records.length + 1, id: keyId }) + '||' + encode(data) + '|');
    return keyId;
  }
  add('META', 'META', meta);
  return {
    uuid, add,
    toString() {
      const header = { docType, uuid, client: id('client') };
      return '{"type":"DOCHEAD"}||' + encode(header) + '|\n' + records.join('\n') + '\n';
    },
  };
}

export function describe(component) {
  const { ref, footprint, value, pads } = component;
  const symbol = id('symbol', ref);
  const packageId = id('footprint', ref);
  const device = id('device', ref);
  const partId = id('part', ref);
  const named = (uuid, name) => JSON.stringify({ uuid, name, source: '' });
  const attrs = {
    DeviceName: named(device, value), Devices: '[]',
    FootprintName: named(packageId, footprint), Footprints: '[]',
    SymbolName: named(symbol, value), Symbols: '[]',
  };
  const sourcing=supplyFields(component)
  const attributes = {
    ...sourcing,
    Symbol: symbol, Footprint: packageId, Value: value, Name: value,
    Designator: ref.replace(/\d+$/, '?'), 'Add into BOM': 'yes', 'Convert to PCB': 'yes',
  };
  const dev = document('DEVICE', device, { title: value, tags: [], source: '', images: [], attributes });
  return {
    ...component, device, symbol, partId, packageId, attrs, dev, sourcing,
    unique: id('unique', ref), physicalId: id('component', ref),
    pads: pads.map(pad => ({
      ...pad, number: String(pad.number),
      padId: id(packageId, String(pad.number)),
      pinId: id(symbol, String(pad.number)),
    })),
  };
}
