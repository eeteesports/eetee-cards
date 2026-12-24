import sharp from 'sharp'
import {assetInput,id,manifestInput,fail,CHUNK_BYTES} from './captureProtocol.mjs'
import {original,checked,location,writable,hash} from './captureArchive.mjs'

// Durable, owner-only intake. Capture does not need a writable SQL database.
// Only a verified private copy and its immutable batch manifest earn a receipt.
const sessionKey=s=>'intake/v1/sessions/'+id(s)+'.json'
const metaKey=a=>'intake/v1/assets/'+id(a)+'.json'
const verifiedKey=a=>'intake/v1/photos/'+id(a)+'.json'
const partsKey=a=>'temporary/v1/photos/'+id(a)+'/'
const audioKey=(s,c)=>'intake/v1/audio/'+id(s)+'/'+id(c)+'/'
const manifestKey=s=>'intake/v1/batches/'+id(s)+'.json'
const queue='temporary/v1/pending/'
const pendingKey=s=>queue+id(s)+'.json'
const encode=x=>Buffer.from(JSON.stringify(x))
const save=(files,key,data)=>files.save(key,encode(data),'application/json')
const json=async(files,key)=>{
 const data=await files.read(key)
 return data?JSON.parse(data.toString('utf8')):null
}
const range=n=>Array.from({length:n},(_,i)=>i)
async function inWaves(items,fn,n=12){
 const result=[]
 for(let i=0;i<items.length;i+=n)result.push(...await Promise.all(items.slice(i,i+n).map(fn)))
 return result
}
function chunk(data){
 if(typeof data!=='string'||!data.length||data.length>CHUNK_BYTES*1.4||! /^[A-Za-z0-9+/]+={0,2}$/.test(data))throw fail('Invalid capture data.')
 const b=Buffer.from(data,'base64')
 if(!b.length||b.length>CHUNK_BYTES)throw fail('Invalid capture size.')
 return b
}
function checkPart(p,max=65536){
 if(!Number.isSafeInteger(p)||p<0||p>=max)throw fail('Invalid part number.')
}
function receipt(a){
 return {id:a.id,sha256:a.sha256,bytes:a.bytes,width:a.width,height:a.height,received:true}
}

