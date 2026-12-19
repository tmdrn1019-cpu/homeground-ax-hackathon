from .core import *
from typing import Literal
from fastapi.responses import Response
from fastapi import Query
from openpyxl import load_workbook
from io import BytesIO
from typing import Annotated
router=APIRouter()
Money=Annotated[int,Field(ge=0,le=100000000)]
Month=Annotated[str,Field(pattern=r'^20[0-9]{2}-(0[1-9]|1[012])$')]
class Fuel(Model):
    liters:float=Field(gt=0,le=1000)
    amount:Money
    card:Literal['corporate','personal']

@router.put('/trips/{id}/fuel')
def fuel(id:int,b:Fuel,s=ctx):
    db,u=s
    t=trip(db,u,id)
    check(t['state']=='running' and not one(db,'SELECT owner FROM vehicles WHERE id=?',t['vehicle'])['owner'],'STATE',409)
    db.execute('UPDATE trips SET details=?,version=version+1 WHERE id=?',(b.model_dump_json(),id))
    return trip(db,u,id)

class Rate(Model):
    rate:int=Field(gt=0,le=10000)

@router.get('/rates/{month}')
def rate(month:Month,s=ctx):
    return one(s[0],'SELECT coalesce((SELECT rate FROM rates WHERE month=?),190) rate',month)

@router.put('/rates/{month}')
def save_rate(month:Month,b:Rate,s=ctx):
    admin(s[1])
    s[0].execute('INSERT OR REPLACE INTO rates VALUES(?,?)',(month,b.rate))
    return b

class Expense(Model):
    document:str
    waypoint:str|None=None
    account:str
    purpose:str
    company:str
    memo:str
    toll:Money=0
    parking:Money=0
    daily:Money=0
    holiday:Money=0
    other:Money=0

@router.post('/trips/{id}/expenses')
def expense(id:int,b:Expense,s=ctx):
    db,u=s
    t=trip(db,u,id)
    check(t['state']=='done' and one(db,'SELECT owner FROM vehicles WHERE id=?',t['vehicle'])['owner'],'STATE',409)
    r=rate(t['start'][:7],s)['rate']
    extra=sum([b.toll,b.parking,b.daily,b.holiday,b.other])
    db.execute('INSERT INTO expenses VALUES(?,?,?)',(id,r,extra))
    db.execute("UPDATE trips SET details=?,review='pending',version=version+1 WHERE id=?",(b.model_dump_json(),id))
    return {'rate':r,'total':r*t['km']+extra}

@router.get('/exports/{kind}',response_class=Response,responses={200:{'content':{'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':{}}}})
def export(kind:Literal['corporate','personal'],month:Month,vehicle:int|None=None,driver:int|None=None,day:int|None=Query(None,ge=1,le=31),s=ctx):
    db,u=s
    corp=kind=='corporate'
    if corp:
        admin(u)
        check(vehicle is not None,'VEHICLE_REQUIRED')
    else:
        if driver is None:driver=u['id']
        access(u,driver)
    clause="v.owner IS NULL AND vehicle=? AND review='checked'" if corp else "v.owner IS NOT NULL AND driver=? AND e.rate IS NOT NULL"
    rows=many(db,"SELECT t.*,p.name project_name,u.name,u.dept,v.plate,v.model,e.rate FROM trips t JOIN users u ON u.id=driver JOIN projects p ON p.id=project JOIN vehicles v ON v.id=vehicle LEFT JOIN expenses e ON e.trip=t.id WHERE t.state='done' AND substr(start,1,7)=? AND "+clause+" ORDER BY start",month,vehicle if corp else driver)
    if day: rows=[r for r in rows if int(r['start'][8:10])==day]
    check(rows,'EMPTY',404)
    check(len(rows)<=(27 if corp else 71),'SPLIT_PERIOD',409)
    check(len({r['rate'] for r in rows})==1,'MIXED_RATES',409)
    path=Path('local')/(kind+'.xlsx')
    check(path.exists(),'TEMPLATE_MISSING',503)
    book=load_workbook(path)
    sh=book['Sheet1' if corp else '개인경비 청구 내역서']
    def put(cell,v):
        cell.value=v
        if isinstance(v,str):cell.data_type='s'
    f=rows[0]
    if corp:put(sh['A1'],f"업무용 차량 운행기록부 ({f['plate']} / {f['model']})")
    else:
        put(sh['A4'],f['dept']);put(sh['B4'],f['name']);sh['R6']=f['rate']
    for n,r in enumerate(rows,5 if corp else 10):
        a,z=map(datetime.fromisoformat,(r['start'],r['stop']))
        d=json.loads(r['details'])
        if corp:
            vals=[a.date(),a.time(),z.date(),z.time(),r['dept'],r['name'],r['odo1'],r['odo2'],r['km'],r['destination'],f"{d['liters']} L / {d['amount']}원" if d else None,{'corporate':'법인','personal':'개인'}.get(d.get('card'))]
        else:
            vals=[a.date(),None,d['account'],d['purpose'],d['company'],r['origin'],d['waypoint'],r['destination'],r['km'],None,d['toll'],d['parking'],d['daily'],d['holiday'],d['other'],None,r['project_name'],d['memo']]
        for i,v in enumerate(vals,1):
            if corp or i not in (2,10,16):put(sh.cell(n,i),v)
    buf=BytesIO()
    book.save(buf)
    if not corp:buf=restore_validation(path,buf)
    return Response(buf.getvalue(),media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',headers={'Content-Disposition':f'attachment; filename="{kind}-{month}.xlsx"'})

def restore_validation(path,buf):
    # openpyxl drops x14 validations. Copy the original extension with namespaces.
    from zipfile import ZipFile,ZIP_DEFLATED
    from lxml import etree as xml
    name='xl/worksheets/sheet1.xml'
    with ZipFile(path) as src:
        ext=xml.fromstring(src.read(name)).find('{*}extLst')
    if ext is None:return buf
    out=BytesIO()
    with ZipFile(buf) as src, ZipFile(out,'w',ZIP_DEFLATED) as dest:
        for file in src.namelist():
            data=src.read(file)
            if file==name:
                root=xml.fromstring(data)
                root.append(ext)
                data=xml.tostring(root,encoding='UTF-8')
            dest.writestr(file,data)
    return out
