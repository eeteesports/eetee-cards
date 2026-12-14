import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash,randomBytes} from 'node:crypto'
import {createClient} from '@libsql/client'
import sharp from 'sharp'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {captureStore} from '../lib/captureStore.mjs'
import {backup,readBackup} from '../app/admin/capture/backup.mjs'
import {paired,applyReceipt,confirmBatch,nextPhoto,sendPhoto} from '../app/admin/capture/transfer.mjs'
import {CHUNK_BYTES} from '../lib/captureProtocol.mjs'

test('8 pairs, zero receipts, iPad MP4, interrupted audio, lost finish response and retries',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'capture-check-')), db=createClient({url:'file:'+join(dir,'check.db')})
 try{
  const store=captureStore(db), id=randomUUID(), local=new Map(), clip=randomUUID()
  const audio=Buffer.concat([Buffer.from('0000ftyp'),randomBytes(CHUNK_BYTES+200)])
  local.set('voice:'+id,[{id:clip,start:123,parts:2,mime:'',uploadVersion:2}])
  local.set(clip+':0',new Blob([audio.subarray(0,933)]))
  local.set(clip+':1',new Blob([audio.subarray(933)]))
  const image=await sharp(randomBytes(400*520*3),{raw:{width:400,height:520,channels:3}}).jpeg({quality:99}).toBuffer()
  const asset=()=>{
   const key=randomUUID()
   local.set('asset:'+key,{blob:new Blob([image])})
   return {id:key,sha256:createHash('sha256').update(image).digest('hex'),bytes:image.length,mime:'image/jpeg',received:false,capturedAt:125}
  }
  let s={id,name:'Offline',hints:'',cards:Array.from({length:8},()=>({id:randomUUID(),front:asset(),back:asset()}))}
  assert.equal(paired([{front:asset()}]),false)
  assert.equal(paired(s.cards),true)
  const io={get:k=>local.get(k),api:(a,d)=>store[a](d),progress:()=>{}}
  const zip=await backup(s,io.get,io.progress)
  writeFileSync(join(dir,'backup.zip'),Buffer.from(await zip.arrayBuffer()))
  execFileSync('unzip',['-t',join(dir,'backup.zip')])
  assert.deepEqual(execFileSync('unzip',['-p',join(dir,'backup.zip'),clip+'.webm']),audio)
  const restored=await readBackup(zip,()=>{})
  assert.equal(restored.session.id,id)
  assert.equal(restored.session.cards.length,8)
  assert.deepEqual(Buffer.from(await restored.records.get(clip+':0').arrayBuffer()),audio)
  assert.deepEqual(restored.session.cards[0].front.id,s.cards[0].front.id)
  assert.equal(restored.records.get('voice:'+id)[0].parts,1)
  const corrupted=new Uint8Array(await zip.arrayBuffer())
  corrupted[500]^=1
  await assert.rejects(()=>readBackup(new Blob([corrupted]),()=>{}),/Damaged/)
  await assert.rejects(()=>confirmBatch(s,io),/Waiting/)
  await store.create(s)
  while(nextPhoto(s.cards))s=applyReceipt(s,await sendPhoto(id,nextPhoto(s.cards),io))
  await assert.rejects(()=>confirmBatch(s,{...io,api:(a,d)=>{if(a==='voice'&&d.part===1)throw Error('offline');return store[a](d)}}),/offline/)
  assert.equal((await store.list())[0].status,'capturing')
  await assert.rejects(()=>confirmBatch(s,{...io,api:async(a,d)=>{const r=await store[a](d);if(a==='finish')throw Error('timeout');return r}}),/timeout/)
  const receipt=await confirmBatch(s,io)
  assert.equal(receipt.images,16)
  assert.equal((await db.execute('select count(*) n from capture_preparation_jobs')).rows[0].n,8)
  assert.deepEqual(Buffer.concat((await db.execute('select data from capture_voice order by part,offset')).rows.map(r=>Buffer.from(r.data))),audio)
  assert.equal(JSON.parse((await db.execute('select clips from capture_recordings')).rows[0].clips)[0].start,123)
  assert.equal((await store.list())[0].cards[0].frontAt,125)
 }finally{db.close();rmSync(dir,{recursive:true,force:true})}
})

import {attachRecording} from '../app/admin/capture/recorder.mjs'
test('recorder stop waits for final delayed data and persistent storage',async()=>{
 const saved=[],clip={parts:0,mime:''}
 let released=false
 const stream={getTracks:()=>[{stop:()=>released=true}]}
 const recorder={state:'recording',stop(){
  this.state='inactive'
  setTimeout(()=>{this.ondataavailable({data:new Blob(['b'])});this.onstop()},5)
 }}
 const stop=attachRecording(recorder,stream,clip,async(c,blob)=>{
  await new Promise(r=>setTimeout(r,10))
  saved.push([c.parts,await blob.text()])
 },assert.fail,()=>{})
 recorder.ondataavailable({data:new Blob(['a'],{type:'audio/mp4'})})
 await stop()
 assert.equal(released,true)
 assert.equal(clip.mime,'audio/mp4')
 assert.deepEqual(saved,[[0,'a'],[1,'b']])
 assert.equal(clip.parts,2)
})
test('recorder that never emits stop releases the mic and marks interrupted audio',async()=>{
 const clip={parts:1},recorder={state:'recording',stop(){}}
 let closed=false
 const stop=attachRecording(recorder,{getTracks:()=>[]},clip,async()=>{},assert.fail,()=>{closed=true})
 await assert.rejects(stop(8),/microphone/)
 assert.ok(clip.failed&&closed)
})

test('a legacy iPad ZIP restores concatenated microphone parts, capture times and both sides',async()=>{
 const session=randomUUID(),clip=randomUUID(),local=new Map()
 const bytes=randomBytes(820)
 const side=()=>{
  const id=randomUUID(),sha256=createHash('sha256').update(bytes).digest('hex')
  local.set('asset:'+id,{blob:new Blob([bytes])})
  return {id,sha256,mime:'image/jpeg',bytes:bytes.length,capturedAt:75}
 }
 const draft={id:session,name:'Legacy clip',hints:'',cards:[{id:randomUUID(),front:side(),back:side()}]}
 local.set('voice:'+session,[{id:clip,parts:2,start:50,mime:'audio/mp4'}])
 local.set(clip+':0',new Blob(['0000ftyp']))
 local.set(clip+':1',new Blob(['original bytes']))
 const file=await backup(draft,k=>local.get(k),()=>{})
 const {session:restored,records}=await readBackup(file,()=>{})
 assert.equal(restored.cards[0].front.capturedAt,75)
 assert.equal(restored.cards[0].back.id,draft.cards[0].back.id)
 assert.equal(await records.get(clip+':0').text(),'0000ftyporiginal bytes')
 assert.equal(records.get('voice:'+session)[0].start,50)
 assert.equal(records.get('voice:'+session)[0].uploadVersion,2)
})