export function captureInbox(db,files,sql){
 const readAsset=async aid=>{
  const a=await json(files,metaKey(aid))
  if(!a)throw fail('Restart this photo upload.',409)
  return a
 }
 const readPhoto=async aid=>json(files,verifiedKey(aid))
 async function staged(sid,aid){
  const a=await readPhoto(aid)
  if(a){
   if(a.sessionId!==sid)throw fail('Photo belongs to a different batch.',409)
   return a
  }
  // A batch begun on the previous release can have an existing SQL receipt.
  const row=(await db.execute({sql:'SELECT id FROM capture_assets WHERE id=? AND session_id=? AND verified_at IS NOT NULL',args:[aid,sid]})).rows[0]
  if(!row)throw fail('Waiting for both sides of every card.',409)
  return null
 }
 async function recordings(sid,clips){
  if(!Array.isArray(clips)||clips.length>1000)throw fail('Invalid recordings.')
  const seen=new Set(),audio=[]
  for(const c of clips){
   if(seen.has(id(c.id))||!Number.isSafeInteger(c.start)||!Number.isSafeInteger(c.parts)||c.parts<1||c.parts>65536)throw fail('Invalid recording details.')
   seen.add(c.id)
   const prefix=audioKey(sid,c.id), keys=await files.keys(prefix)
   const entries=[...keys].map(key=>key.slice(prefix.length).split('-').map(Number))
   entries.sort(([p,o],[q,r])=>p-q||o-r)
   let next=0,offset=0
   const pieces=await inWaves(entries,async ([part,pos])=>{
    const data=await files.read(prefix+part+'-'+pos)
    if(!data?.length)throw fail('Recording incomplete.',409)
    return {part,offset:pos,bytes:data.length,sha256:hash(data),header:part===0&&pos===0?data.subarray(0,16):null}
   })
   const header=pieces[0]?.header
   for(const p of pieces){
    if(p.part===next+1&&offset){next++;offset=0}
    if(p.part!==next||p.offset!==offset)throw fail('Recording incomplete.',409)
    offset+=p.bytes
    delete p.header
   }
   if(!header||next!==c.parts-1)throw fail('Recording incomplete.',409)
   let mime=String(c.mime||'').slice(0,100)
   if(header.toString('ascii',4,8)==='ftyp')mime='audio/mp4'
   else if(header.toString('hex',0,4)==='1a45dfa3')mime='audio/webm'
   else if(header.toString('ascii',0,4)==='OggS')mime='audio/ogg'
   else if(!/^audio\/(mp4|webm|ogg)(?:;|$)/i.test(mime))throw fail('Unrecognized voice hint. Keep your backup and try again.',409)
   audio.push({id:c.id,start:c.start,parts:c.parts,mime,pieces})
  }
  return audio
 }
 async function pending(){
  const keys=await files.keys(queue)
  return (await inWaves([...keys],k=>json(files,k))).filter(Boolean)
 }
 return {
  async create({id:sid,name,hints}){
   if(typeof name!=='string'||name.length>120||typeof hints!=='string'||hints.length>2000)throw fail('Use a short session name and hints.')
   const session={id:id(sid),name:name.trim()||'iPad capture',hints}
   await save(files,sessionKey(sid),session)
   return session
  },
  async start(body){
   const a=assetInput(body)
   if(!await json(files,sessionKey(a.sessionId)))throw fail('Reopen this capture session.',409)
   const old=await json(files,metaKey(a.id))
   if(old&&!encode(old).equals(encode(a)))throw fail('Photo ID already used.',409)
   if(!old)await save(files,metaKey(a.id),a)
   if(await readPhoto(a.id))return {verified:true,parts:[]}
   const prefix=partsKey(a.id)
   const keys=await files.keys(prefix)
   return {verified:false,parts:range(a.chunks).filter(p=>keys.has(prefix+p))}
  },
  async chunk({id:aid,part,data}){
   const a=await readAsset(aid),b=chunk(data)
   checkPart(part,a.chunks)
   if(b.length!==Math.min(CHUNK_BYTES,a.bytes-part*CHUNK_BYTES))throw fail('Incomplete photo chunk.')
   const prior=await readPhoto(aid)
   if(prior){
    const bytes=checked(prior,await files.read(original(prior)))
    if(!bytes.subarray(part*CHUNK_BYTES,part*CHUNK_BYTES+b.length).equals(b))throw fail('Conflicting photo chunk.',409)
   }else await files.save(partsKey(aid)+part,b)
   return {saved:true,part}
  },
  async verify({id:aid}){
   const a=await readAsset(aid)
   const prior=await readPhoto(aid)
   if(prior)return receipt(prior)
   const keys=range(a.chunks).map(p=>partsKey(aid)+p)
   const parts=await inWaves(keys,k=>files.read(k))
   if(parts.some(b=>!b))throw fail('Upload is incomplete. Retry this photo.',409)
   const b=checked(a,Buffer.concat(parts))
   const m=await sharp(b,{limitInputPixels:50000000}).metadata()
   if(!['jpeg','png'].includes(m.format)||m.width<300||m.height<300)throw fail('Use a supported photo at least 300 pixels on each side.')
   const photo={...a,width:m.width,height:m.height}
   await files.save(original(a),b,a.mime)
   await save(files,verifiedKey(aid),photo)
   await files.clearTemporary(keys).catch(()=>{})
   return receipt(photo)
  },
  async voice({id:sid,clip,part,offset,data}){
   checkPart(part);checkPart(offset,128*1024*1024)
   if(offset%CHUNK_BYTES)throw fail('Invalid recording offset.')
   await files.save(audioKey(sid,clip)+part+'-'+offset,chunk(data))
   return {received:true}
  },
  async finish(body){
   const sid=id(body.id),cards=manifestInput(body.cards)
   const session=await json(files,sessionKey(sid))
   if(!session)throw fail('Reopen this capture session.',409)
   const photos=(await inWaves(cards.flatMap(c=>[c.front,c.back]),aid=>staged(sid,aid))).filter(Boolean)
   const clips=await recordings(sid,body.clips||[])
   const batch={...session,cards,photos,clips}
   const prior=await json(files,manifestKey(sid))
   if(prior&&!encode(prior.batch).equals(encode(batch)))throw fail('Batch already finished with different media.',409)
   const manifest=prior||{batch,created:Date.now()}
   if(!prior)await save(files,manifestKey(sid),manifest)
   await save(files,pendingKey(sid),manifest)
   console.info('Capture inbox verified',JSON.stringify({cards:cards.length,images:cards.length*2,recordings:clips.length}))
   return {status:'ready',queued:true,cards:cards.length,images:cards.length*2,voiceVerified:clips.length>0}
  },
  async image(aid){
   const a=await readPhoto(aid)
   return a?{data:checked(a,await files.read(original(a))),mime:a.mime,sha256:a.sha256}:sql.image(aid)
  },
  async list(){
   const sessions=await sql.list()
   try{
    const waiting=(await pending()).map(({batch:b,created})=>({id:b.id,name:b.name,hints:b.hints,created_at:created,
      finished_at:created,cards:b.cards,status:'ready',received:b.cards.length*2,queued:true,hasVoice:b.clips.length>0}))
    return [...waiting,...sessions.filter(s=>!waiting.some(w=>w.id===s.id))].sort((a,b)=>b.created_at-a.created_at)
   }catch{return sessions}
  },
  async drain(prepareSpeech, deadline=0, sessionId=null){
   // Finish should only read its own verified manifest. Nightly recovery lists the backlog.
   const queue=sessionId===null?await pending():[await json(files,pendingKey(sessionId))].filter(Boolean)
   if(sessionId!==null&&queue.some(item=>item.batch.id!==sessionId))throw Error('Wrong inbox session')
   if(!queue.length)return 0
   if(prepareSpeech){
    // Consume the pending list once per run. A transcription error
    // cannot undo a media receipt or strand the photo recognition queue.
    const ready=[]
    let busy=false
    for(const item of queue){
     if(!item.batch.clips.length){ready.push(item);continue}
     if(busy || (deadline && Date.now()>=deadline))continue
     try{
      if(await prepareSpeech(files,item.batch))ready.push(item)
      else busy=true
     }catch(e){
      console.warn('Capture speech unavailable',e.code||e.name,e.signal||'')
      ready.push(item)
      busy=true
     }
    }
    if(!ready.length)return 0
    queue.splice(0,queue.length,...ready)
   }
   await writable(db)
   let imported=0
   for(const entry of queue){
    if(imported && Date.now()>=deadline)break
    imported+=await register(entry)
   }
   return imported
  }
 }
 async function register({batch:b,created}){
   const s=await sql.create(b)
   if(s.status==='capturing'){
    for(let i=0;i<b.photos.length;i+=40){
     const statements=b.photos.slice(i,i+40).flatMap(a=>[{
      sql:`INSERT OR IGNORE INTO capture_assets(id,session_id,sha256,bytes,mime,chunks,verified_at,width,height) VALUES(?,?,?,?,?,?,?,?,?)`,
      args:[a.id,b.id,a.sha256,a.bytes,a.mime,a.chunks,created,a.width,a.height]
     },{
      sql:`UPDATE capture_assets SET verified_at=?,width=?,height=? WHERE id=? AND session_id=? AND sha256=? AND bytes=? AND verified_at IS NULL`,
      args:[created,a.width,a.height,a.id,b.id,a.sha256,a.bytes]
     },location(a)])
     await db.batch(statements,'write')
    }
    const assets=(await db.execute({sql:'SELECT id,sha256,bytes FROM capture_assets WHERE session_id=? AND verified_at IS NOT NULL',args:[b.id]})).rows
    for(const a of b.photos)if(!assets.some(r=>a.id===r.id&&a.sha256===r.sha256&&a.bytes===r.bytes))throw Error('Photo registration conflict')
    for(const clip of b.clips)await inWaves(clip.pieces,async p=>{
     const bytes=checked(p,await files.read(audioKey(b.id,clip.id)+p.part+'-'+p.offset))
     await sql.voice({id:b.id,clip:clip.id,part:p.part,offset:p.offset,data:bytes.toString('base64')})
    },4)
   }
   const result=await sql.finish({id:b.id,cards:b.cards,clips:b.clips.map(({id,start,parts,mime})=>({id,start,parts,mime}))})
   if(result.status!=='ready')throw Error('Queue receipt missing')
   await files.clearTemporary([pendingKey(b.id)])
   console.info('Capture inbox imported',JSON.stringify({cards:b.cards.length,recordings:b.clips.length}))
   return b.cards.length
 }
}
