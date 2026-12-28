"""Check the IPC-based power worksheet. No device, driver or network required."""
from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile
import csv
import json

from playwright.sync_api import sync_playwright


def inspect(folder):
    page = folder/'power.html'
    text = page.read_text(encoding='utf8')
    m = json.loads(text.split('\nconst data=',1)[1].split('\n',1)[0])
    archive = list(folder.glob('WishPCB-v?-????????????-????????????.zip'))
    assert len(archive) == 1
    with ZipFile(archive[0]) as z:
        assert z.read('power.html') == page.read_bytes()
        d = json.loads(z.read('design.json'))
        proof = json.loads(z.read('native-check.json'))
        raw = z.read('native/test.ipc')
        fw = z.read('firmware/board.h')
        assert m['profile'].encode() in fw
    assert d['id'] == proof['id'] == m['id']
    assert m['hash'] == sha256(raw).hexdigest() == proof['manufacturing']['hashes']['test.ipc']
    assert proof['ok'] and proof['manufacturing']['ok']
    b = d['board']
    assert [m['w'],m['h'],m['radius']] == [b['widthMm'],b['heightMm'],b['cornerRadiusMm']]
    assert m['holes'] == [[p['x'],p['y'],p['drill']] for p in b['holes']]
    ipc = {}
    for row in raw.decode('utf8').splitlines():
        if row[:3] in ('317','327') and row[20:26].strip() != 'VIA':
            ref = row[20:26].strip()+'.'+row[27:31].strip()
            assert ref not in ipc and row[41] == 'X' and row[49] == 'Y'
            ipc[ref] = (row[3:20].strip(), [int(row[42:49])/1000, int(row[50:57])/1000])
    assert len(m['pads']) == len(ipc) == proof['pinCount']
    assert len(m['shapes']) == len(b['components'])
    index = 0
    for shape,c in zip(m['shapes'],b['components']):
        assert shape == [c['body'][n] for n in ['x','y','width','height']]+[c['ref']]
        for pad in c['pads']:
            key = c['ref']+'.'+pad['number']
            net,at = ipc[key]
            assert (pad.get('net') or 'N/C') == net
            assert abs(at[0]-pad['x']) < .002 and abs(at[1]+pad['y']-m['h']) < .002
            assert m['pads'][index] == at+[pad.get('diameter') or pad['width'],
                                             pad.get('diameter') or pad['height'],pad.get('drill') or 0]
            index += 1
    assert len(ipc) == index
    fixed = {'C25.2':'VBUS','C9.1':'5V','C10.1':'3V3','J2.5':'NRST','J1.4':'GND'}
    assert bool(m.get('external5V')) == bool(d['spec']['hub'].get('external5V'))
    if m.get('external5V'):
        fixed.update({'C25.2':'VIN_SAFE','J4.1':'EXT5V','J4.2':'GND','C24.1':'VBUS','C23.1':'USB_V3',
                      'C27.1':'3V3','C28.1':'VBUS','R13.1':'BR_TX','R12.1':'BR_RX','R10.1':'TX1','R11.1':'RX1'})
    points = [r for _,r,_ in m['core']]
    assert {ref:ipc[ref][0] for ref in points} == fixed
    links = d['spec']['hub']['links']
    assert len(m['ports']) == len(links)
    for i,(p,spec) in enumerate(zip(m['ports'],links),1):
        tag = 'P'+str(i)
        jack = 'J'+str(i+10)
        assert p['tag'] == tag and p['jack'] == jack
        points.extend(p['points'])
        names = [ipc[r][0] for r in p['points']]
        assert 'GND' in names
        if spec['type'] == 'uart':
            ext = spec['level'] != 3.3 or spec.get('targetRef',False)
            assert p['kind'] == ('external' if ext else 'direct')
            assert (tag+'_REF' in names) == ext
            assert tag+('_BIN' if ext else '_DOUT') in names
            assert tag+'_RX' in names
            assert p['txHiZ'] == bool(d['spec']['hub']['io'][i-1].get('txHiZ'))
            if not ext:
                assert '拔 TX 跳帽不能断开 RX' in p['guide']
        else:
            assert p['kind'] == spec['type']
            assert bool(p['driver']) == (spec['type']=='422')
            if p['driver']:
                assert p['driver']['chip'] == 'U'+str(10+i)
                assert p['driver']['min'] == (3.2 if p['part']=='SN65HVD1470DR' else 3.15)
                assert tag+'_Y' in names and tag+'_Z' in names and names.count('3V3') == 2
            if spec['type'] != '232':
                r = spec.get('terminationOhm',120 if d['spec']['hub']['io'][i-1]['term'] else 0)
                assert (tag+'_TERM' in names) == bool(r) == bool(p['load'])
                if r:
                    assert p['load']['ohm'] == r
                    assert p['load']['watts'] == (.5 if r==100 else .25)
                    assert p['load']['ref'] == 'R'+str(40+i)
                assert (str(r)+' Ω' if r else '无板载端接') in p['status']
    assert len(points) == len(set(points)) == len(m['probes'])
    for ref in points:
        assert m['probes'][ref] == {'ref':ref,'net':ipc[ref][0],'at':ipc[ref][1]}
    return page,m


