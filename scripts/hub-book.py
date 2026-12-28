"""把已复验的通信板专业版原理图分区排成 A4，保留矢量电路和网络跳转。"""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import sys
from zipfile import ZipFile
try:
    import pymupdf as fitz
except ImportError:
    if __name__ == '__main__' and '--pipe' in sys.argv:
        sys.exit(77)
    raise

Rect = fitz.Rect
Point = fitz.Point
PORTRAIT = (595.28, 841.89)
LANDSCAPE = PORTRAIT[::-1]
REF, VALUE, NET, NUMBER, TITLE = 0x80, 0xff, 0x12549d, 30318, 1455438
INK, TEAL, GREY, LINE = (0.07, .18, .23), (0, .40, .35), (.26, .36, .4), (.78, .84, .84)
MINT, PALE, WHITE = (.89, .96, .93), (.955, .97, .97), (1, 1, 1)
ZH = fitz.Font('cjk')
FONTS = {n: fitz.Font(n) for n in ('helv', 'hebo', 'cour', 'cobo')}
FONTS['Han'] = ZH
MARGIN = 28
MAJOR = ['GND', '3V3', '5V', 'VIN_SAFE', 'EXT5V', 'VBUS', 'USB_P', 'USB_N']
natural = lambda x: [int(s) if s.isdecimal() else s for s in re.split(r'(\d+)', x)]
digest = lambda b: sha256(b).hexdigest()


def check(value, message):
    if not value:
        raise ValueError(message)


def sources(read):
    proof = json.loads(read('native-check.json'))
    raw = read('design.json')
    d = json.loads(raw)
    check(proof['ok'] and d['id'] == proof['id'] and proof['hash'] == digest(raw), '设计与复验记录不一致')
    check(d['spec'].get('hub') and all(c['ok'] for c in d['checks']), '需要复验通过的通信板工程')
    check(proof['ercCount'] == proof['drcCount'] == 0 and all(proof[k] for k in (
        'netsMatch', 'geometryMatch', 'outlineMatch', 'groundMatch')), '原生电气或几何复验不通过')
    layers = d['spec']['layerCount']
    check((layers == 2 and proof.get('stackMatch') is not False) or
          (layers == 4 and proof.get('stackMatch') and proof['stack']['copperLayers'] == 4), '板层复验不匹配')
    original = 'WishPCB/sch/Schematic1/P1.esch2'
    check(digest(read(original)) == d['files'][original], '可编辑原理图与设计不一致')
    fab = proof['manufacturing']
    check(fab['ok'], '缺少制造复验')
    for f in ('test.ipc', 'gerber.zip', 'schematic.pdf'):
        data = read('native/'+f)
        check(digest(data) == fab['hashes'][f], '同版文件校验失败 '+f)
    return d, proof, data


def read_project(path):
    if isinstance(path, Path) and path.is_dir():
        if (path/'project').is_dir():
            path = path/'project'
        return sources(lambda name: (path/name).read_bytes())
    with ZipFile(path) as z:
        check(len(set(z.namelist())) == len(z.namelist()), '压缩包内文件名重复')
        prefix = 'project/' if 'project/native-check.json' in z.namelist() else ''
        def read(name):
            item = z.getinfo(prefix+name)
            check(item.file_size < 64*1024*1024, '输入文件过大')
            return z.read(item)
        return sources(read)


def texts(page):
    return [s for block in page.get_text('dict')['blocks'] for line in block.get('lines', [])
            for s in line['spans'] if s['text'].strip()]


def frames(page, runs, expected):
    boxes = [d['rect'] for d in page.get_drawings() if d['type'] == 's' and len(d['items']) == 1 and
             d['items'][0][0] == 're' and d['color'] and tuple(round(x, 2) for x in d['color']) == (.60, .69, .74)]
    found = {}
    for box in boxes:
        labels = [s for s in runs if s['color'] == NUMBER and re.fullmatch(r'\d\d', s['text'].strip()) and Rect(s['bbox']) in box]
        check(len(labels) == 1, '原生图框编号无法确定')
        label = labels[0]
        number = int(label['text'])
        title = [s for s in runs if s['color'] == TITLE and Rect(s['bbox']) in box and
                 abs(s['size']-label['size']) < .02 and abs(s['bbox'][1]-label['bbox'][1]) < 3]
        heading = ''.join(s['text'] for s in sorted(title, key=lambda x: x['bbox'][0]))
        check(heading and number not in found and box in page.rect, '图框标题或位置无效')
        found[number] = (box, ' '.join(heading.split()))
    check(set(found) == set(range(1, expected+1)), '图框数量变化，请先复查导出版本和颜色')
    return found


