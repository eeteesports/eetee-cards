import sharp from 'sharp'
import {hash,privateFiles} from './captureArchive.mjs'
import {fail} from './captureProtocol.mjs'

// Legacy catalog images may be thumbnails. Keep the original and the private
// listing scan separate. Never substitute a scan for a later crop or new source.
export async function listingScans(db,cardId) {
 const table=await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='ready_scan_sources'")
 if(!table.rows.length)return new Map()
 const {rows}=await db.execute({sql:'SELECT * FROM ready_scan_sources'+(cardId?' WHERE card_id=?':''),args:cardId?[cardId]:[]})
 return new Map(rows.map(r=>[r.card_id+':'+r.side,r]))
}

export const scanSource=(card,side)=>card.images[side].revision?'revision:'+card.images[side].revision:card.isLookup ? 'lookup:'+side+':'+card.images[side].sourceHash : card.images[side].source

export function withListingScans(card,scans) {
 const images={...card.images}
 for(const side of ['front','back']) {
  const ref=scans.get(card.id+':'+side),image=images[side]
  if(!ref||!image?.url||ref.source!==scanSource(card,side))continue
  images[side]={...image,url:image.url+'&scan='+ref.scan_hash,listingScan:ref.scan_hash,previewHash:ref.preview_hash}
 }
 return {...card,images}
}

function path(digest) {
 if(!/^[a-f0-9]{64}$/.test(digest))throw fail('Invalid scan checksum.')
 return 'listing-scans/v1/'+digest+'.jpg'
}

export async function listingImageBytes(card,side,readOriginal,files=privateFiles()) {
 const preview=await readOriginal(card,side),image=card.images[side]
 if(!image.listingScan)return preview
 if(hash(preview)!==image.previewHash)throw fail('The source photo changed. Check this side again.',409)
 const saved=await files?.read(path(image.listingScan))
 if(!saved||hash(saved)!==image.listingScan)throw fail('The private listing scan could not be verified.',503)
 return saved
}

// A visual mismatch rejects wrong sides and unrelated uploads. The physical
// copy is selected in Ready. Similarity alone never identifies a copy.
async function fingerprint(image) {
 const pixels=await image.resize(48,64,{fit:'fill'}).greyscale().raw().toBuffer()
 const mean=pixels.reduce((s,n)=>s+n,0)/pixels.length
 const len=Math.sqrt(pixels.reduce((s,n)=>s+(n-mean)**2,0))
 if(!len)throw fail('The scan is blank.')
 return Array.from(pixels,n=>(n-mean)/len)
}
export async function checkScan(preview,bytes) {
 if(bytes.length>3000000||bytes[0]!==255||bytes[1]!==216)throw fail('Choose a JPEG up to 3 MB.')
 const before=sharp(preview),after=sharp(bytes,{limitInputPixels:25000000})
 const [a,b]=await Promise.all([before.metadata(),after.metadata()])
 if(Math.max(a.width,a.height)>=500)throw fail('This side already has a full-size photo.',409)
 if(b.format!=='jpeg'||Math.max(b.width,b.height)<500||b.exif||b.xmp||b.iptc)
  throw fail('Choose a JPEG export without embedded metadata, at least 500 pixels on its longest side.')
 const [x,y]=await Promise.all([fingerprint(before),fingerprint(after)])
 if(Math.abs(a.width*b.height/(b.width*a.height)-1)>.05||x.reduce((s,v,i)=>s+v*y[i],0)<.93)
  throw fail('Could not match this side. Check the copy, orientation and framing against the saved photo, or choose its original scan.')
}

export async function saveListingScan(db,card,side,bytes,readOriginal,files=privateFiles()) {
 if((!card.isPublic&&!card.isLookup)||!['front','back'].includes(side)||!card.images[side]?.url)
  throw fail('Choose a saved card preview.',409)
 if(card.images[side].revision){
  const table=await db.execute("SELECT 1 FROM sqlite_master WHERE name='storefront_image_current'")
  if(!table.rows.length||!(await db.execute({sql:'SELECT 1 FROM storefront_image_current WHERE image_key=? AND revision_id=?',
    args:[card.id+':'+side,card.images[side].revision]})).rows.length)throw fail('Photo changed. Refresh this card.',409)
 }
 if(!files)throw fail('Private storage is unavailable.',503)
 const preview=await readOriginal(card,side)
 await checkScan(preview,bytes)
 const digest=hash(bytes),source=scanSource(card,side)
 await files.save(path(digest),bytes,'image/jpeg')
 await db.execute(`CREATE TABLE IF NOT EXISTS ready_scan_sources(
  card_id TEXT NOT NULL,side TEXT NOT NULL,source TEXT NOT NULL,preview_hash TEXT NOT NULL,
  scan_hash TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(card_id,side))`)
 await db.execute({sql:`INSERT INTO ready_scan_sources
  (card_id,side,source,preview_hash,scan_hash,created_at) VALUES(?,?,?,?,?,?)
  ON CONFLICT(card_id,side) DO UPDATE SET source=excluded.source,preview_hash=excluded.preview_hash,
   scan_hash=excluded.scan_hash,created_at=excluded.created_at
  WHERE excluded.source LIKE 'revision:%' AND source<>excluded.source
    AND excluded.source=('revision:'||?)`,
  args:[card.id,side,source,hash(preview),digest,Date.now(),card.images[side].revision||null]})
 const saved=(await listingScans(db,card.id)).get(card.id+':'+side)
 if(saved?.scan_hash!==digest||saved.preview_hash!==hash(preview)||saved.source!==source)
  throw fail('A scan has already been saved for this side. Refresh the card.',409)
 return {cardId:card.id,side,scan:digest}
}