def interact(p,page,m):
    p.goto(page.as_uri())
    assert p.inner_text('#state') == '等待实测'
    loads = [e for e in m['ports'] if e['load']]
    drivers = [e for e in m['ports'] if e['driver']]
    total = (23 if m.get('external5V') else 13) + len(drivers)*3 + len(loads) + int(bool(loads))
    assert p.inner_text('#count') == '已记录 0 / '+str(total)
    for ref,probe in m['probes'].items():
        p.locator('[data-probe="'+ref+'"]').click()
        assert p.locator('[aria-pressed=true]').count() == 1
        assert p.locator('#selectedProbe text').text_content() == ref
        assert probe['net'] in p.inner_text('#selected')
        mark = p.locator('#selectedProbe circle').first
        assert float(mark.get_attribute('cx')) == probe['at'][0]
        assert abs(float(mark.get_attribute('cy')) + probe['at'][1]-m['h']) < .002
    # All numbers here are synthetic inputs for checking the UI. Discard them.
    for key,value in dict(vbus=5,rail=4.97,logic=3.3,before=55,declared=100,running=121,suspend=17,cut=0).items():
        p.fill('#read-'+key,str(value))
    if m.get('external5V'):
        assert '禁止并接正端' in p.inner_text('.shield')
        for key,value in dict(vbus=4.5,ext=5,safe=4.76,rail=4.74,mainCurrent=128,mainLoad=125,ambient=24,onlyHost=0,onlyMain=0.003).items():
            p.fill('#read-'+key,str(value))
        for name in ('oneSide','bothSides','hostLoss'):
            p.select_option('#step-'+name,'ok')
        p.fill('#read-onlyMain','0.1')
        assert '100 mV' in p.inner_text('#messages')
        p.fill('#read-onlyMain','0.003')
    assert p.inner_text('#state') == '需要复核'
    for name in ('alone','wave','peers','asleep','resume'):
        p.select_option('#step-'+name,'ok')
    assert p.inner_text('#state') == '异常，停止联调' and '2.5 mA' in p.inner_text('#messages')
    p.fill('#read-suspend','2.5')
    if loads:
        p.select_option('#step-heat','ok')
        for e in loads:
            key = 'rms'+e['tag']
            p.fill('#read-'+key,'8')
            assert p.inner_text('#state') == '异常，停止联调'
            p.click('#open-'+key)
            assert p.input_value('#read-'+key)=='断开'
            assert not p.is_enabled('#read-'+key)
            p.click('#open-'+key)
            p.fill('#read-'+key,'2.1')
            assert e['load']['ref'] in p.inner_text('#dissipation')
    for e in drivers:
        tag = e['tag']
        p.select_option('#step-output'+tag,'ok')
        p.fill('#read-vcc'+tag,'3.19')
        if e['part']=='SN65HVD1470DR':
            assert p.inner_text('#state') == '异常，停止联调'
        p.fill('#read-vcc'+tag,'3.24')
        p.fill('#read-vod'+tag,'1.95')
        assert p.inner_text('#state') == '异常，停止联调'
        p.fill('#read-vod'+tag,'2.16')
    assert p.inner_text('#state') == '已记录，仍需工程复核'
    p.fill('#read-before','=1+1')
    assert p.inner_text('#state') == '异常，停止联调'
    with p.expect_download() as save:
        p.click('#download')
    f = save.value
    assert f.suggested_filename == 'WishPCB-'+m['id']+'-power.csv'
    with f.path().open(encoding='utf-8-sig',newline='') as fp:
        rows = list(csv.reader(fp))
    assert len(rows) == 1+total+(2 if m.get('external5V') else 0)+len(loads)+len(m['ports'])+len(m['probes'])+2
    assert all(len(r)==6 and r[:2]==[m['id'],m['profile']] for r in rows[1:])
    assert rows[-1][-1] == m['hash'] and next(r[-1] for r in rows if r[2]=='配置前稳态') == '输入无效' and '=1+1' not in str(rows)
    p.set_viewport_size(dict(width=390,height=844))
    p.reload()
    assert p.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
    assert p.input_value('#read-before') == '' and p.inner_text('#count') == '已记录 0 / '+str(total)
    p.set_viewport_size(dict(width=1390,height=970))


if __name__ == '__main__':
    cli = ArgumentParser()
    cli.add_argument('folder',type=Path)
    cli.add_argument('--channel',default=None)
    cli.add_argument('--all',action='store_true')
    opts = cli.parse_args()
    root = opts.folder.resolve(strict=True)
    projects = sorted((root/'projects').iterdir())
    assert len(projects) == len(json.loads((root/'records.json').read_text(encoding='utf8'))) > 0
    count,probes,inputs = 0,0,[]
    for folder in projects:
        try:
            path,model = inspect(folder)
        except Exception:
            print('Failure in',folder.name)
            raise
        count += len(model['pads'])
        probes += len(model['probes'])
        key = folder.name.split('-')[0]
        if opts.all or key in ['station','feed','usbback','solo','mixedfeed','main','pair','both','ends','retune','refmanual','refgate','line','guard']:
            inputs.append((path,model))
    print('Read back',len(projects),'projects,',count,'pads and',probes,'probes')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=opts.channel,headless=True)
        p = browser.new_page(viewport=dict(width=1390,height=970),accept_downloads=True)
        p.set_default_timeout(6000)
        p.context.set_offline(True)
        errors = []
        p.on('pageerror',lambda exc:errors.append(str(exc)))
        for path,model in inputs:
            interact(p,path,model)
        assert not errors,errors
        browser.close()
        print('Checked',len(inputs),'worksheets offline')
