import {randomUUID,createHash} from 'node:crypto'
import sharp from 'sharp'
import {DEFAULT_IMAGE_SETTINGS,imageSettings} from './cardEditorInput.mjs'
import {renderManualImage} from './cardImageProcessor.mjs'
import {listingScans,withListingScans} from './readyScans.mjs'

const conflict=message=>Object.assign(Error(message),{status:409})
export const digest=data=>createHash('sha256').update(data).digest('hex')
export const version=image=>digest(JSON.stringify([image.source,image.sourceHash||null,image.revision||null,image.listingScan||null]))
export function proof(image,qa,side,owner){
 const result=qa?.versions?.[side]
 if(owner?.version===version(image))return owner.hash
 if(!result?.sha256||image.listingScan)return null
 if(qa.source==='ipad-geometry-v1'&&result.verified===true&&!image.revision&&image.sourceHash===result.sha256)return result.sha256
 // Legacy reviews were made from pre-rotation captures. Their input hash
 // differs from the old inventory JPEG. Bind to the immutable edit revision
 // and verify its exact output bytes again before upload and publication.
 if(qa.source==='Assistant · Chrome photo review 2026-12-18'&&result.rev&&result.rev===image.revision)return result.sha256
 return null
}
export async function checkVersion(tx,card,sides){
 const row=async(sql,...args)=>(await tx.execute({sql,args})).rows[0]
 const scans=await listingScans(tx,card.id)
 const copy=card.lookup&&await row('SELECT data FROM inventory_lookup_copies WHERE source_id=? AND copy_id=?',card.lookup.source,card.lookup.id)
 for(const side of sides){
  const image=card.images[side]
  const current=await row('SELECT revision_id FROM storefront_image_current WHERE image_key=?',card.id+':'+side)
  const original={...image,listingScan:null,revision:current?.revision_id||null}
  if(card.lookup)original.sourceHash=JSON.parse(copy?.data||'{}').images?.[side]
  const live=withListingScans({...card,images:{...card.images,[side]:original}},scans)
  if(version(live.images[side])!==version(image))throw conflict('Photo changed. Reopen the '+side+' before continuing.')
 }
}
export async function savePhoto(db,card,side,before,body){
 const image=card.images[side]
 if(!['front','back'].includes(side)||body.approve!==true||!image?.url||body.version!==version(image)||body.hash!==digest(before))
  throw conflict('Reopen this photo and check the current image before saving.')
 const settings=imageSettings(body.settings)
 const edited=Object.keys(DEFAULT_IMAGE_SETTINGS).some(k=>settings[k]!==DEFAULT_IMAGE_SETTINGS[k])
 const after=edited?await renderManualImage(before,settings):before
 const meta=await sharp(after).metadata()
 if(Math.max(meta.width,meta.height)<500)throw conflict('Keep at least 500 pixels on the longer side or attach a larger scan.')
 const hash=digest(after),revision=edited?randomUUID():image.revision,key=card.id+':'+side
 await db.execute('CREATE TABLE IF NOT EXISTS queue_photo_approvals (card_id TEXT,side TEXT,version TEXT NOT NULL,hash TEXT NOT NULL,approved_at INTEGER NOT NULL,PRIMARY KEY(card_id,side))')
 const tx=await db.transaction('write')
 const run=(sql,...args)=>tx.execute({sql,args})
 try{
  await checkVersion(tx,card,[side])
  const tables=new Set((await tx.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(r=>r.name))
  if(tables.has('storefront_copy_locks')&&(await run('SELECT 1 FROM storefront_copy_locks WHERE copy_id=?',card.id)).rows.length)
    throw conflict('This copy is reserved. Check listing status before editing.')
  if(tables.has('marketplace_listing_drafts')&&(await run("SELECT 1 FROM marketplace_listing_drafts WHERE card_id=? AND status IN ('publishing','published','uncertain')",card.id)).rows.length)
   throw conflict('This copy has already been submitted. Check listing status.')
  const old=(await run('SELECT updated_at,status FROM storefront_image_reviews WHERE id=?',key)).rows[0]
  if(old?.status==='processing')throw conflict('A photo correction is still running. Reopen the photo shortly.')
  const time=Math.max(Date.now(),Number(old?.updated_at||0)+1)
  if(edited){
   const issues=[...(settings.left||settings.top||settings.right!==1||settings.bottom!==1?['crop']:[]),...(settings.rotation?['skew']:[]),...(['brightness','contrast','saturation','gamma'].some(k=>settings[k]!==1)?['brightness']:[])]
   await run("INSERT INTO storefront_image_reviews VALUES(?,?,?,?,?,'corrected',?,?,?) ON CONFLICT(id) DO UPDATE SET issues=excluded.issues,note=storefront_image_reviews.note||char(10)||excluded.note,status='corrected',updated_at=excluded.updated_at,source=excluded.source",key,card.id,side,JSON.stringify(issues),'Saved and approved in queue.',time,time,'Owner · Photo editor')
   await run('INSERT INTO storefront_image_versions VALUES(?,?,?,?,?,?,?,?,?,?)',revision,key,time,image.revision,image.source,before.toString('base64'),after.toString('base64'),'Owner adjusted '+issues.join(', ')+'.',time,'queue-editor-v1 '+JSON.stringify(settings))
   await run('INSERT INTO storefront_image_current VALUES(?,?,?,?) ON CONFLICT(image_key) DO UPDATE SET revision_id=excluded.revision_id',key,card.id,side,revision)
   await run('DELETE FROM storefront_image_processing WHERE review_id=?',key)
  }else if(old&&['failed','open','needs_review'].includes(old.status)){
   await run("UPDATE storefront_image_reviews SET status='done',updated_at=?,note=note||char(10)||'Owner approved current image in queue.' WHERE id=?",time,key)
  }
  const next=version(edited?{...image,revision,listingScan:null}:image)
  await run('INSERT OR REPLACE INTO queue_photo_approvals VALUES(?,?,?,?,?)',card.id,side,next,hash,time)
  if(tables.has('capture_quantity_checks'))await run("UPDATE capture_quantity_checks SET status='waiting',next_at=0,updated_at=? WHERE card_id=? AND status IN ('photos','waiting')",time,card.id)
  await tx.commit()
  return {side,hash,version:next,approved:true}
 }catch(e){await tx.rollback();throw e}finally{tx.close()}
}
