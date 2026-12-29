"""Test the offline library and local file links without using any hardware."""
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import argparse,zipfile,hashlib,json

parser=argparse.ArgumentParser()
parser.add_argument('folder',type=Path)
parser.add_argument('--channel',default=None)
parser.add_argument('--screenshots',type=Path)
args=parser.parse_args()
root=args.folder.resolve(strict=True)
rows=json.loads((root/'records.json').read_text(encoding='utf8'))
checksums={}
for line in (root/'SHA256SUMS.txt').read_text(encoding='utf8').splitlines():
    h,f=line.split('  ',1)
    assert f not in checksums
    checksums[f]=h
    path=(root/f).resolve(strict=True)
    assert root in path.parents and hashlib.sha256(path.read_bytes()).hexdigest()==h,f
print(len(rows),'records and SHA256 ok')
with sync_playwright() as pw:
    b=pw.chromium.launch(channel=args.channel,headless=True)
    p=b.new_page(viewport={'width':1550,'height':990},accept_downloads=True)
    p.set_default_timeout(10000)
    errors=[]
    p.on('pageerror',lambda ex:errors.append(str(ex)))
    p.goto((root/'index.html').as_uri())
    books=[name for name in checksums if name.endswith('/schematic-A4.pdf')]
    if books:
        receipts=p.evaluate('records.map(r=>[r.folder,r.id,r.schematic,r.book])')
        assert len(rows)==len(books)==len(receipts)
        for (folder,ident,source,note),row in zip(receipts,rows):
            assert note['id']==ident and note['source']==source==checksums[folder+'/native/schematic.pdf']
            assert checksums[folder+'/schematic-A4.pdf']==note['sha256']
            assert (note['parts'],note['pads'],note['nets'])==(row['parts'],row['pins'],row['nets'])
            assert note['minPt']>=5 and note['links']>=note['labels']>=row['nets']
    def check_book():
        item=p.locator('#book')
        if not books:
            assert not item.is_visible()
            return
        expected=p.locator('#project').get_attribute('href').rsplit('/',1)[0]
        assert item.is_visible() and item.get_attribute('href')==expected+'/schematic-A4.pdf'
        assert expected+'/schematic-A4.pdf' in checksums
        assert item.get_attribute('target')=='_blank'
        assert 'A4 图册' in item.inner_text()
    def snap(name):
        if args.screenshots:
            args.screenshots.mkdir(exist_ok=True,parents=True)
            p.screenshot(path=args.screenshots/('library-'+name+'.png'))
    def check_art():
        p.locator('#art').evaluate('(img)=>img.decode()')
        assert p.locator('#art').evaluate('(img)=>img.naturalWidth')>0
    try:
        assert not errors,errors
        items=p.locator('#matches button')
        assert items.count()==len(rows)
        check_art()
        check_book()
        snap('desktop')
        for mode in ['sheet','native','pcb']:
            p.click('[data-drawing="'+mode+'"]')
            check_art()
        if any(r['key']=='main' for r in rows):
            assert p.inner_text('#title')=='四口研发台架'
            assert p.inner_text('#links').startswith('P4')
            p.click('#buses button:has-text("RS-485")')
            p.click('#buses button:has-text("CAN")')
            p.select_option('#count','4')
            p.select_option('#sort','unit')
            assert items.count()>=4
            if p.is_visible('#groups'):
                p.click('[data-group=case]')
            p.fill('#search','TRSF3221EIPWR')
            assert items.count()>=1
            assert p.inner_text('#title')=='高速 RS-232 与偶校验'
            p.click('#parent')
            expect(p.locator('#title')).to_have_text('四口研发台架')
            if any(r['key']=='guard' for r in rows):
                p.click('#peer')
                expect(p.locator('#title')).to_contain_text('高阻')
                assert '下拉 R84' in p.inner_text('#guardrails')
                p.locator('#recordPanel summary').click()
                assert '10 个位置' in p.inner_text('#records')
                assert '3,148' in p.inner_text('#records')
                p.locator('#recordPanel summary').click()
                p.select_option('#mode','gated')
                assert items.count()>=3
                p.select_option('#layers','2')
                assert items.count()==sum(r['layers']==2 and bool(r.get('highImpedance')) for r in rows)
                p.click('#matches button[data-key=highz]')
                assert '两层单口' in p.inner_text('#title')
                p.click('#clear')
                for query in ['CAN 2路485 TTL','TTL 双485 CAN','CAN + RS-485×2 + TTL']:
                    p.fill('#search',query)
                    assert items.count()>=1,query
                    assert p.locator('#matches button[data-key=implicit]').count()==1
                if any(r['key']=='compact' for r in rows):
                    p.click('#clear')
                    for query in ['≤100×70 mm 65元 R3','10×7厘米以内 65元以内 R3','板框不超100x70 预算65元 圆角R3']:
                        p.fill('#search',query)
                        assert items.count()==sum(r['unit']<=65 and r['size'][0]<=100 and r['size'][1]<=70 and r['radius']==3 for r in rows),query
                        assert p.locator('#matches button[data-key=compact]').count()==1
                    p.fill('#search','96 × 68 mm 63元 2路485')
                    assert items.count()==1
                    assert '原位替换' in p.inner_text('#title')
                    p.click('#parent')
                    expect(p.locator('#title')).to_have_text('紧凑四口研发台架')
                    assert p.inner_text('#links').startswith('P3')
                    p.fill('#search','R5 100x70')
                    assert p.locator('#matches button[data-key=exact]').count()==1
                    p.fill('#search','')
                    p.select_option('#sort','area')
                    assert items.first.get_attribute('data-key')=='mini'
                    p.click('#clear')
                if any(r['key']=='line' for r in rows):
                    p.click('#clear')
                    p.fill('#search','左起 RS-485 232 422 CAN R4')
                    with_mount=any(r['key']=='mount' for r in rows)
                    tuned=any(r['key']=='swapic' for r in rows)
                    assert items.count()==2+with_mount+2*tuned
                    p.fill('#search','PLC 9600 8E1 控制器跑 250k')
                    assert items.count()==1+with_mount+tuned and items.first.get_attribute('data-key')=='line'
                    if with_mount:
                        p.fill('#search','PLC 9600 垫圈7mm 单侧0.25mm')
                        assert items.count()==1+tuned and items.first.get_attribute('data-key')=='mount'
                        assert '7.58 mm' in p.inner_text('#fitDetail')
                        p.fill('#search','PLC 9600 垫圈7mm 单侧0.3mm')
                        assert items.count()==0
                        p.fill('#search','PLC 9600 孔径3.2mm')
                        assert items.count()==2+tuned
                        p.click('#matches button[data-key=line]')
                    for idx,name in enumerate(['PLC','打印机','HMI','控制器']):
                        assert name in p.locator('#links tr').nth(idx).inner_text()
                    if tuned:
                        p.fill('#search','PLC 921600 THVD2450DR SN65HVD1470DR')
                        assert items.count()==1 and items.first.get_attribute('data-key')=='boost'
                        p.click('#parent')
                        expect(p.locator('#title')).to_contain_text('扩展共模')
                        p.click('#parent')
                        expect(p.locator('#title')).to_contain_text('垫圈')
                        p.fill('#search','THVD2410DR SN65HVD1470DR 2.5V TTL')
                        assert items.count()>=1
                        assert p.locator('[data-key=lab]').count()==1
                        if any(r['key']=='lab2' for r in rows):
                            p.click('#matches [data-key=lab]')
                            expect(p.locator('#otherStack')).to_contain_text('1345.44')
                            p.click('#otherStack')
                            expect(p.locator('#title')).to_contain_text('固定双层')
                            expect(p.locator('#otherStack')).to_contain_text('1126.96')
                        if any(r['key']=='wire' for r in rows):
                            p.fill('#search','JL102-35005G01 排针')
                            assert items.count()==1 and items.first.get_attribute('data-key')=='wire'
                            expect(p.locator('#links')).to_contain_text('TSW-104-07-G-S')
                            p.fill('#search','JL102-35004G01 螺钉端子')
                            assert items.count()==1 and items.first.get_attribute('data-key')=='clamp'
                            expect(p.locator('#links')).to_contain_text('JL102-35004G01')
                            p.click('#parent')
                            expect(p.locator('#title')).to_contain_text('TTL 排针')
                    p.fill('#search','PLC 115200 8N2')
                    assert items.count()==0
                    p.fill('#search','控制器 500k HMI 115200 8N2 J11 115200')
                    assert items.count()==1 and items.first.get_attribute('data-key')=='shift'
                    p.click('#parent')
                    expect(p.locator('#title')).to_contain_text('PLC')
                    p.click('#clear')
                if any(r['key']=='pair' for r in rows):
                    p.click('#clear')
                    if p.is_visible('#groups'):
                        p.click('[data-group=case]')
                    p.select_option('#mode','mixed')
                    p.fill('#search','P2 3.3V 直连')
                    assert items.count()==1 and items.first.get_attribute('data-key')=='pair'
                    expect(p.locator('#guardrails')).to_contain_text('P1 的 TX 高阻')
                    expect(p.locator('#guardrails')).to_contain_text('P2 停止发送')
                    assert 'TX 手动跳帽' in p.inner_text('#links')
                    p.fill('#search','P1 1.8V 高阻 P2 3.3V 直连 跳帽 J13 螺钉端子')
                    assert items.count()==1
                    snap('pair')
                    p.fill('#search','P2 高阻')
                    assert items.count()==0
                    p.select_option('#mode','gated')
                    p.fill('#search','J12 3.3V 直连 高阻 P1 1.8V 高阻 J13 螺钉端子')
                    assert items.count()==1 and items.first.get_attribute('data-key')=='both'
                    p.click('#parent')
                    expect(p.locator('#guardrails')).to_contain_text('P2 停止发送')
                    p.click('#clear')
                if any(r['key']=='refmanual' for r in rows):
                    for key, mode in [('refgate','高阻'),('refmanual','跳帽')]:
                        p.click('#clear')
                        p.fill('#search','P2 3.3 V 独立供电 '+mode+' P1 1.8V 高阻 J13 螺钉端子')
                        assert items.count()==1 and items.first.get_attribute('data-key')==key
                        expect(p.locator('#guardrails')).to_contain_text('P2 使用目标板 3.3 V 参考')
                        assert 'RX 直连主控' not in p.inner_text('#guardrails')
                        assert '3.3 V 目标板参考' in p.inner_text('#links')
                        p.click('#parent')
                        expect(p.locator('#guardrails')).to_contain_text('P2 的 RX 直连主控')
                    p.click('#clear')
                if any(r['key']=='ends' for r in rows):
                    p.click('#clear')
                    p.fill('#search','P1 无板载端接 P2 接收侧 100 Ω P3 120 欧姆 P4 120Ω')
                    matching={r['key'] for r in rows if r['key'] in ('ends','feed','station','usbback')}
                    assert {i.get_attribute('data-key') for i in items.all()}==matching
                    p.click('#matches button[data-key=ends]')
                    expect(p.locator('#links')).to_contain_text('J22 · 接收侧 100 Ω')
                    expect(p.locator('#links')).to_contain_text('无板载端接')
                    expect(p.locator('#guardrails')).to_contain_text('跳帽默认全断开')
                    snap('ends')
                    p.fill('#search','P2 120 Ω P3 100 Ω')
                    assert items.count()==0
                    p.fill('#search','P1 无端接 J12 120 Ω J13 120 Ω P4 120Ω')
                    assert items.count()==1 and items.first.get_attribute('data-key')=='retune'
                    expect(p.locator('#links')).to_contain_text('J22 · 接收侧 120 Ω')
                    p.click('#parent')
                    expect(p.locator('#links')).to_contain_text('J22 · 接收侧 100 Ω')
                    p.click('#clear')
                if any(r['key']=='station' for r in rows):
                    p.click('#clear')
                    p.select_option('#mode','external')
                    assert {i.get_attribute('data-key') for i in items.all()}=={'station','feed','solo','mixedfeed'}
                    p.fill('#search','P2 接收侧 100 Ω')
                    assert {i.get_attribute('data-key') for i in items.all()}=={'station','feed'}
                    p.click('#matches button[data-key=station]')
                    expect(p.locator('#guardrails')).to_contain_text('J4 接 5.00 V')
                    check_book()
                    if books:
                        assert '18 页' in p.inner_text('#book') and '279 个焊盘' in p.get_attribute('#book','title')
                    snap('station')
                    p.fill('#search','外接5V')
                    p.select_option('#layers','2')
                    assert items.count()==1 and items.first.get_attribute('data-key')=='solo'
                    p.click('#clear')
                if any(isinstance(r['key'],int) and r['key']>293 for r in rows):
                    p.click('#clear')
                    p.click('[data-group=matrix]')
                    p.select_option('#mode','gated')
                    assert items.count()==sum(bool(r.get('highImpedance')) for r in rows if isinstance(r['key'],int))
                    if any(isinstance(r['key'],int) and r['key']>467 for r in rows):
                        p.select_option('#mode','mixed')
                        assert items.count()==sum(isinstance(r['key'],int) and r['key']>467 for r in rows)
                        p.click('#matches button[data-key=c468]')
                        check_book()
                        assert not p.locator('#peer').count()
                        expect(p.locator('#guardrails')).to_contain_text('跳帽')
                        p.select_option('#mode','gated')
                    p.click('#matches button[data-key=c294]')
                    assert '接收' in p.inner_text('#guardrails')
                    p.click('#peer')
                    expect(p.locator('#guardrails')).to_contain_text('跳帽')
                    p.click('#clear')
            p.fill('#search','不存在的设计')
            assert p.is_visible('#empty') and not p.is_visible('#detail')
            p.click('#clear')
            p.click('#matches button[data-key=uart]')
            check_art()
            assert '22.09' in p.inner_text('#facts')
            p.click('#clear')
        for k in ['project','image']:
            with p.expect_download() as pending:
                p.click('#'+k)
            with zipfile.ZipFile(pending.value.path()) as z:
                assert z.testzip() is None
                if k=='project':
                    assert 'bench.html' in z.namelist()
                    assert 'native/gerber.zip' in z.namelist()
                    project=json.loads(z.read('design.json'))['id']
                    if p.locator('#outline').count():
                        for key,filename in [('outline','outline-mount.dxf'),('access','access-map.dxf'),('points','access.csv')]:
                            with p.expect_download() as request:
                                p.click('#'+key)
                            assert request.value.path().read_bytes()==z.read('mechanical/'+filename)
                        assert p.locator('#fit').get_attribute('href').endswith('fit-check.pdf')
                        assert '2.81 mm' in p.inner_text('#fitDetail')
                else:assert json.loads(z.read('manifest.json'))['project']==project
        tools=[('review','[data-lane]'),('bench','#strip button'),('assembly','#board g[data-ref]'),('console','#demo')]
        if p.locator('#power').count():tools.append(('power','#selectedProbe'))
        if p.locator('#copper').count():tools.append(('copper','#drawing [data-p]'))
        if p.locator('#pinout').count():tools.append(('pinout','#pc-art svg'))
        if p.locator('#solid').count():tools.append(('solid','#holes button'))
        for k,match in tools:
            with p.expect_popup() as pending:p.click('#'+k)
            new=pending.value
            new.wait_for_selector(match)
            new.close()
        for w in [390,768,1024,1376]:
            p.set_viewport_size({'width':w,'height':896})
            assert p.evaluate('document.documentElement.scrollWidth')<=w,w
            if w==390:snap('phone')
        print('search, sort, views, downloads, links and responsive layouts OK')
        assert not errors,errors
    except Exception:
        print(errors)
        snap('issue')
        raise
    finally:b.close()
