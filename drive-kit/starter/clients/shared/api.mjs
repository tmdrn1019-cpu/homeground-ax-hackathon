// Same-origin proxy /api -> 127.0.0.1:8000. Local demo ONLY.
export function createDrive(userId,base='/api'){
  async function call(method,path,payload){
    const form=payload instanceof FormData
    const headers={'X-Demo-User':String(userId)}
    if(!form && payload!==undefined) headers['Content-Type']='application/json'
    const r=await fetch(base+path,{method,headers,body:form?payload:JSON.stringify(payload)})
    if(!r.ok){
      const detail=(await r.json().catch(()=>({}))).detail
      throw Object.assign(new Error(typeof detail==='string'?detail:'REQUEST_FAILED'),{status:r.status,detail})
    }
    return r.headers.get('content-type')?.includes('json')?r.json():r.blob()
  }
  return {call,get:path=>call('GET',path),post:(path,b)=>call('POST',path,b),
    put:(path,b)=>call('PUT',path,b),patch:(path,b)=>call('PATCH',path,b),remove:path=>call('DELETE',path),
    upload:(id,kind,file)=>{const data=new FormData();data.append('file',file)
      return call('POST','/trips/'+id+'/photos?kind='+kind,data)}}
}
