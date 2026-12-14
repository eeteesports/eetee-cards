// Keep old iPad drafts compatible. Compare revisions inside one transaction so
// a stale tab cannot replace a batch or clear another tab's receipt.
export function updateDraft(previous, next, resumeId, submission=null) {
 return new Promise((resolve,reject)=>{
  const open=indexedDB.open('eetee-camera-inbox',1)
  open.onerror=()=>reject(open.error)
  open.onupgradeneeded=()=>open.result.createObjectStore('records')
  open.onsuccess=()=>{
   const db=open.result, tx=db.transaction('records','readwrite'), store=tx.objectStore('records')
   let result
   const read=store.get('active')
   read.onsuccess=()=>{
    const active=read.result
    if ((active?.id||null)!==(previous?.id||null)||(active?.rev||0)!==(previous?.rev||0)) return tx.abort()
    if(next) {
     result={session:{...next,rev:(active?.rev||0)+1}}
     store.put(result.session,'active')
     return
    }
    const list=store.get('paused')
    list.onsuccess=()=>{
     const paused=list.result||[]
     const session=resumeId?paused.find(d=>d.id===resumeId):null
     if(resumeId&&!session)return tx.abort()
     const drafts=paused.filter(d=>d.id!==resumeId&&d.id!==active?.id)
     if(active&&!active.finished&&active.cards.length)drafts.push(submission?{...active,...submission,rev:(active.rev||0)+1}:active)
     if(session)store.put(session,'active')
     else store.delete('active')
     store.put(drafts,'paused')
     result={drafts,session}
    }
   }
   tx.onabort=()=>{db.close();reject(tx.error||Error('This batch changed in another tab. Reopen Capture to load the saved version.'))}
   tx.oncomplete=()=>{db.close();resolve(result)}
  }
 })
}

// Update one clip and its part count atomically. Older, late microphone events
// cannot overwrite another recording or make it disappear from the timeline.
export function writeRecording(sessionId,clip,data){
 return new Promise((resolve,reject)=>{
  const open=indexedDB.open('eetee-camera-inbox',1)
  open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result, tx=db.transaction('records','readwrite'), store=tx.objectStore('records')
   const key='voice:'+sessionId, read=store.get(key)
   read.onsuccess=()=>{
    const clips=read.result||[]
    const i=clips.findIndex(c=>c.id===clip.id)
    const entry={...clip,parts:Math.max(clips[i]?.parts||0,clip.parts+(data?1:0))}
    if(data)store.put(data,clip.id+':'+clip.parts)
    if(i>=0)clips[i]=entry
    else clips.push(entry)
    store.put(clips,key)
   }
   tx.onabort=()=>{db.close();reject(tx.error||Error('Voice storage unavailable.'))}
   tx.oncomplete=()=>{db.close();resolve()}
  }
 })
}

// One transaction: storage exhaustion or a duplicate preserves every prior
// local record. Original IDs let the server resume partially delivered photos.
export function restoreDraft({session,records}){
 return new Promise((resolve,reject)=>{
  const open=indexedDB.open('eetee-camera-inbox',1)
  open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction('records','readwrite'),store=tx.objectStore('records')
   const paused=store.get('paused')
   paused.onsuccess=()=>{
    if(paused.result?.some(d=>d.id===session.id))return tx.abort()
    try{
     store.add(session,'active')
     for(const [key,value] of records)store.add(value,key)
    }catch{tx.abort()}
   }
   tx.onabort=()=>{db.close();reject(Error('Could not restore. Check for an existing draft or limited device storage. Your backup is unchanged.'))}
   tx.oncomplete=()=>{db.close();resolve(session)}
  }
 })
}
