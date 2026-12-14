// A portable, uncompressed ZIP. Photos and recordings are already compressed.
// Process one entry at a time and keep their original bytes and capture times.
const table=Uint32Array.from({length:256},(_,i)=>{
 let c=i
 for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0)
 return c
})
const encode=text=>new TextEncoder().encode(text)
function header(length,fields){
 const a=new Uint8Array(length), view=new DataView(a.buffer)
 for(const [offset,value,size] of fields)view[size===2?'setUint16':'setUint32'](offset,value,true)
 return a
}

export async function backup(batch,get,progress){
 const parts=[],index=[],clips=await get('voice:'+batch.id)||[]
 let offset=0
 async function add(name,blob,hash){
  if(!blob?.size)throw Error('Missing file in backup · '+name)
  const bytes=new Uint8Array(await blob.arrayBuffer()), path=encode(name)
  if(hash){
   const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
   if(Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')!==hash)throw Error('Could not verify '+name)
  }
  let crc=0xffffffff
  for(const byte of bytes)crc=table[(crc^byte)&255]^(crc>>>8)
  const fields=[[0,20,2],[8,0x21,2],[10,~crc],[14,bytes.length],[18,bytes.length],[22,path.length,2]]
  const shifted=n=>fields.map(([i,v,s])=>[i+n,v,s])
  parts.push(header(30,[[0,0x04034b50],...shifted(4)]),path,blob)
  index.push(header(46,[[0,0x02014b50],[4,20,2],...shifted(6),[42,offset]]),path)
  offset+=30+path.length+blob.size
  if(offset>0xff000000)throw Error('This batch is too large for one backup.')
 }
 for(const [i,c] of batch.cards.entries()){
  progress('Verifying card '+(i+1)+' of '+batch.cards.length)
  for(const side of ['front','back']){
   const a=c[side]
   if(a)await add(String(i+1).padStart(3,'0')+'-'+side+(a.mime==='image/png'?'.png':'.jpg'),(await get('asset:'+a.id))?.blob,a.sha256)
  }
 }
 for(const c of clips){
  const audio=[]
  for(let i=0;i<c.parts;i++){
   const data=await get(c.id+':'+i)
   if(!data)throw Error('Missing audio part '+(i+1))
   audio.push(data)
  }
  if(audio.length)await add(c.id+(/mp4/i.test(c.mime)?'.m4a':/ogg/i.test(c.mime)?'.ogg':'.webm'),new Blob(audio))
 }
 await add('manifest.json',new Blob([JSON.stringify({batch,clips},null,2)]))
 const count=index.length/2
 return new Blob([...parts,...index,header(22,[[0,0x06054b50],[8,count,2],[10,count,2],[12,index.reduce((sum,a)=>sum+a.length,0)],[16,offset]])],{type:'application/zip'})
}

// Read only the uncompressed ZIP format emitted above. Never extract paths to
// the filesystem or accept unverified entries into the device's capture store.
export async function readBackup(file,progress){
 if(file.size>0xffffffff)throw Error('This backup is too large.')
 const files=new Map()
 let offset=0
 while(offset+30<=file.size){
  const view=new DataView(await file.slice(offset,offset+30).arrayBuffer())
  const signature=view.getUint32(0,true)
  if(signature===0x02014b50)break
  if(signature!==0x04034b50||view.getUint32(6,true)!==0||files.size>=1500)throw Error('Select an original eetee backup ZIP.')
  const size=view.getUint32(18,true),length=view.getUint16(26,true)
  const start=offset+30+length
  if(!size||size!==view.getUint32(22,true)||!length||length>120||view.getUint16(28,true)||start+size>file.size)throw Error('Invalid backup entry.')
  const name=await file.slice(offset+30,start).text()
  if(!/^[\w.-]+$/.test(name)||files.has(name))throw Error('Invalid or duplicate backup filename.')
  files.set(name,{blob:file.slice(start,start+size),crc:view.getUint32(14,true)})
  offset=start+size
 }
 async function read(name,type,limit){
  const row=files.get(name)
  if(!row||row.blob.size>limit)throw Error('Missing or oversized backup file · '+name)
  files.delete(name)
  const bytes=new Uint8Array(await row.blob.arrayBuffer())
  let crc=0xffffffff
  for(const byte of bytes)crc=table[(crc^byte)&255]^(crc>>>8)
  if((~crc>>>0)!==row.crc)throw Error('Damaged backup file · '+name)
  return new Blob([bytes],{type})
 }
 const {batch,clips}=JSON.parse(await (await read('manifest.json','application/json',1000000)).text())
 const unique=new Set()
 const validId=value=>{
  if(typeof value!=='string'||!/^[a-zA-Z0-9-]{16,80}$/.test(value)||unique.has(value))throw Error('Invalid backup ID.')
  unique.add(value)
  return value
 }
 const session={id:validId(batch.id),name:batch.name,hints:batch.hints,cards:[],finished:false}
 if(typeof session.name!=='string'||session.name.length>120||typeof session.hints!=='string'||session.hints.length>2000||
    !Array.isArray(batch.cards)||!batch.cards.length||batch.cards.length>200||!Array.isArray(clips)||clips.length>1000)throw Error('Invalid backup manifest.')
 const records=new Map()
 for(const [i,card] of batch.cards.entries()){
  progress('Checking card '+(i+1)+' of '+batch.cards.length)
  const copy={id:validId(card.id)}
  for(const side of ['front','back']){
   const a=card[side]
   if(!a&&side==='back'&&i===batch.cards.length-1)continue
   if(!a||!['image/png','image/jpeg'].includes(a.mime))throw Error('Invalid card side.')
   const blob=await read(String(i+1).padStart(3,'0')+'-'+side+(a.mime==='image/png'?'.png':'.jpg'),a.mime,16*1024*1024)
   const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))
   if(blob.size!==a.bytes||Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')!==a.sha256)throw Error('Photo verification failed.')
   copy[side]={id:validId(a.id),sha256:a.sha256,mime:a.mime,bytes:a.bytes,received:false,capturedAt:a.capturedAt}
   records.set('asset:'+a.id,{blob,sha256:a.sha256})
  }
  session.cards.push(copy)
 }
 const audio=[]
 for(const c of clips){
  const id=validId(c.id)
  if(!c.parts)continue
  // The first iPad recorder did not record an uploadVersion. Both backup
  // versions concatenate the original media bytes in playback order. Restore
  // the verified file intact, then let the current uploader split it again.
  if(c.uploadVersion!=null&&![1,2].includes(c.uploadVersion))throw Error('Unknown audio backup version.')
  const mime=String(c.mime||'').slice(0,100)
  const blob=await read(id+(/mp4/i.test(mime)?'.m4a':/ogg/i.test(mime)?'.ogg':'.webm'),mime,128*1024*1024)
  records.set(id+':0',blob)
  audio.push({id,mime,start:c.start,parts:1,uploadVersion:2,failed:!!c.failed})
 }
 if(files.size)throw Error('Unexpected backup files.')
 if(audio.length)records.set('voice:'+session.id,audio)
 return {session,records}
}
