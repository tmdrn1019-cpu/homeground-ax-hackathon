import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const root=new URL('../',import.meta.url)
const html=readFileSync(new URL('HANDOFF.html',root),'utf8')
const data=JSON.parse(html.split(', data=')[1].split(';const menu=')[0])
const manifest=JSON.parse(readFileSync(new URL('contracts/design.json',root),'utf8'))
assert.equal(Object.keys(data).length,57)
const dir=new URL('.design/',root)
if(!process.argv.includes('--check'))mkdirSync(dir,{recursive:true})
for(let i=1;i<=57;i++){
 const id='S'+String(i).padStart(2,'0')
 const bytes=Buffer.from(data[i][3].split(',')[1],'base64')
 assert.equal(createHash('sha256').update(bytes).digest('hex'),manifest[id],id)
 if(!process.argv.includes('--check'))writeFileSync(new URL(id+'.png',dir),bytes)
}
console.log('Verified all 57 original PNGs',process.argv.includes('--check')?'':'→ drive-kit/.design/')
