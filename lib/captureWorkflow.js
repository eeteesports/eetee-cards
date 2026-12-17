import 'server-only'
import {createHash} from 'node:crypto'
import {getTurso} from './db'
import {capturePreparationProgress} from './capturePreparation.mjs'
import {captureIntake} from './captureIntake.mjs'
import {captureStore} from './captureStore.mjs'
import {captureReviews} from './captureReviewStore.mjs'
import {cardEditMap} from './cardEdits.mjs'
import {flagCopies,flagItem} from './flagReview.mjs'
import {processingCount,readyCount,flaggedCount,toList} from './workflowCounts.mjs'
import {ebayQueue} from './ebayQueue'
import {copyCheck,pendingTasks} from './correctionReview.mjs'
import {listingCopyEvidence} from './listingCopyEvidence'

async function existingCorrectionFlags(db) {
 const tables = new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('storefront_image_reviews','owner_card_tasks')")).rows.map(row => row.name))
 const [images,tasks] = await Promise.all([
  tables.has('storefront_image_reviews') ? db.execute("SELECT id,card_id,side,issues FROM storefront_image_reviews WHERE status='needs_review' ORDER BY updated_at DESC") : {rows:[]},
  tables.has('owner_card_tasks') ? pendingTasks(db) : []
 ])
 return [
  ...images.rows.map(row => ({key:'image:'+row.card_id+':'+row.side,cardId:row.card_id,side:row.side,label:'Image review',detail:JSON.parse(row.issues).join(', '),href:'/admin/image-reviews'})),
  ...tasks,
  ...[...(await listingCopyEvidence(db)).values()].filter(row=>row.state==='review').map(copyCheck)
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
 const summary=view==='counts', processing=view==='processing', editing=view==='flagged'||view==='batch-flags'
 const [sessions, receipts, reviewByCopy, prepared, corrections, jobs] = await Promise.all([
  captureStore(db).list(), captureIntake(db).list(), captureReviews(db), processing ? preparedCopies(db) : new Set(),
  existingCorrectionFlags(db),
  processing ? capturePreparationProgress(db) : []
 ])
 const reviews = [...reviewByCopy].map(([copyId, review]) => ({...review, copyId}))
 const [listings,copies,edits]=await Promise.all([
  ebayQueue({processing,summary:!processing,reviewMap:reviewByCopy}),
  editing||summary ? flagCopies(db,reviews.filter(c=>c.issue && c.hasInventory!==false).map(c=>c.copyId)) : new Map(),
  editing ? cardEditMap(db) : new Map()
 ])
 const batchByCard=new Map([...reviewByCopy].map(([id,review])=>[createHash('sha256').update(id).digest('hex').slice(0,16),review.sessionId]))
 for(const item of corrections) item.batchId=batchByCard.get(item.cardId)
 corrections.push(...listings.flagged)
 const issues = []
 const batches = sessions.map(session => {
  const intake = receipts.filter(item => item.session_id === session.id)
  const batchJobs = jobs.filter(job => job.session_id === session.id)
  const batchReviews = reviews.filter(item => item.sessionId === session.id)
  const batchListings = listings.cards.filter(item => item.batchId === session.id)
  const ready = batchListings.filter(item => !item.externalListing && toList(item))
  for (const card of batchReviews.filter(item => item.issue)) {
   const row=copies.get(card.copyId)
   issues.push(editing ? flagItem(session,card,row,edits,intake) : {copyId:card.copyId,cardId:row?.copy.publicId,batchId:session.id})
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
   processing: processingCount(session,intake,batchReviews)+listings.pricing.filter(c=>c.batchId===session.id).length,
   pricing: listings.pricing.filter(c=>c.batchId===session.id).length,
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
   flagged: flaggedCount(issues.filter(i=>i.batchId===session.id),corrections.filter(i=>i.batchId===session.id)),
   blocked: new Set([
    ...intake.filter(item=>item.status==='blocked').map(item=>item.card_id),
    ...batchJobs.filter(job=>job.status==='blocked').map(job=>job.card_id)
   ]).size,
   reviewed: batchReviews.length,
   imported: intake.filter(item => ['imported','linked_existing'].includes(item.status)).length
  }
 })
 if (summary) return {counts:{
  processing:batches.reduce((sum,b)=>sum+b.processing,0),
  flagged:flaggedCount(issues,corrections),
  ready:readyCount(listings.cards)
 }}
 return {batches, issues:editing?issues:[], corrections}
}
