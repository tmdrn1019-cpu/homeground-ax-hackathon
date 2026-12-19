import './extract.mjs'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8')
const rows=JSON.parse(read('contracts/screens.json')),api=JSON.parse(read('contracts/openapi.json'))
assert.equal(rows.length,57)
rows.forEach((r,i)=>{
 assert.equal(r.id,'S'+String(i+1).padStart(2,'0'))
 for(const n of r.next)assert.ok(rows[n-1])
 for(const op of r.api){const [m,p]=op.split(' ');assert.ok(api.paths['/api'+p]?.[m.toLowerCase()],op)}
})
const html=read('tools/board.template').replace('__ROWS__',()=>JSON.stringify(rows).replaceAll('<','\\u003c'))
if(process.argv.includes('--write'))writeFileSync(new URL('../SPECS.html',import.meta.url),html)
else assert.equal(read('SPECS.html'),html)
console.log('57 screens OK')
