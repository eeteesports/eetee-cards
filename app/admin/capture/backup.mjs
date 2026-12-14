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
