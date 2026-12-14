import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {drainUploads,commitUpload} from '../app/admin/capture/background.mjs'
import {updateDraft} from '../app/admin/capture/draftStore.mjs'
import {localGet,localPut} from '../lib/captureLocal.mjs'

const photo=()=>({id:randomUUID(),sha256:'a'.repeat(64),bytes:300,received:false})
const draft=name=>({id:randomUUID(),name,hints:'',cards:[{id:randomUUID(),front:photo(),back:photo()}]})
const submit={finishPending:true,submitRequested:true}
function transport(){
 const photos=new Map(),received=new Set()
 return async(action,body)=>{
  if(action==='create')return {}
  if(action==='start'){photos.set(body.id,body);return {parts:[],verified:true}}
  if(action==='verify')return {...photos.get(body.id),received:true}
  if(action==='voice')return {received:true}
  assert.equal(action,'finish')
  received.add(body.id)
  return {status:'ready',cards:1,images:2,voiceVerified:!!body.clips.length}
 }
}

test('a failed batch does not block later submissions or send an unfinished draft',async()=>{
 const a={...draft('offline'),...submit},b={...draft('online'),...submit},c=draft('paused')
 let saved=[a,b,c],fail=true
 const remote=transport(),sent=[]
 const io={get:k=>k==='paused'?saved:[],progress:()=>{},canRun:()=>true,retry:new Map(),update:()=>{},
  api:async(action,body)=>{
   if(action==='finish'){
    if(body.id===a.id&&fail)throw Error('disconnected')
    sent.push(body.id)
   }
   return remote(action,body)
  },
  commit:async(prev,next)=>{
   saved=saved.map(d=>d.id===prev.id?next:d).filter(Boolean)
   return {drafts:saved}
  }}
 await drainUploads(io)
 assert.deepEqual(sent,[b.id])
 assert.equal(saved[0].cards[0].back.received,true)
 fail=false
 await drainUploads({...io,retry:new Map()})
 assert.deepEqual(sent,[b.id,a.id])
 assert.deepEqual(saved,[c])
})

// Run this integration case with an IndexedDB implementation loaded in Node.
test('durable queue, stale-tab protection, independent active capture and atomic receipt cleanup',{skip:!globalThis.indexedDB},async()=>{
 await localPut('paused',[])
 const first=(await updateDraft(null,draft('A'))).session
 const clip=randomUUID()
 await localPut('voice:'+first.id,[{id:clip,parts:1,start:10,uploadVersion:2,mime:'audio/mp4'}])
 await localPut(clip+':0',new Blob(['voice']))
 for(const p of [first.cards[0].front,first.cards[0].back])await localPut('asset:'+p.id,{blob:new Blob(['photo'])})
 const queued=(await updateDraft(first,null,null,submit)).drafts[0]
 const resumed=(await updateDraft(null,null,first.id)).session
 assert.equal(await commitUpload(queued,null,{status:'ready',images:2,cards:1}),null)
 assert.ok(await localGet('asset:'+first.cards[0].back.id))
 await updateDraft(resumed,null,null,submit)
 const second=(await updateDraft(null,draft('B'))).session
 const api=transport()
 const io={api,get:localGet,commit:commitUpload,progress:()=>{},update:()=>{},canRun:()=>true,retry:new Map()}
 await drainUploads({...io,api:async(a,d)=>{const r=await api(a,d);if(a==='finish')throw Error('receipt lost');return r}})
 assert.equal((await localGet('paused')).length,1)
 assert.ok(await localGet(clip+':0'))
 await drainUploads({...io,retry:new Map()})
 assert.deepEqual(await localGet('active'),second)
 assert.deepEqual(await localGet('paused'),[])
 assert.equal((await localGet('captureReceipts'))[0].voice,true)
 assert.equal(await localGet(clip+':0'),undefined)
 assert.equal(await localGet('asset:'+first.cards[0].back.id),undefined)
})
