from .core import *
from .trips import validate
from typing import Literal
router=APIRouter()
class Review(Model):
    version:int
    review:Literal['checked','attention','pending']
    reason:str
    odo1:int|None=Field(None,ge=0,le=99999999)
    odo2:int|None=Field(None,ge=0,le=99999999)
    start:AwareDatetime|None=None
    stop:AwareDatetime|None=None

@router.patch('/trips/{id}/review')
def review(id:int,b:Review,s=ctx):
    db,u=s
    admin(u)
    t=trip(db,u,id)
    check(t['state']=='done' and t['version']==b.version,'STALE',409)
    a,z=stamp(b.start) if b.start else t['start'],stamp(b.stop) if b.stop else t['stop']
    check(a[:7]==t['start'][:7],'MONTH_CHANGE')
    x,y=[getattr(b,k) if getattr(b,k)!=None else t[k] for k in ('odo1','odo2')]
    flags=validate(db,t,a,z,x,y)
    db.execute('UPDATE trips SET start=?,stop=?,odo1=?,odo2=?,review=?,flags=?,version=version+1 WHERE id=?',(a,z,x,y,b.review,','.join(flags),id))
    new=trip(db,u,id)
    db.execute('INSERT INTO edits(trip,actor,prior,new,reason,ts) VALUES(?,?,?,?,?,?)',(id,u['id'],json.dumps(t),json.dumps(new),b.reason,stamp()))
    return new
