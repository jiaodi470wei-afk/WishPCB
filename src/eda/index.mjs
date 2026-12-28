import {verifyLand} from '../hub/lands.mjs'
import { describe, id } from './records.mjs';
import { pcb } from './pcb.mjs';
import { records, auditTerminals } from './terminals.mjs';
import { schematic } from './schematic.mjs';

const ids = { board: id('board'), sch: id('sch'), sheet: id('sheet'), pcb: id('pcb') };

function project() {
  const { board, sch, sheet, pcb } = ids;
  return JSON.stringify({
    name: 'WishPCB', format: 'folder', archive: false, cbb_project: 0,
    boards: [], block_symbol_attrs_groups: {}, ticket: 1, g_ticket: 1, pcb_count: 1,
    profile: {
      boards: { [board]: { uuid: board, title: 'Board1', zIndex: 1 } },
      schematics: { [sch]: { uuid: sch, name: 'Schematic1', board, source: '' } },
      sheets: { [sheet]: { uuid: sheet, title: 'P1', schematic_uuid: sch, zIndex: 1, source: '' } },
      pcbs: { [pcb]: { uuid: pcb, title: 'PCB1', board, parent_uuid: '', source: '' } },
      panels: {}, blockSymbols: {}, simSchematics: {}, simulations: {},
    },
    config: { defaultSheet: '', settings: {} },
  }, null, 2) + '\n';
}

/** 生成独立的嘉立创 EDA 文件夹工程。只返回文件映射，不写磁盘或打开编辑器。 */
export function buildEda(board) {
  if (board.stm32?.hub) for (const c of board.components) verifyLand(c)
  const components = board.components.map(describe);
  const { config, symbols, sheet } = schematic(components, ids, board);
  const { footprints, pcb: layout } = pcb(board, components, ids);
  // 每份源文件都内嵌自身引用的库文档，防止跨工程或离线打开时丢失器件定义。
  const library = components.map((c, i) => [symbols[i], footprints[i], c.dev].join('')).join('');
  const files = {
    'WishPCB/WishPCB.eprj3': project(),
    'WishPCB/sch/Schematic1/Schematic1.ecfg': config,
    'WishPCB/sch/Schematic1/P1.esch2': library + sheet,
    'WishPCB/pcb/PCB1.epcb2': library + layout,
  };
  if (board.artwork) auditTerminals(board, records(files['WishPCB/sch/Schematic1/P1.esch2']), records(files['WishPCB/pcb/PCB1.epcb2']));
  return files;
}
