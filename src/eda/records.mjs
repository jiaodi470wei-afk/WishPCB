import { createHash } from 'node:crypto';

// 固定的语义键让改版前后的元件、引脚、焊盘和网络可以逐一对照。
export function id(...keys) {
  return createHash('sha256').update(JSON.stringify(['WishPCB', ...keys])).digest('hex').slice(0, 16);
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
  const attributes = {
    Symbol: symbol, Footprint: packageId, Value: value, Name: value,
    Designator: ref.replace(/\d+$/, '?'), 'Add into BOM': 'yes', 'Convert to PCB': 'yes',
  };
  const dev = document('DEVICE', device, { title: value, tags: [], source: '', images: [], attributes });
  return {
    ...component, device, symbol, partId, packageId, attrs, dev,
    unique: id('unique', ref), physicalId: id('component', ref),
    pads: pads.map(pad => ({
      ...pad, number: String(pad.number),
      padId: id(packageId, String(pad.number)),
      pinId: id(symbol, String(pad.number)),
    })),
  };
}
