import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@libsql/client'
import sharp from 'sharp'
import {listingScans,withListingScans,listingImageBytes,saveListingScan,checkScan} from '../lib/readyScans.mjs'

async function setup(t) {
 const db=createClient({url:'file::memory:'})
 t.after(()=>db.close())
 const card={id:'copy',isPublic:true,images:{front:{url:'/image?side=front',source:'archive-preview',revision:null}}}
 const saved=new Map()
 const files={save:async(p,b)=>{saved.set(p,b)},read:async p=>saved.get(p)}
 const pixels=Buffer.from(Array.from({length:450*630},(_,i)=>((i%450<100||i<450*200)?10:180)))
 const src=sharp(pixels,{raw:{width:450,height:630,channels:1}})
 const preview=await src.clone().resize(240).webp().toBuffer()
 const bytes=await src.clone().jpeg().toBuffer()
 return {db,card,files,bytes,preview,saved}
}

test('a private scan is pinned to the exact original and never replaces the catalog photo or a later crop',async t=>{
 const {db,card,files,bytes,preview,saved}=await setup(t)
 const original=async()=>preview
 assert.equal((await listingScans(db)).size,0)
 const result=await saveListingScan(db,card,'front',bytes,original,files)
 assert.equal(saved.size,1)
 assert.equal((await saveListingScan(db,card,'front',bytes,original,files)).scan,result.scan)
 const scans=await listingScans(db,'copy')
 const ready=withListingScans(card,scans)
 assert.equal(ready.images.front.listingScan,result.scan)
 assert.equal(card.images.front.listingScan,undefined)
 assert.equal(await listingImageBytes(ready,'front',original,files),bytes)
 assert.equal(await listingImageBytes(card,'front',original,files),preview)
 assert.equal(withListingScans({...card,id:'another'},scans).images.front.listingScan,undefined)
 const edited={...card,images:{front:{...card.images.front,revision:'crop1'}}}
 assert.equal(withListingScans(edited,scans).images.front.listingScan,undefined)
 await assert.rejects(saveListingScan(db,edited,'front',bytes,original,files),{status:409})
 await assert.rejects(listingImageBytes(ready,'front',async()=>Buffer.from('new'),files),{status:409})
 saved.clear()
 await assert.rejects(listingImageBytes(ready,'front',original,files),{status:503})
})

test('wrong side, small images, unrelated scans and unavailable storage cannot replace a photo',async t=>{
 const {db,card,files,bytes,preview,saved}=await setup(t)
 const original=async()=>preview
 await assert.rejects(saveListingScan(db,card,'back',bytes,original,files),{status:409})
 await assert.rejects(saveListingScan(db,card,'front',bytes,original,null),{status:503})
 await assert.rejects(checkScan(preview,await sharp(bytes).resize(240).jpeg().toBuffer()),{status:400})
 await assert.rejects(checkScan(preview,await sharp(bytes).rotate(180).jpeg().toBuffer()),{status:400})
 await assert.rejects(checkScan(bytes,bytes),{status:409})
 assert.equal(saved.size,0)
 assert.equal((await listingScans(db)).size,0)
})

test('a recovered original requires the exact capture receipt and matching side, with no enlargement',async t=>{
 const {db,preview,bytes}=await setup(t)
 const {recoverPreview,longEdge}=await import('../lib/readyPhotoGate.mjs')
 const {hash}=await import('../lib/captureArchive.mjs')
 const aid='original-capture-123'
 const get=()=>recoverPreview(db,'copy','front',preview)
 assert.equal(await get(),preview)
 await db.batch([
  'CREATE TABLE capture_intake_receipts(copy_id TEXT,front_id TEXT,back_id TEXT,status TEXT)',
  'CREATE TABLE capture_assets(id TEXT,sha256 TEXT,bytes INTEGER,chunks INTEGER,verified_at INTEGER)',
  'CREATE TABLE capture_chunks(asset_id TEXT,part INTEGER,data BLOB)',
  {sql:"INSERT INTO capture_intake_receipts VALUES('copy',?,'other-capture-123','imported')",args:[aid]},
  {sql:'INSERT INTO capture_assets VALUES(?,?,?,1,1)',args:[aid,hash(bytes),bytes.length]},
  {sql:'INSERT INTO capture_chunks VALUES(?,0,?)',args:[aid,bytes]}
 ])
 assert.equal(await longEdge(await get()),630)
 assert.equal(await recoverPreview(db,'copy','back',preview),preview)
 await db.execute('INSERT INTO capture_intake_receipts SELECT * FROM capture_intake_receipts')
 assert.equal(await get(),preview)
})

test('a replacement for a small edited photo is valid only for that revision',async t=>{
 const {db,card,files,bytes,preview}=await setup(t)
 await db.execute('CREATE TABLE storefront_image_current(image_key TEXT,revision_id TEXT)')
 await db.execute("INSERT INTO storefront_image_current VALUES('copy:front','v1')")
 card.images.front.revision='v1'
 const saved=await saveListingScan(db,card,'front',bytes,async()=>preview,files)
 const scans=await listingScans(db,card.id)
 assert.equal(withListingScans(card,scans).images.front.listingScan,saved.scan)
 card.images.front.revision='v2'
 assert.equal(withListingScans(card,scans).images.front.listingScan,undefined)
})

test('a prepared side arriving after scanner sync is checked against the exact copy and current preview',async t=>{
 const {db,preview,bytes}=await setup(t)
 const {photoGate,longEdge,recoverPreview}=await import('../lib/readyPhotoGate.mjs')
 const {hash}=await import('../lib/captureArchive.mjs')
 await db.batch([
  'CREATE TABLE inventory_lookup_images(source_id TEXT,copy_id TEXT,side TEXT,hash TEXT,data TEXT)',
  'CREATE TABLE capture_review_images(copy_id TEXT,side TEXT,preview_hash TEXT,data TEXT)',
  {sql:"INSERT INTO inventory_lookup_images VALUES('scanner','copy','front',?,?)",args:[hash(preview),preview.toString('base64')]}
 ])
 const card={id:'card',isLookup:true,lookup:{source:'scanner',id:'copy'},
   images:{front:{url:'/front',source:'lookup:front',sourceHash:hash(preview)}}}
 const check=async()=>(await photoGate(db,[card])).get('card')
 assert.deepEqual((await check()).small,['front'])
 await db.execute({sql:"INSERT INTO capture_review_images VALUES('copy','front','old-hash',?)",args:[bytes.toString('base64')]})
 assert.deepEqual((await check()).small,[])
 const recovered=await recoverPreview(db,'copy','front',preview)
 assert.equal((await check()).hashes.front,hash(recovered))
 assert.equal(await longEdge(recovered),630)
 assert.equal(await recoverPreview(db,'other','front',preview),preview)
 assert.equal(await recoverPreview(db,'copy','back',preview),preview)
 await db.execute('DELETE FROM capture_review_images')
 assert.deepEqual((await check()).small,['front'])
})
