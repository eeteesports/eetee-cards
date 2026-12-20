import sharp from 'sharp'
import {version,digest} from './queuePhotos.mjs'
import {checkScan,listingImageBytes} from './readyScans.mjs'
import {captureStore} from './captureStore.mjs'

export const sides=['front','back']
export async function longEdge(bytes){
 const m=await sharp(bytes,{failOn:'error'}).metadata()
 return Math.max(m.width||0,m.height||0)
}

// Use only the original bound to this inventory receipt, side and capture.
// A small preview cannot establish identity by visual similarity alone.
export async function recoverPreview(db,copyId,side,preview){
 if(await longEdge(preview)>=500)return preview
 // A new scanner export can re-encode a preview without changing the copy.
 // Prefer its prepared side to an uncropped capture only after checking both
 // the physical-copy binding and the current framing.
 const prepared=await db.execute("SELECT 1 FROM sqlite_master WHERE name='capture_review_images'")
 if(prepared.rows.length){
  const stored=await db.execute({sql:'SELECT data FROM capture_review_images WHERE copy_id=? AND side=? LIMIT 2',args:[copyId,side]})
  if(stored.rows.length===1){
   try{
    const candidate=await sharp(Buffer.from(stored.rows[0].data,'base64')).rotate()
     .resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).jpeg({quality:95}).toBuffer()
    await checkScan(preview,candidate)
    return candidate
   }catch{/* A different crop or unreadable historical export cannot replace this side. */}
  }
 }
 const exists=await db.execute("SELECT 1 FROM sqlite_master WHERE name='capture_intake_receipts'")
 const {rows}=exists.rows.length?await db.execute({sql:`SELECT front_id,back_id FROM capture_intake_receipts
   WHERE copy_id=? AND status IN ('imported','linked_existing') LIMIT 2`,args:[copyId]}):{rows:[]}
 if(!rows.length){
  const legacy=await db.execute("SELECT 1 FROM sqlite_master WHERE name='capture_review_copies'")
  if(!legacy.rows.length)return preview
  const result=await db.execute({sql:'SELECT data FROM capture_review_copies WHERE copy_id=?',args:[copyId]})
  const linked=JSON.parse(result.rows[0]?.data||'null')
  if(linked?.front&&linked.back)rows.push({front_id:linked.front,back_id:linked.back})
 }
 if(rows.length!==1||rows[0].front_id===rows[0].back_id)return preview
 const asset=rows[0][side+'_id']
 if(!/^[a-zA-Z0-9-]{16,80}$/.test(asset||''))return preview
 let photo
 try{photo=await captureStore(db).image(asset)}
 catch(e){if(e.status===404)return preview;throw e}
 if(digest(photo.data)!==photo.sha256)throw Error('Capture checksum mismatch')
 const source=await sharp(photo.data).rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).jpeg({quality:95}).toBuffer()
 if(await longEdge(source)<500)return preview
 for(const angle of [0,90,180,270]){
  const candidate=angle?await sharp(source).rotate(angle).jpeg({quality:95}).toBuffer():source
  try{await checkScan(preview,candidate);return candidate}catch(e){if(!e.status)throw e}
 }
 return preview
}

// Inspect the same source selected by the image endpoint. Cache measurements,
// never photo bytes or approvals. A crop, new scan or changed source invalidates it.
export async function photoGate(db,inputs,readOriginal){
 const results=new Map()
 if(!inputs.length)return results
 await db.execute(`CREATE TABLE IF NOT EXISTS ready_photo_sizes(
   image_key TEXT PRIMARY KEY, version TEXT NOT NULL, edge INTEGER NOT NULL, hash TEXT NOT NULL)`)
 const {rows}=await db.execute({sql:'SELECT * FROM ready_photo_sizes WHERE image_key IN (SELECT value FROM json_each(?))',
   args:[JSON.stringify(inputs.flatMap(c=>sides.map(side=>c.id+':'+side)))]})
 const cached=new Map(rows.map(r=>[r.image_key,r]))
 const tables=new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(r=>r.name))
 async function read(card,side){
  const image=card.images[side]
  if(!card.isLookup||image.revision)return readOriginal(card,side)
  const {source,id}=card.lookup
  const review=tables.has('capture_review_images')?
   '(SELECT data FROM capture_review_images WHERE copy_id=i.copy_id AND side=i.side AND preview_hash=i.hash)': 'NULL'
  const row=(await db.execute({sql:`SELECT data,${review} AS replacement FROM inventory_lookup_images i
    WHERE source_id=? AND copy_id=? AND side=? AND hash=?`,args:[source,id,side,image.sourceHash]})).rows[0]
  if(!row||digest(Buffer.from(row.data,'base64'))!==image.sourceHash)throw Error('Missing scanner photo')
  const preview=Buffer.from(row.replacement||row.data,'base64')
  return image.listingScan?preview:recoverPreview(db,id,side,preview)
 }
 // A newly prepared side may arrive after its scanner preview, even when
 // the scanner hash has not changed. Invalidate just the affected side.
 const prepared=new Map()
 const copies=inputs.filter(c=>c.isLookup).map(c=>c.lookup.id)
 if(copies.length&&tables.has('capture_review_images')){
  const refs=await db.execute({sql:`SELECT copy_id,side,preview_hash,length(CAST(data AS BLOB)) AS bytes
    FROM capture_review_images WHERE copy_id IN (SELECT value FROM json_each(?))`,args:[JSON.stringify(copies)]})
  for(const ref of refs.rows)prepared.set(ref.copy_id+':'+ref.side,ref.preview_hash+':'+ref.bytes)
 }
 const writes=[]
 const work=inputs.flatMap(card=>{
  const result={small:[],unavailable:[],hashes:{}}
  results.set(card.id,result)
  return sides.map(side=>async()=>{
   const image=card.images[side]
   if(!image?.url)return
   const key=card.id+':'+side
   const ref=card.isLookup&&!image.revision&&prepared.get(card.lookup.id+':'+side)
   const stamp=version(image)+(ref?':'+ref:'')
   let row=cached.get(key)
   if(!row||row.version!==stamp){
    try{
     const bytes=await listingImageBytes(card,side,read)
     row={edge:await longEdge(bytes),hash:digest(bytes)}
     writes.push([key,stamp,row.edge,row.hash])
    }catch{result.unavailable.push(side);return}
   }
   result.hashes[side]=row.hash
   if(row.edge<500)result.small.push(side)
  })
 })
 let cursor=0
 await Promise.all(Array.from({length:5},async()=>{while(cursor<work.length)await work[cursor++]()}))
 if(writes.length)await db.execute({sql:`INSERT OR REPLACE INTO ready_photo_sizes
   SELECT value->>0,value->>1,value->>2,value->>3 FROM json_each(?)`,args:[JSON.stringify(writes)]})
 return results
}
