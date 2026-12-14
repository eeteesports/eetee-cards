import {CHUNK_BYTES} from '../../../lib/captureProtocol.mjs'

export function paired(cards) {
 return cards.length>0 && cards.every(c=>c.front && c.back)
}
export function nextPhoto(cards) {
 for(const c of cards)for(const a of [c.front,c.back])if(a&&!a.received)return a
}
export function applyReceipt(batch,receipt){
 return {...batch,cards:batch.cards.map(c=>{
  const updated={...c}
  for(const side of ['front','back']){
   const a=c[side]
   if(!a||a.id!==receipt.id)continue
   if(!receipt.received||a.sha256!==receipt.sha256||a.bytes!==receipt.bytes)throw Error('The photo receipt did not match. Original retained.')
   updated[side]={...a,received:true}
  }
  return updated
 })}
}
function base64(bytes){
 let s=''
 for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192))
 return btoa(s)
}
async function sendParts(blob,parts,send,progress){
 for(let i=0;i<parts.length;i+=4){
  const wave=parts.slice(i,i+4)
  const results=await Promise.allSettled(wave.map(async part=>{
   const bytes=await blob.slice(part*CHUNK_BYTES,(part+1)*CHUNK_BYTES).arrayBuffer()
   return send(part,base64(new Uint8Array(bytes)))
  }))
  const failed=results.find(r=>r.status==='rejected')
  if(failed)throw failed.reason
  progress(i+wave.length,parts.length)
 }
}
const indices=n=>Array.from({length:n},(_,i)=>i)
export async function sendPhoto(sessionId,a,{api,get,progress}){
 const state=await api('start',{...a,sessionId})
 if(!state.verified){
  const local=await get('asset:'+a.id)
  const parts=indices(Math.ceil(a.bytes/CHUNK_BYTES)).filter(i=>!state.parts.includes(i))
  if(parts.length){
   if(!local?.blob||local.blob.size!==a.bytes)throw Error('A photo could not be read on this device. Check the saved pairs before retaking a side.')
   await sendParts(local.blob,parts,(part,data)=>api('chunk',{id:a.id,part,data}),
     (n,total)=>progress('Uploading photo · '+Math.round(n/total*100)+'%'))
  }
 }
 const receipt=await api('verify',{id:a.id})
 if(!receipt.received||receipt.id!==a.id||receipt.sha256!==a.sha256||receipt.bytes!==a.bytes)throw Error('Photo receipt mismatch. Original retained.')
 return receipt
}

export async function sendVoice(id,{api,get,progress}){
 const recorded=await get('voice:'+id)||[]
 const uploads=[]
 for(const [i,clip] of recorded.entries()){
  if(clip.failed||!clip.parts)throw Error('A recording was interrupted on this device. Your saved media is retained.')
  const blobs=[]
  for(let part=0;part<clip.parts;part++){
   const blob=await get(clip.id+':'+part)
   if(!blob?.size)throw Error('A saved recording part is missing.')
   blobs.push(blob)
  }
  const mime=clip.mime||blobs[0].type
  const label='Uploading voice hints '+(i+1)+' of '+recorded.length
  const send=async(part,offset,data)=>{
   const result=await api('voice',{id,clip:clip.id,part,offset,data})
   if(!result.received)throw Error('Voice upload was not confirmed.')
  }
  let parts=clip.parts
  if(clip.uploadVersion===2){
   const recording=new Blob(blobs,{type:mime})
   parts=Math.ceil(recording.size/CHUNK_BYTES)
   await sendParts(recording,indices(parts),(part,data)=>send(part,0,data),
    (n,total)=>progress(label+' · '+n+'/'+total))
  }else{
   for(const [part,blob] of blobs.entries()){
    await sendParts(blob,indices(Math.ceil(blob.size/CHUNK_BYTES)),(n,data)=>send(part,n*CHUNK_BYTES,data),()=>progress(label))
   }
  }
  uploads.push({id:clip.id,mime,parts,start:clip.start})
 }
 return uploads
}

export async function confirmBatch(s,io){
 if(!paired(s.cards)||nextPhoto(s.cards))throw Error('Waiting for both sides of every card.')
 const clips=s.imagesOnly?[]:await sendVoice(s.id,io)
 const cards=s.cards.map(c=>({id:c.id,front:c.front.id,back:c.back.id,frontAt:c.front.capturedAt,backAt:c.back.capturedAt}))
 io.progress('Confirming the batch receipt…')
 const receipt=await io.api('finish',{id:s.id,clips,cards})
 if(receipt.status!=='ready'||receipt.images!==cards.length*2||receipt.cards!==cards.length)throw Error('Batch receipt not confirmed. All media retained.')
 return receipt
}
