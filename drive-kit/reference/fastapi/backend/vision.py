import hashlib,io
from PIL import Image
from fastapi import UploadFile
from typing import Literal
from .core import *
router=APIRouter()

def analyze(data:bytes):
    # Local fallback. No external upload.
    return None,'MANUAL_REQUIRED'

@router.post('/trips/{id}/photos')
def upload(id:int,kind:Literal['start','end','receipt'],file:UploadFile,s=ctx):
    db,u=s
    t=trip(db,u,id)
    check(t['state']==('draft' if kind=='start' else 'running'),'STATE',409)
    data=file.file.read(8388609)
    check(len(data)<=8388608,'TOO_LARGE',413)
    try:
        im=Image.open(io.BytesIO(data))
        if im.format not in ('JPEG','PNG','WEBP') or im.width*im.height>25000000: raise ValueError()
        exif=im.getexif()
        captured=exif.get(36867) or exif.get_ifd(34665).get(36867)
        im.load()
    except Exception:
        raise HTTPException(422,'BAD_IMAGE')
    if not one(db,'SELECT owner FROM vehicles WHERE id=?',t['vehicle'])['owner']: captured=None
    odo,reason=analyze(data) if kind!='receipt' else (None,'ATTACHED')
    pid=db.execute('INSERT INTO photos(trip,kind,sha,uploaded,captured,bytes,first_odo,reason) VALUES(?,?,?,?,?,?,?,?)',(id,kind,hashlib.sha256(data).hexdigest(),stamp(),str(captured) if captured else None,data,odo,reason)).lastrowid
    return one(db,'SELECT id,kind,uploaded,captured,first_odo,reason FROM photos WHERE id=?',pid)

@router.get('/photos/{id}')
def original(id:int,s=ctx):
    from fastapi.responses import Response
    db,u=s
    row=one(db,'SELECT trip,bytes FROM photos WHERE id=?',id)
    trip(db,u,row['trip'])
    return Response(row['bytes'],media_type=Image.open(io.BytesIO(row['bytes'])).get_format_mimetype(),headers={'Cache-Control':'no-store'})
