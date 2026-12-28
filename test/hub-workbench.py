from playwright.sync_api import sync_playwright
from pathlib import Path
from zipfile import ZipFile
import argparse, tempfile, re, hashlib, io
parser=argparse.ArgumentParser(description='Exercise the local workbench with the verified four-port project. No EDA edits or device I/O.')
parser.add_argument('design')
parser.add_argument('--port',type=int,default=4173)
parser.add_argument('--channel',default=None)
parser.add_argument('--expect-book',choices=['included','none'])
args=parser.parse_args()
design=args.design
assert re.fullmatch(r'v[1-9][0-9]*-[0-9a-f]{12}',design)
site='http://127.0.0.1:'+str(args.port)
with tempfile.TemporaryDirectory() as scratch, sync_playwright() as pw:
    root=Path(scratch)
    b=pw.chromium.launch(channel=args.channel,headless=True)
    p=b.new_page(viewport={'width':1600,'height':992},accept_downloads=True)
    p.set_default_timeout(25000)
    errs=[]
    p.on('pageerror',lambda ex:errs.append(str(ex)))
    p.on('response',lambda r:print('response',r.status,r.url) if r.status>=400 and 'favicon' not in r.url else None)
    def snap(name):
        p.screenshot(path=root/(name+'.png'))
        print(name,'viewport',p.evaluate('[document.documentElement.scrollWidth,document.documentElement.scrollHeight]'),'errors',errs)
    try:
        p.goto(site+'/#'+design)
        p.wait_for_selector('#graphic svg')
        print(p.inner_text('#title'),p.inner_text('#content')[:380],p.inner_text('#feedback')[:100])
        assert 'WishPCB' in p.inner_text('#release')
        assert '通信调试台' in p.inner_text('#content')
        compact_lab='SN65HVD1470DR' in p.inner_text('#content') and '2.5 V' in p.inner_text('#content')
        if compact_lab:
            for label in ('±20 V','100 ns','THVD2410DR','单侧预留','高阻'):
                assert label in p.inner_text('#content'), label
            p.click('#content button[data-net="P3_EN"]')
            assert p.input_value('#net')=='P3_EN'
            assert p.locator('#graphic [data-net="P3_EN"]').count()>0
        if 'P4_EN' in p.locator('#content').inner_html():
            assert '高阻' in p.inner_text('#content')
            p.click('#content button[data-net="P4_EN"]')
            assert p.input_value('#net')=='P4_EN'
            assert p.locator('#graphic [data-net="P4_EN"]').count()>0
        dual='P1_EN' in p.locator('#content').inner_html() and '1.8 V' in p.inner_text('#content')
        if dual:
            assert 'TXU0101DBVR × 2' in p.inner_text('#content')
            assert '未许可时 TX 高阻' in p.inner_text('#content')
            manual='TX 需手动拔帽断开' in p.inner_text('#content')
            assert manual == ('P2_EN' not in p.locator('#content').inner_html())
            p.click('#content button[data-net="P1_EN"]')
            assert p.input_value('#net')=='P1_EN'
            assert p.locator('#graphic [data-net="P1_EN"]').count()>0
        termination='J22 接收端接 100 Ω' in p.inner_text('#content')
        if termination:
            assert all(t in p.inner_text('#content') for t in ('无板载端接','J23 接收端接 120 Ω','J22','J23','J24'))
            assert p.get_by_role('button',name="P2 接收端接改为 120 Ω",exact=True).count()==1
        split='EXT5V' in p.locator('#graphic').inner_html() or 'J4 · 5.00 V' in p.inner_text('#content')
        if split:
            assert all(x in p.inner_text('#content') for x in ('J4 · 5.00 V ±2%','右正左负','独立供主板'))
            assert p.get_by_role('button',name='改回 USB 单线',exact=True).count()==1
            assert p.locator('#graphic [data-net="EXT5V"]').count()>0
            assert p.locator('#graphic [data-net="VIN_SAFE"]').count()>0
        snap('workbench')
        station='PLC' in p.inner_text('#content')
        if station:
            assert all(v in p.inner_text('#content') for v in ['打印机','HMI','控制器'])
        for i in ([1,2,3,4] if station or compact_lab or dual or termination else [4,2,3,1]):
            key='通道 P'+str(i)
            p.click('#content button[data-net="'+key+'"]')
            assert p.input_value('#net')==key
            assert 'J1'+str(i) in p.inner_text('#legend')
            assert p.locator('[data-net="P'+str(i)+'_DOUT"]').count()>0
        snap('canpcb')
        p.click('[data-mode=sch]')
        assert 'TCAN330DR' in p.inner_text('#legend')
        snap('cansch')
        p.click('#original')
        p.wait_for_selector('#graphic img')
        p.locator('#graphic img').evaluate('img=>img.decode()')
        p.click('#original')
        p.click('[data-mode=pcb]')
        with p.expect_download() as down:p.click('[href="/api/link/'+design+'"]')
        client=Path(down.value.path()).read_bytes()
        saved=Path('workspace',design,'firmware','link.html').read_bytes()
        assert b'function stopAttempt' in client and b'quietKey' in client
        with p.expect_download() as down:p.click('[href="/api/bench/'+design+'"]')
        bench=Path(down.value.path()).read_bytes()
        assert len(bench)>10000
        with p.expect_download() as down:p.click('[href="/api/power/'+design+'"]')
        power=Path(down.value.path()).read_bytes()
        assert design.encode() in power and b'power.csv' in power and b'C25.2' in power
        with p.expect_download() as down:p.click('[href="/api/assembly/'+design+'"]')
        assembly=Path(down.value.path()).read_bytes()
        assert len(assembly)>10000 and design.encode() in assembly
        with p.expect_download() as down:p.click('[href="/api/copper/'+design+'"]')
        copper=Path(down.value.path()).read_bytes()
        assert design.encode() in copper
        with p.expect_popup() as popup:p.click('[href="/api/fit3d/'+design+'"]')
        viewer=popup.value
        viewer.wait_for_selector('#holes button')
        assert viewer.inner_text('#version')==design
        with viewer.expect_download() as f:viewer.click('#step')
        step=Path(f.value.path()).read_bytes()
        viewer.close()
        with p.expect_download() as down:p.click('[href="/api/mechanical/'+design+'"]')
        with ZipFile(down.value.path()) as z:
            assert z.testzip()==None
            assert set(z.namelist())=={'fit-check.pdf','mechanical/outline-mount.dxf','mechanical/access-map.dxf','mechanical/access.csv','mechanical/README.txt','fit-3d.html','mechanical/board-fit.step'}
            assert step==z.read('mechanical/board-fit.step')
            drawings={name:z.read(name) for name in z.namelist()}
            assert drawings['fit-check.pdf'].startswith(b'%PDF-')
            assert design.encode() in drawings['mechanical/README.txt']
        desk=p.locator('#makeDesk')
        binary='编译固件' in desk.inner_text()
        with p.expect_download(timeout=90000) as down:desk.click()
        raw=Path(down.value.path()).read_bytes()
        assert down.value.suggested_filename=='WishPCB-'+design+'-desk-'+hashlib.sha256(raw).hexdigest()[:12]+'.zip'
        with ZipFile(io.BytesIO(raw)) as z:
            assert z.testzip() is None
            assert design.encode() in z.read('index.html')
            printed='schematic-A4.pdf' in z.namelist()
            assert (b'href="schematic-A4.pdf"' in z.read('index.html')) == printed
            if args.expect_book:
                assert printed==(args.expect_book=='included')
            if printed:
                assert z.read('schematic-A4.pdf').startswith(b'%PDF-')
                assert hashlib.sha256(z.read('project/native/schematic.pdf')).hexdigest().encode() in z.read('schematic-A4.pdf')
            print('book',printed)
            assert z.read('project/firmware/link.html')==client
            assert z.read('project/bench.html')==bench
            assert z.read('project/power.html')==power
            assert z.read('project/copper.html')==copper
            assert any('-link-' in f and f.endswith('.zip') for f in z.namelist())==binary
            names=[f for f in z.namelist() if f.startswith('project/WishPCB-'+design+'-') and '-link-' not in f]
            assert len(names)==1
            origin=z.read(names[0])
            for line in z.read('SHA256SUMS.txt').decode('utf-8').splitlines():
                expected,name=line.split('  ',1)
                assert expected==hashlib.sha256(z.read(name)).hexdigest()
            print('desk',design,len(z.filelist),'binary',binary)
        for panel in ['selection','bom','checks','overview']:
            p.click('.tabs [data-panel='+panel+']')
            print(panel,p.inner_text('#content')[:80])
        with p.expect_download() as down:p.click('#export')
        assert origin==Path(down.value.path()).read_bytes()
        with ZipFile(down.value.path()) as z:
            assert z.testzip()==None and z.read('native/gerber.zip')
            assert z.read('bench.html')==bench and z.read('power.html')==power
            assert z.read('firmware/link.html')==client
            if client!=saved:
                assert z.read('snapshot/firmware/link.html.txt')==saved
                assert z.read('firmware-release.json') and b'can_ack(' in z.read('firmware/can.h')
            assert z.read('assembly.html')==assembly
            assert z.read('copper.html')==copper
            for name,data in drawings.items():assert z.read(name)==data,name
            (root/'review.html').write_bytes(z.read('review.html'))
            print('exported',len(z.filelist))
        p.click('#new')
        p.locator('#shortcuts').evaluate('el=>el.open=true')
        p.get_by_role('button',name='主板独立供电的双仪表工位',exact=True).click()
        p.wait_for_selector('#content:has-text("J4 · 5.00 V ±2%"):has-text("SN65HVD1470DR"):has-text("THVD2410DR")')
        assert '外接稳压 5 V' in p.input_value('#prompt')
        assert not re.search(r'STM32|TXU|THVD|SN65|B240|CH340',p.input_value('#prompt'))
        p.get_by_role('button',name="两块目标板独立供电",exact=True).click()
        p.wait_for_selector('#content:has-text("3.3 V 目标板参考"):has-text("TXU0101DBVR × 2"):has-text("TXU0202DCUR")')
        assert '100 Ω 直连' not in p.inner_text('#content')
        assert '目标板独立供电' in p.input_value('#prompt')
        p.get_by_role('button',name="双仪表工位与分口端接",exact=True).click()
        p.wait_for_selector('#content:has-text("接收侧100 Ω"):has-text("无板载端接"):has-text("接收侧120 Ω")')
        assert '100 Ω 双绞线' in p.input_value('#prompt') and 'THVD' not in p.input_value('#prompt')
        p.get_by_role('button',name="线缆直连与排针混排",exact=True).click()
        p.wait_for_selector('#content:has-text("STM32F072C8T6"):has-text("螺钉端子"):has-text("排针")')
        assert '线缆直接拧紧' in p.input_value('#prompt') and 'JL102' not in p.input_value('#prompt')
        snap('terminals')
        p.get_by_role('button',name='两路逻辑口分别控制 TX',exact=True).click()
        p.wait_for_selector('#content:has-text("TXU0101DBVR × 2"):has-text("TX 需手动拔帽断开"):has-text("未许可时 TX 高阻")')
        assert '100 Ω 直连' in p.inner_text('#content')
        assert 'STM32' not in p.input_value('#prompt') and 'TXU' not in p.input_value('#prompt')
        snap('logic')
        p.get_by_role('button',name="按收发器条件选型",exact=True).click()
        p.wait_for_selector('#content:has-text("STM32F072C8T6"):has-text("SN65HVD1470DR"):has-text("THVD2410DR")')
        assert '±20 V' in p.input_value('#prompt') and 'THVD' not in p.input_value('#prompt')
        p.get_by_role('button',name="四设备联合调试",exact=True).click()
        p.wait_for_selector('#content:has-text("STM32F072C8T6"):has-text("打印机"):has-text("HMI")')
        assert 'PLC' in p.input_value('#prompt') and 'STM32' not in p.input_value('#prompt')
        p.get_by_role('button',name="多协议通信调试台",exact=True).click()
        p.wait_for_selector('#content:has-text("通信接口"):has-text("STM32F072C8T6")')
        snap('preview')
        p.get_by_role('button',name='紧凑四口通信台',exact=True).click()
        p.wait_for_selector('#content:has-text("96 × 68 mm"):has-text("STM32F072C8T6")')
        snap('compact')
        p.fill('#prompt','USB 转单路 3.3V TTL，9600，双层板，不要灯，不要按键，常规布局。')
        p.wait_for_selector('#content:has-text("通信接口"):has-text("STM32F030C8T6")')
        p.click('#trial')
        p.wait_for_selector('#trialGraphic svg',timeout=65000)
        snap('trial')
        p.click('#trialSch')
        assert p.locator('#trialGraphic svg').count()>0
        p.click('#trialBack')
        p.goto(site+'/auto.html#new')
        p.click('button[data-sample=channels]')
        wish=p.input_value('#wish')
        assert '两路 RS-485' in wish and 'TTL' in wish
        p.fill('#wish','共地USB调试板，CAN 250 kbit/s 和 RS-422 115200，四层板，R3，常规布局。')
        p.click('#try')
        p.wait_for_selector('#page .frame img',timeout=65000)
        assert 'THVD1452DR' in p.inner_text('#page') and 'TCAN330DR' in p.inner_text('#page')
        assert '复位与许可' in p.inner_text('#page')
        snap('gallery')
        p.goto((root/'review.html').as_uri())
        for i in [1,4,2,3]:
            target='P'+str(i)
            p.click('[data-target='+target+']')
            assert p.input_value('#lookup')==target
            assert 'J1'+str(i) in p.inner_text('#wires')
            assert p.locator('svg .picked[data-net="'+target+'_DIN"]').count()>=2
            if i==4:snap('review')
            p.get_by_role('button',name=target+'_DIN',exact=True).first.click()
            assert target+'_DIN' in p.inner_text('#message')
        assert not errs,errs
        print('all workbench OK')
    except Exception:
        print('errors',errs)
        snap('problem')
        print(p.inner_text('body')[:600])
        raise
    finally:
        b.close()
