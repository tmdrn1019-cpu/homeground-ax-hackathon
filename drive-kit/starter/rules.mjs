// Pure domain functions. T0 imports these in the single Node server.
export function km(start,end){
  if(![start,end].every(x=>Number.isSafeInteger(x)&&x>=0)||end<start)throw Error('ODO_INVALID')
  return end-start
}
export function expense(distance,rate=190,extra={}){
  const fields=['toll','parking','daily','holiday','other']
  const values=fields.map(k=>Object.hasOwn(extra,k)?extra[k]:0)
  if(![distance,rate,...values].every(x=>Number.isSafeInteger(x)&&x>=0)||rate===0)throw Error('INVALID_AMOUNT')
  const fuel=distance*rate,total=values.reduce((s,n)=>s+n,fuel)
  if(!Number.isSafeInteger(total))throw Error('INVALID_AMOUNT')
  return {fuel,total}
}
export function reserve(db,b){
  for(const key of ['start','stop']){
    if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+09:00$/.test(b[key])||!Number.isFinite(Date.parse(b[key])))throw Error('TIME')
  }
  if(b.start>=b.stop||!b.destination?.trim())throw Error('INVALID_INPUT')
  db.exec('BEGIN IMMEDIATE')
  try{
    if(!db.prepare('SELECT id FROM vehicles WHERE active AND owner IS NULL AND id=?').get(b.vehicle))throw Error('VEHICLE')
    const overlap=db.prepare('SELECT id FROM reservations WHERE NOT cancelled AND vehicle=? AND start<? AND stop>?').get(b.vehicle,b.stop,b.start)
    if(overlap)throw Error('SLOT_TAKEN')
    const result=db.prepare('INSERT INTO reservations(vehicle,driver,start,stop,project,destination) VALUES(?,?,?,?,?,?)').run(b.vehicle,b.driver,b.start,b.stop,b.project,b.destination)
    db.exec('COMMIT')
    return {id:result.lastInsertRowid}
  }catch(e){db.exec('ROLLBACK');throw e}
}
