import unittest, tempfile, os, io, shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from PIL import Image
from openpyxl import Workbook,load_workbook
from fastapi.testclient import TestClient
from backend.main import app

class Flow(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        prev=Path.cwd()
        self.addCleanup(os.chdir,prev)
        os.chdir(tmp.name)
        os.environ.update(DRIVE_DEMO='1',DRIVE_DB='local/test.db')
        self.c=TestClient(app).__enter__()
        self.addCleanup(self.c.__exit__,None,None,None)
        for kind in ('corporate','personal'):
            file=Path('local',kind+'.xlsx')
            if (prev/file).is_file():shutil.copy(prev/file,file)
            else:
                wb=Workbook()
                sh=wb.active
                sh.title='Sheet1' if kind=='corporate' else '개인경비 청구 내역서'
                sh['J10']='=$R$6*I10';sh['P10']='=SUM(J10:O10)'
                wb.save(file)
        self.slot=dict(vehicle=1,project=1,destination='B',start='2026-12-19T09:00:00+09:00',stop='2026-12-19T12:00:00+09:00')

    def req(self,path,data=None,user=1,method=None,code=200,**options):
        r=self.c.request(method or ('POST' if data else 'GET'),'/api/'+path,headers={'X-Demo-User':str(user)},json=data,**options)
        self.assertEqual(r.status_code,code,r.content[:300])
        if 'spreadsheet' in r.headers.get('content-type',''):return load_workbook(io.BytesIO(r.content)).worksheets[0]
        return r.json()

    def test_race(self):
        with ThreadPoolExecutor(2) as pool:
            codes=list(pool.map(lambda i:self.c.post('/api/reservations',json=self.slot,headers={'X-Demo-User':str(i)}).status_code,[1,2]))
        self.assertEqual(sorted(codes),[200,409])

    def test_booking(self):
        self.req('reservations',self.slot)
        self.req('reservations',{**self.slot,'start':self.slot['stop'],'stop':'2026-12-19T13:00:00+09:00'})
        self.req('reservations/1',{**self.slot,'stop':'2026-12-19T12:30:00+09:00'},method='PUT',code=409)
        self.assertEqual(self.req('reservations')[0]['stop'],self.slot['stop'])
        self.req('reservations/1',user=2,method='DELETE',code=403)
        self.req('reservations/1',method='DELETE')
        self.req('reservations',self.slot)

    def drive(self,v):
        self.req('trips',dict(vehicle=v,project=1,origin='A',destination='B'))
        for i,kind in enumerate(('start','end')):
            buf=io.BytesIO()
            Image.new('RGB',(10,10),i).save(buf,'PNG')
            result=self.req('trips/1/photos?kind='+kind,method='POST',files={'file':('demo.png',buf.getvalue(),'image/png')})
            self.assertIsNone(result['first_odo'])
            if not i:self.req('trips/1/start',dict(at=self.slot['start'],odo=25086))
        self.req('trips/1/finish',dict(at=self.slot['stop'],odo=25000),code=422)
        if v==1:self.req('trips/1/fuel',dict(liters=20,amount=32000,card='corporate'),method='PUT')
        t=self.req('trips/1/finish',dict(at=self.slot['stop'],odo=25214))
        self.assertEqual(t['km'],128)
        self.req('trips/1',user=2,code=403)
        self.req('photos/1',user=2,code=403)
        return t

    def test_corporate(self):
        t=self.drive(1)
        change=dict(version=t['version'],review='checked',reason='원본 확인',odo2=25215)
        self.req('trips/1/review',change,3,'PATCH')
        self.req('trips/1/review',change,3,'PATCH',409)
        self.assertEqual(len(self.req('trips/1')['edits']),1)
        sh=self.req('exports/corporate?vehicle=1&month=2026-12',user=3)
        self.assertEqual(sh['I5'].value,129)
        self.assertEqual(sh['L5'].value,'법인')

    def test_personal(self):
        self.drive(2)
        d=dict(document='D',purpose='출장',account='교통',company='demo',memo='=1+1',toll=3000,parking=2000,daily=10000)
        self.assertEqual(self.req('trips/1/expenses',d)['total'],39320)
        self.req('trips/1/expenses',d,code=409)
        self.req('rates/2026-12',{'rate':200},3,'PUT')
        sh=self.req('exports/personal?month=2026-12')
        self.assertEqual(sh['R6'].value,190)
        self.assertEqual(sh['I10'].value,128)
        self.assertEqual(sh['R10'].data_type,'s')
        for cell in ['J10','P10']:self.assertEqual(sh[cell].data_type,'f')
        from zipfile import ZipFile
        from lxml import etree as xml
        def rules(source):
            with ZipFile(source) as z:
                root=xml.fromstring(z.read('xl/worksheets/sheet1.xml'))
                return [tuple(x.itertext()) for x in root.findall('.//{*}dataValidation')]
        r=self.c.get('/api/exports/personal?month=2026-12',headers={'X-Demo-User':'1'})
        self.assertEqual(rules('local/personal.xlsx'),rules(io.BytesIO(r.content)))
