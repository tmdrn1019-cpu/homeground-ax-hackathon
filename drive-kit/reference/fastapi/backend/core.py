import sqlite3, os, json
from pathlib import Path
from datetime import datetime, timezone, timedelta
from fastapi import Depends, Header, HTTPException, APIRouter
from pydantic import BaseModel, Field, AwareDatetime, ConfigDict

class Model(BaseModel):
    model_config=ConfigDict(extra='forbid',str_strip_whitespace=True,str_min_length=1,allow_inf_nan=False)

def check(ok,msg,status=422):
    if not ok: raise HTTPException(status,msg)

def one(db,sql,*args):
    row=db.execute(sql,args).fetchone()
    check(row,'NOT_FOUND',404)
    return dict(row)

def many(db,sql,*args):
    return [dict(r) for r in db.execute(sql,args)]

def stamp(dt=None):
    return (dt or datetime.now(timezone.utc)).astimezone(timezone(timedelta(hours=9))).isoformat()

def connect():
    path=Path(os.getenv('DRIVE_DB','local/drive.db'))
    path.parent.mkdir(parents=True,exist_ok=True)
    db=sqlite3.connect(path,check_same_thread=False,timeout=10)
    db.row_factory=sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    return db

def init():
    db=connect()
    db.executescript(Path(__file__).with_name('schema.sql').read_text())
    db.close()

def session(x_demo_user:int=Header(...)):
    check(os.getenv('DRIVE_DEMO')=='1','LOCAL_DEMO_DISABLED',403)
    db=connect()
    try:
        db.execute('BEGIN IMMEDIATE')
        user=one(db,'SELECT * FROM users WHERE id=?',x_demo_user)
        yield db,user
        db.commit()
    except sqlite3.IntegrityError:
        db.rollback()
        raise HTTPException(409,'CONFLICT')
    finally:
        db.close()

ctx=Depends(session,scope='function')
def admin(u): check(u['role']=='admin','FORBIDDEN',403)
def access(u,driver):
    if u['id']!=driver: admin(u)
def trip(db,u,id):
    t=one(db,'SELECT * FROM trips WHERE id=?',id)
    access(u,t['driver'])
    t['details']=json.loads(t['details'])
    return t
