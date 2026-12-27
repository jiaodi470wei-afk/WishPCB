// 毫米、顶视。位号用 4 × 6 单线字，每对数字为一个 (x, y) 点，空格分开笔画。
const glyphs = {
  0: '011030414536160501', 1: '022026 0646', 2: '01103041420646', 3: '003041423344453606 1333',
  4: '36300444', 5: '400003334445361605', 6: '40200205163645443303', 7: '004016',
  8: '011030414233130201 1304051636454433', 9: '06264441301001021343',
  J: '0040 3035261605', U: '000516364540', R: '06003041423303 2346',
  C: '4130100105163645', D: '06002041442606', S: '413010010213334445361605', W: '0016233640',
};
const stroke = points => ({ width: 0.15, points });
const step = 0.17;
function lettering(ref, { x, y }) {
  const left = x - (ref.length * 3 - 1) * step;
  return [...ref].flatMap((ch, i) => glyphs[ch].split(' ').map(path =>
    stroke(path.match(/../g).map(([u, v]) => [left + (6 * i + Number(u)) * step, y + (v - 3) * step]))));
}

function box(x, y, dx, dy) {
  return { left: x - dx, right: x + dx, top: y - dy, bottom: y + dy };
}

// 检查候选笔画的整块包围盒，给 0.15 mm 笔画、阻焊外扩及编辑器字体留量。
export function topLegend(board) {
  if (!board.components.some(c => c.kind)) return null;
  const result = new Map();
  const blocked = [...board.holes, ...board.components.flatMap(c => c.pads)].map(p => {
    const r = (p.diameter ?? p.drill) / 2 + 0.35;
    return box(p.x, p.y, r, r);
  });
  const bodies = new Map();
  const free = (b, ownBody) => b.left >= 0.4 && b.top >= 0.4 && b.right <= board.widthMm - 0.4
    && b.bottom <= board.heightMm - 0.4 && blocked.every(a =>
      a === ownBody || b.right < a.left || a.right < b.left || b.bottom < a.top || a.bottom < b.top);

  // 先给所有封装留出外框和 1 脚三角，再放文字。避让失败时宁可省略局部图形。
  for (const c of board.components) {
    const paths = [];
    const row = { paths, text: [], label: null, marked: false };
    result.set(c.ref, row);
    if (!c.body) continue;
    const { x, y, width: w, height: h } = c.body;
    for (const [[x1, y1], [x2, y2]] of [
      [[x, y], [x + w, y]], [[x, y + h], [x + w, y + h]],
      [[x, y], [x, y + h]], [[x + w, y], [x + w, y + h]],
    ]) {
      const left = Math.max(x1, 0.4), right = Math.min(x2, board.widthMm - 0.4);
      const top = Math.max(y1, 0.4), bottom = Math.min(y2, board.heightMm - 0.4);
      if (left <= right && top <= bottom && right - left + bottom - top > 0.3
        && free({ left, right, top, bottom })) paths.push(stroke([[left, top], [right, bottom]]));
    }
    const outline = box(x + w/2, y + h/2, w/2 + 0.32, h/2 + 0.32);
    bodies.set(c.ref, outline);
    blocked.push(outline);
    const p = c.pads.find(pad => String(pad.number) === '1');
    if (!p) continue;
    const options = [[x - 0.8, p.y, 1, 0], [x + w + 0.8, p.y, -1, 0],
      [p.x, y - 0.8, 0, 1], [p.x, y + h + 0.8, 0, -1]];
    const distance = ([cx, cy]) => Math.hypot(cx - p.x, cy - p.y);
    for (const pos of options.sort((a, b) => distance(a) - distance(b))) {
      const [cx, cy, dx, dy] = pos;
      const area = box(cx, cy, 0.36, 0.36);
      if (distance(pos) > 3.5 || !free(area)) continue;
      const tip = [cx + 0.3 * dx, cy + 0.3 * dy];
      paths.push(stroke([tip, [cx - 0.3 * dx + 0.34 * dy, cy - 0.3 * dy + 0.34 * dx],
        [cx - 0.3 * dx - 0.34 * dy, cy - 0.3 * dy - 0.34 * dx], tip]));
      blocked.push(box(cx, cy, 0.64, 0.64));
      row.marked = true;
      break;
    }
  }
  for (const c of board.components) {
    if (!c.body || ![...c.ref].every(ch => glyphs[ch])) continue;
    const row = result.get(c.ref);
    const { x, y, width: w, height: h } = c.body;
    const dx = 0.54 * c.ref.length;
    const candidates = [[x + w/2, y - 1.1], [x + w/2, y + h + 1.1],
      [x + w + dx + 0.5, y + h/2], [x - dx - 0.5, y + h/2]];
    if (!board.artwork && ['button', 'resistor'].includes(c.kind) && w > 2 * dx + 0.8 && h > 2.1)
      candidates.push([x + w/2, y + h/2, bodies.get(c.ref)]);
    if (w > 2 * dx) {
      for (const edge of [x + dx, x + w - dx]) candidates.push([edge, y - 1.1], [edge, y + h + 1.1]);
    }
    if(board.artwork){
      for(let delta=.95;delta<h/2-.55;delta+=.95)for(const sign of [1,-1]){
        candidates.push([x+w+dx+.5,y+h/2+delta*sign],[x-dx-.5,y+h/2+delta*sign]);
      }
      // 滤波电容之间留给位号的净空很窄。末次尝试居中放置，仍须通过完整避让检查。
      if(c.kind==='capacitor'&&/^C1[1-4]$/.test(c.ref)&&board.components.some(p=>p.kind==='transceiver')){
        for(const n of [-1,1])candidates.push([x+w/2,y+h/2+2.75*n])
      }
      if(c.kind==='controller')candidates.push([c.x,c.y+4.28,bodies.get(c.ref)]);
    }
    for (const [cx, cy, ownBody] of candidates) {
      if (!free(box(cx, cy, dx, 0.65), ownBody)) continue;
      row.label = { x: cx, y: cy };
      row.text = lettering(c.ref, row.label);
      blocked.push(box(cx, cy, dx + 0.3, 0.95));
      break;
    }
  }
  return result;
}
