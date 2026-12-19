from .core import *
router=APIRouter()

@router.get('/users')
def users(q:str='',s=ctx):
    return many(s[0],"SELECT id,name,dept FROM users WHERE instr(name||dept,?)",q)

@router.get('/projects')
def projects(q:str='',s=ctx):
    return many(s[0],"SELECT * FROM projects WHERE instr(lower(name||code),lower(?))",q)

class Car(Model):
    plate:str
    model:str
    personal:bool=False

@router.get('/vehicles')
def vehicles(s=ctx):
    db,u=s
    return many(db,'SELECT * FROM vehicles WHERE active AND (owner IS NULL OR owner=? OR ?)',u['id'],u['role']=='admin')

@router.post('/vehicles')
def add_car(b:Car,s=ctx):
    db,u=s
    if not b.personal: admin(u)
    return {'id':db.execute('INSERT INTO vehicles(plate,model,owner) VALUES(?,?,?)',(b.plate,b.model,u['id'] if b.personal else None)).lastrowid}

@router.put('/vehicles/{id}')
def edit_car(id:int,b:Car,s=ctx):
    db,u=s
    admin(u)
    check(not b.personal and db.execute('UPDATE vehicles SET plate=?,model=? WHERE id=? AND owner IS NULL AND active',(b.plate,b.model,id)).rowcount,'INVALID_CAR')
    return {'id':id}

@router.delete('/vehicles/{id}')
def retire(id:int,s=ctx):
    db,u=s
    admin(u)
    check(not db.execute("SELECT 1 FROM reservations WHERE vehicle=? AND NOT cancelled AND stop>? UNION SELECT 1 FROM trips WHERE vehicle=? AND state!='done'",(id,stamp(),id)).fetchone(),'BUSY',409)
    check(db.execute('UPDATE vehicles SET active=0 WHERE id=? AND owner IS NULL',(id,)).rowcount,'NOT_FOUND',404)
    return {'id':id}

class Booking(Model):
    vehicle:int
    start:AwareDatetime
    stop:AwareDatetime
    project:int
    destination:str
    driver:int|None=None

@router.get('/reservations')
def slots(s=ctx):
    db,u=s
    return many(db,"SELECT id,vehicle,driver,start,stop,cancelled,CASE WHEN driver=? OR ? THEN destination END destination,project FROM reservations",u['id'],u['role']=='admin')

def editable(db,u,id):
    r=one(db,'SELECT * FROM reservations WHERE id=? AND NOT cancelled',id)
    access(u,r['driver'])
    check(not db.execute('SELECT 1 FROM trips WHERE reservation=?',(id,)).fetchone(),'IN_USE',409)
    return r['driver']

@router.post('/reservations')
def reserve(b:Booking,s=ctx):
    return save(b,s,None)

@router.put('/reservations/{id}')
def change(id:int,b:Booking,s=ctx):
    return save(b,s,id)

def save(b,s,id):
    db,u=s
    driver=editable(db,u,id) if id is not None else u['id']
    if b.driver is not None:
        access(u,b.driver)
        driver=b.driver
    one(db,'SELECT id FROM vehicles WHERE id=? AND active AND owner IS NULL',b.vehicle)
    a,z=stamp(b.start),stamp(b.stop)
    check(a<z,'TIME')
    check(not db.execute('SELECT 1 FROM reservations WHERE NOT cancelled AND vehicle=? AND start<? AND stop>? AND id!=?',(b.vehicle,z,a,id or -1)).fetchone(),'SLOT_TAKEN',409)
    args=(b.vehicle,driver,a,z,b.project,b.destination)
    if id is None:
        id=db.execute('INSERT INTO reservations(vehicle,driver,start,stop,project,destination) VALUES(?,?,?,?,?,?)',args).lastrowid
    else:
        db.execute('UPDATE reservations SET vehicle=?,driver=?,start=?,stop=?,project=?,destination=? WHERE id=?',args+(id,))
    return {'id':id}

@router.delete('/reservations/{id}')
def cancel(id:int,s=ctx):
    db,u=s
    editable(db,u,id)
    db.execute('UPDATE reservations SET cancelled=1 WHERE id=?',(id,))
    return {'id':id,'cancelled':True}
