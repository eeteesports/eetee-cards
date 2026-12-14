import 'server-only'
import {getTurso} from './db'
import {capturePreparationProgress} from './capturePreparation.mjs'
import {captureIntake} from './captureIntake.mjs'
import {captureStore} from './captureStore.mjs'
import {captureReviews} from './captureReviewStore.mjs'
import {ebayQueue} from './ebayQueue'
import {listingCopyEvidence} from './listingCopyEvidence'

async function existingCorrectionFlags(db) {
 const tables = new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('storefront_image_reviews','owner_card_tasks')")).rows.map(row => row.name))
 const [images,tasks] = await Promise.all([
  tables.has('storefront_image_reviews') ? db.execute("SELECT id,card_id,side,issues FROM storefront_image_reviews WHERE status='needs_review' ORDER BY updated_at DESC") : {rows:[]},
  tables.has('owner_card_tasks') ? db.execute("SELECT id,card_id,data,result FROM owner_card_tasks WHERE status='needs_review' ORDER BY updated_at DESC") : {rows:[]}
 ])
 return [
  ...images.rows.map(row => ({key:'image:'+row.id,cardId:row.card_id,side:row.side,label:'Image review',detail:JSON.parse(row.issues).join(', '),href:'/admin/image-reviews'})),
  ...tasks.rows.map(row => ({key:'task:'+row.id,cardId:row.card_id,side:JSON.parse(row.data).side,label:JSON.parse(row.data).player||'Fix request',detail:JSON.parse(row.result).message,href:'/admin/card-tasks'})),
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

export async function captureWorkflow(view = "processing") {
 const db = getTurso()
 const [sessions, receipts, reviewByCopy, prepared, corrections, jobs] = await Promise.all([
  captureStore(db).list(), captureIntake(db).list(), captureReviews(db), preparedCopies(db),
  view === 'flagged' ? existingCorrectionFlags(db) : [],
  capturePreparationProgress(db)
 ])
 const listings = view === 'processing' ? await ebayQueue({processing:true,reviewMap:reviewByCopy}) : {cards:[]}
 const reviews = [...reviewByCopy].map(([copyId, review]) => ({...review, copyId}))
 const issues = []
 const batches = sessions.map(session => {
  const intake = receipts.filter(item => item.session_id === session.id)
  const batchJobs = jobs.filter(job => job.session_id === session.id)
  const batchReviews = reviews.filter(item => item.sessionId === session.id)
  const batchListings = listings.cards.filter(item => item.batchId === session.id)
  const ready = batchListings.filter(item => !['published','publishing','uncertain','blocked'].includes(item.status))
  for (const card of batchReviews.filter(item => item.issue)) {
   const pair = session.cards.find(value=>value.id===card.captureId)
   issues.push({
    batchId: session.id, batch: session.name, copyId: card.copyId,
    captureId: card.captureId, player: card.player, number: card.number,
    issue: card.issue, hasInventory:card.hasInventory!==false, front:card.front||pair?.front, back:card.back||pair?.back
   })
  }
  return {
   id: session.id,
   name: session.name,
   createdAt: Number(session.created_at),
   queued: !!session.queued,
   hasVoice: !!session.hasVoice,
   captureOpen: session.status === 'capturing',
   imagesReceived: Number(session.received),
   cards: session.cards.length,
   handedOff: new Set([
    ...intake.filter(item => ['staged','imported','linked_existing'].includes(item.status)).map(item=>item.card_id),
    ...batchJobs.filter(job=>job.status!=='blocked').map(job=>job.card_id)
   ]).size,
   photosPrepared: new Set([
    ...batchReviews.filter(item => prepared.has(item.copyId)).map(item=>item.captureId||item.copyId),
    ...batchJobs.filter(job=>job.status==='prepared').map(job=>job.card_id)
   ]).size,
   identified: batchReviews.filter(item => item.player && item.number).length,
   priceEstimated: batchReviews.filter(item => Number.isFinite(item.value) || Number.isFinite(item.ask)).length,
   withoutPrice: ready.filter(item => item.price == null).length,
   ready: ready.length,
   listed: batchListings.filter(item => item.draftStatus === 'published').length,
   bundles: batchReviews.filter(item => item.disposition === 'Bundle' && !item.issue).length,
   flagged: batchReviews.filter(item => item.issue).length,
   blocked: new Set([
    ...intake.filter(item=>item.status==='blocked').map(item=>item.card_id),
    ...batchJobs.filter(job=>job.status==='blocked').map(job=>job.card_id)
   ]).size,
   reviewed: batchReviews.length,
   imported: intake.filter(item => ['imported','linked_existing'].includes(item.status)).length
  }
 })
 return {batches, issues, corrections}
}
