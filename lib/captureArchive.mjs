import {createHash} from 'node:crypto'
import {id,CHUNK_BYTES,MAX_IMAGE_BYTES} from './captureProtocol.mjs'

export const hash = b => createHash('sha256').update(b).digest('hex')
export function original(a) {
 if(!/^[a-f0-9]{64}$/.test(a.sha256)||!['image/jpeg','image/png'].includes(a.mime))throw Error('Invalid original')
 return 'originals/v1/'+id(a.id)+'/'+a.sha256+(a.mime==='image/png'?'.png':'.jpg')
}
export function checked(a,b){
 if(!b||b.length!==Number(a.bytes)||hash(b)!==a.sha256)throw Error('Original checksum mismatch')
 return b
}
export function privateFiles(){
 if(process.env.VERCEL_ENV!=='production'||!process.env.BLOB_READ_WRITE_TOKEN)return null
 return {
  async read(path){
   const {get}=await import('@vercel/blob')
   const r=await get(path,{access:'private',useCache:false}).catch(e=>{
    if(e.name==='BlobNotFoundError')return null
    throw e
   })
   if(!r)return null
   if(r.statusCode!==200)throw Error('Private read failed')
   return Buffer.from(await new Response(r.stream).arrayBuffer())
  },
  async save(path,bytes,contentType='application/octet-stream'){
   const {put}=await import('@vercel/blob')
   try{
    await put(path,bytes,{contentType,access:'private',addRandomSuffix:false,allowOverwrite:false})
   }catch(e){
    // A retry may find immutable bytes left by an earlier invocation.
    const existing=await this.read(path)
    if(!existing?.equals(bytes))throw e
    return
   }
   if(!(await this.read(path))?.equals(bytes))throw Error('Private copy failed verification')
  },
  async keys(prefix){
   const {list}=await import('@vercel/blob')
   let cursor
   const paths=new Set()
   do{
    const r=await list({prefix,cursor,limit:1000})
    for(const b of r.blobs)paths.add(b.pathname)
    cursor=r.hasMore?r.cursor:undefined
   }while(cursor)
   return paths
  },
  async clearTemporary(paths){
   if(!paths.length)return
   if(paths.some(p=>!p.startsWith('temporary/v1/')))throw Error('Not temporary')
   const {del}=await import('@vercel/blob')
   await del(paths)
  }
 }
}

// Keep each SQL response small, including base64 overhead in the HTTP transport.
export async function readParts(db,a){
 const parts=[]
 if(a.bytes>MAX_IMAGE_BYTES||a.chunks!==Math.ceil(a.bytes/CHUNK_BYTES))throw Error('Invalid original size')
 for(let i=0;i<a.chunks;i+=20){
  const {rows}=await db.execute({sql:'SELECT part,data FROM capture_chunks WHERE asset_id=? AND part>=? AND part<? ORDER BY part',args:[a.id,i,i+20]})
  if(!rows.length)return null
  for(const row of rows){
   if(row.part!==parts.length)return null
   parts.push(Buffer.from(row.data))
  }
 }
 return parts.length===a.chunks?Buffer.concat(parts):null
}

const schema=`CREATE TABLE IF NOT EXISTS capture_original_locations(
 asset_id TEXT PRIMARY KEY, object_key TEXT NOT NULL, sha256 TEXT NOT NULL,
 bytes INTEGER NOT NULL, archived_at INTEGER NOT NULL)`
export function location(a){
 return {sql:`INSERT OR IGNORE INTO capture_original_locations(asset_id,object_key,sha256,bytes,archived_at)
 SELECT id,?,sha256,bytes,? FROM capture_assets WHERE id=? AND sha256=? AND bytes=? AND verified_at IS NOT NULL`,
 args:[original(a),Date.now(),a.id,a.sha256,a.bytes]}
}
export async function writable(db){
 await db.batch([schema,'UPDATE capture_original_locations SET archived_at=archived_at WHERE 0'],'write')
}
const receipt=a=>'verified/v1/'+id(a.id)+'/'+a.sha256+'.json'
export async function archiveLegacy(db,files,{deadline=Date.now()+38000,limit=200}={}){
 const {rows:assets}=await db.execute(`SELECT id,sha256,bytes,mime,chunks FROM capture_assets a
   WHERE verified_at IS NOT NULL AND EXISTS(SELECT 1 FROM capture_chunks c WHERE c.asset_id=a.id) ORDER BY id`)
 if(!assets.length)return {remaining:0}
 const receipts=await files.keys('verified/v1/')
 const missing=assets.filter(a=>!receipts.has(receipt(a)))
 const stats={remaining:assets.length,bytes:assets.reduce((s,a)=>s+Number(a.bytes),0),
  verified:assets.length-missing.length,reclaimed:0,errors:0}
 const copying=missing.length>0
 if(!copying){
  // Never spend bandwidth on a destructive pass during a write lock.
  try{await writable(db)}catch{return {...stats,waitingForWrites:true}}
 }
 const work=(copying?missing:assets).slice(0,limit)
 async function move(a){
  const path=original(a)
  if(copying){
   const b=checked(a,await readParts(db,a)||await files.read(path))
   await files.save(path,b,a.mime)
   await files.save(receipt(a),Buffer.from(JSON.stringify({path,bytes:a.bytes,sha256:a.sha256})),'application/json')
   stats.verified++
   return
  }
  // A marker is never sufficient for reclamation. Re-read the private original
  // and match its length and SHA-256 against the immutable database record.
  checked(a,await files.read(path))
  const [,removed]=await db.batch([location(a),{
   sql:`DELETE FROM capture_chunks WHERE asset_id=? AND EXISTS(
    SELECT 1 FROM capture_assets a JOIN capture_original_locations l ON l.asset_id=a.id
    WHERE a.id=? AND a.sha256=? AND a.bytes=? AND a.verified_at IS NOT NULL
    AND l.object_key=? AND l.sha256=a.sha256 AND l.bytes=a.bytes
    AND a.chunks>=(SELECT count(*) FROM capture_chunks WHERE asset_id=a.id))`,
   args:[a.id,a.id,a.sha256,a.bytes,path]
  }],'write')
  if(removed.rowsAffected){stats.remaining--;if(removed.rowsAffected===a.chunks)stats.reclaimed+=Number(a.bytes)}
 }
 for(let i=0;i<work.length&&Date.now()<deadline;i+=9){
  const results=await Promise.allSettled(work.slice(i,i+9).map(move))
  for(const r of results)if(r.status==='rejected'){
   stats.errors++
   stats.reason=String(r.reason?.code||r.reason?.name||'unknown').slice(0,60)
  }
  if(stats.errors>=6)break
 }
 return stats
}
