from .core import *
router=APIRouter()

class Draft(Model):
    vehicle:int
    project:int
    origin:str
    destination:str
    reservation:int|None=None

@router.post('/trips')
def create(b:Draft,s=ctx):
    db,u=s
    v=one(db,'SELECT * FROM vehicles WHERE id=? AND active',b.vehicle)
    if v['owner']: check(v['owner']==u['id'],'FORBIDDEN',403)
    if b.reservation is not None:
        one(db,'SELECT id FROM reservations WHERE id=? AND driver=? AND vehicle=? AND NOT cancelled',b.reservation,u['id'],b.vehicle)
    id=db.execute('INSERT INTO trips(driver,vehicle,project,origin,destination,reservation) VALUES(?,?,?,?,?,?)',(u['id'],b.vehicle,b.project,b.origin,b.destination,b.reservation)).lastrowid
    return trip(db,u,id)

@router.get('/trips')
def listing(vehicle:int|None=None,driver:int|None=None,month:str='',review:str='',s=ctx):
    db,u=s
    if driver is not None: access(u,driver)
    if u['role']!='admin': driver=u['id']
    return many(db,"SELECT t.*,v.owner personal_owner FROM trips t JOIN vehicles v ON v.id=t.vehicle WHERE (? IS NULL OR driver=?) AND (? IS NULL OR vehicle=?) AND substr(coalesce(start,''),1,length(?))=? AND (?='' OR review=?) ORDER BY t.id DESC",driver,driver,vehicle,vehicle,month,month,review,review)

@router.get('/trips/{id}')
def detail(id:int,s=ctx):
    db,u=s
    t=trip(db,u,id)
    t['photos']=many(db,'SELECT id,kind,uploaded,captured,first_odo,reason FROM photos WHERE trip=? ORDER BY id',id)
    t['edits']=many(db,'SELECT * FROM edits WHERE trip=? ORDER BY id',id)
    t['expenses']=many(db,'SELECT rate,extras,rate*?+extras total FROM expenses WHERE trip=?',t['km'],id)
    return t

class Reading(Model):
    at:AwareDatetime
    odo:int=Field(ge=0,le=99999999)
    acknowledge:bool=False

def latest(db,id,kind):
    return one(db,'SELECT sha,first_odo FROM photos WHERE trip=? AND kind=? ORDER BY id DESC LIMIT 1',id,kind)

@router.post('/trips/{id}/start')
def start(id:int,b:Reading,s=ctx):
    db,u=s
    check(trip(db,u,id)['state']=='draft','STATE',409)
    latest(db,id,'start')
    db.execute("UPDATE trips SET start=?,odo1=?,state='running',version=version+1 WHERE id=?",(stamp(b.at),b.odo,id))
    return trip(db,u,id)

def validate(db,t,a,z,x,y):
    check(a<=z and x<=y,'REVERSED')
    check(not db.execute("SELECT 1 FROM trips WHERE id!=? AND (vehicle=? OR driver=?) AND state='done' AND start<? AND stop>?",(t['id'],t['vehicle'],t['driver'],z,a)).fetchone(),'DUPLICATE_TRIP',409)
    p,q=latest(db,t['id'],'start'),latest(db,t['id'],'end')
    flags=[]
    if x==y: flags.append('ZERO')
    if p['sha']==q['sha']:flags.append('SAME_PHOTO')
    if None in (p['first_odo'],q['first_odo']): flags.append('MANUAL')
    if p['first_odo'] not in (None,x) or q['first_odo'] not in (None,y):flags.append('EDITED')
    return flags

@router.post('/trips/{id}/finish')
def finish(id:int,b:Reading,s=ctx):
    db,u=s
    t=trip(db,u,id)
    check(t['state']=='running','STATE',409)
    z=stamp(b.at)
    flags=validate(db,t,t['start'],z,t['odo1'],b.odo)
    check(b.acknowledge or not set(flags)&{'ZERO','SAME_PHOTO'},'ACK_REQUIRED')
    db.execute("UPDATE trips SET stop=?,odo2=?,flags=?,state='done',version=version+1 WHERE id=?",(z,b.odo,','.join(flags),id))
    return trip(db,u,id)
