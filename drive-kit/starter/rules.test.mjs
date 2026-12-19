import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {km,expense,reserve} from './rules.mjs'
test('M02 M04',()=>{
 assert.deepEqual(expense(km(25086,25214),190,{toll:3000,parking:2000,daily:10000}),{fuel:24320,total:39320})
 assert.throws(()=>km(10,9));assert.throws(()=>km(null,10));assert.throws(()=>expense(1,190,{toll:-1}))
})
test('M05 W03 W06',()=>{
 const db=new DatabaseSync(':memory:')
 db.exec(readFileSync(new URL('schema.sql',import.meta.url),'utf8'))
 const b={vehicle:1,driver:1,project:1,destination:'A',start:'2026-12-19T09:00:00+09:00',stop:'2026-12-19T12:00:00+09:00'}
 reserve(db,b)
 assert.throws(()=>reserve(db,{...b,driver:2}),/SLOT_TAKEN/)
 assert.equal(reserve(db,{...b,start:b.stop,stop:'2026-12-19T13:00:00+09:00'}).id,2)
 db.close()
})
