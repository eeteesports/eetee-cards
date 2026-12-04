import 'server-only'
import {getTurso} from './db'
import {captureIntake} from './captureIntake.mjs'
import {captureStore} from './captureStore.mjs'
import {captureReviews} from './captureReviewStore.mjs'
import {ebayQueue} from './ebayQueue'
import {listingCopyEvidence} from './listingCopyEvidence'

async function existingCorrectionFlags(db) {
 const tables = new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('storefront_image_reviews','owner_card_tasks','marketplace_listing_drafts')")).rows.map(row => row.name))
 const [images,tasks,listings] = await Promise.all([
  tables.has('storefront_image_reviews') ? db.execute("SELECT id,card_id,side,issues FROM storefront_image_reviews WHERE status='needs_review' ORDER BY updated_at DESC") : {rows:[]},
  tables.has('owner_card_tasks') ? db.execute("SELECT id,card_id,data,result FROM owner_card_tasks WHERE status='needs_review' ORDER BY updated_at DESC") : {rows:[]},
  tables.has('marketplace_listing_drafts') ? db.execute({sql:"SELECT id,card_id,data FROM marketplace_listing_drafts WHERE marketplace='ebay' AND (status='uncertain' OR (status='publishing' AND updated_at<?))",args:[Date.now()-120000]}) : {rows:[]}
 ])
 return [
  ...images.rows.map(row => ({key:'image:'+row.id,cardId:row.card_id,side:row.side,label:'Image review',detail:JSON.parse(row.issues).join(', '),href:'/admin/image-reviews'})),
  ...tasks.rows.map(row => ({key:'task:'+row.id,cardId:row.card_id,side:JSON.parse(row.data).side,label:JSON.parse(row.data).player||'Fix request',detail:JSON.parse(row.result).message,href:'/admin/card-tasks'})),
  ...listings.rows.map(row=>({key:'publication:'+row.id,cardId:row.card_id,side:'front',label:JSON.parse(row.data).title||'eBay listing',
   detail:'Publication needs reconciliation in Seller Hub.',href:'/admin/ready/card?'+new URLSearchParams({card:row.card_id}),hrefLabel:'Review listing'})),
  ...[...(await listingCopyEvidence(db)).values()].filter(row=>row.state==='review').map(row=>({
   key:'listing:'+row.item_id,cardId:row.card_id,side:'front',label:'Check physical copy',detail:row.note,
   href:'https://www.ebay.com/itm/'+row.item_id,hrefLabel:'View existing eBay listing'
  }))
 ]
}

async function preparedCopies(db) {
 const table = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='capture_review_images'")
 if (!table.rows.length) return new Set()
 const result = await db.execute("SELECT copy_id FROM capture_review_images WHERE side IN ('front','back') GROUP BY copy_id HAVING COUNT(DISTINCT side)=2")
 return new Set(result.rows.map(row => row.copy_id))
}

async function inventoryBatches(db){
 const tables=new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('inventory_lookup_copies','capture_review_copies')")).rows.map(row=>row.name))
 if(!tables.has('inventory_lookup_copies'))return []
 const captureExclusion=tables.has('capture_review_copies')
  ? "AND NOT EXISTS (SELECT 1 FROM capture_review_copies r WHERE r.copy_id=inventory_lookup_copies.copy_id)" : ""
 const result=await db.execute(`SELECT trim(json_extract(data,'$.batch')) AS name,
  COUNT(DISTINCT copy_id) AS cards, MAX(json_extract(data,'$.created')) AS added
  FROM inventory_lookup_copies
  WHERE trim(json_extract(data,'$.batch'))<>'' ${captureExclusion}
  GROUP BY name ORDER BY added DESC,name`)
 return result.rows.map(row=>({name:row.name,cards:Number(row.cards),added:row.added}))
}

export async function captureWorkflow(view = "processing", requestedBatch = "") {
 const db = getTurso()
 const [sessions, receipts, reviewByCopy, prepared, corrections, listings, mirrored] = await Promise.all([
  captureStore(db).list(), captureIntake(db).list(), captureReviews(db), preparedCopies(db),
  view === 'flagged' ? existingCorrectionFlags(db) : [],
  view === 'processing' ? ebayQueue() : {cards:[]},
  view === 'processing' && !requestedBatch ? inventoryBatches(db) : []
 ])
 const reviews = [...reviewByCopy].map(([copyId, review]) => ({...review, copyId}))
 const issues = []
 const selected = sessions.find(session=>session.id===requestedBatch)
 const batches = sessions.map(session => {
  const intake = receipts.filter(item => item.session_id === session.id)
  const batchReviews = reviews.filter(item => item.sessionId === session.id)
  const batchListings = listings.cards.filter(item => item.batchId === session.id)
  const ready = batchListings.filter(item => !['published','publishing','uncertain','blocked'].includes(item.status))
  for (const card of batchReviews.filter(item => item.issue)) {
   issues.push({
    batchId: session.id, batch: session.name, copyId: card.copyId,
    captureId: card.captureId, player: card.player, number: card.number,
    issue: card.issue, front: card.front, back: card.back
   })
  }
  return {
   id: session.id,
   name: session.name,
   createdAt: Number(session.created_at),
   captureOpen: session.status === 'capturing',
   imagesReceived: Number(session.received),
   cards: session.cards.length,
   handedOff: intake.filter(item => ['staged','imported','linked_existing'].includes(item.status)).length,
   photosPrepared: batchReviews.filter(item => prepared.has(item.copyId)).length,
   identified: batchReviews.filter(item => item.player && item.number).length,
   priceEstimated: batchReviews.filter(item => Number.isFinite(item.value) || Number.isFinite(item.ask)).length,
   withoutPrice: ready.filter(item => item.price == null).length,
   ready: ready.length,
   listed: batchListings.filter(item => item.draftStatus === 'published').length,
   bundles: batchReviews.filter(item => item.disposition === 'Bundle' && !item.issue).length,
   flagged: batchReviews.filter(item => item.issue).length,
   blocked: intake.filter(item => item.status === 'blocked').length,
   reviewed: batchReviews.length,
   imported: intake.filter(item => ['imported','linked_existing'].includes(item.status)).length
  }
 })
 const selectedReviews=selected?new Map(reviews.filter(row=>row.sessionId===selected.id).map(row=>[row.captureId,row])):null
 const detail=selected?selected.cards.map(card=>{
  const review=selectedReviews.get(card.id)
  const intake=receipts.find(row=>row.session_id===selected.id&&row.card_id===card.id)
  return {id:card.id,front:card.front,back:card.back,label:review?.label,player:review?.player,number:review?.number,disposition:review?.disposition,state:intake?.status,issue:review?.issue}
 }):null
 return {batches, issues, corrections, detail, inventoryBatches:mirrored}
}
