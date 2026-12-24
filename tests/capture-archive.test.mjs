import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@libsql/client'
import {randomBytes,randomUUID} from 'node:crypto'
import sharp from 'sharp'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {captureStore} from '../lib/captureStore.mjs'
import {archiveLegacy,hash,original} from '../lib/captureArchive.mjs'
import {CHUNK_BYTES} from '../lib/captureProtocol.mjs'

function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'capture-archive-'))
 const db=createClient({url:'file:'+join(dir,'db')})
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
 const blobs=new Map()
 const files={
  async keys(prefix){return new Set([...blobs.keys()].filter(p=>p.startsWith(prefix)))},
  async read(path){return blobs.get(path)||null},
  async save(path,b){if(blobs.has(path))assert.deepEqual(blobs.get(path),b);blobs.set(path,b)},
  async clearTemporary(paths){for(const path of paths){assert.match(path,/^temporary\//);blobs.delete(path)}}
 }
 return {db,files,blobs}
}

test('private migration checks source, survives a write outage and checks the destination again before pruning',async t=>{
 const {db,files,blobs}=fixture(t),store=captureStore(db,files,false)
 const sid=randomUUID(),id=randomUUID()
 await store.create({id:sid,name:'test',hints:''})
 const b=await sharp(randomBytes(600*800*3),{raw:{width:600,height:800,channels:3}}).png().toBuffer()
 const a={id,sessionId:sid,sha256:hash(b),bytes:b.length,mime:'image/png'}
 await store.start(a)
 const part=p=>({id,part:p,data:b.subarray(p*CHUNK_BYTES,(p+1)*CHUNK_BYTES).toString('base64')})
 for(let i=0;i<Math.ceil(b.length/CHUNK_BYTES);i++)await store.chunk(part(i))
 assert.equal((await archiveLegacy(db,files)).remaining,0)
 await store.verify({id})
 await db.execute("INSERT INTO capture_prepared_photos VALUES('s','c','front','a','o','p',1,1,X'00')")
 const locked={execute:s=>db.execute(s),batch:async()=>{throw Error('blocked')}}
 assert.equal((await archiveLegacy(locked,files)).verified,1)
 assert.equal((await archiveLegacy(locked,files)).waitingForWrites,true)
 blobs.set(original(a),Buffer.alloc(b.length))
 assert.equal((await archiveLegacy(db,files)).errors,1)
 assert.deepEqual((await store.image(id)).data,b)
 blobs.set(original(a),b)
 const stats=await archiveLegacy(db,files)
 assert.equal(stats.reclaimed,b.length)
 assert.equal((await db.execute('SELECT count(*) n FROM capture_chunks')).rows[0].n,0)
 assert.equal((await db.execute('SELECT count(*) n FROM capture_prepared_photos')).rows[0].n,1)
 assert.deepEqual((await store.image(id)).data,b)
 assert.equal((await store.start(a)).verified,true)
 assert.equal((await store.chunk(part(1))).saved,true)
 assert.equal((await archiveLegacy(db,files)).remaining,0)
 blobs.set(original(a),Buffer.alloc(b.length))
 await assert.rejects(store.image(id),/checksum/)
})

import {sendPhoto,confirmBatch,applyReceipt,nextPhoto} from '../app/admin/capture/transfer.mjs'
test('locked SQL, 8 pairs with audio, retry, queue survives restart, deduplicated import',async t=>{
 const {db,files,blobs}=fixture(t)
 const locked={execute:()=>{throw Error('locked')},batch:()=>{throw Error('locked')}}
 const store=captureStore(locked,files)
 const local=new Map(),clip=randomUUID(),id=randomUUID()
 const audio=Buffer.concat([Buffer.from('0000ftyp'),randomBytes(CHUNK_BYTES+44)])
 local.set('voice:'+id,[{id:clip,parts:1,mime:'',start:55,uploadVersion:2}])
 local.set(clip+':0',new Blob([audio]))
 const b=await sharp(randomBytes(540*460*3),{raw:{width:540,height:460,channels:3}}).png().toBuffer()
 const asset=()=>{
  const aid=randomUUID()
  local.set('asset:'+aid,{blob:new Blob([b])})
  return {id:aid,bytes:b.length,sha256:hash(b),mime:'image/png',capturedAt:77}
 }
 let s={id,name:'8 test pairs',hints:'',cards:Array.from({length:8},()=>({id:randomUUID(),front:asset(),back:asset()}))}
 await store.create(s)
 const io={api:(action,data)=>store[action](data),get:key=>local.get(key),progress:()=>{}}
 while(nextPhoto(s.cards))s=applyReceipt(s,await sendPhoto(id,nextPhoto(s.cards),io))
 assert.equal((await files.keys('temporary/v1/photos/')).size,0)
 const front=s.cards[0].front
 assert.deepEqual((await store.image(front.id)).data,b)
 assert.equal((await store.start({...front,sessionId:id})).verified,true)
 await assert.rejects(()=>store.start({...front,sessionId:id,bytes:b.length+1}),/already used/)
 await assert.rejects(()=>store.finish({id,cards:s.cards.map(c=>({id:c.id,front:c.front.id,back:c.back.id})),clips:[{id:clip,start:55,parts:1}]}),/incomplete/)
 assert.equal((await confirmBatch(s,io)).voiceVerified,true)
 assert.equal((await confirmBatch(s,io)).images,16)
 await assert.rejects(()=>store.drain(),/locked/)
 const restored=captureStore(db,files)
 assert.equal((await restored.list())[0].received,16)
 assert.equal(await restored.drain(),8)
 assert.equal(await restored.drain(),0)
 assert.equal((await restored.list()).length,1)
 assert.equal((await db.execute('SELECT COUNT(*) n FROM capture_original_locations')).rows[0].n,16)
 assert.equal((await db.execute('SELECT COUNT(*) n FROM capture_chunks')).rows[0].n,0)
 assert.equal((await db.execute('SELECT COUNT(*) n FROM capture_preparation_jobs')).rows[0].n,8)
 assert.deepEqual(Buffer.concat((await db.execute('select data from capture_voice order by part,offset')).rows.map(r=>Buffer.from(r.data))),audio)
 assert.equal(JSON.parse((await db.execute('select clips from capture_recordings')).rows[0].clips)[0].mime,'audio/mp4')
 assert.equal((await confirmBatch(s,io)).images,16)
 assert.equal(await restored.drain(),8)
 assert.equal((await db.execute('SELECT COUNT(*) n FROM capture_preparation_jobs')).rows[0].n,8)
 blobs.delete(original(front))
 await assert.rejects(restored.image(front.id),/checksum/)
})

import {alignSpeech,prepareSpeech,speechCandidate} from '../lib/captureSpeech.mjs'
test('voice evidence survives restarts and only unambiguous, confident speech reaches identification',async t=>{
 const {files}=fixture(t)
 const clip={id:randomUUID(),start:1000}
 const cards=[{id:randomUUID(),frontAt:4000,backAt:7000},{id:randomUUID(),frontAt:27000,backAt:31000}]
 const batch={id:randomUUID(),cards,clips:[clip]}
 const segment={t0:2000,t1:3900,text:'Player A',noSpeechProb:0,avgLogprob:-0.35}
 assert.equal(alignSpeech(cards,clip,0,[{...segment,avgLogprob:-2}])[0].card,null)
 assert.equal(alignSpeech(cards,clip,0,[{...segment,t1:8400}])[0].card,null)
 const calls=[]
 const fake=async(f,b,c,offset)=>{
  calls.push(offset)
  return {more:!offset,segments:[{...segment,text:offset?'Player B':'Player A'}]}
 }
 assert.equal(await prepareSpeech(files,batch,fake),false)
 assert.equal(await prepareSpeech(files,batch,fake),true)
 assert.equal(await prepareSpeech(files,batch,fake),true)
 assert.deepEqual(calls,[0,25])
 assert.equal(await speechCandidate(files,batch.id,cards[0].id),'Player A')
 assert.equal(await speechCandidate(files,batch.id,cards[1].id),'Player B')
})

test('opening remarks stay separate from per-card speech',async t=>{
 const {files}=fixture(t)
 const clip={id:randomUUID(),start:500}
 const batch={id:randomUUID(),cards:[{id:randomUUID(),frontAt:47000,backAt:58000}],clips:[clip]}
 await prepareSpeech(files,batch,async()=>({more:false,seconds:12.65,segments:[
  {t0:0,t1:7000,text:'Mixed releases',noSpeechProb:0.1,avgLogprob:-0.5}
 ]}))
 assert.equal(await speechCandidate(files,batch.id,batch.cards[0].id),'Batch introduction (general context only) Mixed releases')
})

test('overlapping ticks leave an active speech window alone and retry only damaged work',async t=>{
 const {files}=fixture(t)
 const batch={id:randomUUID(),clips:[{id:randomUUID(),start:1}],cards:[{frontAt:20,backAt:30}]}
 let release
 const hold=new Promise(r=>{release=r})
 let entered
 const start=new Promise(r=>{entered=r})
 let count=0
 const decode=async()=>{count++;entered();await hold;throw Error('interrupt')}
 const a=prepareSpeech(files,batch,decode)
 await start
 assert.equal(await prepareSpeech(files,batch,decode),false)
 release()
 assert.equal(await a,false)
 assert.equal(count,1)
 assert.equal(await prepareSpeech(files,batch,async()=>({seconds:20,segments:[],more:false})),true)
})

test('a separate closing clip supplies batch context without attaching speech to the last card',async t=>{
 const {files}=fixture(t)
 const cards=[{id:randomUUID(),frontAt:12000,backAt:13500},{id:randomUUID(),frontAt:9000,backAt:11000}]
 const batch={id:randomUUID(),cards,clips:[{id:randomUUID(),start:28000}]}
 await prepareSpeech(files,batch,async()=>({more:false,seconds:12,segments:[
  {t0:0,t1:3000,text:'Look for checkerboards',noSpeechProb:0.1,avgLogprob:-0.4},
  {t0:4000,t1:5000,text:'uncertain words',noSpeechProb:0.9,avgLogprob:-2},
 ]}))
 for(const c of cards)assert.equal(await speechCandidate(files,batch.id,c.id),
  'Closing note (batch context only, verify details on this copy) Look for checkerboards')
})

test('nightly voice processing consumes multiple slices once in the same run',async t=>{
 const {files}=fixture(t),calls=[]
 const batch={id:randomUUID(),clips:[{id:randomUUID(),start:0}],cards:[{id:randomUUID(),frontAt:100,backAt:60000}]}
 const decode=async(f,b,c,offset)=>{calls.push(offset);return {seconds:25,more:offset<50,segments:[]}}
 assert.equal(await prepareSpeech(files,batch,decode,Date.now()+60000),true)
 assert.deepEqual(calls,[0,25,50])
})

test('one nightly import handles several finished batches without rechecking empty storage',async t=>{
 const {db,files}=fixture(t),store=captureStore(db,files)
 const bytes=await sharp({create:{width:550,height:650,channels:3,background:'white'}}).jpeg().toBuffer()
 const local=new Map()
 const io={api:(action,data)=>store[action](data),get:key=>local.get(key),progress:()=>{}}
 const photo=()=>{
  const id=randomUUID()
  local.set('asset:'+id,{blob:new Blob([bytes])})
  return {id,bytes:bytes.length,sha256:hash(bytes),mime:'image/jpeg',capturedAt:78}
 }
 for(let i=0;i<3;i++){
  let s={id:randomUUID(),name:'Nightly test',hints:'',cards:[{id:randomUUID(),front:photo(),back:photo()}]}
  await store.create(s)
  while(nextPhoto(s.cards))s=applyReceipt(s,await sendPhoto(s.id,nextPhoto(s.cards),io))
  await confirmBatch(s,io)
 }
 await store.enqueueReceived(prepareSpeech,Date.now()+60000)
 assert.equal((await db.execute('SELECT COUNT(*) n FROM capture_preparation_jobs')).rows[0].n,3)
 assert.equal(await store.drain(),0)
})

test('finish processes only the new session and does not charge for replays',async t=>{
 const {db,files}=fixture(t),store=captureStore(db,files)
 // Next bundles JSON references. Native Node requires a JSON import attribute.
 const {registerHooks}=await import('node:module')
 const hook=registerHooks({resolve(spec,context,next){
  const result=next(spec,context)
  return spec.endsWith('.json')?{...result,importAttributes:{type:'json'}}:result
 }})
 t.after(()=>hook.deregister())
 const {processFinishedCapture}=await import('../lib/finishedCapture.mjs')
 const bytes=await sharp({create:{width:550,height:650,channels:3,background:'white'}}).jpeg().toBuffer()
 const local=new Map(),sessions=[]
 const io={api:(action,data)=>store[action](data),get:key=>local.get(key),progress:()=>{}}
 const photo=()=>{
  const id=randomUUID()
  local.set('asset:'+id,{blob:new Blob([bytes])})
  return {id,bytes:bytes.length,sha256:hash(bytes),mime:'image/jpeg',capturedAt:78}
 }
 for(let i=0;i<2;i++){
  let s={id:randomUUID(),name:'Finish test',hints:'',cards:[{id:randomUUID(),front:photo(),back:photo()}]}
  await store.create(s)
  while(nextPhoto(s.cards))s=applyReceipt(s,await sendPhoto(s.id,nextPhoto(s.cards),io))
  await confirmBatch(s,io)
  sessions.push(s)
 }
 // Simulate exact legacy captures. They must be linked without a vision call.
 await db.execute('CREATE TABLE inventory_lookup_copies(copy_id TEXT PRIMARY KEY)')
 for(const s of sessions)await db.execute({sql:'INSERT INTO inventory_lookup_copies VALUES(?)',args:['ipad24-'+s.cards[0].id]})
 await store.drain(prepareSpeech,Date.now()+60000,sessions[0].id)
 const run=()=>processFinishedCapture(db,store,sessions[1].id,assert.fail)
 assert.deepEqual(await run(),{photos:{prepared:1},recognition:{existing:1}})
 await confirmBatch(sessions[1],io)
 assert.deepEqual(await run(),{photos:{},recognition:{}})
 const rows=(await db.execute('SELECT session_id,status FROM capture_preparation_jobs')).rows
 assert.equal(rows.find(x=>x.session_id===sessions[0].id).status,'queued')
 assert.equal((await db.execute('SELECT count(*) n FROM capture_intake_receipts')).rows[0].n,1)
})
