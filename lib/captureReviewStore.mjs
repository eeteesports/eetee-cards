import 'server-only'

const tableExists = async (db, name) => Boolean((await db.execute({
 sql: "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
 args: [name]
})).rows.length)

export async function captureReviews(db, copyId = null) {
 const [old, current] = await Promise.all([
  tableExists(db,'capture_review_copies'),
  tableExists(db,'capture_recognition_jobs'),
 ])
 const select = (table, filter) => db.execute({
  sql: `SELECT copy_id,data FROM ${table} WHERE ${filter}${copyId?' AND copy_id=?':''}`,
  args: copyId?[copyId]:[],
 })
 const [previous,next] = await Promise.all([
  old ? select('capture_review_copies','1=1') : {rows:[]},
  current ? select('capture_recognition_jobs',"status IN ('complete','blocked') AND data IS NOT NULL AND copy_id IS NOT NULL") : {rows:[]},
 ])
 return new Map([...next.rows,...previous.rows].map(row=>[row.copy_id,JSON.parse(row.data)]))
}

export async function captureReviewImage(db, copyId, side, previewHash) {
 if (!await tableExists(db, 'capture_review_images')) return null
 const row = (await db.execute({
  sql: 'SELECT data FROM capture_review_images WHERE copy_id=? AND side=? AND preview_hash=?',
  args: [copyId, side, previewHash]
 })).rows[0]
 return row ? Buffer.from(row.data, 'base64') : null
}
