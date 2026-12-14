import {sendPhoto,nextPhoto,confirmBatch,applyReceipt} from './transfer.mjs'

// Only explicit Finish requests belong in this queue. Paused, incomplete
// captures are never submitted. A failed batch must not block the next one.
export async function drainUploads({get,api,commit,update,progress,canRun,retry,now=Date.now}){
 while(canRun()){
  const drafts=await get('paused')||[]
  const first=drafts.find(d=>d.submitRequested&&!d.finished&&(retry.get(d.id)||0)<=now())
  if(!first)return
  let batch=first
  const io={api,get,progress:value=>progress(first.id,value)}
  try{
   await api('create',{id:batch.id,name:batch.name,hints:batch.hints})
   while(canRun(batch.id)){
    const photo=nextPhoto(batch.cards)
    const result=photo?await sendPhoto(batch.id,photo,io):await confirmBatch(batch,io)
    const next=photo?{...applyReceipt(batch,result),rev:(batch.rev||0)+1}:null
    const state=await commit(batch,next,result)
    if(!state)break
    update(state)
    retry.delete(batch.id)
    progress(batch.id,'')
    if(!next)break
    batch=next
   }
   if(!canRun(batch.id))return
  }catch(e){
   retry.set(first.id,now()+30000)
   progress(first.id,'Retry pending · '+e.message)
  }
 }
}

// Check the version and commit the receipt and local cleanup together.
// Resuming a draft or another tab taking ownership invalidates the result.
export function commitUpload(batch,next,receipt){
 return new Promise((resolve,reject)=>{
  const open=indexedDB.open('eetee-camera-inbox',1)
  open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction('records','readwrite'),store=tx.objectStore('records')
   let state=null
   const r=store.get('paused')
   r.onsuccess=()=>{
    const drafts=r.result||[],i=drafts.findIndex(d=>d.id===batch.id)
    if(i<0||drafts[i].rev!==batch.rev||!drafts[i].submitRequested)return
    if(next)drafts[i]=next
    else{
     if(receipt.status!=='ready'||receipt.images!==batch.cards.length*2||receipt.cards!==batch.cards.length)return tx.abort()
     drafts.splice(i,1)
     const recent=store.get('captureReceipts')
     recent.onsuccess=()=>{
      const row={id:batch.id,name:batch.name,images:receipt.images,voice:!!receipt.voiceVerified,imagesOnly:!!batch.imagesOnly,at:Date.now()}
      state.recent=[row,...(recent.result||[]).filter(s=>s.id!==row.id)].slice(0,5)
      store.put(state.recent,'captureReceipts')
     }
     for(const c of batch.cards)for(const side of ['front','back'])store.delete('asset:'+c[side].id)
     if(!batch.imagesOnly&&receipt.voiceVerified){
      const key='voice:'+batch.id,clips=store.get(key)
      clips.onsuccess=()=>{
       for(const clip of clips.result||[])for(let p=0;p<clip.parts;p++)store.delete(clip.id+':'+p)
       store.delete(key)
      }
     }
    }
    store.put(drafts,'paused')
    state={drafts}
   }
   tx.oncomplete=()=>{db.close();resolve(state)}
   tx.onabort=()=>{db.close();reject(tx.error||Error('Upload receipt could not be saved.'))}
  }
 })
}
