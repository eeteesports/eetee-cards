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
