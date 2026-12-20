import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {id,assetInput,manifestInput,CHUNK_BYTES,fail} from './captureProtocol.mjs'
import {intakeReceiptSchema} from './captureIntake.mjs'
import {enqueuePreparation,preparationSchema} from './capturePreparation.mjs'
import {privateFiles,archiveLegacy,readParts,original,checked} from './captureArchive.mjs'
import {captureInbox} from './captureInbox.mjs'
export function captureStore(db,files=privateFiles(),useInbox=!!files) {
 let ready
 const init=()=>ready ||= db.batch([
  `CREATE TABLE IF NOT EXISTS capture_sessions(id TEXT PRIMARY KEY,name TEXT NOT NULL,hints TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'capturing',manifest TEXT,created_at INTEGER NOT NULL,finished_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS capture_assets(id TEXT PRIMARY KEY,session_id TEXT NOT NULL,sha256 TEXT NOT NULL,bytes INTEGER NOT NULL,mime TEXT NOT NULL,chunks INTEGER NOT NULL,verified_at INTEGER,width INTEGER,height INTEGER)`,
  `CREATE TABLE IF NOT EXISTS capture_chunks(asset_id TEXT NOT NULL,part INTEGER NOT NULL,data BLOB NOT NULL,PRIMARY KEY(asset_id,part))`,
  `CREATE TABLE IF NOT EXISTS capture_voice(session_id TEXT,clip TEXT,part INTEGER,offset INTEGER,data BLOB NOT NULL,PRIMARY KEY(session_id,clip,part,offset))`,
  `CREATE TABLE IF NOT EXISTS capture_recordings(session_id TEXT PRIMARY KEY,clips TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS capture_assets_session ON capture_assets(session_id)`,
  intakeReceiptSchema,
  ...preparationSchema
 ],'write').catch(e=>{ready=null;throw e})
 const session=async(sid)=>{id(sid);const s=(await db.execute({sql:'SELECT * FROM capture_sessions WHERE id=?',args:[sid]})).rows[0];if(!s)throw fail('Session not found.',404);return s}
 const asset=async(aid)=>{id(aid);const a=(await db.execute({sql:'SELECT * FROM capture_assets WHERE id=?',args:[aid]})).rows[0];if(!a)throw fail('Image not found.',404);return a}
 const imageBytes=async a=>{
  const local=await readParts(db,a)
  if(local)return checked(a,local)
  if(!files)throw Error('Private storage unavailable')
  return checked(a,await files.read(original(a)))
 }
 const sql={
  async list(){
   if (!(await db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='capture_sessions'")).rows.length) return []
   return (await db.execute('SELECT s.*, EXISTS(SELECT 1 FROM capture_recordings v WHERE v.session_id=s.id) AS hasVoice, (SELECT COUNT(*) FROM capture_assets a WHERE a.session_id=s.id AND a.verified_at IS NOT NULL) AS received FROM capture_sessions s ORDER BY created_at DESC')).rows.map(s=>({...s,cards:s.manifest?JSON.parse(s.manifest):[]}))},
  async create(body){await init();id(body.id);if(typeof body.name!=='string'||body.name.length>120||typeof body.hints!=='string'||body.hints.length>2000)throw fail('Use a short session name and hints.');await db.execute({sql:'INSERT OR IGNORE INTO capture_sessions(id,name,hints,created_at) VALUES(?,?,?,?)',args:[body.id,body.name.trim()||'iPad capture',body.hints,Date.now()]});return session(body.id)},
  async start(body){await init();const a=assetInput(body);await session(a.sessionId)
   await db.execute({sql:"INSERT OR IGNORE INTO capture_assets(id,session_id,sha256,bytes,mime,chunks) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM capture_sessions WHERE id=? AND status='capturing')",args:[a.id,a.sessionId,a.sha256,a.bytes,a.mime,a.chunks,a.sessionId]})
   const saved=await asset(a.id);if(saved.sha256!==a.sha256||saved.session_id!==a.sessionId||Number(saved.bytes)!==a.bytes||saved.mime!==a.mime)throw fail('Capture identifier already belongs to a different image.',409)
   return {verified:!!saved.verified_at,parts:(await db.execute({sql:'SELECT part FROM capture_chunks WHERE asset_id=?',args:[a.id]})).rows.map(r=>Number(r.part))}
  },
  async chunk(body){await init();const a=await asset(body.id),part=body.part
   if(!Number.isSafeInteger(part)||part<0||part>=a.chunks||typeof body.data!=='string'||body.data.length>CHUNK_BYTES*1.4||! /^[A-Za-z0-9+/]+={0,2}$/.test(body.data))throw fail('Invalid image chunk.')
   const b=Buffer.from(body.data,'base64'),expected=Math.min(CHUNK_BYTES,Number(a.bytes)-part*CHUNK_BYTES);if(b.length!==expected)throw fail('Incomplete image chunk.')
   await db.execute({sql:"INSERT OR IGNORE INTO capture_chunks(asset_id,part,data) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM capture_sessions WHERE id=? AND status='capturing') AND EXISTS(SELECT 1 FROM capture_assets WHERE id=? AND verified_at IS NULL)",args:[a.id,part,b,a.session_id,a.id]})
   const old=(await db.execute({sql:'SELECT data FROM capture_chunks WHERE asset_id=? AND part=?',args:[a.id,part]})).rows[0]
   const saved=old?Buffer.from(old.data):a.verified_at?(await imageBytes(a)).subarray(part*CHUNK_BYTES,part*CHUNK_BYTES+expected):null
   if(!saved?.equals(b))throw fail('Image chunk conflicts with a previous capture.',409)
   return {saved:true,part}
  },
  async verify(body){await init();const a=await asset(body.id);if(a.verified_at)return {id:a.id,sha256:a.sha256,bytes:Number(a.bytes),width:a.width,height:a.height,received:true}
   const b=await readParts(db,a)
   if(!b||b.length!==Number(a.bytes)||createHash('sha256').update(b).digest('hex')!==a.sha256)throw fail('Upload is incomplete. Retry this image.',409)
   const m=await sharp(b,{limitInputPixels:50000000}).metadata();if(!['jpeg','png'].includes(m.format)||m.width<300||m.height<300)throw fail('Image is too small or not a supported photo.')
   await db.execute({sql:'UPDATE capture_assets SET verified_at=?,width=?,height=? WHERE id=?',args:[Date.now(),m.width,m.height,a.id]})
   return {id:a.id,sha256:a.sha256,bytes:b.length,width:m.width,height:m.height,received:true}
  },
  async voice(body){
   await init();id(body.id);id(body.clip)
   if(!Number.isSafeInteger(body.part)||body.part<0||!Number.isSafeInteger(body.offset)||body.offset<0||body.offset%CHUNK_BYTES||typeof body.data!=='string'||body.data.length>CHUNK_BYTES*1.4)throw fail('Invalid audio chunk.')
   const data=Buffer.from(body.data,'base64'),args=[body.id,body.clip,body.part,body.offset]
   if(!data.length||data.length>CHUNK_BYTES)throw fail('Invalid audio size.')
   await db.execute({sql:"INSERT OR IGNORE INTO capture_voice SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM capture_sessions WHERE id=? AND status='capturing')",args:[...args,data,body.id]})
   const saved=(await db.execute({sql:'SELECT data FROM capture_voice WHERE session_id=? AND clip=? AND part=? AND offset=?',args})).rows[0]
   if(!saved||!Buffer.from(saved.data).equals(data))throw fail('Audio receipt mismatch.',409)
   return {received:true}
  },
  async enqueueReceived(prepareSpeech, deadline=0){
   if(files){
    const start=Date.now()
    if(inbox)try{await inbox.drain(prepareSpeech,deadline)}catch(e){
     console.warn('Capture inbox waiting',e.code||e.name)
    }
    try{
     const stats=await archiveLegacy(db,files,{deadline:Date.now()+38000})
     if(stats.bytes)console.info('Capture archive',JSON.stringify(stats))
     if(stats.waitingForWrites)return {rowsAffected:0,maintenance:true}
    }catch(e){console.error('Capture archive deferred',e.code||e.name)}
    if(!deadline && Date.now()-start>12000)return {rowsAffected:0,maintenance:true}
   }
   await init()
   return enqueuePreparation(db)
  },
  async finish(body){await init();id(body.id);const cards=manifestInput(body.cards),manifest=JSON.stringify(cards),tx=await db.transaction('write')
   try{const s=(await tx.execute({sql:'SELECT * FROM capture_sessions WHERE id=?',args:[body.id]})).rows[0];if(!s)throw fail('Session not found.',404)
    if(s.status!=='capturing'&&s.manifest!==manifest)throw fail('Session already finished with different cards.',409)
    if(s.status==='ready'){
     await enqueuePreparation(tx,body.id);await tx.commit()
     return {status:s.status,cards:cards.length,images:cards.length*2}
    }
    if(s.status!=='capturing')return {status:s.status,cards:cards.length,images:cards.length*2}
    const received=new Set((await tx.execute({sql:'SELECT id FROM capture_assets WHERE session_id=? AND verified_at IS NOT NULL',args:[body.id]})).rows.map(a=>a.id))
    if(cards.some(c=>!received.has(c.front)||!received.has(c.back)))throw fail('Wait until every front and back is received.',409)
    const clips=body.clips||[]
    if(!Array.isArray(clips)||clips.length>1000)throw fail('Invalid recording list.')
    for(const clip of clips){
     id(clip.id)
     if(!Number.isSafeInteger(clip.start)||!Number.isSafeInteger(clip.parts)||clip.parts<1)throw fail('Invalid recording timing or part count.')
     // Some recorders assign the container type only after recording starts.
     if(!/^audio\/(mp4|webm|ogg)(?:;|$)/i.test(clip.mime||'')){
      const first=(await tx.execute({sql:'SELECT substr(data,1,16) AS header FROM capture_voice WHERE session_id=? AND clip=? AND part=0 AND offset=0',args:[body.id,clip.id]})).rows[0]
      if(!first)throw fail('Recording incomplete.',409)
      const header=Buffer.from(first.header)
      if(header.toString('ascii',4,8)==='ftyp')clip.mime='audio/mp4'
      else if(header.toString('hex',0,4)==='1a45dfa3')clip.mime='audio/webm'
      else if(header.toString('ascii',0,4)==='OggS')clip.mime='audio/ogg'
      else throw fail('Unrecognized recording format. Photos and audio are retained.')
     }
     const counts=(await tx.execute({sql:'SELECT COUNT(DISTINCT part) AS total, MIN(part) AS first, MAX(part) AS last FROM capture_voice WHERE session_id=? AND clip=?',args:[body.id,clip.id]})).rows[0]
     if(Number(counts.total)!==clip.parts||Number(counts.first)!==0||Number(counts.last)!==clip.parts-1)throw fail('Recording incomplete.',409)
    }
    if(clips.length)await tx.execute({sql:'INSERT INTO capture_recordings VALUES(?,?)',args:[body.id,JSON.stringify(clips)]})
    await tx.execute({sql:"UPDATE capture_sessions SET status='ready',manifest=?,finished_at=? WHERE id=?",args:[manifest,Date.now(),body.id]})
    await enqueuePreparation(tx,body.id)
    await tx.commit()
    return {status:'ready',cards:cards.length,images:cards.length*2}
   }catch(e){await tx.rollback();throw e}finally{tx.close()}
  },
  async image(aid){const a=await asset(aid);if(!a.verified_at)throw fail('Image not received yet.',409);return {data:await imageBytes(a),mime:a.mime,sha256:a.sha256}}
 }
 const inbox=useInbox?captureInbox(db,files,sql):null
 return inbox?{...sql,...inbox}:sql
}
