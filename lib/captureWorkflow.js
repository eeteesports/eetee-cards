import 'server-only'
import {getTurso} from './db'
import {captureIntake} from './captureIntake.mjs'
import {captureStore} from './captureStore.mjs'
import {captureReviews} from './captureReviewStore.mjs'

async function existingCorrectionFlags(db) {
 const tables = new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('storefront_image_reviews','owner_card_tasks')")).rows.map(row => row.name))
 const [images,tasks] = await Promise.all([
  tables.has('storefront_image_reviews') ? db.execute("SELECT id,card_id,side,issues FROM storefront_image_reviews WHERE status='needs_review' ORDER BY updated_at DESC") : {rows:[]},
  tables.has('owner_card_tasks') ? db.execute("SELECT id,card_id,data,result FROM owner_card_tasks WHERE status='needs_review' ORDER BY updated_at DESC") : {rows:[]}
 ])
 return [
  ...images.rows.map(row => ({key:'image:'+row.id,cardId:row.card_id,side:row.side,label:'Image review',detail:JSON.parse(row.issues).join(', '),href:'/admin/image-reviews'})),
  ...tasks.rows.map(row => ({key:'task:'+row.id,cardId:row.card_id,side:JSON.parse(row.data).side,label:JSON.parse(row.data).player||'Fix request',detail:JSON.parse(row.result).message,href:'/admin/card-tasks'}))
 ]
}

async function preparedCopies(db) {
 const table = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='capture_review_images'")
 if (!table.rows.length) return new Set()
 const result = await db.execute("SELECT copy_id FROM capture_review_images WHERE side IN ('front','back') GROUP BY copy_id HAVING COUNT(DISTINCT side)=2")
 return new Set(result.rows.map(row => row.copy_id))
}

export async function captureWorkflow(includeCorrections = false) {
 const db = getTurso()
 const [sessions, receipts, reviewByCopy, prepared, corrections] = await Promise.all([
  captureStore(db).list(), captureIntake(db).list(), captureReviews(db), preparedCopies(db),
  includeCorrections ? existingCorrectionFlags(db) : []
 ])
 const reviews = [...reviewByCopy].map(([copyId, review]) => ({...review, copyId}))
 const issues = []
 const batches = sessions.map(session => {
  const intake = receipts.filter(item => item.session_id === session.id)
  const batchReviews = reviews.filter(item => item.sessionId === session.id)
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
   withoutPrice: batchReviews.filter(item => item.disposition === 'Pricing research' && !item.issue).length,
   singles: batchReviews.filter(item => item.disposition === 'Single' && !item.issue).length,
   bundles: batchReviews.filter(item => item.disposition === 'Bundle' && !item.issue).length,
   flagged: batchReviews.filter(item => item.issue).length,
   blocked: intake.filter(item => item.status === 'blocked').length,
   reviewed: batchReviews.length,
   imported: intake.filter(item => ['imported','linked_existing'].includes(item.status)).length
  }
 })
 return {batches, issues, corrections}
}