def chapters(d, page, runs):
    t = d['spec']['hub']
    n = 10 + 2*((len(t['io'])+1)//2) + (2 if t.get('external5V') else 0)
    blocks = frames(page, runs, n)
    groups = [(1, 2), (3, 4), (5,), (6,), (7,), (8,), (9, 10)] + [(i,) for i in range(11, n+1)]
    result = []
    for nums in groups:
        clip = Rect(blocks[nums[0]][0])
        for i in nums[1:]:
            clip |= blocks[i][0]
        clip += (-1.25, -1.25, 1.25, 1.25)
        check(clip in page.rect and not any(c['clip'].intersects(clip) for c in result), '相邻分区重叠')
        spans = [s for s in runs if Rect(s['bbox']).intersects(clip)]
        check(all(Rect(s['bbox']) in clip for s in spans), '分区裁切触及文字')
        result.append(dict(clip=clip, title=' / '.join(blocks[i][1] for i in nums), nums=nums, spans=spans,
                           size=PORTRAIT if nums[0] in (1, 3, 5, 7) else LANDSCAPE))
    return result


def assign(parts, groups, runs, count):
    # A circuit page is located by the actual native designator on that page.
    ref_page = {}
    for pg, chapter in enumerate(groups, 1):
        for s in chapter['spans']:
            if s['color'] == REF:
                ref = s['text'].strip()
                check(ref not in ref_page, '原生位号重复 '+ref)
                ref_page[ref] = pg
    check(Counter(ref_page.keys()) == Counter(c['ref'] for c in parts), '图框与器件位号不一致')
    check(Counter(s['text'].strip() for s in runs if s['color'] == VALUE) == Counter(c['value'] for c in parts),
          '原图器件值与设计不同')
    endpoints, seen = defaultdict(lambda: defaultdict(list)), set()
    for c in parts:
        for pad in c['pads']:
            name = c['ref'] + '.' + str(pad['number'])
            check(name not in seen, '焊盘号重复 '+name)
            seen.add(name)
            endpoints[pad.get('net') or ''][ref_page[c['ref']]].append(name)
    check(len(seen) == count, 'IPC 焊盘数不符')
    check(set(endpoints)-{''} == {s['text'].strip() for s in runs if s['color'] == NET}, 'PDF 网络集合与板上不同')
    return endpoints


def key_for(net):
    return (0, MAJOR.index(net)) if net in MAJOR else (1, natural(net)) if net else (2, 0)


def index_pages(nodes):
    pages = [[]]
    y, bottom = 110, PORTRAIT[1]-52
    for net in sorted(nodes, key=key_for):
        rows = []
        for pg, pads in sorted(nodes[net].items()):
            line = ''
            for pin in sorted(pads, key=natural):
                new = (line+'  '+pin).strip()
                if len(new) > 56:
                    rows.append((pg, line))
                    line = pin
                else:
                    line = new
            rows.append((pg, line))
        h = 25 + 16*(len(rows)-1)
        if y+h > bottom:
            pages.append([])
            y = 110
        check(y+h <= bottom, '单网超出索引页')
        pages[-1].append((y, h, net, sum(map(len, nodes[net].values())), rows))
        y += h
    return pages


def box(p, r, fill):
    p.draw_rect(Rect(r), fill=fill, color=None)


def text(p, x, y, value, size=10, color=INK, face=None, right=False, limit=None):
    label = str(value)
    face = face or ('helv' if label.isascii() else 'Han')
    if face == 'Han':
        p.insert_font(fontname='Han', fontbuffer=ZH.buffer)
    width = FONTS[face].text_length(label, fontsize=size)
    if limit and width > limit:
        size *= limit/width
        width = limit
    check(size > 5.1, '文本过长 '+label)
    if right:
        x -= width
    check(x >= 0 and x+width <= p.rect.width+.1 and y >= size and y < p.rect.height-2, '文字越界 '+label)
    p.insert_text((x, y), label, fontsize=size, fontname=face, color=color)
    return width


def fit(src, r):
    r = Rect(r)
    ratio = min(r.width/src.width, r.height/src.height)
    x = r.x0 + (r.width-src.width*ratio)/2
    y = r.y0 + (r.height-src.height*ratio)/2
    return Rect(x, y, x+src.width*ratio, y+src.height*ratio)


class Book:
    def __init__(self, design, proof, source):
        self.d, self.proof = design, proof
        self.source = source
        self.s = design['spec']
        self.hub = self.s['hub']
        self.parts = design['board']['components']
        self.hash = proof['manufacturing']['hashes']['schematic.pdf']
        check(len(source) == 1 and not source[0].rotation, '需要专业版导出的单页横排文字原理图')
        self.runs = texts(source[0])
        self.groups = chapters(design, source[0], self.runs)
        self.nodes = assign(self.parts, self.groups, self.runs, proof['manufacturing']['ipcPins'])
        self.tables = index_pages(self.nodes)
        self.index = 1+len(self.groups)
        self.total = self.index+len(self.tables)
        self.targets = {net: i for i, rows in enumerate(self.tables, self.index) for y, h, net, n, lines in rows}
        self.links = []
        self.toc = []
        self.min_text = 100

    def goto(self, p, area, page):
        area = Rect(area)
        check(area in p.rect and page in range(self.total) and not area.is_empty, '链接越界')
        self.links.append((p.number, area, page))

    def header(self, p, title, detail):
        self.toc.append([1, title, p.number+1])
        w, h = p.rect.width, p.rect.height
        box(p, (0, 0, w, 5), TEAL)
        text(p, MARGIN, 30, 'WISHPCB', 12, TEAL, 'hebo')
        text(p, MARGIN+74, 30, self.d['id'], 9, GREY, 'cour')
        if p.number:
            text(p, w-115, 30, '目录', 10, TEAL, right=True)
            self.goto(p, (w-145, 14, w-111, 38), 0)
        text(p, w-MARGIN, 30, '焊盘索引', 10, TEAL, right=True)
        self.goto(p, (w-79, 14, w-MARGIN+5, 38), self.index)
        text(p, MARGIN, 64, title, 19, INK, limit=w-214)
        text(p, w-MARGIN, 63, detail, 10, TEAL, 'cobo', right=True)
        box(p, (MARGIN, h-39, w-MARGIN, h-38.4), LINE)
        text(p, MARGIN, h-21, '嘉立创 EDA 原生原理图', 8.5, GREY)
        text(p, MARGIN+97, h-21, 'SHA256 / '+self.hash[:16], 8.4, GREY, 'cour')
        text(p, w-MARGIN, h-21, '%02d    /    %02d' % (p.number+1, self.total), 10, TEAL, 'cobo', right=True)

    def cover(self, p):
        self.header(p, '通信调试板  /  原理图与焊盘索引', 'A4   /   WISHPCB')
        b, t = self.d['board'], self.hub
        x, end = MARGIN, p.rect.width-MARGIN
        text(p, x, 89, self.s['mcu'], 12, TEAL, 'cobo')
        text(p, x+122, 89, '%g × %g mm    /    %s 层    /    R%g' %
             (b['widthMm'], b['heightMm'], self.s['layerCount'], b.get('cornerRadiusMm', 0)), 10, GREY)
        text(p, end, 89, '主板独立供电' if t.get('external5V') else 'USB 单线供电', 10, GREY, right=True)
        box(p, (x, 110, end, 175), PALE)
        for i, (number, name) in enumerate([
                (len(self.parts), '器件'), (len(self.nodes)-int('' in self.nodes), '网络'),
                (self.proof['manufacturing']['ipcPins'], '焊盘'), ('0  /  0', 'ERC  /  DRC')]):
            left = x+18+130*i
            text(p, left, 139, number, 17, INK, 'hebo')
            text(p, left, 159, name, 9, GREY)
        top = 209
        text(p, x, top, '原图分区', 12, INK)
        text(p, x+63, top-.5, '点击图框跳转', 8.5, TEAL)
        right = 340
        text(p, right, top, '图册目录', 12, INK)
        text(p, end, top, '页码', 9, GREY, right=True)
        area = fit(self.source[0].rect, (x, 226, 315, 560))
        p.show_pdf_page(area, self.source, 0)
        matrix = self.source[0].rect.torect(area)
        for number, item in enumerate(self.groups, 1):
            self.goto(p, item['clip']*matrix, number)
            y = 218 + (number-1)*25
            if number % 2:
                box(p, (right-5, y, end+4, y+24.5), PALE)
            name = item['title'].split('·')[0].strip()
            text(p, right+3, y+16, name, 9.6, INK, limit=end-right-39)
            text(p, end-4, y+16, '%02d' % (number+1), 10, TEAL, 'cobo', right=True)
            self.goto(p, (right-5, y, end+5, y+24.5), number)
        box(p, (right-5, 559, end+4, 586), MINT)
        text(p, right+3, 577, '全部网络与焊盘', 10, TEAL)
        text(p, end-4, 577, '%02d' % (self.index+1), 10, TEAL, 'cobo', right=True)
        self.goto(p, (right-5, 559, end+4, 586), self.index)
        text(p, x, 580, '专业版  '+self.proof['version']+'    /    原理图  P1', 9, GREY)
        box(p, (x, 612, end, 767), MINT)
        text(p, x+16, 638, '查线与首板核对', 12, TEAL)
        for i, line in enumerate([
            '点电路中的蓝色网络名进入索引，按索引右侧的页码回到器件所在图页。',
            '索引按实际 PCB 焊盘列出连接。NC 行内各脚相互独立，不属于同一个网络。',
            'J4 接限流稳压 5.00 V ±2%。元件面朝上、USB 朝右，J4 右正左地。'
            if t.get('external5V') else 'J1 由 USB 供电。首测断开电脑和外设，使用限流电源，不并接正极。',
            '只用于共地低压台架。先确认接线与极性。未经实物验证，投产前须复核。',
        ]):
            text(p, x+16, 665+25*i, line, 10, INK, limit=end-x-32)

    def signals(self, p, area):
        # Use the space beside the narrow download panel for a real board key.
        x, end = area.x1+18, p.rect.width-MARGIN
        y = area.y0+3
        text(p, x, y+20, '按板边顺序核对', 14, INK)
        text(p, x, y+41, '元件面朝上，USB 朝右，下沿从左至右。', 9, GREY, limit=end-x)
        parts = {c['ref']: c for c in self.parts}
        y += 65
        for e in sorted(self.hub['io'], key=lambda e: e['slot']):
            tag = 'P'+str(e['i']+1)
            ref = 'J'+str(11+e['i'])
            kind = {'uart':'TTL', 'can':'CAN'}.get(e['type'], 'RS-'+e['type'])
            pins = sorted(parts[ref]['pads'], key=lambda a: a['x'])
            check(3 <= len(pins) <= 5 and len({p['x'] for p in pins}) == len(pins), '不是直排单行端口')
            box(p, (x, y, end, y+112), PALE)
            text(p, x+11, y+19, tag+'   /   '+ref+'   /   '+kind, 11, TEAL, 'cobo')
            text(p, end-11, y+19, '螺钉端子' if e.get('connector') == 'screw' else '排针', 9, GREY, right=True)
            speed = ('%g kbit/s' % (e['rate']/1000)) if e['type']=='can' else str(e['rate'])+' '+e['format']
            text(p, x+11, y+37, speed+'    '+e['tx']+' / '+e['rx'], 9.6, INK, 'cour')
            width = (end-x-18)/len(pins)
            labels = {'A':'A+', 'B':'B-', 'Y':'Y+', 'Z':'Z-', 'H':'CANH', 'L':'CANL'}
            for i, pad in enumerate(pins):
                left = x+10+i*width
                name = pad['net'].removeprefix(tag+'_')
                box(p, (left, y+47, left+width-3, y+81), MINT if name!='GND' else LINE)
                text(p, left+6, y+60, ref+'.'+str(pad['number']), 8.3, GREY, 'cour')
                text(p, left+6, y+75, labels.get(name, name), 10, INK, 'cobo', limit=width-13)
            load = e.get('terminationOhm', 120 if e.get('term') else 0)
            note = ('接收端' if e['type']=='422' else '')+('可跳选 %s Ω    /    J%d' % (load, 21+e['i']) if load else '未装端接')
            if e['type'] not in ('can','422','485'):
                note = '按接线卡核对电平和跳帽'
            text(p, x+11, y+100, note, 9, GREY, limit=end-x-22)
            self.goto(p, (x, y, end, y+112), next(j for j, a in enumerate(self.groups, 1) if 11+e['i'] in a['nums']))
            y += 122
        text(p, x, y+20, '点接口信息可打开相应原理图。', 9, TEAL)
        text(p, x, y+40, '按极性与信号方向接线，跳帽默认断开。', 9, GREY, limit=end-x)

    def circuit(self, p, chapter):
        src = chapter['clip']
        ns = chapter['nums']
        self.header(p, chapter['title'], 'P1    /    '+' + '.join('%02d' % n for n in ns))
        w, h = p.rect.width, p.rect.height
        area = fit(src, (MARGIN-3, 80, w-MARGIN+3, h-93))
        if ns == (7,):
            area += (MARGIN-area.x0, 0, MARGIN-area.x0, 0)
            self.signals(p, area)
        scale = area.width/src.width
        self.min_text = min(self.min_text, min(s['size'] for s in chapter['spans'])*scale)
        p.show_pdf_page(area, self.source, 0, clip=src)
        transform = src.torect(area)
        for s in chapter['spans']:
            if s['color'] == NET:
                self.goto(p, Rect(s['bbox'])*transform, self.targets[s['text'].strip()])
        nets = sorted((net for net, groups in self.nodes.items() if net and p.number in groups), key=key_for)
        y, x = h-74, MARGIN
        text(p, x, y+15, '本页网络  '+str(len(nets)), 9.0, GREY)
        x += 72
        for i, name in enumerate(nets):
            width = len(name)*5.4 + 18
            if x+width > w-MARGIN-46:
                text(p, x, y+15, '+%d' % (len(nets)-i), 10, TEAL, 'cobo')
                self.goto(p, (x, y, x+36, y+22), self.index)
                break
            box(p, (x, y, x+width, y+22), MINT)
            text(p, x+9, y+14.5, name, 9, TEAL, 'cobo')
            self.goto(p, (x, y, x+width, y+22), self.targets[name])
            x += width + 6

    def table(self, p, rows):
        self.header(p, '网络与焊盘索引', '%02d   /   %02d' % (p.number-self.index+1, len(self.tables)))
        end = p.rect.width-MARGIN
        box(p, (MARGIN, 82, end, 107), INK)
        for x, value in [(36, '网络'), (136, '脚数'), (181, '位号.焊盘号'), (509, '返回图页')]:
            text(p, x, 99, value, 9, WHITE)
        for i, (top, height, net, count, lines) in enumerate(rows):
            if i % 2 == 0:
                box(p, (MARGIN, top, end, top+height), PALE)
            y = top + 16
            text(p, 36, y, net or 'NC / 各自独立', 9.3, TEAL if net else GREY, 'cobo' if net else 'Han', limit=95)
            text(p, 154, y, count, 9.5, GREY, 'cour', right=True)
            for pg, pins in lines:
                text(p, 181, y, pins, 9.1, INK, 'cour', limit=315)
                text(p, 541, y, '%02d' % (pg+1), 9.6, TEAL, 'cobo', right=True)
                self.goto(p, (177, y-12, end, y+4), pg)
                y += 16
        text(p, MARGIN, p.rect.height-49, '同名网络跨页连接。点位号或右侧页码返回电路。NC 各脚独立。', 8.6, GREY)

    def render(self):
        with fitz.open() as doc:
            self.cover(doc.new_page(width=PORTRAIT[0], height=PORTRAIT[1]))
            for group in self.groups:
                w, h = group['size']
                self.circuit(doc.new_page(width=w, height=h), group)
            for rows in self.tables:
                self.table(doc.new_page(width=PORTRAIT[0], height=PORTRAIT[1]), rows)
            active = None
            for number, area, dest in self.links:
                if active is None or active.number != number:
                    active = doc[number]
                active.insert_link({'kind': fitz.LINK_GOTO, 'from': area, 'page': dest, 'to': Point(0, 0)})
            doc.set_metadata({'title':'愿板 · 原理图与焊盘索引 · '+self.d['id'], 'author':'WishPCB',
                              'subject':'schematic.pdf SHA-256 '+self.hash})
            doc.set_toc(self.toc)
            check(self.min_text >= 5, '最小图中文字不足 5 pt')
            return doc.tobytes(garbage=4, deflate=True, no_new_id=True)

    def verify(self, data):
        # Inspect the final PDF, including all internal links and visible
        # native part numbers, values, network labels and index endpoints.
        with fitz.open('pdf', data) as doc:
            check(len(doc) == self.total == len(doc.get_toc()), '页数或书签数错误')
            links, raw, pads = [], [], []
            for page in doc:
                for a in page.get_links():
                    check(a['kind'] == fitz.LINK_GOTO and a['from'] in page.rect, '链接类型或位置不符')
                    links.append((page.number, a['page']))
                if 0 < page.number < self.index:
                    raw.extend(texts(page))
                    check(not page.get_images(), '原生电路不能转为图片')
                if page.number >= self.index:
                    pads.extend(re.findall(r'\b[A-Z]+[0-9]+\.[A-Za-z0-9]+\b', page.get_text()))
            check(Counter(links) == Counter((i, j) for i, rect, j in self.links), '导出后链接不符')
            for key in (REF, VALUE, NET):
                labels = lambda spans: Counter(s['text'].strip() for s in spans if s['color'] == key)
                check(labels(raw) == labels(self.runs), '导出后标注不符 '+str(key))
            check(Counter(pads) == Counter(pin for group in self.nodes.values() for row in group.values() for pin in row),
                  '焊盘索引存在重复或遗漏')
        return {'id':self.d['id'], 'source':self.hash, 'sha256':digest(data), 'pages':self.total,
                'sections':sum(len(c['nums']) for c in self.groups), 'circuits':len(self.groups),
                'labels':sum(s['color'] == NET for s in self.runs), 'links':len(links),
                'parts':len(self.parts), 'pads':len(pads), 'nets':len(self.nodes)-int('' in self.nodes),
                'minPt':round(self.min_text, 2)}


def build(path):
    d, proof, data = read_project(path)
    with fitz.open('pdf', data) as doc:
        book = Book(d, proof, doc)
        result = book.render()
        return result, book.verify(result)


def main():
    if sys.argv[1:] == ['--pipe']:
        limit = 96*1024*1024
        data = sys.stdin.buffer.read(limit+1)
        check(len(data) <= limit, '输入归档过大')
        result, detail = build(BytesIO(data))
        sys.stdout.buffer.write(json.dumps(detail).encode('ascii')+b'\n'+result)
        return
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('source', type=Path, help='离线交付目录、工程 ZIP 或交付 ZIP')
    cli.add_argument('--out', type=Path, help='保存到新的 PDF 文件')
    cli.add_argument('--check', action='store_true', help='仅验证，不写入文件')
    args = cli.parse_args()
    if args.check == bool(args.out):
        cli.error('请指定 --out 文件名或 --check')
    result, detail = build(args.source)
    if args.out:
        check(args.out.suffix.lower() == '.pdf', '请使用 .pdf 后缀')
        args.out.parent.mkdir(exist_ok=True, parents=True)
        with args.out.open('xb') as f:
            f.write(result)
    print(json.dumps(detail, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, FileExistsError) as exc:
        sys.exit('无法生成图册。'+str(exc))
